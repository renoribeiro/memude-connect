import { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, Loader2, Search, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useEquipe } from '@/hooks/comercial/dados';
import { hojeISO, somarDias } from '@/lib/comercial/datas';
import { ATIVIDADES_SUGERIDAS } from '@/lib/comercial/constantes';
import { cn } from '@/lib/utils';

type LeadEscolhido = { id: string; nome: string };

export interface AgendarTarefaProps {
  /** Cliente já conhecido (ficha do lead, conversa, visita). Sem ele, o formulário deixa buscar um cliente (opcional). */
  lead?: LeadEscolhido | null;
  visitaId?: string | null;
  conversaId?: string | null;
  /** Dia sugerido (AAAA-MM-DD), ex.: o dia aberto na Agenda. */
  dataInicial?: string | null;
}

const horaPadrao = '09:00';

/** Busca de clientes por nome ou telefone (só a equipe comercial lê a tabela de leads). */
function useBuscaLeads(termo: string) {
  const q = termo.trim();
  return useQuery({
    queryKey: ['comercial', 'busca-leads', q],
    enabled: q.length >= 2,
    staleTime: 30_000,
    queryFn: async () => {
      const digitos = q.replace(/\D/g, '');
      let consulta = supabase.from('leads').select('id, nome, telefone_exibicao').is('deleted_at', null).limit(8);
      consulta = digitos.length >= 4 ? consulta.ilike('telefone', `%${digitos}%`) : consulta.ilike('nome', `%${q.replace(/[%_,()]/g, ' ')}%`);
      const { data, error } = await consulta.order('data_entrada', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/**
 * "Agendar tarefa": cria uma atividade com data e horário para alguém da equipe.
 * Ela entra na Agenda (bloco tracejado) e na tela Hoje do responsável, e aparece no histórico do cliente.
 */
export function AgendarTarefaDialog({ aberto, onOpenChange, lead, visitaId, conversaId, dataInicial }: AgendarTarefaProps & {
  aberto: boolean; onOpenChange: (v: boolean) => void;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { data: equipe = [] } = useEquipe();
  const [titulo, setTitulo] = useState('');
  const [data, setData] = useState('');
  const [hora, setHora] = useState(horaPadrao);
  const [dono, setDono] = useState<string>('');
  const [obs, setObs] = useState('');
  const [cliente, setCliente] = useState<LeadEscolhido | null>(null);
  const [busca, setBusca] = useState('');
  const livre = !lead && !visitaId && !conversaId;
  const { data: achados = [], isFetching: buscando } = useBuscaLeads(livre && !cliente ? busca : '');

  // Recomeça a cada abertura: amanhã às 9h (ou o dia aberto na Agenda), responsável = quem está logado
  useEffect(() => {
    if (!aberto) return;
    const hoje = hojeISO();
    setTitulo(''); setObs(''); setCliente(null); setBusca('');
    setData(dataInicial && dataInicial > hoje ? dataInicial : somarDias(hoje, 1));
    setHora(horaPadrao);
    setDono(user?.id ?? '');
  }, [aberto]); // eslint-disable-line react-hooks/exhaustive-deps

  const quando = data && hora ? new Date(`${data}T${hora}:00-03:00`) : null;
  const futuro = !!quando && quando.getTime() > Date.now() - 5 * 60_000;
  const valido = titulo.trim().length >= 3 && futuro && !!dono;
  const nomeDono = useMemo(() => equipe.find((u) => u.user_id === dono)?.nome, [equipe, dono]);
  const alvo = lead ?? cliente;

  const agendar = useMutation({
    mutationFn: async () => {
      const { error } = await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ error: Error | null }>)('tarefa_agendar', {
        p_titulo: titulo.trim(), p_quando: quando!.toISOString(), p_lead: alvo?.id ?? null, p_visita: visitaId ?? null,
        p_conversa: conversaId ?? null, p_dono: dono || null, p_observacao: obs.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['comercial'] });
      toast.success(dono === user?.id ? 'Tarefa agendada · está na sua Agenda e no Hoje' : `Tarefa agendada para ${nomeDono ?? 'a equipe'}`);
      onOpenChange(false);
    },
    onError: (e) => toast.error((e as { message?: string })?.message || 'Não foi possível agendar. Tente novamente.'),
  });

  const aviso = !titulo.trim() ? null : titulo.trim().length < 3 ? 'Descreva a tarefa.' : !data || !hora ? 'Escolha a data e o horário.' : !futuro ? 'Escolha uma data e horário no futuro.' : null;

  return (
    <Dialog open={aberto} onOpenChange={(v) => !agendar.isPending && onOpenChange(v)}>
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalendarPlus className="h-5 w-5 text-primary" /> Agendar tarefa</DialogTitle>
          <DialogDescription>Entra na Agenda e na tela Hoje de quem for o responsável{alvo ? `, e no histórico de ${alvo.nome}` : ''}.</DialogDescription>
        </DialogHeader>

        <form id="form-agendar-tarefa" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valido && !agendar.isPending) agendar.mutate(); }}>
          {livre && (
            <div className="grid gap-1.5">
              <Label htmlFor="at-cliente">Cliente <span className="text-xs font-normal text-muted-foreground">(opcional)</span></Label>
              {cliente ? (
                <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                  <span className="truncate font-medium">{cliente.nome}</span>
                  <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => setCliente(null)} aria-label="Tirar o cliente"><X className="h-4 w-4" /></Button>
                </div>
              ) : (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input id="at-cliente" className="pl-9" placeholder="Buscar por nome ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} autoComplete="off" />
                  {busca.trim().length >= 2 && (
                    <ul className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-md border bg-popover p-1 text-sm shadow-md">
                      {buscando && !achados.length && <li className="flex items-center gap-2 px-2 py-1.5 text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Buscando…</li>}
                      {!buscando && !achados.length && <li className="px-2 py-1.5 text-muted-foreground">Nenhum cliente encontrado</li>}
                      {achados.map((l) => (
                        <li key={l.id}>
                          <button type="button" className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left hover:bg-muted"
                            onClick={() => { setCliente({ id: l.id, nome: l.nome }); setBusca(''); }}>
                            <span className="truncate">{l.nome}</span>
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{l.telefone_exibicao}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="at-titulo">O que fazer</Label>
            <Input id="at-titulo" value={titulo} maxLength={200} onChange={(e) => setTitulo(e.target.value)} placeholder="Ex.: Ligar para o cliente" autoFocus={!livre} />
            <div className="flex flex-wrap gap-1.5">
              {ATIVIDADES_SUGERIDAS.map((s) => (
                <button key={s} type="button" onClick={() => setTitulo(s)}
                  className={cn('rounded-full border px-2.5 py-1 text-xs transition hover:border-primary hover:text-primary',
                    titulo === s && 'border-primary bg-primary/10 text-primary')}>
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label htmlFor="at-data">Data</Label>
              <Input id="at-data" type="date" min={hojeISO()} value={data} onChange={(e) => setData(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="at-hora">Horário</Label>
              <Input id="at-hora" type="time" step={300} value={hora} onChange={(e) => setHora(e.target.value)} /></div>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="at-dono">Responsável</Label>
            <Select value={dono} onValueChange={setDono}>
              <SelectTrigger id="at-dono"><SelectValue placeholder="Escolha quem faz" /></SelectTrigger>
              <SelectContent>
                {equipe.map((u) => (
                  <SelectItem key={u.user_id} value={u.user_id}>{u.nome}{u.user_id === user?.id ? ' (você)' : ''}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="at-obs">Observação <span className="text-xs font-normal text-muted-foreground">(opcional)</span></Label>
            <Textarea id="at-obs" rows={2} maxLength={1000} value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Detalhes para quem vai fazer" />
          </div>

          {aviso && <p className="text-xs font-medium text-rose-600">{aviso}</p>}
        </form>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={agendar.isPending}>Cancelar</Button>
          <Button type="submit" form="form-agendar-tarefa" disabled={!valido || agendar.isPending}>
            {agendar.isPending ? <Loader2 className="animate-spin" /> : <CalendarPlus />} Agendar tarefa
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Botão "Agendar tarefa" com o formulário embutido. */
export function BotaoAgendarTarefa({ rotulo = 'Agendar tarefa', variant = 'outline', size, className, ...props }: AgendarTarefaProps & {
  rotulo?: string; variant?: ButtonProps['variant']; size?: ButtonProps['size']; className?: string;
}) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <Button type="button" variant={variant} size={size} className={className} onClick={() => setAberto(true)}>
        <CalendarPlus className="h-4 w-4" /> {rotulo}
      </Button>
      <AgendarTarefaDialog aberto={aberto} onOpenChange={setAberto} {...props} />
    </>
  );
}

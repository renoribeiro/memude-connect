import { abrirGuiaChamadoManual } from './GuiaChamadoManual';
import { abrirGuiaChamadoApp } from './GuiaChamadoApp';
import { useEffect, useMemo, useState } from 'react';
import { CalendarCheck, ExternalLink, Loader2, MessageCircle, Smartphone, Sparkles, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useAcaoVisita, useEmpreendimentos, useConfigComercial } from '@/hooks/comercial/dados';
import { BAIRRO_ONLINE, ENDERECO_ONLINE, LOCAL_ONLINE, TIPOS_LOCAL, ehLocalOnline } from '@/lib/comercial/constantes';
import { hojeISO, inicioVisita } from '@/lib/comercial/datas';
import { linkEmpreendimento } from '@/lib/comercial/mensagens';
import { ComboboxBusca } from './ui';
import { SeletorCorretor, type CorretorEscolhido } from './SeletorCorretor';

interface Props {
  aberto: boolean;
  onOpenChange: (v: boolean) => void;
  lead: { id: string; nome: string; empreendimento_id: string | null; fonte: string | null; observacoes?: string | null };
  onAgendada?: (visitaId: string) => void;
}

export function AgendarVisitaDialog({ aberto, onOpenChange, lead, onAgendada }: Props) {
  const { data: empreendimentos = [] } = useEmpreendimentos();
  const { data: config } = useConfigComercial();
  const agendar = useAcaoVisita();
  const [data, setData] = useState('');
  const [hora, setHora] = useState('');
  const [empId, setEmpId] = useState<string | null>(lead.empreendimento_id);
  const [local, setLocal] = useState('');
  const [endereco, setEndereco] = useState('');
  const [bairro, setBairro] = useState('');
  const [perfil, setPerfil] = useState(lead.observacoes ?? '');
  const [corretor, setCorretor] = useState<CorretorEscolhido | null>(null);
  // Modo automático: começa com o padrão de Ajustes; a SDR pode trocar nesta visita
  const [autoEscolhido, setAutoEscolhido] = useState<boolean | null>(null);
  // Como avisar o corretor: pelo app (o aceite entra sozinho) ou pelo WhatsApp (você registra a resposta). Lembra a última escolha.
  const [aviso, setAviso] = useState<'app' | 'whatsapp'>(() => (localStorage.getItem('memude.aviso_corretor') === 'whatsapp' ? 'whatsapp' : 'app'));
  const escolherAviso = (a: 'app' | 'whatsapp') => { setAviso(a); localStorage.setItem('memude.aviso_corretor', a); };
  const automatico = aviso === 'app' && (autoEscolhido ?? !!config?.chamado_automatico);
  const [tentou, setTentou] = useState(false);
  const [sugeridos, setSugeridos] = useState({ endereco: false, bairro: false, perfil: !!lead.observacoes });

  const emp = useMemo(() => empreendimentos.find((e) => e.id === empId) ?? null, [empreendimentos, empId]);

  // Data, horário ou empreendimento novos mudam quem está livre: a sugestão é refeita
  useEffect(() => { setCorretor(null); }, [data, hora]);

  // Sugere endereço e bairro do empreendimento sem sobrescrever o que o usuário digitou
  useEffect(() => {
    if (!emp) return;
    const trocarEndereco = !endereco || sugeridos.endereco;
    const trocarBairro = !bairro || sugeridos.bairro;
    if (trocarEndereco) setEndereco(emp.endereco ?? '');
    if (trocarBairro) setBairro(emp.bairro ?? '');
    setSugeridos((s) => ({
      ...s,
      endereco: trocarEndereco ? !!emp.endereco : s.endereco,
      bairro: trocarBairro ? !!emp.bairro : s.bairro,
    }));
    setCorretor(null);
  }, [emp?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const online = ehLocalOnline(local);
  const noPassado = data && hora ? inicioVisita(data, hora).getTime() < Date.now() : false;
  const erros = {
    quando: !data || !hora ? 'Informe data e horário' : noPassado ? 'Escolha um horário no futuro' : null,
    emp: !empId ? 'Selecione o empreendimento' : null,
    local: local.trim().length < 2 ? 'Informe o local' : null,
    endereco: !online && endereco.trim().length < 5 ? 'Informe o endereço' : null,
    bairro: !online && bairro.trim().length < 2 ? 'Informe o bairro' : null,
    corretor: !corretor && !automatico ? 'Escolha o corretor' : null,
  };
  const valido = Object.values(erros).every((e) => !e);
  const link = linkEmpreendimento(emp?.wp_post_id, config?.site_url);

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault();
    setTentou(true);
    if (!valido) return;
    const r = await agendar.mutateAsync({
      rpc: 'visita_agendar',
      sucesso: aviso === 'whatsapp' ? 'Visita criada · o chamado (SIM/NÃO) foi para o WhatsApp do corretor'
        : 'Visita criada · chamado enviado no app do corretor',
      args: {
        p_dados: {
          lead_id: lead.id, data, hora, empreendimento_id: empId, local_nome: local.trim(), endereco: online ? ENDERECO_ONLINE : endereco.trim(),
          bairro: online ? BAIRRO_ONLINE : bairro.trim(), corretor_id: corretor?.id ?? null, perfil: perfil.trim() || null,
          score: corretor?.score ?? null, motivo_sugestao: corretor?.motivo ?? null, automatico, aviso,
        },
      },
    }).catch(() => null);
    if (r?.visita_id) {
      // Abre o passo a passo do chamado (manual ou pelo app) para quem agendou acompanhar
      if (aviso === 'whatsapp') abrirGuiaChamadoManual(String(r.visita_id));
      else abrirGuiaChamadoApp(String(r.visita_id));
      onOpenChange(false);
      onAgendada?.(String(r.visita_id));
    }
  };

  const erro = (k: keyof typeof erros) => tentou && erros[k] ? <p className="text-xs text-destructive">{erros[k]}</p> : null;
  const Sugestao = ({ ativo }: { ativo: boolean }) => ativo
    ? <span className="inline-flex items-center gap-1 rounded bg-primary/10 px-1.5 text-[10px] font-semibold uppercase text-primary-dark"><Sparkles className="h-3 w-3" />Sugestão — confira</span>
    : null;

  return (
    <Dialog open={aberto} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-4xl">
        <form onSubmit={salvar} noValidate>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><CalendarCheck className="h-5 w-5 text-primary" /> Agendar visita</DialogTitle>
            <DialogDescription>
              {lead.nome} · o sistema sugere, você confirma. A visita nasce como <strong>Aguardando corretor</strong>.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="grid content-start gap-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="av-data">Data *</Label>
                  <Input id="av-data" type="date" min={hojeISO()} value={data} onChange={(e) => setData(e.target.value)} aria-invalid={tentou && !!erros.quando} />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="av-hora">Horário *</Label>
                  <Input id="av-hora" type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} aria-invalid={tentou && !!erros.quando} />
                </div>
                <div className="col-span-2 -mt-2">{erro('quando')}</div>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="av-emp">Empreendimento *</Label>
                <ComboboxBusca id="av-emp" opcoes={empreendimentos.map((x) => ({ valor: x.id, rotulo: x.nome, detalhe: x.bairro }))}
                  valor={empId} onChange={setEmpId} invalido={tentou && !!erros.emp} />
                {erro('emp')}
                {link && (
                  <a href={link} target="_blank" rel="noreferrer noopener" className="inline-flex w-fit items-center gap-1 text-xs text-primary hover:underline">
                    Página no memude.com.br <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor="av-local">Tipo de local (decorado, stand ou online) *</Label>
                <Input id="av-local" value={local} onChange={(e) => setLocal(e.target.value)} maxLength={120}
                  placeholder="Ex.: Decorado da torre B" aria-invalid={tentou && !!erros.local} />
                {!online && /\d/.test(local) && (
                  <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <span className="flex-1">Isto parece um endereço. O endereço do encontro vai no campo <strong>Endereço do encontro</strong>, logo abaixo.</span>
                    <button type="button" className="rounded-md border border-amber-400 bg-card px-2 py-1 font-medium hover:bg-amber-100"
                      onClick={() => { setEndereco(local.trim()); setSugeridos((s) => ({ ...s, endereco: false })); setLocal(''); }}>
                      Mover para o endereço
                    </button>
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {TIPOS_LOCAL.map((t) => (
                    <button key={t} type="button" onClick={() => setLocal(t)}
                      className={cn('rounded-full border px-2.5 py-0.5 text-xs transition-colors',
                        local === t ? 'border-primary bg-primary/10 text-primary-dark' : 'hover:bg-muted')}>
                      {t}
                    </button>
                  ))}
                  <button type="button" onClick={() => setLocal(LOCAL_ONLINE)}
                    className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition-colors',
                      online ? 'border-primary bg-primary/10 text-primary-dark' : 'hover:bg-muted')}>
                    <Video className="h-3 w-3" aria-hidden /> {LOCAL_ONLINE}
                  </button>
                </div>
                {erro('local')}
              </div>

              {online ? (
                <p className="flex gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
                  <Video className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span>{aviso === 'whatsapp'
                    ? <>Chamado manual: a videochamada é pelo <strong>Meet do corretor</strong>. Ele cria o link e envia ao cliente pelo WhatsApp dele.</>
                    : <>Visita por videochamada na <strong>Sala MeMude</strong>. O cliente e o corretor recebem cada um o seu link; o cliente entra pelo celular, sem instalar nada. A sala abre 15 minutos antes do horário.</>}</span>
                </p>
              ) : (<>
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between"><Label htmlFor="av-end">Endereço do encontro *</Label><Sugestao ativo={sugeridos.endereco} /></div>
                <Input id="av-end" value={endereco} maxLength={300} aria-invalid={tentou && !!erros.endereco}
                  onChange={(e) => { setEndereco(e.target.value); setSugeridos((s) => ({ ...s, endereco: false })); }} />
                <p className="text-xs text-muted-foreground">
                  Onde o cliente encontra o corretor. Vem com o endereço do empreendimento: se o decorado ou o stand fica em outro lugar, troque aqui. É este endereço que vai para o cliente e para o corretor.
                </p>
                {erro('endereco')}
              </div>
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between"><Label htmlFor="av-bairro">Bairro do encontro *</Label><Sugestao ativo={sugeridos.bairro} /></div>
                <Input id="av-bairro" value={bairro} maxLength={120} aria-invalid={tentou && !!erros.bairro}
                  onChange={(e) => { setBairro(e.target.value); setSugeridos((s) => ({ ...s, bairro: false })); }} />
                {erro('bairro')}
              </div>
              </>)}

              <div className="grid gap-1.5">
                <div className="flex items-center justify-between"><Label htmlFor="av-perfil">Perfil do cliente</Label><Sugestao ativo={sugeridos.perfil} /></div>
                <Textarea id="av-perfil" rows={3} maxLength={2000} value={perfil} placeholder="Renda, composição familiar, objetivo (moradia ou investimento)…"
                  onChange={(e) => { setPerfil(e.target.value); setSugeridos((s) => ({ ...s, perfil: false })); }} />
              </div>

              <p className="text-xs text-muted-foreground">Origem do lead: <strong className="text-foreground">{lead.fonte ?? '—'}</strong></p>
            </div>

            <div className="grid content-start gap-3">
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">Como avisar o corretor</legend>
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Como avisar o corretor">
                  {([
                    { v: 'app' as const, icone: Smartphone, titulo: 'Chamado no app', texto: 'Ele aceita no celular e a visita fica Agendada sozinha.' },
                    { v: 'whatsapp' as const, icone: MessageCircle, titulo: 'Mensagem no WhatsApp', texto: 'O Connect manda o SIM/NÃO no WhatsApp dele e registra a resposta.' },
                  ]).map((o) => (
                    <button key={o.v} type="button" role="radio" aria-checked={aviso === o.v} onClick={() => escolherAviso(o.v)}
                      className={cn('rounded-2xl border p-3 text-left transition-colors', aviso === o.v ? 'border-primary bg-accent' : 'hover:bg-muted')}>
                      <span className="flex items-center gap-2 text-sm font-bold"><o.icone className="h-4 w-4 text-primary" aria-hidden />{o.titulo}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">{o.texto}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
              {aviso === 'app' && (
              <label htmlFor="av-auto" className={cn('flex cursor-pointer items-start gap-3 rounded-2xl border p-3 transition-colors',
                automatico ? 'border-primary bg-accent' : 'hover:bg-muted')}>
                <Switch id="av-auto" checked={automatico} onCheckedChange={setAutoEscolhido} className="mt-0.5" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold">Chamar automaticamente</span>
                  <span className="block text-xs text-muted-foreground">
                    Começa pelo corretor marcado abaixo. Se ele recusar ou não aceitar em {config?.prazo_aceite_min ?? 15} min,
                    o sistema chama o próximo pelo rating (até {config?.chamado_tentativas ?? 3} corretores) e avisa você se ninguém aceitar.
                  </span>
                </span>
              </label>
              )}
              <Label>Corretor{automatico ? ' (primeiro a ser chamado)' : ' *'}</Label>
              <SeletorCorretor empreendimentoId={empId} data={data || null} hora={hora || null}
                valor={corretor?.id ?? null} onChange={setCorretor} autoSelecionar />
              {erro('corretor')}
            </div>
          </div>

          <DialogFooter className="mt-6 gap-2">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit" disabled={agendar.isPending}>
              {agendar.isPending && <Loader2 className="animate-spin" />} {aviso === 'whatsapp' ? 'Criar visita' : automatico ? 'Criar visita e chamar corretor' : 'Criar visita e enviar chamado'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ClipboardList, Loader2, RefreshCw, SendHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ComboboxBusca } from '@/components/comercial/ui';
import { useAuth } from '@/hooks/useAuth';
import { useConversa, useEnviarMensagem } from '@/hooks/conversas/dados';
import { useEmpreendimentosAtivos, useGerarKitDeNovo, useKitRecepcao } from '@/hooks/conversas/recepcao';
import { mensagemErro } from '@/lib/conversas/servidor';
import { aplicarNome, MARCADOR_NOME } from '../../../supabase/functions/_shared/recepcao-kit';

/**
 * Kit de recepção (só a equipe): as mensagens padrão de primeiro atendimento do empreendimento, lidas do site
 * memude.com.br. Cada uma pode ser editada, posta na caixa de texto ("Usar") ou enviada em sequência ("Enviar as 4"),
 * pelo mesmo caminho de envio de uma mensagem digitada (assinatura e limites valem igual).
 */
export function KitRecepcao({ conversaId, aoUsar }: { conversaId: string; aoUsar: (texto: string) => void }) {
  const [aberto, setAberto] = useState(false);
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon" variant="ghost" className="h-10 w-10 rounded-full text-muted-foreground" onClick={() => setAberto(true)} aria-label="Kit de recepção">
            <ClipboardList className="h-5 w-5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="tema-memude">Kit de recepção do empreendimento</TooltipContent>
      </Tooltip>
      {aberto && <JanelaKit conversaId={conversaId} aoFechar={() => setAberto(false)} aoUsar={(t) => { setAberto(false); aoUsar(t); }} />}
    </>
  );
}

function JanelaKit({ conversaId, aoFechar, aoUsar }: { conversaId: string; aoFechar: () => void; aoUsar: (texto: string) => void }) {
  const { profile } = useAuth();
  const nomeUsuario = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ').trim();
  const { data: conversa, isLoading: carregandoConversa } = useConversa(conversaId);
  const doLead = (conversa?.leads as { empreendimento_id?: string | null } | null | undefined)?.empreendimento_id ?? null;
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const empreendimentoId = escolhido ?? doLead;
  const { data: empreendimentos = [] } = useEmpreendimentosAtivos(true);
  const opcoes = useMemo(() => empreendimentos.map((e) => ({ valor: e.id, rotulo: e.nome })), [empreendimentos]);
  const { data: kit, isLoading, isError, error, refetch, isFetching } = useKitRecepcao(empreendimentoId);
  const deNovo = useGerarKitDeNovo();
  const enviar = useEnviarMensagem();
  const [textos, setTextos] = useState<Record<string, string>>({});
  const [incluirOpcional, setIncluirOpcional] = useState(false);
  const [enviando, setEnviando] = useState<{ atual: number; total: number } | null>(null);

  // Textos editáveis: recomeçam a cada kit novo (mensagem 1 com o nome de quem está logado)
  useEffect(() => {
    if (!kit) return;
    setTextos(Object.fromEntries(kit.mensagens.map((m) => [m.id, nomeUsuario ? aplicarNome(m.texto, nomeUsuario) : m.texto])));
    setIncluirOpcional(false);
  }, [kit, nomeUsuario]);

  const fixas = kit?.mensagens.filter((m) => !m.opcional) ?? [];
  const opcional = kit?.mensagens.find((m) => m.opcional) ?? null;
  const fila = [...fixas, ...(opcional && incluirOpcional ? [opcional] : [])].map((m) => (textos[m.id] ?? '').trim()).filter(Boolean);
  const semNome = fila.some((t) => t.includes(MARCADOR_NOME));
  const ocupado = !!enviando;

  const enviarTodas = async () => {
    if (!fila.length || ocupado) return;
    let i = 0;
    try {
      for (; i < fila.length; i += 1) {
        setEnviando({ atual: i + 1, total: fila.length });
        // Uma de cada vez, na ordem (cada envio espera o WhatsApp confirmar a anterior)
        await enviar.mutateAsync({ conversaId, texto: fila[i] });
      }
      toast.success(fila.length === 1 ? 'Mensagem enviada' : `${fila.length} mensagens enviadas`);
      aoFechar();
    } catch {
      // O envio já mostrou o erro; aqui só avisa que as seguintes não saíram
      if (i < fila.length - 1) toast.info(`O envio parou na mensagem ${i + 1}. As seguintes não foram enviadas.`);
    } finally {
      setEnviando(null);
    }
  };

  const basico = kit?.fonte === 'cadastro';
  const numero = (i: number) => `${i + 1}`;

  return (
    <Dialog open onOpenChange={(v) => !v && !ocupado && aoFechar()}>
      <DialogContent className="tema-memude flex max-h-[92dvh] max-w-2xl flex-col gap-3 overflow-hidden p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle>Kit de recepção</DialogTitle>
          <DialogDescription>Mensagens de boas-vindas com os dados do site memude.com.br. Revise e edite antes de enviar.</DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <label className="text-xs font-bold text-muted-foreground" htmlFor="kit-empreendimento">Empreendimento</label>
          <ComboboxBusca id="kit-empreendimento" opcoes={opcoes} valor={empreendimentoId} onChange={setEscolhido}
            placeholder={kit?.empreendimento.nome ?? 'Escolha o empreendimento'} vazio="Nenhum empreendimento ativo com esse nome" className="h-11" />
        </div>

        <div className="-mx-1 min-h-0 flex-1 space-y-3 overflow-y-auto px-1 pb-1">
          {!empreendimentoId && !carregandoConversa && (
            <p className="rounded-[14px] bg-mm-lilas px-3 py-3 text-sm text-foreground">
              Este cliente ainda não tem empreendimento no cadastro. Escolha um acima para montar as mensagens.
            </p>
          )}

          {empreendimentoId && (isLoading || (isFetching && !kit)) && (
            <div className="space-y-3" aria-busy="true" aria-label="Lendo o site">
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Lendo o site do empreendimento…</p>
              {[64, 120, 96, 40].map((h, i) => <Skeleton key={i} className="w-full rounded-2xl" style={{ height: h }} />)}
            </div>
          )}

          {empreendimentoId && isError && !kit && (
            <div role="alert" className="rounded-[14px] border border-mm-borda-rosa bg-mm-rosa-palido px-3 py-3 text-sm text-mm-rosa-texto">
              <p className="font-bold">Não foi possível montar o kit.</p>
              <p className="mt-0.5">{mensagemErro(error)}</p>
              <Button variant="contorno" className="mt-2 h-10" onClick={() => refetch()}>Tentar de novo</Button>
            </div>
          )}

          {kit && (
            <>
              {basico && (
                <div role="alert" className="rounded-[14px] border border-mm-alerta/30 bg-mm-alerta-fundo px-3 py-2.5 text-sm text-mm-alerta">
                  <p className="font-bold">{kit.erro ?? 'O site não respondeu.'}</p>
                  <p className="mt-0.5 text-foreground">Kit básico, só com o cadastro do Connect: localização e pergunta de qualificação.</p>
                </div>
              )}
              {fixas.map((m, i) => (
                <CartaoMensagem key={m.id} rotulo={`${numero(i)} · ${m.titulo}`} texto={textos[m.id] ?? ''} ocupado={ocupado}
                  aoMudar={(t) => setTextos((a) => ({ ...a, [m.id]: t }))} aoUsar={() => aoUsar(textos[m.id] ?? '')} />
              ))}
              {opcional && (
                <CartaoMensagem rotulo={`${numero(fixas.length)} · ${opcional.titulo} (opcional)`} texto={textos[opcional.id] ?? ''} ocupado={ocupado}
                  aoMudar={(t) => setTextos((a) => ({ ...a, [opcional.id]: t }))} aoUsar={() => aoUsar(textos[opcional.id] ?? '')}
                  extra={(
                    <label className="flex cursor-pointer items-center gap-2 text-[13px] font-semibold">
                      <Checkbox checked={incluirOpcional} onCheckedChange={(v) => setIncluirOpcional(v === true)} disabled={ocupado} />
                      Enviar junto com as outras
                    </label>
                  )} />
              )}
              {(kit.avisos.length > 0 || semNome) && (
                <section aria-label="Avisos antes de enviar" className="rounded-[14px] border border-mm-alerta/30 bg-mm-alerta-fundo px-3 py-2.5">
                  <p className="mb-1 flex items-center gap-1.5 text-[13px] font-extrabold text-mm-alerta">
                    <AlertTriangle className="h-4 w-4" aria-hidden /> Antes de enviar
                  </p>
                  <ul className="space-y-1 text-[13px] leading-snug text-foreground">
                    {semNome && <li>Seu nome não está no seu perfil: troque {MARCADOR_NOME} pelo seu nome na mensagem 1.</li>}
                    {kit.avisos.map((a) => <li key={a}>{a}</li>)}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>

        <DialogFooter className="flex-col-reverse gap-2 border-t border-mm-borda-suave pt-3 sm:flex-row sm:items-center sm:justify-between sm:space-x-0">
          <Button variant="ghost" className="h-11" disabled={!empreendimentoId || ocupado || deNovo.isPending || isFetching}
            onClick={() => empreendimentoId && deNovo.mutate(empreendimentoId)}>
            {deNovo.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Gerar de novo
          </Button>
          <Button variant="acao" className="h-11" disabled={!kit || !fila.length || ocupado || semNome} onClick={enviarTodas}>
            {enviando
              ? <><Loader2 className="h-4 w-4 animate-spin" /> Enviando {enviando.atual} de {enviando.total}…</>
              : <><SendHorizontal className="h-4 w-4" /> Enviar {fila.length === 1 ? 'a mensagem' : `as ${fila.length}`}</>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CartaoMensagem({ rotulo, texto, ocupado, aoMudar, aoUsar, extra }: {
  rotulo: string; texto: string; ocupado: boolean; aoMudar: (t: string) => void; aoUsar: () => void; extra?: ReactNode;
}) {
  const id = `kit-${rotulo.replace(/\W+/g, '-')}`;
  return (
    <div className="rounded-2xl border border-mm-borda-suave bg-card p-3">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-extrabold">{rotulo}</label>
        <Button variant="contorno" className="h-9 px-4 text-[13px]" disabled={ocupado || !texto.trim()} onClick={aoUsar}>Usar</Button>
      </div>
      <Textarea id={id} value={texto} onChange={(e) => aoMudar(e.target.value)} disabled={ocupado} maxLength={4000}
        rows={Math.min(10, Math.max(2, Math.ceil(texto.length / 70) + (texto.match(/\n/g)?.length ?? 0)))}
        className="resize-y rounded-xl bg-mm-lilas/40 text-[15px] leading-snug" />
      {extra && <div className="mt-2">{extra}</div>}
    </div>
  );
}

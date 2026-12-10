import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ClipboardList, Loader2, RefreshCw, RotateCcw, Save, SendHorizontal } from 'lucide-react';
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
import { useEmpreendimentosAtivos, useGerarKitDeNovo, useKitRecepcao, useSalvarTextoRecepcao, useTextosRecepcao, type TextoSalvo } from '@/hooks/conversas/recepcao';
import { useEquipe } from '@/hooks/comercial/dados';
import { mensagemErro } from '@/lib/conversas/servidor';
import { aplicarNome, MARCADOR_NOME } from '../../../supabase/functions/_shared/recepcao-kit';

/**
 * Kit de recepção (só a equipe): as mensagens padrão de primeiro atendimento do empreendimento, lidas do site
 * memude.com.br. Cada uma pode ser editada, posta na caixa de texto ("Usar") ou enviada em sequência ("Enviar as 4"),
 * pelo mesmo caminho de envio de uma mensagem digitada (assinatura e limites valem igual).
 * "Salvar como padrão" guarda o texto editado (por empreendimento; qualificação e MCMV valem para todos):
 * ele passa a vir no lugar do texto do site até alguém tocar em "Voltar ao texto do site".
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
  const { data: salvos = [], isSuccess: salvosOk, isError: salvosErro } = useTextosRecepcao(empreendimentoId);
  const salvar = useSalvarTextoRecepcao();
  const { data: equipe = [] } = useEquipe();

  // Padrão de cada mensagem: o texto salvo pela equipe (do empreendimento ou de todos) ou, sem ele, o do site
  const salvoDe = (id: string): TextoSalvo | undefined =>
    salvos.find((s) => s.mensagem === id && s.empreendimento_id === empreendimentoId) ?? salvos.find((s) => s.mensagem === id && s.empreendimento_id == null);
  const comNome = (t: string) => (nomeUsuario ? aplicarNome(t, nomeUsuario) : t);
  // Ao salvar, o nome de quem está logado volta a ser o marcador (cada um envia com o próprio nome)
  const paraModelo = (t: string) => (nomeUsuario ? t.split(nomeUsuario).join(MARCADOR_NOME) : t).trim();

  // Textos editáveis: recomeçam a cada kit novo (mensagem 1 com o nome de quem está logado)
  useEffect(() => {
    if (!kit || !(salvosOk || salvosErro)) return;
    setTextos(Object.fromEntries(kit.mensagens.map((m) => [m.id, comNome(salvoDe(m.id)?.texto ?? m.texto)])));
    setIncluirOpcional(false);
  }, [kit, nomeUsuario, salvosOk, salvosErro]); // eslint-disable-line react-hooks/exhaustive-deps

  const nomeDe = (id: string | null) => equipe.find((u) => u.user_id === id)?.nome?.split(' ')[0];
  const dataCurta = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit' }).format(new Date(iso));
  const padrao = (m: { id: string; texto: string }) => {
    const s = salvoDe(m.id);
    const todos = m.id === 'qualificacao' || m.id === 'mcmv';
    const atual = textos[m.id] ?? '';
    return {
      salvo: s ? `Texto salvo pela equipe${nomeDe(s.editado_por) ? ` (${nomeDe(s.editado_por)}, ${dataCurta(s.editado_em)})` : ''}${s.empreendimento_id == null ? ' · vale para todos' : ''}` : null,
      mudou: !!atual.trim() && paraModelo(atual) !== (s?.texto ?? m.texto).trim(),
      ajuda: todos ? 'Salva para todos os empreendimentos' : 'Salva para este empreendimento',
      aoSalvar: () => empreendimentoId && salvar.mutate({ empreendimentoId, mensagem: m.id, texto: paraModelo(atual) }),
      aoRestaurar: s ? () => empreendimentoId && salvar.mutate({ empreendimentoId, mensagem: m.id, texto: null },
        { onSuccess: () => setTextos((a) => ({ ...a, [m.id]: comNome(m.texto) })) }) : undefined,
    };
  };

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
          <DialogDescription>Mensagens de boas-vindas com os dados do site memude.com.br. Revise e edite antes de enviar. Para mudar o texto de vez, edite e toque em <strong>Salvar como padrão</strong>.</DialogDescription>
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
                <CartaoMensagem key={m.id} rotulo={`${numero(i)} · ${m.titulo}`} texto={textos[m.id] ?? ''} ocupado={ocupado} padrao={padrao(m)} salvando={salvar.isPending}
                  aoMudar={(t) => setTextos((a) => ({ ...a, [m.id]: t }))} aoUsar={() => aoUsar(textos[m.id] ?? '')} />
              ))}
              {opcional && (
                <CartaoMensagem rotulo={`${numero(fixas.length)} · ${opcional.titulo} (opcional)`} texto={textos[opcional.id] ?? ''} ocupado={ocupado} padrao={padrao(opcional)} salvando={salvar.isPending}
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

type Padrao = { salvo: string | null; mudou: boolean; ajuda: string; aoSalvar: () => void; aoRestaurar?: () => void };

function CartaoMensagem({ rotulo, texto, ocupado, aoMudar, aoUsar, extra, padrao, salvando }: {
  rotulo: string; texto: string; ocupado: boolean; aoMudar: (t: string) => void; aoUsar: () => void; extra?: ReactNode;
  padrao?: Padrao; salvando?: boolean;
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
      {padrao && (padrao.salvo || padrao.mudou) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
          {padrao.salvo && <span className="rounded-full bg-mm-lilas px-2 py-0.5 font-semibold text-primary">{padrao.salvo}</span>}
          <span className="ml-auto flex flex-wrap gap-1.5">
            {padrao.aoRestaurar && (
              <Button variant="ghost" className="h-8 px-2.5 text-[12px]" disabled={ocupado || salvando} onClick={padrao.aoRestaurar}>
                <RotateCcw className="h-3.5 w-3.5" /> Voltar ao texto do site
              </Button>
            )}
            {padrao.mudou && (
              <Button variant="contorno" className="h-8 px-3 text-[12px]" disabled={ocupado || salvando} onClick={padrao.aoSalvar} title={padrao.ajuda}>
                {salvando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Salvar como padrão
              </Button>
            )}
          </span>
          {padrao.mudou && <span className="w-full text-right text-[11px] text-muted-foreground">{padrao.ajuda}. Sem salvar, a edição vale só para este envio.</span>}
        </div>
      )}
      {extra && <div className="mt-2">{extra}</div>}
    </div>
  );
}

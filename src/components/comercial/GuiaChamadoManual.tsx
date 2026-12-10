import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown, Bot, CalendarCheck, Check, CheckCircle2, ChevronDown, Clock, Copy, Hand, Loader2, PhoneCall, Send, ThumbsDown, ThumbsUp, User, UserRound, Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { registrarUsoMensagem, useConfigComercial, useVisita } from '@/hooks/comercial/dados';
import { useAbrirVisita } from '@/hooks/comercial/useAbrirVisita';
import { nomeCorretor } from '@/lib/comercial/nomes';
import { FUSO, formatarDiaSemana, formatarHora } from '@/lib/comercial/datas';

/**
 * Guia do chamado manual (WhatsApp): pop-up "passo a passo" que abre para quem agendou.
 * Mostra quem recebe cada mensagem, o que o Connect manda sozinho e o que a pessoa faz.
 * É só um guia: não muda nada no fluxo.
 */
const EVENTO = 'memude:guia-chamado-manual';

export function abrirGuiaChamadoManual(visitaId: string) {
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: { visitaId } }));
}

type Envio = { texto: string; status: string | null; enviar_em: string | null; enviada_em: string | null; erro: string | null };
type Guia = Partial<Record<'msg1' | 'msg2a' | 'msg2b' | 'msg2c' | 'msg3' | 'msg4' | 'd1_corretor', Envio>>;

const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });

export function GuiaChamadoManual() {
  const [visitaId, setVisitaId] = useState<string | null>(null);

  useEffect(() => {
    const abrir = (e: Event) => {
      const id = (e as CustomEvent<{ visitaId?: string }>).detail?.visitaId;
      // Espera o painel da visita abrir, para o guia ficar por cima dele
      if (id) window.setTimeout(() => setVisitaId(id), 400);
    };
    window.addEventListener(EVENTO, abrir);
    return () => window.removeEventListener(EVENTO, abrir);
  }, []);

  return (
    <Dialog open={!!visitaId} onOpenChange={(v) => !v && setVisitaId(null)}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-4xl">
        {visitaId && <Conteudo visitaId={visitaId} fechar={() => setVisitaId(null)} />}
      </DialogContent>
    </Dialog>
  );
}

function Conteudo({ visitaId, fechar }: { visitaId: string; fechar: () => void }) {
  const { data, isLoading } = useVisita(visitaId);
  const { data: cfg } = useConfigComercial();
  const abrirVisita = useAbrirVisita();
  const guia = useQuery({
    queryKey: ['comercial', 'guia-manual', visitaId],
    refetchInterval: 8_000,
    queryFn: async () => {
      const { data: r, error } = await supabase.rpc('visita_guia_manual' as never, { p_visita_id: visitaId } as never);
      if (error) throw error;
      return (r ?? {}) as Guia;
    },
  });

  if (isLoading || !data) {
    return <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Montando o passo a passo…</div>;
  }

  const { visita: v, convites } = data;
  const lead = v.leads as { nome: string } | null;
  const emp = v.empreendimentos as { nome: string } | null;
  const convite = convites.find((c) => !c.resposta) ?? convites[0] ?? null;
  const corretor = nomeCorretor((convite?.corretores ?? v.corretores) as never) || 'o corretor';
  const primeiro = corretor.split(' ')[0];
  const prazo = cfg?.prazo_aceite_min ?? 15;
  const m = guia.data ?? {};
  const aceitou = ['agendada', 'confirmada', 'realizada', 'no_show'].includes(v.status);
  const recusou = v.status === 'aguardando_corretor' && !convites.some((c) => !c.resposta) && convites.some((c) => c.resposta === 'recusou');

  const copiar = async (chave: keyof Guia, destino: 'cliente' | 'corretor' | 'grupo') => {
    const texto = m[chave]?.texto;
    if (!texto) return;
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Mensagem copiada');
      registrarUsoMensagem(visitaId, chave, destino, 'copiar').catch(() => undefined);
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie.');
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-xl"><CalendarCheck className="h-5 w-5 text-primary" /> Chamado manual · passo a passo</DialogTitle>
        <DialogDescription className="text-sm">
          <strong className="text-foreground">{lead?.nome ?? 'Cliente'}</strong> · {emp?.nome ?? 'Empreendimento'} · {formatarDiaSemana(v.data_visita)} às {formatarHora(v.horario_visita)} · corretor <strong className="text-foreground">{corretor}</strong>
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-wrap gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300 bg-sky-50 px-2.5 py-1 font-semibold text-sky-800"><Bot className="h-3.5 w-3.5" /> O Connect manda sozinho</span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900"><Hand className="h-3.5 w-3.5" /> Você faz</span>
        <span className="text-muted-foreground">As mensagens saem pelo chip de Qualificação, assinadas com o seu nome.</span>
      </div>

      {/* PASSO 1 */}
      <Etapa numero={1} titulo="Agora, ao agendar" feito>
        <div className="grid gap-3 md:grid-cols-2">
          <Mensagem para="cliente" titulo="Confirmação da visita (MSG 1)" envio={m.msg1} carregando={guia.isLoading}
            quando="Sai agora. Fora das 8h–20h30, sai às 8h do dia seguinte." onCopiar={() => copiar('msg1', 'cliente')} />
          <Mensagem para="corretor" nome={primeiro} titulo="Chamado SIM/NÃO (MSG 2A)" envio={m.msg2a} carregando={guia.isLoading}
            quando="Sai agora, a qualquer hora." onCopiar={() => copiar('msg2a', 'corretor')} />
        </div>
      </Etapa>

      <Seta />

      {/* PASSO 2 */}
      <Etapa numero={2} titulo={`Espere a resposta de ${primeiro} (até ${prazo} min)`}
        selo={aceitou ? <Selo tom="ok">Ele aceitou</Selo> : recusou ? <Selo tom="ruim">Ele recusou</Selo> : <Selo tom="espera">Aguardando resposta</Selo>}>
        <div className="grid gap-3 lg:grid-cols-3">
          <Caminho tom="ok" icone={ThumbsUp} titulo="Respondeu SIM" ativo={aceitou}>
            <Passo quem="connect">Registra o aceite sozinho e te avisa. A visita vira <strong>Agendada</strong>.</Passo>
            <Passo quem="connect">Manda ao <strong>corretor</strong> a confirmação com o manual (MSG 2B).</Passo>
            <Passo quem="connect">
              Manda ao <strong>corretor</strong> o contato do cliente (WhatsApp) e o perfil (MSG 2C), para ele chamar o cliente.
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <StatusEnvio envio={m.msg2c} carregando={guia.isLoading} />
                <Button size="sm" variant="outline" className="h-7" disabled={!m.msg2c} onClick={() => copiar('msg2c', 'corretor')}><Copy /> Copiar contato</Button>
              </span>
            </Passo>
            <Passo quem="connect">Manda ao <strong>cliente</strong> quem é o corretor (MSG 3).</Passo>
            <Passo quem="voce">
              Copie e mande no <strong>grupo da equipe</strong> o “+1 visita agendada” (MSG 4).
              <Button size="sm" variant="outline" className="mt-1.5 h-7" disabled={!m.msg4} onClick={() => copiar('msg4', 'grupo')}><Copy /> Copiar MSG 4</Button>
            </Passo>
          </Caminho>
          <Caminho tom="ruim" icone={ThumbsDown} titulo="Respondeu NÃO" ativo={recusou}>
            <Passo quem="connect">Registra a recusa sozinho e te avisa.</Passo>
            <Passo quem="voce">Abra a visita e, em <strong>Escolha o próximo corretor</strong>, clique em <strong>Convidar</strong>.</Passo>
            <Passo quem="connect">Manda o chamado SIM/NÃO ao novo corretor. O passo 2 recomeça.</Passo>
          </Caminho>
          <Caminho tom="espera" icone={Clock} titulo={`Não respondeu em ${prazo} min`}>
            <Passo quem="voce">Ligue para {primeiro}.</Passo>
            <Passo quem="voce">
              Respondeu por ligação, áudio ou outra frase? Abra a visita e clique em <strong>SIM, aceitou</strong> ou <strong>NÃO, recusou</strong>. O resto acontece como nos outros caminhos.
            </Passo>
            <Passo quem="voce">Não atendeu? Em <strong>Escolher outro corretor</strong>, convide o próximo.</Passo>
          </Caminho>
        </div>
      </Etapa>

      <Seta />

      {/* PASSO 3 */}
      <Etapa numero={3} titulo="Depois do SIM, até o dia da visita">
        <ol className="space-y-2">
          <Linha quem="connect" icone={UserRound}>
            Lembra o <strong>cliente</strong> sozinho: 3 dias antes e na véspera (às 10h), no dia (pela manhã) e 30 min antes, sempre com o endereço do encontro.
          </Linha>
          <Linha quem="voce" icone={PhoneCall}>
            Na véspera aparece em <strong>Hoje</strong> a tarefa <strong>Confirmar visita (D-1)</strong>: mande ao corretor o lembrete “Visita amanhã”. O cliente recebe o dele sozinho e, se responder confirmando, a tarefa fecha sozinha.
            <Button size="sm" variant="outline" className="ml-2 h-7" disabled={!m.d1_corretor} onClick={() => copiar('d1_corretor', 'corretor')}><Copy /> Copiar lembrete do corretor</Button>
          </Linha>
          <Linha quem="voce" icone={Users}>
            No dia, a tarefa <strong>Confirmar visita de hoje (D0)</strong> também é sua (fecha sozinha se o cliente confirmar). Depois da visita, o <strong>closer</strong> registra <strong>como foi</strong> (com {primeiro}, que não tem o app). Se foi realizada, o Connect pede a avaliação ao cliente.
          </Linha>
        </ol>
      </Etapa>

      <DialogFooter className="mt-2 gap-2 sm:gap-2">
        <Button variant="outline" onClick={() => { abrirVisita(visitaId); fechar(); }}>Abrir a visita</Button>
        <Button onClick={fechar}><Check /> Entendi</Button>
      </DialogFooter>
    </>
  );
}

function Etapa({ numero, titulo, selo, feito, children }: { numero: number; titulo: string; selo?: ReactNode; feito?: boolean; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-4">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold', feito ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground')}>{numero}</span>
        <h3 className="text-base font-bold">{titulo}</h3>
        {selo}
      </header>
      {children}
    </section>
  );
}

function Seta() {
  return <div className="flex justify-center py-1 text-muted-foreground" aria-hidden><ArrowDown className="h-5 w-5" /></div>;
}

const TONS = {
  ok: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  ruim: 'border-rose-300 bg-rose-50 text-rose-900',
  espera: 'border-amber-300 bg-amber-50 text-amber-900',
} as const;

function Selo({ tom, children }: { tom: keyof typeof TONS; children: ReactNode }) {
  return <span className={cn('rounded-full border px-2 py-0.5 text-xs font-semibold', TONS[tom])}>{children}</span>;
}

function Caminho({ tom, icone: Icone, titulo, ativo, children }: {
  tom: keyof typeof TONS; icone: typeof ThumbsUp; titulo: string; ativo?: boolean; children: ReactNode;
}) {
  return (
    <div className={cn('rounded-lg border-2 p-3', ativo ? TONS[tom] : 'border-border bg-background')}>
      <p className={cn('mb-2 flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm font-bold', TONS[tom])}>
        <Icone className="h-4 w-4" /> {titulo}
        {ativo && <CheckCircle2 className="ml-auto h-4 w-4" aria-label="É este" />}
      </p>
      <ol className="space-y-2">{children}</ol>
    </div>
  );
}

function Quem({ quem }: { quem: 'connect' | 'voce' }) {
  return quem === 'connect'
    ? <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sky-700" title="O Connect manda sozinho"><Bot className="h-3.5 w-3.5" /></span>
    : <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800" title="Você faz"><Hand className="h-3.5 w-3.5" /></span>;
}

function Passo({ quem, children }: { quem: 'connect' | 'voce'; children: ReactNode }) {
  return <li className="flex gap-2 text-sm leading-snug"><Quem quem={quem} /><div className="min-w-0">{children}</div></li>;
}

function Linha({ quem, icone: Icone, children }: { quem: 'connect' | 'voce'; icone: typeof User; children: ReactNode }) {
  return (
    <li className={cn('flex gap-2 rounded-lg border p-2.5 text-sm leading-snug', quem === 'connect' ? 'border-sky-200 bg-sky-50/60' : 'border-amber-200 bg-amber-50/60')}>
      <Quem quem={quem} /><Icone className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><div className="min-w-0">{children}</div>
    </li>
  );
}

function StatusEnvio({ envio, carregando }: { envio?: Envio; carregando: boolean }) {
  if (carregando) return <span className="text-xs text-muted-foreground">conferindo…</span>;
  if (!envio?.status) return <span className="text-xs text-muted-foreground">ainda não programada</span>;
  if (envio.status === 'enviada') {
    return <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Enviada{envio.enviada_em ? ` às ${hora(envio.enviada_em)}` : ''}</span>;
  }
  if (envio.status === 'agendada') {
    const futura = envio.enviar_em && new Date(envio.enviar_em).getTime() > Date.now() + 60_000;
    return <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700"><Send className="h-3.5 w-3.5" /> {futura ? `Programada para ${hora(envio.enviar_em!)}` : 'Saindo agora…'}</span>;
  }
  if (envio.status === 'cancelada') return <span className="text-xs text-muted-foreground">Cancelada</span>;
  return <span className="text-xs font-semibold text-rose-700">Não saiu: copie e mande você{envio.erro ? ` (${envio.erro.slice(0, 60)})` : ''}</span>;
}

function Mensagem({ para, nome, titulo, envio, carregando, quando, onCopiar }: {
  para: 'cliente' | 'corretor'; nome?: string; titulo: string; envio?: Envio; carregando: boolean; quando: string; onCopiar: () => void;
}) {
  const [ver, setVer] = useState(false);
  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3">
      <div className="mb-1 flex items-center gap-2">
        <span className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold uppercase', para === 'cliente' ? 'bg-violet-100 text-violet-800' : 'bg-teal-100 text-teal-800')}>
          {para === 'cliente' ? <UserRound className="h-3.5 w-3.5" /> : <User className="h-3.5 w-3.5" />}
          Para o {para}{nome ? ` · ${nome}` : ''}
        </span>
        <Quem quem="connect" />
      </div>
      <p className="text-sm font-semibold">{titulo}</p>
      <p className="text-xs text-muted-foreground">{quando}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <StatusEnvio envio={envio} carregando={carregando} />
        <button type="button" className="ml-auto inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline" onClick={() => setVer((x) => !x)}>
          {ver ? 'Esconder' : 'Ver a mensagem'} <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', ver && 'rotate-180')} />
        </button>
      </div>
      {ver && envio?.texto && (
        <div className="mt-2 space-y-2">
          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg rounded-tl-none bg-[#dcf8c6] p-2.5 font-sans text-xs text-neutral-900 shadow-sm">{envio.texto}</pre>
          <Button size="sm" variant="outline" className="h-7" onClick={onCopiar}><Copy /> Copiar</Button>
        </div>
      )}
    </div>
  );
}

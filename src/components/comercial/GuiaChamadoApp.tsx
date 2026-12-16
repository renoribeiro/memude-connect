import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  BellRing, CalendarCheck, Check, CheckCircle2, Clock, Copy, Flag, Loader2, PhoneCall, Smartphone, Star, ThumbsDown, ThumbsUp, UserRound, Video,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { registrarUsoMensagem, useVisita } from '@/hooks/comercial/dados';
import { useAbrirVisita } from '@/hooks/comercial/useAbrirVisita';
import { nomeCorretor } from '@/lib/comercial/nomes';
import { ROTULO_TAREFA } from '@/lib/comercial/constantes';
import { formatarDataHora, formatarDiaSemana, formatarHora } from '@/lib/comercial/datas';
import { Caminho, Etapa, Legenda, Linha, Mensagem, Passo, Selo, Seta, StatusEnvio, hora, type Envio } from './GuiaChamadoUi';

/**
 * Acompanhamento do chamado pelo app: o mesmo "passo a passo" do chamado manual, para a SDR que agendou
 * ver, em tempo real, o que o Connect já fez sozinho, o que vem a seguir e o que é com ela. Só exibe.
 */
const EVENTO = 'memude:guia-chamado-app';

export function abrirGuiaChamadoApp(visitaId: string) {
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: { visitaId } }));
}

type Chave = 'msg1' | 'msg2' | 'msg3' | 'msg3b' | 'msg3c' | 'remarcada_cliente' | 'd3_cliente' | 'd1_cliente' | 'd0_cliente' | 'm30_cliente' | 'realizada_cliente' | 'noshow_cliente';
interface GuiaApp {
  mensagens: Partial<Record<Chave, Envio & { texto: string }>>;
  grupo: { status: string; template: string | null; enviado_em: string | null; erro: string | null } | null;
  grupo_auto: boolean;
  lembretes_corretor: Partial<Record<'d5' | 'd1' | 'h3' | 'm30', string>>;
  corretor_tem_app: boolean;
  automatico: boolean;
  tentativas: number;
  reaviso_min: number;
  prazo_min: number;
  reagendada: boolean;
}

type Convite = {
  id: string; enviado_em: string; resposta: string | null; respondido_em: string | null; reavisos: number | null; automatico: boolean | null;
  canal: string | null; corretores?: { profiles?: { first_name?: string | null; last_name?: string | null } | null } | null;
};
type Tarefa = { id: string; tipo: string; status: string; vence_em: string; disponivel_em: string; observacao: string | null };

const RESULTADO_APP: Record<string, string> = {
  vai_comprar: 'Visitou e vai comprar', pensando: 'Gostou e está pensando', nao_gostou: 'Visitou e não gostou',
  quer_outros: 'Visitou e quer ver mais opções', desistiu: 'Desistiu e não visitou',
};

export function GuiaChamadoApp() {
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
  const abrirVisita = useAbrirVisita();
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setAgora(Date.now()), 20_000); return () => clearInterval(t); }, []);
  const guia = useQuery({
    queryKey: ['comercial', 'guia-app', visitaId],
    refetchInterval: 8_000,
    queryFn: async () => {
      const { data: r, error } = await supabase.rpc('visita_guia_app' as never, { p_visita_id: visitaId } as never);
      if (error) throw error;
      return r as unknown as GuiaApp;
    },
  });

  if (isLoading || !data) {
    return <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Montando o acompanhamento…</div>;
  }

  const { visita: v, convites: todos, tarefas: tarefasVisita } = data;
  const convites = [...(todos as unknown as Convite[])].sort((a, b) => a.enviado_em.localeCompare(b.enviado_em));
  const tarefas = tarefasVisita as unknown as Tarefa[];
  const lead = v.leads as { nome: string } | null;
  const emp = v.empreendimentos as { nome: string } | null;
  const g = guia.data;
  const m = g?.mensagens ?? {};
  const carregando = guia.isLoading;
  const pendente = convites.find((c) => !c.resposta) ?? null;
  const corretor = nomeCorretor((v.corretores ?? pendente?.corretores ?? convites[convites.length - 1]?.corretores) as never) || 'o corretor';
  const primeiro = corretor.split(' ')[0];
  const prazo = g?.prazo_min ?? 15;
  const automatico = g?.automatico || convites.some((c) => c.automatico);
  const aceitou = ['agendada', 'confirmada', 'realizada', 'no_show'].includes(v.status);
  const semCorretor = v.status === 'aguardando_corretor' && !pendente && convites.length > 0;
  // Mensagens que nunca foram programadas (visita antiga, criada fora do Connect, ou perto demais do horário)
  const velha = agora - new Date(v.created_at).getTime() > 3 * 60_000;
  const naoProgramada = velha ? 'não programada para esta visita' : 'ainda não programada';
  const naoSeAplica = velha ? 'não se aplica (perto demais da visita)' : 'ainda não programada';
  // Depois do aceite, o que não tem registro não saiu sozinho (ex.: visita aceita antes de o envio automático existir)
  const aposAceite = aceitou ? naoProgramada : 'sai quando ele aceitar';
  const grupoSem = aceitou ? 'não saiu sozinho: mande pela aba Mensagens da visita' : 'sai quando ele aceitar';

  const copiar = async (chave: Chave) => {
    const texto = m[chave]?.texto;
    if (!texto) return;
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Mensagem copiada');
      registrarUsoMensagem(visitaId, chave, 'cliente', 'copiar').catch(() => undefined);
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie.');
    }
  };

  const situacao = {
    aguardando_corretor: semCorretor ? <Selo tom="ruim">Sem corretor: escolha o próximo</Selo> : <Selo tom="espera">Esperando o corretor</Selo>,
    agendada: <Selo tom="ok">Corretor confirmado</Selo>,
    confirmada: <Selo tom="ok">Cliente confirmou</Selo>,
    realizada: <Selo tom="ok">Visita realizada</Selo>,
    no_show: <Selo tom="ruim">No-show</Selo>,
    cancelada: <Selo tom="ruim">Cancelada</Selo>,
  }[v.status as string] ?? null;

  const grupoEnvio: Envio | undefined = g?.grupo ? {
    status: g.grupo.status === 'enviado' ? 'enviada' : g.grupo.status === 'erro' ? 'erro' : g.grupo.status === 'cancelado' ? 'cancelada' : 'agendada',
    enviar_em: null, enviada_em: g.grupo.enviado_em, erro: g.grupo.erro,
  } : undefined;
  const confirmacoes = tarefas.filter((t) => t.tipo.startsWith('confirmacao_'));
  const lembretesCliente: { chave: Chave; rotulo: string }[] = [
    { chave: 'd3_cliente', rotulo: '3 dias antes (10h)' }, { chave: 'd1_cliente', rotulo: 'Véspera (10h)' },
    { chave: 'd0_cliente', rotulo: 'No dia' }, { chave: 'm30_cliente', rotulo: '30 min antes' },
  ];
  const lembretesCorretor: { chave: 'd5' | 'd1' | 'h3' | 'm30'; rotulo: string }[] = [
    { chave: 'd5', rotulo: '5 dias antes' }, { chave: 'd1', rotulo: 'Véspera' }, { chave: 'h3', rotulo: '3 h antes' }, { chave: 'm30', rotulo: '30 min antes' },
  ];

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex flex-wrap items-center gap-2 text-xl">
          <CalendarCheck className="h-5 w-5 text-primary" /> Chamado pelo app · acompanhamento {situacao}
        </DialogTitle>
        <DialogDescription className="text-sm">
          <strong className="text-foreground">{lead?.nome ?? 'Cliente'}</strong> · {emp?.nome ?? 'Empreendimento'} · {formatarDiaSemana(v.data_visita)} às {formatarHora(v.horario_visita)} · corretor <strong className="text-foreground">{corretor}</strong>
        </DialogDescription>
      </DialogHeader>

      <Legenda nota="As mensagens ao cliente saem pelo chip de Qualificação. O corretor recebe o chamado e os lembretes no app." />

      {/* PASSO 1 */}
      <Etapa numero={1} titulo="Agora, ao agendar" feito>
        <div className="grid gap-3 md:grid-cols-3">
          <Mensagem para="cliente" titulo="Confirmação da visita (MSG 1)" envio={m.msg1} carregando={carregando} semEnvio={naoProgramada}
            quando="Sai agora. Fora das 8h–20h30, sai às 8h do dia seguinte." onCopiar={() => copiar('msg1')} />
          <Mensagem para="cliente" titulo="Visita agendada (MSG 2)" envio={m.msg2} carregando={carregando} semEnvio={naoProgramada}
            quando="Sai logo depois da MSG 1." onCopiar={() => copiar('msg2')} />
          <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3">
            <span className="inline-flex items-center gap-1 rounded-md bg-teal-100 px-2 py-0.5 text-xs font-bold uppercase text-teal-800">
              <Smartphone className="h-3.5 w-3.5" /> No app do corretor
            </span>
            <p className="mt-1 text-sm font-semibold">Chamado com aviso no celular</p>
            <p className="text-xs text-muted-foreground">
              Sai na hora para {convites.length > 1 || !convites.length ? 'o corretor' : primeiro}. Sem resposta, o app reavisa a cada {g?.reaviso_min ?? 5} min (até 2 vezes).
            </p>
            <p className="mt-1.5 text-xs">
              {convites.length
                ? <span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Enviado às {hora(convites[0].enviado_em)}</span>
                : <span className="text-muted-foreground">Nenhum chamado ainda</span>}
            </p>
            {g && !g.corretor_tem_app && v.corretor_id && (
              <p className="mt-1.5 text-xs font-semibold text-rose-700">{primeiro} não tem acesso ao app: ligue ou troque de corretor.</p>
            )}
          </div>
        </div>
      </Etapa>

      <Seta />

      {/* PASSO 2 */}
      <Etapa numero={2} titulo={`Espere o aceite no app (até ${prazo} min por corretor)`}
        selo={aceitou ? <Selo tom="ok">{primeiro} aceitou</Selo> : semCorretor ? <Selo tom="ruim">Ninguém aceitou ainda</Selo>
          : v.status === 'aguardando_corretor' ? <Selo tom="espera">Aguardando aceite</Selo> : undefined}>
        {convites.length > 0 && (
          <ol className="mb-3 space-y-1.5">
            {convites.map((c, i) => <ConviteLinha key={c.id} c={c} ordem={i + 1} prazo={prazo} agora={agora} />)}
          </ol>
        )}
        <div className="grid gap-3 lg:grid-cols-3">
          <Caminho tom="ok" icone={ThumbsUp} titulo="Aceitou no app" ativo={aceitou}>
            <Passo quem="connect">A visita vira <strong>Agendada</strong> sozinha. Não precisa confirmar nada.</Passo>
            {g?.reagendada ? (
            <Passo quem="connect">
              Manda ao <strong>cliente</strong> “Sua visita foi remarcada”, com a nova data (e a passagem, se o corretor mudou).
              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">Remarcada: <StatusEnvio envio={m.remarcada_cliente} carregando={carregando} semEnvio={aposAceite} /></span>
            </Passo>
            ) : (
            <Passo quem="connect">
              Manda ao <strong>cliente</strong> quem é o corretor (MSG 3), a passagem para ele (MSG 3B) e a foto do corretor com a apresentação dele (MSG 3C).
              <span className="mt-1 flex flex-col gap-0.5">
                <span className="flex flex-wrap items-center gap-1.5 text-xs">MSG 3: <StatusEnvio envio={m.msg3} carregando={carregando} semEnvio={aposAceite} /></span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs">MSG 3B: <StatusEnvio envio={m.msg3b} carregando={carregando} semEnvio={aposAceite} /></span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs">MSG 3C (foto): <StatusEnvio envio={m.msg3c} carregando={carregando} semEnvio={aposAceite} /></span>
              </span>
            </Passo>
            )}
            <Passo quem="connect">A conversa com o cliente abre para o corretor, pelo número de <strong>Pós-visita</strong>.</Passo>
            {g?.grupo_auto !== false ? (
              <Passo quem="connect">
                Manda no <strong>grupo da equipe</strong> o “{g?.reagendada ? 'visita reagendada' : '+1 visita agendada'}” (MSG 4).
                <span className="mt-1 block"><StatusEnvio envio={grupoEnvio} carregando={carregando} semEnvio={grupoSem} copiavel={false} /></span>
              </Passo>
            ) : (
              <Passo quem="voce">Mande no <strong>grupo da equipe</strong> o “+1 visita agendada” (aba Mensagens da visita). O envio automático está desligado em Ajustes.</Passo>
            )}
          </Caminho>
          <Caminho tom="ruim" icone={ThumbsDown} titulo={`Recusou ou não aceitou em ${prazo} min`} ativo={semCorretor}>
            {automatico ? (
              <>
                <Passo quem="connect">Chama sozinho o próximo do rating (na hora, se ele recusar), até {g?.tentativas ?? 3} corretores no total.</Passo>
                <Passo quem="connect">Se ninguém aceitar, te avisa e cria a tarefa <strong>escolha o corretor manualmente</strong>.</Passo>
                <Passo quem="voce">Aí, abra a visita e, em <strong>Escolha o próximo corretor</strong>, clique em <strong>Convidar</strong>.</Passo>
              </>
            ) : (
              <>
                <Passo quem="connect">Se ele recusar no app, registra sozinho na visita. Sem resposta no prazo, a visita fica em vermelho.</Passo>
                <Passo quem="voce">Abra a visita e, em <strong>Escolha o próximo corretor</strong> (ou <strong>Escolher outro corretor</strong>), clique em <strong>Convidar</strong>.</Passo>
                <Passo quem="connect">Manda o chamado no app do novo corretor. O passo 2 recomeça.</Passo>
              </>
            )}
          </Caminho>
          <Caminho tom="espera" icone={Clock} titulo="Enquanto espera">
            <Passo quem="connect">Reavisa o corretor no app a cada {g?.reaviso_min ?? 5} min, até 2 vezes.</Passo>
            <Passo quem="voce">
              Ele respondeu por ligação ou WhatsApp? Abra a visita e clique em <strong>Registrar a resposta</strong>. O resto acontece como no aceite pelo app.
            </Passo>
            <Passo quem="voce">Precisa trocar antes do prazo? Em <strong>Trocar de corretor</strong>, convide outro.</Passo>
          </Caminho>
        </div>
      </Etapa>

      <Seta />

      {/* PASSO 3 */}
      <Etapa numero={3} titulo="Depois do aceite, até o dia da visita" feito={['realizada', 'no_show'].includes(v.status)}>
        <ol className="space-y-2">
          <Linha quem="connect" icone={UserRound}>
            Lembra o <strong>cliente</strong> sozinho, sempre com o endereço do encontro:
            <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
              {lembretesCliente.map((l) => (
                <li key={l.chave} className="flex flex-wrap items-center gap-1.5 rounded-md bg-card px-2 py-1 text-xs ring-1 ring-border">
                  <span className="font-medium">{l.rotulo}:</span>
                  <StatusEnvio envio={m[l.chave]} carregando={carregando} semEnvio={aceitou ? naoSeAplica : 'depois do aceite'} />
                </li>
              ))}
            </ul>
          </Linha>
          <Linha quem="connect" icone={BellRing}>
            Lembra o <strong>corretor</strong> no app:
            <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
              {lembretesCorretor.map((l) => {
                const enviado = g?.lembretes_corretor?.[l.chave];
                return (
                  <li key={l.chave} className="flex flex-wrap items-center gap-1.5 rounded-md bg-card px-2 py-1 text-xs ring-1 ring-border">
                    <span className="font-medium">{l.rotulo}:</span>
                    {enviado
                      ? <span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Avisado {formatarDataHora(enviado)}</span>
                      : <span className="text-muted-foreground">{aceitou ? 'na hora certa' : 'depois do aceite'}</span>}
                  </li>
                );
              })}
            </ul>
          </Linha>
          {v.online && (
            <Linha quem="connect" icone={Video}>
              Visita online na <strong>Sala MeMude</strong>: o cliente e o corretor recebem cada um o seu link. A sala abre 15 min antes; se o cliente não entrar, você e o closer são avisados.
            </Linha>
          )}
          <Linha quem="voce" icone={PhoneCall}>
            Confirmações com o cliente aparecem em <strong>Hoje</strong>. Se ele responder confirmando (“sim”, “confirmo”, “estarei lá”), fecham sozinhas.
            {confirmacoes.length > 0 && (
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {confirmacoes.map((t) => {
                  const vencida = t.status === 'pendente' && new Date(t.vence_em).getTime() < agora;
                  return (
                    <li key={t.id} className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                      t.status === 'concluida' ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
                        : t.status === 'cancelada' ? 'bg-muted text-muted-foreground ring-border'
                          : vencida ? 'bg-rose-50 text-rose-700 ring-rose-600/20' : 'bg-amber-50 text-amber-800 ring-amber-600/20')}>
                      {t.status === 'concluida' ? <Check className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                      {ROTULO_TAREFA[t.tipo] ?? t.tipo}
                      {t.status === 'pendente' && ` · até ${formatarDataHora(t.vence_em)}`}
                      {t.status === 'cancelada' && ' · cancelada'}
                    </li>
                  );
                })}
              </ul>
            )}
          </Linha>
        </ol>
      </Etapa>

      <Seta />

      {/* PASSO 4 */}
      <Etapa numero={4} titulo="Depois da visita" feito={!!v.resultado_cliente}>
        <ol className="space-y-2">
          <Linha quem="connect" icone={Flag}>
            O app pede ao <strong>corretor</strong> para contar <strong>como foi</strong> (6 opções).
            <span className="mt-1 block text-xs">
              {v.resultado_cliente
                ? <span className="inline-flex items-center gap-1 font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> {RESULTADO_APP[v.resultado_cliente] ?? 'Respondido'}</span>
                : <span className="text-muted-foreground">{v.status === 'realizada' || v.status === 'no_show' ? `${primeiro} ainda não contou` : 'depois do horário da visita'}</span>}
            </span>
          </Linha>
          <Linha quem="connect" icone={Star}>
            Se foi realizada, pede ao <strong>cliente</strong> a nota do atendimento.
            <span className="mt-1 flex flex-wrap items-center gap-2">
              <StatusEnvio envio={m.realizada_cliente} carregando={carregando} semEnvio="sai depois da visita, se ela foi realizada" />
              {m.realizada_cliente?.status === 'erro' && <Button size="sm" variant="outline" className="h-7" onClick={() => copiar('realizada_cliente')}><Copy /> Copiar</Button>}
            </span>
          </Linha>
          <Linha quem="voce" icone={UserRound}>
            <strong>Não gostou</strong>, <strong>desistiu</strong> ou <strong>no-show</strong>: a conversa volta para você, com o aviso no Connect. <strong>Gostou</strong> ou <strong>quer mais opções</strong>: segue com o corretor, e o closer cuida do fechamento.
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

function ConviteLinha({ c, ordem, prazo, agora }: { c: Convite; ordem: number; prazo: number; agora: number }) {
  const nome = nomeCorretor(c.corretores as never) || 'Corretor';
  const restam = Math.ceil((new Date(c.enviado_em).getTime() + prazo * 60_000 - agora) / 60_000);
  const estado = c.resposta === 'aceitou'
    ? { tom: 'text-emerald-700', texto: `Aceitou${c.respondido_em ? ` às ${hora(c.respondido_em)}` : ''}` }
    : c.resposta === 'recusou'
      ? { tom: 'text-rose-700', texto: `Recusou${c.respondido_em ? ` às ${hora(c.respondido_em)}` : ''}` }
      : c.resposta === 'sem_resposta'
        ? { tom: 'text-rose-700', texto: `Não respondeu em ${prazo} min` }
        : c.resposta
          ? { tom: 'text-muted-foreground', texto: 'Chamado encerrado' }
          : { tom: 'text-amber-800', texto: restam > 0 ? `Aguardando · faltam ${restam} min` : 'Prazo esgotado' };
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md border bg-background px-2.5 py-1.5 text-sm">
      <span className="font-semibold">{ordem}º {nome}</span>
      <span className="text-xs text-muted-foreground">
        chamado às {hora(c.enviado_em)}{c.canal === 'whatsapp' ? ' pelo WhatsApp' : ' no app'}{c.automatico ? ' · automático' : ''}
        {!c.resposta && c.reavisos ? ` · reavisado ${c.reavisos}×` : ''}
      </span>
      <span className={cn('ml-auto text-xs font-semibold', estado.tom)}>{estado.texto}</span>
    </li>
  );
}

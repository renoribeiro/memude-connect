import { useEffect, useState } from 'react';
import {
  AlarmClock, ArrowRight, CalendarClock, Check, CheckCircle2, Flag, Loader2, PhoneOff, RefreshCw, ThumbsDown, ThumbsUp,
  ListChecks, MessageCircle, Smartphone, UserRoundCheck, UserRoundX, XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useAcaoVisita, useConfigComercial } from '@/hooks/comercial/dados';
import { ATIVIDADES_SUGERIDAS, MOTIVOS_CANCELAMENTO, ROTULO_TAREFA } from '@/lib/comercial/constantes';
import { formatarData, formatarDataHora, hojeISO, inicioVisita, relativo } from '@/lib/comercial/datas';
import { SeletorCorretor, type CorretorEscolhido } from './SeletorCorretor';
import { ComoFoiVisitaEquipe } from './ComoFoiVisitaEquipe';
import { abrirGuiaChamadoManual } from './GuiaChamadoManual';
import { abrirGuiaChamadoApp } from './GuiaChamadoApp';

export type Visita = {
  id: string; status: string; data_visita: string; horario_visita: string; empreendimento_id: string | null;
  corretor_id: string | null; avaliacao_lead: number | null; comentarios_lead: string | null; feedback_corretor: string | null;
  proximo_passo: string | null; data_venda: string | null; tentativas_remarcar: number; ultima_tentativa_remarcar: string | null;
  no_show_em: string | null; escalada_em: string | null; motivo_cancelamento: string | null; updated_at: string | null;
  resultado_cliente?: string | null; criado_por?: string | null;
};

const RESULTADO_CORRETOR: Record<string, { rotulo: string; texto: string }> = {
  vai_comprar: { rotulo: 'Visitou e vai comprar', texto: 'Continua com o corretor; o closer foi avisado.' },
  pensando: { rotulo: 'Gostou e está pensando', texto: 'Continua com o corretor.' },
  nao_gostou: { rotulo: 'Visitou e não gostou', texto: 'A conversa voltou para a SDR.' },
  quer_outros: { rotulo: 'Visitou e quer ver mais opções', texto: 'Continua com o corretor, que mostra outras opções.' },
  desistiu: { rotulo: 'Desistiu e não visitou', texto: 'Visita cancelada; a conversa voltou para a SDR.' },
};
type Convite = { id: string; corretor_id: string; enviado_em: string; resposta: string | null; automatico?: boolean; canal?: string; corretores?: { profiles?: { first_name?: string | null; last_name?: string | null } | null } | null };
type Tarefa = {
  id: string; tipo: string; status: string; vence_em: string; disponivel_em: string; concluida_em: string | null;
  observacao: string | null; titulo?: string | null; dono_id?: string | null;
};


const nome = (c?: Convite | null) => [c?.corretores?.profiles?.first_name, c?.corretores?.profiles?.last_name].filter(Boolean).join(' ') || 'corretor';

function Cartao({ tom = 'neutro', icone: Icone, titulo, children }: {
  tom?: 'neutro' | 'alerta' | 'sucesso' | 'perigo'; icone: typeof Check; titulo: string; children?: React.ReactNode;
}) {
  const tons = {
    neutro: 'border-border bg-card',
    alerta: 'border-amber-300 bg-amber-50/70',
    sucesso: 'border-emerald-200 bg-emerald-50/60',
    perigo: 'border-rose-300 bg-rose-50/70',
  };
  return (
    <section className={cn('rounded-xl border p-4', tons[tom])}>
      <h3 className="flex items-center gap-2 text-sm font-semibold"><Icone className="h-4 w-4" />{titulo}</h3>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

export function AcoesVisita({ visita, convites, tarefas, onMensagens, manual = false, corretorNome }: {
  visita: Visita; convites: Convite[]; tarefas: Tarefa[]; onMensagens: () => void;
  /** Chamado manual (WhatsApp): o corretor não tem o app e a equipe registra como foi a visita. */
  manual?: boolean; corretorNome?: string | null;
}) {
  const acao = useAcaoVisita();
  const { data: cfg } = useConfigComercial();
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setAgora(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const executar = (rpc: string, args: Record<string, unknown>, sucesso: string, abrirMensagens = false) =>
    acao.mutate({ rpc, args: { p_visita_id: visita.id, ...args }, sucesso }, { onSuccess: () => abrirMensagens && onMensagens() });

  const inicio = inicioVisita(visita.data_visita, visita.horario_visita);
  const pendente = convites.find((c) => !c.resposta) ?? null;
  const ocupado = acao.isPending;
  const [respostaPorFora, setRespostaPorFora] = useState(false);
  const [comoFoi, setComoFoi] = useState(false);

  if (visita.status === 'aguardando_corretor') {
    if (pendente) {
      const minutos = Math.floor((agora - new Date(pendente.enviado_em).getTime()) / 60000);
      const atrasado = minutos >= (cfg?.prazo_aceite_min ?? 15);
      const peloApp = pendente.canal !== 'whatsapp';
      const botoes = (
        <div className="grid grid-cols-2 gap-2">
          <Button disabled={ocupado} onClick={() => executar('visita_resposta_corretor', { p_aceitou: true }, 'Corretor confirmado · visita agendada', true)}>
            <ThumbsUp /> SIM, aceitou
          </Button>
          <Button variant="outline" disabled={ocupado} className="border-rose-300 text-rose-700 hover:bg-rose-50"
            onClick={() => executar('visita_resposta_corretor', { p_aceitou: false }, 'Recusa registrada · escolha o próximo corretor')}>
            <ThumbsDown /> NÃO, recusou
          </Button>
        </div>
      );
      if (peloApp) {
        return (
          <Cartao tom={atrasado ? 'perigo' : 'alerta'} icone={Smartphone} titulo="Chamado enviado no app">
            <p className="text-sm">
              <strong>{nome(pendente)}</strong> recebeu o chamado no app {relativo(pendente.enviado_em, new Date(agora))}.
              <span className="mt-1 block text-muted-foreground">Quando ele aceitar, a visita passa para <strong>Agendada</strong> sozinha. Não precisa confirmar aqui.</span>
              {pendente.automatico ? (
                <span className="mt-1 block text-muted-foreground">
                  Chamado automático · {convites.length}º de até {cfg?.chamado_tentativas ?? 3} corretores.
                  {atrasado ? ' Passando para o próximo…' : ` Se não aceitar em ${Math.max(1, (cfg?.prazo_aceite_min ?? 15) - minutos)} min, o sistema chama o próximo.`}
                </span>
              ) : atrasado && <span className="mt-1 block font-semibold text-rose-700">Sem resposta há {minutos} min: troque de corretor.</span>}
            </p>
            <Button variant="outline" size="sm" className="w-fit" onClick={() => abrirGuiaChamadoApp(visita.id)}><ListChecks /> Acompanhar o chamado</Button>
            {respostaPorFora ? botoes : (
              <button type="button" onClick={() => setRespostaPorFora(true)} className="text-xs font-medium text-muted-foreground underline-offset-2 hover:underline">
                Ele respondeu por telefone ou WhatsApp? Registrar a resposta
              </button>
            )}
            <TrocarCorretor visita={visita} titulo={atrasado ? 'Escolher outro corretor' : 'Trocar de corretor'} />
          </Cartao>
        );
      }
      return (
        <Cartao tom={atrasado ? 'perigo' : 'alerta'} icone={AlarmClock} titulo="Corretor aceitou?">
          <p className="text-sm">
            O Connect mandou o chamado (SIM/NÃO) para <strong>{nome(pendente)}</strong> pelo WhatsApp {relativo(pendente.enviado_em, new Date(agora))}.
            <span className="mt-1 block text-muted-foreground">Quando ele responder SIM ou NÃO, a resposta entra sozinha. Se ele responder por ligação ou por outro número, registre aqui.</span>
            {atrasado && <span className="mt-1 block font-semibold text-rose-700">Sem resposta há {minutos} min: troque de corretor.</span>}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={onMensagens}><MessageCircle /> Ver mensagem para o corretor</Button>
            <Button variant="outline" size="sm" onClick={() => abrirGuiaChamadoManual(visita.id)}><ListChecks /> Ver o passo a passo</Button>
          </div>
          {botoes}
          <TrocarCorretor visita={visita} titulo={atrasado ? 'Escolher outro corretor' : 'Trocar de corretor'} />
        </Cartao>
      );
    }
    return (
      <Cartao tom="alerta" icone={UserRoundX} titulo="Escolha o próximo corretor">
        <p className="text-sm text-muted-foreground">Os próximos do rating, sem os que já foram convidados.</p>
        <EscolherEConvidar visita={visita} />
      </Cartao>
    );
  }

  if (visita.status === 'agendada' || visita.status === 'confirmada') {
    const confirmacoes = tarefas.filter((t) => t.tipo.startsWith('confirmacao_'));
    const podeResultado = agora >= inicio.getTime() - 30 * 60000;
    return (
      <div className="space-y-3">
        <Cartao icone={UserRoundCheck} titulo="Confirmações com o cliente">
          {!confirmacoes.length && <p className="text-sm text-muted-foreground">Sem confirmações para esta visita.</p>}
          {confirmacoes.length > 0 && <p className="text-xs text-muted-foreground">Os lembretes ao cliente saem sozinhos. Se ele responder confirmando (“sim”, “confirmo”, “estarei lá”), marca sozinho.</p>}
          <ul className="space-y-2">
            {confirmacoes.map((t) => {
              const etapa = t.tipo.replace('confirmacao_', '');
              const liberada = new Date(t.disponivel_em).getTime() <= agora;
              const vencida = t.status === 'pendente' && new Date(t.vence_em).getTime() < agora;
              return (
                <li key={t.id} className={cn('flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2', vencida && 'border-rose-300 bg-rose-50')}>
                  <span className="text-sm font-medium">{ROTULO_TAREFA[t.tipo]}</span>
                  <span className={cn('text-xs', vencida ? 'font-semibold text-rose-700' : 'text-muted-foreground')}>
                    {t.status === 'pendente' ? (liberada ? `até ${formatarDataHora(t.vence_em)}` : `a partir de ${formatarData(t.disponivel_em.slice(0, 10))}`) : t.observacao ?? 'Concluída'}
                  </span>
                  <span className="ml-auto flex gap-1.5">
                    {t.status === 'pendente' ? (
                      <>
                        <Button size="sm" disabled={ocupado || !liberada}
                          onClick={() => executar('visita_confirmar', { p_etapa: etapa, p_confirmou: true }, `Cliente confirmou (${etapa.toUpperCase()})`)}>
                          <Check /> Confirmou
                        </Button>
                        <Button size="sm" variant="outline" disabled={ocupado || !liberada}
                          onClick={() => executar('visita_confirmar', { p_etapa: etapa, p_confirmou: false }, 'Registrado: cliente não confirmou')}>
                          Sem resposta
                        </Button>
                      </>
                    ) : <CheckCircle2 className="h-4 w-4 text-primary" aria-label="Concluída" />}
                  </span>
                </li>
              );
            })}
          </ul>
        </Cartao>
        <Cartao icone={Flag} titulo={manual ? 'Como foi a visita?' : 'A visita aconteceu?'}>
          {manual ? (podeResultado ? (
            <>
              <p className="text-sm text-muted-foreground">
                Chamado manual: {corretorNome?.split(' ')[0] || 'o corretor'} não tem o app. Pergunte como foi e registre aqui, com as mesmas opções do app.
              </p>
              <Button className="w-full" disabled={ocupado} onClick={() => setComoFoi(true)}><Flag /> Registrar como foi a visita</Button>
              <ComoFoiVisitaEquipe visitaId={visita.id} corretor={corretorNome} aberto={comoFoi} onOpenChange={setComoFoi} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Disponível a partir de {formatarDataHora(new Date(inicio.getTime() - 30 * 60000).toISOString())}.</p>
          )) : podeResultado ? (
            <div className="grid grid-cols-2 gap-2">
              <Button disabled={ocupado} onClick={() => executar('visita_registrar_resultado', { p_resultado: 'realizada' }, 'Visita realizada · mensagens liberadas', true)}>
                <CheckCircle2 /> Realizada
              </Button>
              <Button variant="outline" disabled={ocupado} className="border-rose-300 text-rose-700 hover:bg-rose-50"
                onClick={() => executar('visita_registrar_resultado', { p_resultado: 'no_show' }, 'No-show registrado · remarque em até 24h', true)}>
                <PhoneOff /> No-show
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Disponível a partir de {formatarDataHora(new Date(inicio.getTime() - 30 * 60000).toISOString())}.</p>
          )}
        </Cartao>
      </div>
    );
  }

  if (visita.status === 'realizada') return <RetornoPosVisita visita={visita} tarefas={tarefas} manual={manual} corretorNome={corretorNome} />;

  if (visita.status === 'no_show') {
    const pode = !visita.escalada_em && (
      visita.tentativas_remarcar >= (cfg?.escalar_tentativas ?? 2)
      || agora >= new Date(visita.no_show_em ?? visita.updated_at ?? agora).getTime() + (cfg?.escalar_horas ?? 72) * 3600000);
    // No-show volta para a SDR que agendou; escalar só faz sentido se a tarefa ficou com outra pessoa (ex.: closer)
    const remarcar = tarefas.find((t) => t.tipo === 'remarcar_no_show' && t.status === 'pendente');
    const comSdr = !!remarcar && !!visita.criado_por && remarcar.dono_id === visita.criado_por;
    return <NoShow visita={visita} podeEscalar={pode} comSdr={comSdr} />;
  }

  if (visita.status === 'cancelada') {
    return <Cartao tom="neutro" icone={XCircle} titulo="Visita cancelada"><p className="text-sm">Motivo: {visita.motivo_cancelamento ?? '—'}</p></Cartao>;
  }
  return null;
}

function TrocarCorretor({ visita, titulo }: { visita: Visita; titulo: string }) {
  const [aberto, setAberto] = useState(false);
  if (!aberto) return <Button variant="ghost" size="sm" className="w-full" onClick={() => setAberto(true)}><RefreshCw /> {titulo}</Button>;
  return <EscolherEConvidar visita={visita} onFeito={() => setAberto(false)} />;
}

function EscolherEConvidar({ visita, onFeito }: { visita: Visita; onFeito?: () => void }) {
  const acao = useAcaoVisita();
  const [escolhido, setEscolhido] = useState<CorretorEscolhido | null>(null);
  return (
    <div className="space-y-2">
      <SeletorCorretor empreendimentoId={visita.empreendimento_id} data={visita.data_visita} hora={visita.horario_visita.slice(0, 5)}
        visitaId={visita.id} valor={escolhido?.id ?? null} onChange={setEscolhido} />
      <Button className="w-full" disabled={!escolhido || acao.isPending}
        onClick={() => acao.mutate({
          rpc: 'visita_convidar_corretor',
          args: { p_visita_id: visita.id, p_corretor_id: escolhido!.id, p_score: escolhido!.score, p_motivo: escolhido!.motivo },
          sucesso: `Chamado enviado para ${escolhido!.nome}`,
        }, { onSuccess: onFeito })}>
        {acao.isPending ? <Loader2 className="animate-spin" /> : <ArrowRight />} Convidar {escolhido?.nome.split(' ')[0] ?? 'corretor'}
      </Button>
    </div>
  );
}

function RetornoPosVisita({ visita, tarefas, manual, corretorNome }: { visita: Visita; tarefas: Tarefa[]; manual?: boolean; corretorNome?: string | null }) {
  const acao = useAcaoVisita();
  const [comoFoi, setComoFoi] = useState(false);
  // O que o corretor contou no app é a versão que vale; a equipe só escreve o retorno se ele não usou o app
  const contouNoApp = !!visita.resultado_cliente;
  const [feedback, setFeedback] = useState(visita.feedback_corretor ?? '');
  const [atividade, setAtividade] = useState('');
  const [dataPasso, setDataPasso] = useState('');
  const [horaPasso, setHoraPasso] = useState('');
  const pendRetorno = tarefas.find((t) => t.tipo === 'retorno' && t.status === 'pendente');
  const atividades = tarefas.filter((t) => t.tipo === 'atividade' && t.status !== 'cancelada')
    .sort((a, b) => b.disponivel_em.localeCompare(a.disponivel_em));
  const temAtividade = atividades.length > 0;

  // Feedback da visita: obrigatório. Atividade (com data e horário, vai para a Agenda): opcional.
  const preencheuPasso = !!(atividade.trim() || dataPasso || horaPasso);
  const quando = dataPasso && horaPasso ? new Date(`${dataPasso}T${horaPasso}:00-03:00`) : null;
  const passoValido = !!(atividade.trim().length >= 3 && quando && quando.getTime() > Date.now() - 5 * 60000);
  const feedbackOk = contouNoApp || feedback.trim().length >= 3;
  const mudouRetorno = !contouNoApp && feedback !== (visita.feedback_corretor ?? '');
  const podeSalvar = feedbackOk && (!preencheuPasso || passoValido) && (mudouRetorno || passoValido) && !acao.isPending;
  const avisoPasso = preencheuPasso && !passoValido
    ? (!atividade.trim() ? 'Descreva a atividade.' : !dataPasso || !horaPasso ? 'Escolha a data e o horário da atividade.' : 'Escolha uma data e horário no futuro.')
    : null;
  const aviso = !feedbackOk ? 'Escreva o feedback da visita (obrigatório).' : avisoPasso;

  return (
    <Cartao tom={pendRetorno ? 'alerta' : 'sucesso'} icone={CheckCircle2} titulo="Retorno pós-visita">
      {contouNoApp ? (
        <div className="rounded-lg border border-primary/25 bg-primary/[0.04] px-3 py-2.5 text-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{manual ? 'Retorno do corretor (registrado pela equipe)' : 'Retorno do corretor (pelo app)'}</p>
          <p className="mt-0.5 font-semibold">{RESULTADO_CORRETOR[visita.resultado_cliente!]?.rotulo ?? 'Visita realizada'}</p>
          {visita.feedback_corretor && <p className="mt-1 whitespace-pre-wrap">{visita.feedback_corretor}</p>}
          <p className="mt-1 text-xs text-muted-foreground">{RESULTADO_CORRETOR[visita.resultado_cliente!]?.texto}</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 text-xs">
            <Pendencia ok={!pendRetorno} rotulo="Feedback da visita" prazo={pendRetorno?.vence_em} />
          </div>
          {manual ? (
            <>
              <p className="text-xs text-muted-foreground">Chamado manual: pergunte ao corretor como foi e registre com as mesmas opções do app.</p>
              <Button variant="outline" className="w-full" onClick={() => setComoFoi(true)}><Flag /> Registrar como foi a visita</Button>
              <ComoFoiVisitaEquipe visitaId={visita.id} corretor={corretorNome} jaRealizada aberto={comoFoi} onOpenChange={setComoFoi} />
            </>
          ) : (
            <p className="text-xs text-muted-foreground">O corretor ainda não contou pelo app (o app dele pede o retorno). Se ele contou por WhatsApp ou ligação, anote abaixo.</p>
          )}
          <div className="grid gap-1.5"><Label htmlFor="rv-fb">Feedback da visita <span className="text-xs font-normal text-rose-600">(obrigatório)</span></Label>
            <Textarea id="rv-fb" rows={3} maxLength={4000} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Como foi a visita: interesse, objeções, condições" /></div>
        </>
      )}
      <fieldset className="space-y-2.5 rounded-lg border border-primary/25 bg-primary/[0.03] p-3">
        <legend className="flex items-center gap-1.5 px-1 text-sm font-semibold">
          <CalendarClock className="h-4 w-4 text-primary" /> Atividade <span className="text-xs font-normal text-muted-foreground">(opcional)</span>
        </legend>
        {temAtividade && (
          <ul className="space-y-1.5">
            {atividades.map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-md bg-card px-2.5 py-1.5 text-sm ring-1 ring-border">
                {t.status === 'concluida' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : <AlarmClock className="h-4 w-4 shrink-0 text-primary" />}
                <span className={cn('min-w-0 flex-1 truncate font-medium', t.status === 'concluida' && 'text-muted-foreground line-through')}>{t.titulo ?? 'Atividade'}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatarDataHora(t.disponivel_em)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          {temAtividade ? 'Para agendar outra atividade, preencha abaixo.' : 'Se quiser, agende uma atividade (ligar, enviar simulação…). Ela entra na Agenda e na tela Hoje.'}
        </p>
        <div className="flex flex-wrap gap-1.5">
          {ATIVIDADES_SUGERIDAS.map((a) => (
            <button key={a} type="button" onClick={() => setAtividade(a)}
              className={cn('rounded-full border px-2.5 py-1 text-xs', atividade === a ? 'border-primary bg-primary/10 font-medium text-primary' : 'bg-card hover:bg-muted')}>{a}</button>
          ))}
        </div>
        <div className="grid gap-1.5"><Label htmlFor="rv-px">Atividade</Label>
          <Input id="rv-px" maxLength={200} value={atividade} onChange={(e) => setAtividade(e.target.value)} placeholder="Ex.: Ligar para o cliente" /></div>
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-1.5"><Label htmlFor="rv-pd">Data</Label>
            <Input id="rv-pd" type="date" min={hojeISO()} value={dataPasso} onChange={(e) => setDataPasso(e.target.value)} /></div>
          <div className="grid gap-1.5"><Label htmlFor="rv-ph">Horário</Label>
            <Input id="rv-ph" type="time" step={900} value={horaPasso} onChange={(e) => setHoraPasso(e.target.value)} /></div>
        </div>
        {avisoPasso && <p className="text-xs font-medium text-rose-600">{avisoPasso}</p>}
      </fieldset>

      <Button disabled={!podeSalvar} title={aviso ?? undefined} onClick={() => acao.mutate({
        rpc: 'visita_registrar_retorno',
        args: {
          p_visita_id: visita.id,
          p_dados: {
            ...(contouNoApp ? {} : { feedback_corretor: feedback }),
            ...(passoValido && quando ? { proximo_passo: atividade.trim(), proximo_passo_em: quando.toISOString() } : {}),
          },
        },
        sucesso: passoValido ? 'Feedback salvo · atividade na agenda' : 'Feedback salvo',
      }, { onSuccess: () => { setAtividade(''); setDataPasso(''); setHoraPasso(''); } })}>
        {acao.isPending && <Loader2 className="animate-spin" />} Salvar retorno
      </Button>
      {!feedbackOk && <p className="-mt-1 text-center text-xs text-muted-foreground">Escreva o feedback da visita para salvar.</p>}
    </Cartao>
  );
}

function Pendencia({ ok, rotulo, prazo }: { ok: boolean; rotulo: string; prazo?: string }) {
  const vencida = !ok && prazo && new Date(prazo).getTime() < Date.now();
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ring-1 ring-inset',
      ok ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20' : vencida ? 'bg-rose-50 text-rose-700 ring-rose-600/20' : 'bg-amber-50 text-amber-800 ring-amber-600/20')}>
      {ok ? <Check className="h-3 w-3" /> : <AlarmClock className="h-3 w-3" />}
      {rotulo}{!ok && prazo ? ` · até ${formatarDataHora(prazo)}` : ''}
    </span>
  );
}

function NoShow({ visita, podeEscalar, comSdr }: { visita: Visita; podeEscalar: boolean; comSdr: boolean }) {
  const acao = useAcaoVisita();
  const [obs, setObs] = useState('');
  return (
    <Cartao tom="perigo" icone={PhoneOff} titulo="No-show: remarcar com o cliente e o corretor">
      <p className="text-sm">
        {visita.tentativas_remarcar} {visita.tentativas_remarcar === 1 ? 'tentativa' : 'tentativas'} de remarcar
        {visita.ultima_tentativa_remarcar && ` · última ${relativo(visita.ultima_tentativa_remarcar)}`}
      </p>
      {visita.escalada_em ? (
        <p className="rounded-md bg-card/70 px-3 py-2 text-sm font-medium text-rose-800">Escalada para a SDR que agendou {relativo(visita.escalada_em)}.</p>
      ) : (
        <>
          <div className="flex gap-2">
            <Input value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Como foi a tentativa? (opcional)" maxLength={1000} />
            <Button variant="outline" disabled={acao.isPending} onClick={() => acao.mutate({
              rpc: 'visita_tentativa_remarcar', args: { p_visita_id: visita.id, p_observacao: obs || null }, sucesso: 'Tentativa registrada',
            }, { onSuccess: () => setObs('') })}>Registrar tentativa</Button>
          </div>
          {comSdr ? (
            <p className="text-xs text-muted-foreground">Está com a SDR que agendou: ela remarca com o cliente e o corretor.</p>
          ) : (<>
          <Button variant="destructive" className="w-full" disabled={!podeEscalar || acao.isPending}
            title={podeEscalar ? undefined : 'Liberado após 2 tentativas ou 72h do no-show'}
            onClick={() => acao.mutate({ rpc: 'visita_escalar', args: { p_visita_id: visita.id, p_observacao: obs || null }, sucesso: 'Escalada para a SDR que agendou' })}>
            <Flag /> Escalar para a SDR que agendou
          </Button>
          {!podeEscalar && <p className="text-center text-xs text-muted-foreground">Liberado após 2 tentativas ou 72h do no-show.</p>}
          </>)}
        </>
      )}
    </Cartao>
  );
}

// ===== Reagendar =====
/** Status em que a visita pode ser reagendada (o mesmo que o banco aceita). */
export const PODE_REAGENDAR = ['aguardando_corretor', 'agendada', 'confirmada', 'no_show', 'cancelada'];

export function ReagendarDialog({ aberto, onOpenChange, visita, onReagendada, dataInicial, horaInicial, corretorNome }: {
  aberto: boolean; onOpenChange: (v: boolean) => void; visita: Visita; onReagendada?: (novaId: string) => void;
  dataInicial?: string; horaInicial?: string; corretorNome?: string | null;
}) {
  const acao = useAcaoVisita();
  const [data, setData] = useState(dataInicial ?? '');
  const [hora, setHora] = useState(horaInicial ?? visita.horario_visita.slice(0, 5));
  const [manter, setManter] = useState(!!visita.corretor_id);
  const [outro, setOutro] = useState<CorretorEscolhido | null>(null);
  const [combinado, setCombinado] = useState(false);
  const [motivo, setMotivo] = useState('');
  useEffect(() => {
    if (aberto) {
      setData(dataInicial ?? ''); setHora(horaInicial ?? visita.horario_visita.slice(0, 5)); setManter(!!visita.corretor_id);
      setOutro(null); setCombinado(false); setMotivo('');
    }
  }, [aberto]); // eslint-disable-line react-hooks/exhaustive-deps
  const futuro = data && hora && inicioVisita(data, hora).getTime() > Date.now();
  const pronto = futuro && (manter || outro);
  const primeiro = corretorNome?.split(' ')[0] || 'o corretor';
  // "Já combinei" só para o mesmo corretor de uma visita que ele já tinha aceitado
  const podeCombinar = manter && !!visita.corretor_id && ['agendada', 'confirmada', 'no_show'].includes(visita.status);
  const jaCombinado = podeCombinar && combinado;

  return (
    <Dialog open={aberto} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CalendarClock className="h-5 w-5 text-primary" /> Reagendar visita</DialogTitle>
          <DialogDescription>Escolha a nova data. Os lembretes do dia antigo param e o cliente recebe a nova data sozinho.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label htmlFor="rg-data">Nova data</Label>
              <Input id="rg-data" type="date" min={hojeISO()} value={data} onChange={(e) => setData(e.target.value)} /></div>
            <div className="grid gap-1.5"><Label htmlFor="rg-hora">Horário</Label>
              <Input id="rg-hora" type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} /></div>
          </div>
          {data && hora && !futuro && <p className="-mt-2 text-xs text-destructive">Escolha um horário no futuro.</p>}
          {visita.corretor_id && (
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Corretor da nova visita">
              {[{ v: true, t: `Manter ${primeiro}` }, { v: false, t: 'Outro corretor' }].map((o) => (
                <button key={String(o.v)} type="button" role="radio" aria-checked={manter === o.v} onClick={() => setManter(o.v)}
                  className={cn('rounded-xl border px-3 py-2 text-sm font-medium transition-colors', manter === o.v ? 'border-primary bg-accent' : 'hover:bg-muted')}>
                  {o.t}
                </button>
              ))}
            </div>
          )}
          {!manter && (
            <SeletorCorretor empreendimentoId={visita.empreendimento_id} data={data || null} hora={hora || null}
              visitaId={visita.id} valor={outro?.id ?? null} onChange={setOutro} />
          )}
          {podeCombinar && (
            <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors', combinado ? 'border-primary bg-accent' : 'hover:bg-muted')}>
              <Checkbox checked={combinado} onCheckedChange={(v) => setCombinado(!!v)} className="mt-0.5" />
              <span className="text-sm">
                <span className="block font-semibold">Já combinei a nova data com {primeiro}</span>
                <span className="block text-xs text-muted-foreground">A visita fica Agendada na hora, sem novo chamado. {primeiro} recebe o aviso da nova data.</span>
              </span>
            </label>
          )}
          <div className="grid gap-1.5"><Label htmlFor="rg-motivo">Motivo <span className="font-normal text-muted-foreground">(opcional)</span></Label>
            <Input id="rg-motivo" maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: o carro da cliente só sai na quinta" /></div>
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            {jaCombinado
              ? 'O cliente recebe agora "Sua visita foi remarcada", com a nova data, e o grupo da equipe é avisado.'
              : `${manter ? primeiro.charAt(0).toUpperCase() + primeiro.slice(1) : 'O corretor escolhido'} recebe o chamado de novo. Quando aceitar, o cliente recebe "Sua visita foi remarcada" e o grupo da equipe é avisado.`}
          </p>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Voltar</Button>
          <Button disabled={!pronto || acao.isPending} onClick={() => acao.mutate({
            rpc: 'visita_reagendar',
            args: {
              p_visita_id: visita.id, p_data: data, p_hora: hora, p_corretor_id: manter ? visita.corretor_id : outro?.id ?? null,
              p_observacao: motivo.trim() || null, p_combinado: jaCombinado,
            },
            sucesso: jaCombinado ? 'Visita reagendada · o cliente recebe a nova data' : 'Visita reagendada · aguardando aceite do corretor',
          }, { onSuccess: (r) => { onOpenChange(false); if (r?.visita_id) onReagendada?.(String(r.visita_id)); } })}>
            {acao.isPending && <Loader2 className="animate-spin" />} Reagendar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ===== Cancelar =====
export function CancelarDialog({ aberto, onOpenChange, visitaId, titulo = 'Cancelar visita', motivoInicial = '', onReagendar }: {
  aberto: boolean; onOpenChange: (v: boolean) => void; visitaId: string;
  titulo?: string; motivoInicial?: string; onReagendar?: () => void;
}) {
  const acao = useAcaoVisita();
  const [motivo, setMotivo] = useState(motivoInicial);
  useEffect(() => { if (aberto) setMotivo(motivoInicial); }, [aberto, motivoInicial]);
  return (
    <Dialog open={aberto} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>
            O motivo é obrigatório e fica no histórico. A visita sai das pendências (confirmações e resultado).
            {onReagendar && ' Se o cliente quer outra data, reagende em vez de cancelar.'}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {MOTIVOS_CANCELAMENTO.map((m) => (
            <button key={m} type="button" onClick={() => setMotivo(m)}
              className={cn('rounded-full border px-2.5 py-1 text-xs', motivo === m ? 'border-primary bg-primary/10 text-primary-dark' : 'hover:bg-muted')}>{m}</button>
          ))}
        </div>
        <Textarea rows={3} maxLength={1000} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Descreva o motivo" aria-label="Motivo do cancelamento" />
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Voltar</Button>
          {onReagendar && (
            <Button variant="outline" onClick={() => { onOpenChange(false); onReagendar(); }}><CalendarClock /> Reagendar</Button>
          )}
          <Button variant="destructive" disabled={motivo.trim().length < 3 || acao.isPending}
            onClick={() => acao.mutate({ rpc: 'visita_cancelar', args: { p_visita_id: visitaId, p_motivo: motivo }, sucesso: 'Visita cancelada' },
              { onSuccess: () => onOpenChange(false) })}>
            {acao.isPending && <Loader2 className="animate-spin" />} Cancelar visita
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

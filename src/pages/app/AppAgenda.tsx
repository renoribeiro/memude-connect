import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlarmClockPlus, CalendarSync, MessageCircle } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { BotaoTopo, Topo } from '@/components/app/Topo';
import { NovoLembrete } from '@/components/app/NovoLembrete';
import { GavetaAgenda } from '@/components/app/GavetaAgenda';
import { Bloco, BotaoConcluir, FalhaCarregar, Secao, Segmentado } from '@/components/app/ui';
import { ListaVisitas } from '@/components/app/ListaVisitas';
import { useAtividades, useConcluirAtividade, useMinhasVisitas } from '@/hooks/conversas/app';
import { diaRotulo, hojeISO, horaDe, isoDoInstante, plural } from '@/lib/conversas/agenda';

type Aba = 'hoje' | 'proximos';

/** Agenda do corretor: atividades e visitas de hoje, e as visitas dos próximos 7 dias. */
export default function AppAgenda() {
  const [lembrete, setLembrete] = useState(false);
  const [sincronizar, setSincronizar] = useState(false);
  const navigate = useNavigate();
  const [aba, setAba] = useState<Aba>('hoje');
  const { data: atividades = [], isLoading: carregandoAtiv, isError: erroAtiv, refetch: recarregarAtiv } = useAtividades();
  const { data: visitas = [], isLoading: carregandoVis, isError: erroVis, refetch: recarregarVis } = useMinhasVisitas();
  const concluir = useConcluirAtividade();

  const agora = Date.now();
  const hoje = hojeISO();
  const visitasHoje = visitas.filter((v) => v.data_visita === hoje);
  const proximas = visitas.filter((v) => v.data_visita > hoje);
  // Aba Hoje: só o que já está liberado (as de dias seguintes aparecem quando chegar o dia)
  const deHoje = atividades.filter((a) => isoDoInstante(a.disponivel_em) <= hoje);
  const atrasadas = deHoje.filter((a) => new Date(a.vence_em).getTime() < agora).length;
  // Lembretes dos próximos dias (aparecem na aba Hoje quando chegar o dia)
  const lembretesFuturos = atividades.filter((a) => isoDoInstante(a.disponivel_em) > hoje);

  return (
    <>
      <NovoLembrete aberto={lembrete} aoFechar={() => setLembrete(false)} />
      <GavetaAgenda aberto={sincronizar} aoFechar={() => setSincronizar(false)} />
      <Topo titulo="Agenda" subtitulo={`${plural(visitasHoje.length, 'visita', 'visitas')} hoje · ${plural(deHoje.length, 'atividade', 'atividades')}`}
        direita={(
          <div className="flex gap-2">
            <BotaoTopo rotulo="Sincronizar com Google Agenda, iPhone ou Outlook" aoTocar={() => setSincronizar(true)}><CalendarSync className="h-5 w-5" /></BotaoTopo>
            <BotaoTopo rotulo="Novo lembrete" aoTocar={() => setLembrete(true)} cheio><AlarmClockPlus className="h-5 w-5" /></BotaoTopo>
          </div>
        )}
        abaixo={(
          // Os dois contadores dizem a mesma coisa: quantos itens (visitas + atividades/lembretes) há em cada período
          <Segmentado<Aba> rotulo="Período" valor={aba} aoMudar={setAba} opcoes={[
            { valor: 'hoje', rotulo: 'Hoje', contador: visitasHoje.length + deHoje.length },
            { valor: 'proximos', rotulo: 'Próximos dias', contador: proximas.length + lembretesFuturos.length },
          ]} />
        )} />
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 pb-6 pt-2">
        {aba === 'hoje' ? (
          <>
            <Secao titulo="Atividades" extra={atrasadas ? <span className="font-bold text-mm-rosa-texto">{plural(atrasadas, 'atrasada', 'atrasadas')}</span> : undefined}>
              {carregandoAtiv ? <Skeleton className="h-14 w-full rounded-2xl" />
                : erroAtiv && !atividades.length ? <FalhaCarregar aoTentar={() => recarregarAtiv()} />
                  : !deHoje.length ? (
                    <p className="text-[15px] text-muted-foreground">Nada pendente hoje.</p>
                  ) : (
                    <Bloco semPadding>
                      <ul className="divide-y divide-mm-borda-suave">
                        {deHoje.map((a) => {
                          const atrasada = new Date(a.vence_em).getTime() < agora;
                          const dia = isoDoInstante(a.disponivel_em);
                          return (
                            <li key={a.id} className="flex items-center gap-2 py-1.5 pl-1.5 pr-3">
                              <BotaoConcluir rotulo={a.titulo} ocupado={concluir.isPending} aoTocar={() => concluir.mutate(a.id)} />
                              <div className="min-w-0 flex-1">
                                <p className={cn('text-[13px]', atrasada ? 'font-bold text-mm-rosa-texto' : 'text-muted-foreground')}>
                                  {atrasada ? 'Atrasada' : `${dia === hoje ? 'Hoje' : diaRotulo(dia)} ${horaDe(a.disponivel_em)}`}
                                </p>
                                <p className="truncate text-[15px] font-bold">{a.titulo}</p>
                                {a.lead_nome && <p className="truncate text-[13px] text-muted-foreground">{a.lead_nome}</p>}
                              </div>
                              {a.conversa_id && (
                                <button type="button" onClick={() => navigate(`/app/c/${a.conversa_id}`)} aria-label={`Abrir conversa de ${a.lead_nome ?? a.titulo}`}
                                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted text-primary transition active:scale-95">
                                  <MessageCircle className="h-5 w-5" aria-hidden />
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </Bloco>
                  )}
            </Secao>

            <Secao titulo="Visitas de hoje">
              {carregandoVis ? <Skeleton className="h-20 w-full rounded-2xl" /> : erroVis && !visitas.length ? <FalhaCarregar aoTentar={() => recarregarVis()} />
                : !visitasHoje.length ? <p className="text-[15px] text-muted-foreground">Nenhuma visita hoje.</p>
                  : <ListaVisitas visitas={visitasHoje} porDia={false} />}
            </Secao>
          </>
        ) : (
          <>
            {lembretesFuturos.length > 0 && (
              <Secao titulo="Lembretes" extra={plural(lembretesFuturos.length, 'lembrete', 'lembretes')}>
                <Bloco semPadding>
                  <ul className="divide-y divide-mm-borda-suave">
                    {lembretesFuturos.map((a) => (
                      <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                        <span className="w-20 shrink-0 text-[11px] font-extrabold uppercase text-primary">{diaRotulo(isoDoInstante(a.disponivel_em))} {horaDe(a.disponivel_em)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[15px] font-bold">{a.titulo}</span>
                          {a.lead_nome && <span className="block truncate text-[13px] text-muted-foreground">{a.lead_nome}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Bloco>
              </Secao>
            )}
            <Secao titulo="Visitas">
              {carregandoVis ? <Skeleton className="h-40 w-full rounded-2xl" /> : erroVis && !visitas.length ? <FalhaCarregar aoTentar={() => recarregarVis()} />
                : !proximas.length ? <p className="text-[15px] text-muted-foreground">Nenhuma visita nos próximos 7 dias.</p>
                  : <ListaVisitas visitas={proximas} porDia />}
            </Secao>
          </>
        )}
      </div>
    </>
  );
}

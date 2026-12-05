import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronRight, Loader2, MessageCircle, Navigation, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/integrations/supabase/client';
import { BotaoConcluir, FalhaCarregar, Secao, tempoCurto } from '@/components/app/ui';
import { Marca } from '@/components/app/Marca';
import { CartaoChamado, FotoEmpreendimento, quandoCurto } from '@/components/app/Chamado';
import { AvisoNotificacoes } from '@/components/app/AvisoNotificacoes';
import { PrimeirosPassos } from '@/components/app/PrimeirosPassos';
import { DetalheVisita, empreendimentoDa, linkComoChegar, nomeClienteDa } from '@/components/app/DetalheVisita';
import { BotaoSala } from '@/components/app/BotaoSala';
import { AvatarContato, Temperatura } from '@/components/conversas/pecas';
import { useAuth } from '@/hooks/useAuth';
import { useConvites } from '@/hooks/conversas/useConvites';
import { useAgora } from '@/hooks/conversas/useAgora';
import { useIniciarConversa } from '@/hooks/conversas/dados';
import { useAtividades, useConcluirAtividade, useMinhasVisitas, useVisitasParaContar, type MinhaVisita, type VisitaParaContar } from '@/hooks/conversas/app';
import {
  diaRotulo, hojeISO, horaDe, instanteFortaleza, isoDoInstante, MINUTO, periodoDoDia, plural, PROXIMA_PRESENCIAL_ATE_MIN, SALA_FECHA_DEPOIS_MIN, UM_DIA,
} from '@/lib/conversas/agenda';
import { minutosEsperando, nivelEspera, nomeDaConversa } from '@/lib/conversas/formato';
import type { ConversaItem } from '@/lib/conversas/tipos';

const inicioDa = (v: Pick<MinhaVisita, 'data_visita' | 'horario_visita'>) => instanteFortaleza(v.data_visita, String(v.horario_visita));
// O cartão da próxima visita fica até a sala fechar (online) ou 1 hora depois do início (presencial)
const fimDoCartao = (v: MinhaVisita) => inicioDa(v) + (v.online ? SALA_FECHA_DEPOIS_MIN : PROXIMA_PRESENCIAL_ATE_MIN) * MINUTO;

function faltaPara(ms: number) {
  if (ms <= 0) return 'agora';
  const min = Math.round(ms / 60_000);
  if (min < 60) return `em ${min} min`;
  const h = Math.round(min / 60);
  return h < 24 ? `em ${h} h` : `em ${plural(Math.round(h / 24), 'dia', 'dias')}`;
}

/**
 * Início do app do corretor, na ordem do que pede ação: chamado de cliente novo → quem espera resposta →
 * como foi a visita → próxima visita → agenda. Corretor novo (sem nada ainda) vê os primeiros passos.
 */
export default function AppInicio({ conversas, carregando, erro, tentar, aoContar }: {
  conversas: ConversaItem[]; carregando?: boolean; erro?: boolean; tentar?: () => void;
  /** Abre a gaveta única "Como foi a visita?" (fica no AppCorretor). */
  aoContar?: (v: VisitaParaContar) => void;
}) {
  const { profile, isCorretor } = useAuth();
  const navigate = useNavigate();
  const agora = useAgora(30_000);
  const iniciar = useIniciarConversa();
  const { data: convites = [] } = useConvites(false);
  const { data: atividades = [], isLoading: carregandoAtiv } = useAtividades();
  const { data: visitas = [], isLoading: carregandoVis, isError: erroVis, refetch: recarregarVis } = useMinhasVisitas();
  const concluir = useConcluirAtividade();
  const { data: paraContarTodas = [] } = useVisitasParaContar();
  const [visitaAberta, setVisitaAberta] = useState<MinhaVisita | null>(null);
  const { data: nota } = useQuery({
    queryKey: ['conversas', 'minha-nota', profile?.id],
    enabled: !!profile?.id,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from('corretores').select('nota_media').eq('profile_id', profile!.id).is('deleted_at', null).maybeSingle();
      return data?.nota_media ? Number(data.nota_media) : null;
    },
  });

  const hoje = hojeISO();
  const conversaDoLead = useMemo(() => new Map(conversas.filter((c) => c.lead_id).map((c) => [c.lead_id, c.id])), [conversas]);
  // Quem espera há mais tempo primeiro
  const esperando = useMemo(() => conversas.filter((c) => c.aguardando_desde)
    .sort((a, b) => a.aguardando_desde!.localeCompare(b.aguardando_desde!)), [conversas]);
  // Quem já visitou e está sem conversa há mais de 1 dia: é aqui que a venda se perde
  const posVisita = useMemo(() => conversas.filter((c) => c.etapa === 'visitou' && !c.aguardando_desde
    && (!c.ultima_mensagem_em || agora - new Date(c.ultima_mensagem_em).getTime() > UM_DIA))
    .sort((a, b) => (a.ultima_mensagem_em ?? '').localeCompare(b.ultima_mensagem_em ?? '')).slice(0, 3), [conversas, agora]);
  const futuras = useMemo(() => visitas.filter((v) => v.status !== 'aguardando_corretor' && fimDoCartao(v) > agora), [visitas, agora]);
  const proxima = futuras[0];
  const depois = futuras.slice(1, 4);
  // "Como foi": só do corretor, só depois do horário marcado e sem repetir a visita que ainda está no cartão da próxima
  const paraContar = useMemo(() => (isCorretor ? paraContarTodas.filter((v) => inicioDa(v) <= agora && v.id !== proxima?.id) : []),
    [isCorretor, paraContarTodas, agora, proxima?.id]);
  const tarefas = useMemo(() => atividades.filter((a) => isoDoInstante(a.disponivel_em) <= hoje)
    .sort((a, b) => a.vence_em.localeCompare(b.vence_em)).slice(0, 5), [atividades, hoje]);
  // Corretor novo ou sem nada ainda: os primeiros passos ocupam o lugar dos blocos vazios
  const vazio = !carregando && !carregandoVis && !carregandoAtiv && !erro && !erroVis
    && !conversas.length && !visitas.length && !convites.length && !paraContar.length && !atividades.length;

  const abrirConversa = (leadId: string | null) => {
    if (!leadId) return;
    const conv = conversaDoLead.get(leadId);
    if (conv) navigate(`/app/c/${conv}`);
    else iniciar.mutate({ lead: leadId }, { onSuccess: (id) => navigate(`/app/c/${String(id)}`) });
  };

  const convite = convites[0];
  const avisos = esperando.length + convites.length;
  // Sino: com chamado na fila abre o chamado; senão, quem está esperando resposta
  const tocarSino = () => (convite ? navigate({ search: `?convite=${convite.convite_id}` }) : navigate('/app/conversas?filtro=aguardando'));
  const nomeCompleto = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || 'Corretor';

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6">
      {/* Cabeçalho da marca: me mude | CORRETOR e o sino com o que espera por você */}
      <div className="flex items-center justify-between px-5 pb-1 pt-[max(0.9rem,env(safe-area-inset-top))]">
        <Marca rotulo="Corretor" className="lg:invisible" />
        <button type="button" onClick={tocarSino}
          aria-label={convite ? `Abrir o chamado de ${convite.lead_nome ?? 'cliente novo'}` : avisos ? `${plural(avisos, 'cliente esperando', 'clientes esperando')} você` : 'Avisos'}
          className="relative flex h-11 w-11 items-center justify-center rounded-full border border-mm-borda-suave bg-card text-primary transition active:scale-95">
          <Bell className="h-5 w-5" aria-hidden />
          {avisos > 0 && <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-extrabold text-primary-foreground">{avisos > 9 ? '9+' : avisos}</span>}
        </button>
      </div>

      {/* Saudação numa linha, com o rosto de quem está usando */}
      <header className="flex items-center gap-3 px-5 pb-4 pt-3">
        <Link to="/app/perfil" aria-label="Meu perfil e foto" className="shrink-0 rounded-full">
          <AvatarContato nome={nomeCompleto} foto={profile?.avatar_url} tamanho="lg" />
        </Link>
        <h1 className="min-w-0 flex-1 truncate text-[26px] font-extrabold leading-tight tracking-[-0.02em]">
          {periodoDoDia()}{profile?.first_name ? `, ${profile.first_name}` : ''}
        </h1>
        {nota != null && (
          <button type="button" onClick={() => navigate('/app/perfil')} aria-label={`Sua nota com os clientes: ${nota.toFixed(1)}`}
            className="flex h-11 shrink-0 items-center gap-1 rounded-full bg-mm-lilas px-3 text-[15px] font-extrabold text-primary">
            <Star className="h-4 w-4 fill-current" aria-hidden /> {nota.toFixed(1).replace('.', ',')}
          </button>
        )}
      </header>

      <div className="space-y-7">
        {/* 1. Chamado chegando: o cartão "ao vivo" */}
        {convite && (
          <div className="px-5">
            <CartaoChamado convite={convite} quantos={convites.length}
              aoAbrir={() => navigate({ search: `?convite=${convite.convite_id}` })} />
          </div>
        )}

        {!vazio && <AvisoNotificacoes />}

        {erro && !conversas.length && <div className="px-5"><FalhaCarregar aoTentar={() => tentar?.()} /></div>}
        {carregando && !conversas.length && <div className="px-5"><Skeleton className="h-16 w-full rounded-2xl" /></div>}

        {/* 2. Quem espera resposta: os 3 que esperam há mais tempo */}
        {esperando.length > 0 && (
          <Secao titulo="Esperando resposta" extra={plural(esperando.length, 'cliente', 'clientes')} recuo
            acao={esperando.length > 3 ? { rotulo: 'Ver todos', aoTocar: () => navigate('/app/conversas?filtro=aguardando') } : undefined}>
            <ul className="mx-5 divide-y divide-mm-borda-suave overflow-hidden rounded-2xl border border-mm-borda-suave bg-card">
              {esperando.slice(0, 3).map((c) => {
                const min = minutosEsperando(c.aguardando_desde, agora) ?? 0;
                const nivel = nivelEspera(min);
                return (
                  <li key={c.id}>
                    <button type="button" onClick={() => navigate(`/app/c/${c.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-muted"
                      aria-label={`Responder ${nomeDaConversa(c)}, esperando há ${tempoCurto(min)}`}>
                      <AvatarContato nome={nomeDaConversa(c)} foto={c.foto_url} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-bold">{nomeDaConversa(c)}</span>
                        <span className="block truncate text-[13px] text-muted-foreground">{c.ultima_previa ?? 'Mandou mensagem'}</span>
                      </span>
                      <span className={cn('shrink-0 text-[13px] font-bold tabular-nums',
                        nivel === 'atrasado' ? 'text-mm-rosa-texto' : nivel === 'atencao' ? 'text-mm-alerta' : 'text-muted-foreground')}>
                        {tempoCurto(min)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </Secao>
        )}

        {/* 3. Visita que já aconteceu: o corretor conta como foi e o cliente segue o caminho certo */}
        {paraContar.length > 0 && (
          <Secao titulo="Como foi a visita?" extra={plural(paraContar.length, 'visita', 'visitas')} recuo>
            <ul className="space-y-2 px-5">
              {paraContar.map((v, i) => {
                const e = empreendimentoDa(v);
                return (
                  <li key={v.id} className="flex items-center gap-3 rounded-2xl border border-mm-borda-suave bg-card p-3">
                    <FotoEmpreendimento url={e?.imagem_url} nome={e?.nome} className="h-12 w-12 shrink-0 rounded-xl" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-bold">{nomeClienteDa(v)}</p>
                      <p className="truncate text-[13px] text-muted-foreground">{e?.nome ?? 'Empreendimento'} · {quandoCurto(v.data_visita, String(v.horario_visita))}</p>
                    </div>
                    {/* Rosa só no primeiro: é a ação principal da tela */}
                    <Button variant={i === 0 ? 'acao' : 'contorno'} className="h-11 shrink-0 px-4" onClick={() => aoContar?.(v)}>Contar como foi</Button>
                  </li>
                );
              })}
            </ul>
          </Secao>
        )}

        {/* 4. Próxima visita: cartão compacto; tocar abre a gaveta "Visita" */}
        {(carregandoVis || (erroVis && !visitas.length) || proxima) && (
          <Secao titulo="Próxima visita" recuo>
            <div className="px-5">
              {carregandoVis ? <Skeleton className="h-32 w-full rounded-2xl" /> : erroVis && !visitas.length ? (
                <FalhaCarregar aoTentar={() => recarregarVis()} />
              ) : proxima && (
                <article className="rounded-2xl border border-mm-borda-suave bg-card p-3">
                  <button type="button" onClick={() => setVisitaAberta(proxima)} className="flex w-full items-center gap-3 text-left"
                    aria-label={`Ver a visita com ${nomeClienteDa(proxima)}`}>
                    <FotoEmpreendimento url={empreendimentoDa(proxima)?.imagem_url} nome={empreendimentoDa(proxima)?.nome} className="h-16 w-16 shrink-0 rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-bold text-primary">
                        {proxima.data_visita === hoje ? 'Hoje' : diaRotulo(proxima.data_visita)} · {String(proxima.horario_visita).slice(0, 5)} · {faltaPara(inicioDa(proxima) - agora)}
                      </span>
                      <span className="block truncate text-[15px] font-bold">{nomeClienteDa(proxima)}</span>
                      <span className="block truncate text-[13px] text-muted-foreground">
                        {empreendimentoDa(proxima)?.nome ?? 'Empreendimento'} · {proxima.online ? 'online' : [proxima.local_nome, proxima.meeting_neighborhood].filter(Boolean).join(' · ') || 'local a confirmar'}
                      </span>
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {proxima.online ? (
                      <BotaoSala visitaId={proxima.id} data={proxima.data_visita} hora={String(proxima.horario_visita)} className="text-[13px]" />
                    ) : (
                      <Button variant="contorno" asChild className="h-11">
                        <a href={linkComoChegar(proxima)} target="_blank" rel="noreferrer noopener"><Navigation className="h-4 w-4" /> Como chegar</a>
                      </Button>
                    )}
                    <Button variant="contorno" className="h-11" disabled={iniciar.isPending} onClick={() => abrirConversa(proxima.lead_id)}>
                      {iniciar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />} Conversar
                    </Button>
                  </div>
                </article>
              )}
            </div>
          </Secao>
        )}

        {/* Depois da visita: o próximo passo é seu */}
        {posVisita.length > 0 && (
          <Secao titulo="Visitaram e esperam o próximo passo" recuo>
            <ul className="space-y-2 px-5">
              {posVisita.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => navigate(`/app/c/${c.id}`)}
                    className="flex w-full items-start gap-3 rounded-2xl border border-mm-borda-suave bg-card p-3.5 text-left transition active:scale-[0.99]">
                    <AvatarContato nome={nomeDaConversa(c)} foto={c.foto_url} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5"><span className="truncate text-[15px] font-bold">{nomeDaConversa(c)}</span><Temperatura valor={c.temperatura} /></span>
                      <span className="line-clamp-2 text-[13px] text-muted-foreground">{c.resumo_ia ?? c.ultima_previa ?? 'Visitou o imóvel. Que tal retomar?'}</span>
                      <span className="mt-1 inline-block text-[13px] font-semibold text-muted-foreground">
                        Sem conversa há {plural(Math.max(1, Math.floor((agora - new Date(c.ultima_mensagem_em ?? agora).getTime()) / UM_DIA)), 'dia', 'dias')}
                      </span>
                    </span>
                    <ChevronRight className="mt-3 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </Secao>
        )}

        {/* 5. Agenda: o que fazer hoje e as próximas visitas */}
        {!vazio && (
          <Secao titulo="Para fazer hoje" extra={tarefas.length ? plural(tarefas.length, 'item', 'itens') : undefined} recuo
            acao={{ rotulo: 'Agenda', aoTocar: () => navigate('/app/agenda') }}>
            <div className="px-5">
              {carregandoAtiv ? <Skeleton className="h-16 w-full rounded-2xl" /> : !tarefas.length ? (
                <p className="text-[15px] text-muted-foreground">Nada pendente hoje.</p>
              ) : (
                <ul className="divide-y divide-mm-borda-suave overflow-hidden rounded-2xl border border-mm-borda-suave bg-card">
                  {tarefas.map((a) => {
                    const atrasada = new Date(a.vence_em).getTime() < agora;
                    return (
                      <li key={a.id} className="flex items-center gap-2 py-1 pl-1.5 pr-3">
                        <BotaoConcluir rotulo={a.titulo} ocupado={concluir.isPending} aoTocar={() => concluir.mutate(a.id)} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[15px] font-bold">{a.titulo}</p>
                          <p className={cn('truncate text-[13px]', atrasada ? 'font-semibold text-mm-rosa-texto' : 'text-muted-foreground')}>
                            {atrasada ? 'Atrasada' : `Até ${horaDe(a.vence_em)}`}{a.lead_nome ? ` · ${a.lead_nome}` : ''}
                          </p>
                        </div>
                        {a.conversa_id && (
                          <button type="button" onClick={() => navigate(`/app/c/${a.conversa_id}`)} aria-label={`Abrir conversa de ${a.titulo}`}
                            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-muted text-primary transition active:scale-95">
                            <MessageCircle className="h-5 w-5" aria-hidden />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Secao>
        )}

        {depois.length > 0 && (
          <Secao titulo="Próximas visitas" recuo>
            <ul className="mx-5 divide-y divide-mm-borda-suave overflow-hidden rounded-2xl border border-mm-borda-suave bg-card">
              {depois.map((v) => (
                <li key={v.id}>
                  <button type="button" onClick={() => setVisitaAberta(v)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-muted">
                    <FotoEmpreendimento url={empreendimentoDa(v)?.imagem_url} nome={empreendimentoDa(v)?.nome} className="h-11 w-11 shrink-0 rounded-xl" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-bold">{nomeClienteDa(v)}</span>
                      <span className="block truncate text-[13px] text-muted-foreground">{quandoCurto(v.data_visita, String(v.horario_visita))} · {empreendimentoDa(v)?.nome ?? 'Empreendimento'}</span>
                    </span>
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </Secao>
        )}

        {/* Corretor novo: primeiros passos no lugar dos blocos vazios */}
        {vazio && (
          <>
            <PrimeirosPassos />
            <p className="mx-5 rounded-2xl bg-mm-lilas p-4 text-[15px] text-primary">
              Ainda não há clientes para você. Quando a MeMude tiver um, o celular toca e o chamado aparece aqui no Início.
            </p>
          </>
        )}
      </div>
      <DetalheVisita visita={visitaAberta} aoFechar={() => setVisitaAberta(null)} />
    </div>
  );
}


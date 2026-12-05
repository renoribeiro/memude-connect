import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarDays, ChevronDown, MoreHorizontal, Search, Users, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { BotaoTopo, Topo } from '@/components/app/Topo';
import { Chip, Chips, FalhaCarregar, Vazio } from '@/components/app/ui';
import { AvatarContato, Espera, Temperatura } from '@/components/conversas/pecas';
import { useMoverEtapa } from '@/hooks/conversas/dados';
import { useMeusClientes } from '@/hooks/conversas/app';
import { useAgora } from '@/hooks/conversas/useAgora';
import { diaCurto, plural } from '@/lib/conversas/agenda';
import { quandoNaLista } from '@/lib/conversas/formato';
import { ETAPAS, MOVER_A_MAO_CORRETOR, rotuloEtapaCorretor, type ClienteCorretor } from '@/lib/conversas/tipos';

type Filtro = 'todos' | 'esperando' | 'parados' | 'visita';
const TRES_DIAS = 3 * 86_400_000;
// O corretor só recebe o cliente com a visita agendada: o funil dele começa aí (Novo e Em conversa são da equipe)
const ETAPAS_EQUIPE: string[] = ['novo', 'em_atendimento'];
const FECHADAS: string[] = ['vendido', 'perdido'];
const FILTROS: { valor: Filtro; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' }, { valor: 'esperando', rotulo: 'Esperando' },
  { valor: 'parados', rotulo: 'Parados 3 dias+' }, { valor: 'visita', rotulo: 'Com visita' },
];
const etapaDoCorretor = (etapa: string) => (ETAPAS_EQUIPE.includes(etapa) ? 'visita_marcada' : etapa);

/**
 * Clientes do corretor: a carteira inteira agrupada pela etapa (seções que abrem e fecham).
 * Diferente de Conversas (a caixa de entrada): aqui é para ver em que pé está cada cliente.
 */
export default function AppClientes() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const filtroParam = params.get('filtro');
  const [filtro, setFiltro] = useState<Filtro>(FILTROS.some((f) => f.valor === filtroParam) ? filtroParam as Filtro : 'todos');
  const [buscando, setBuscando] = useState(false);
  const [busca, setBusca] = useState('');
  const [fechadas, setFechadas] = useState<Set<string>>(() => new Set(FECHADAS));
  const agora = useAgora(30_000);
  const mover = useMoverEtapa();
  const clientes = useMeusClientes();
  const todos = useMemo(() => clientes.data ?? [], [clientes.data]);

  const emAndamento = todos.filter((c) => !FECHADAS.includes(c.etapa)).length;
  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase();
    return todos.filter((c) => (!t || c.nome?.toLowerCase().includes(t)) && (
      filtro === 'todos' ? true
        : filtro === 'esperando' ? !!c.aguardando_desde
          : filtro === 'parados' ? !c.aguardando_desde && !!c.ultima_mensagem_em && agora - new Date(c.ultima_mensagem_em).getTime() > TRES_DIAS && !FECHADAS.includes(c.etapa)
            : !!c.proxima_visita));
  }, [todos, busca, filtro, agora]);
  const grupos = ETAPAS.filter((e) => !ETAPAS_EQUIPE.includes(e.valor))
    .map((e) => ({ ...e, itens: lista.filter((c) => etapaDoCorretor(c.etapa) === e.valor) }))
    .filter((g) => g.itens.length > 0);

  const trocarFiltro = (f: Filtro) => {
    setFiltro(f);
    if (params.has('filtro')) { params.delete('filtro'); setParams(params, { replace: true }); }
  };
  const alternar = (etapa: string) => setFechadas((s) => {
    const n = new Set(s);
    if (n.has(etapa)) n.delete(etapa); else n.add(etapa);
    return n;
  });

  return (
    <>
      <Topo titulo="Clientes" subtitulo={`${plural(todos.length, 'cliente', 'clientes')} · ${emAndamento} em andamento`}
        direita={(
          <BotaoTopo rotulo={buscando ? 'Fechar busca' : 'Buscar cliente'} ativo={buscando}
            aoTocar={() => { setBuscando((b) => !b); setBusca(''); }}>
            {buscando ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
          </BotaoTopo>
        )}
        abaixo={(
          <div className="space-y-3">
            {buscando && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome do cliente" aria-label="Buscar cliente"
                  className="h-12 pl-10 text-base" inputMode="search" />
              </div>
            )}
            <Chips rotulo="Filtrar clientes">
              {FILTROS.map((f) => <Chip key={f.valor} ativo={filtro === f.valor} aoTocar={() => trocarFiltro(f.valor)}>{f.rotulo}</Chip>)}
            </Chips>
          </div>
        )} />

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 pt-1">
        {clientes.isLoading ? (
          <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full rounded-2xl" />)}</div>
        ) : clientes.isError && !todos.length ? (
          <FalhaCarregar aoTentar={() => clientes.refetch()} texto="Não foi possível carregar seus clientes." />
        ) : !grupos.length ? (
          <Vazio icone={Users} titulo={busca ? 'Ninguém encontrado' : filtro === 'todos' ? 'Nenhum cliente ainda' : 'Ninguém neste filtro'}
            texto={busca ? 'Tente outro nome.' : filtro === 'todos' ? 'Quando você aceitar um cliente novo, ele aparece aqui.' : 'Volte para "Todos" para ver seus clientes.'} />
        ) : (
          <div className="space-y-3">
            {grupos.map((g) => {
              const aberta = !fechadas.has(g.valor) || !!busca.trim();
              return (
                <section key={g.valor} aria-label={rotuloEtapaCorretor(g.valor)}>
                  <button type="button" onClick={() => alternar(g.valor)} aria-expanded={aberta}
                    className="flex h-11 w-full items-center gap-2 text-left">
                    <span className={cn('h-2.5 w-2.5 rounded-full', g.ponto)} aria-hidden />
                    <h2 className="text-[18px] font-extrabold leading-tight">{rotuloEtapaCorretor(g.valor)}</h2>
                    <span className="rounded-full bg-mm-lilas px-2 text-[11px] font-extrabold tabular-nums text-primary">{g.itens.length}</span>
                    <ChevronDown className={cn('ml-auto h-5 w-5 text-muted-foreground transition', aberta && 'rotate-180')} aria-hidden />
                  </button>
                  {aberta && (
                    <ul className="mt-1 divide-y divide-mm-borda-suave overflow-hidden rounded-2xl border border-mm-borda-suave bg-card">
                      {g.itens.map((c) => (
                        <LinhaCliente key={c.conversa_id} c={c} agora={agora} aoAbrir={() => navigate(`/app/c/${c.conversa_id}`)}
                          aoMover={(etapa) => mover.mutate({ id: c.conversa_id, etapa })} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

function LinhaCliente({ c, agora, aoAbrir, aoMover }: { c: ClienteCorretor; agora: number; aoAbrir: () => void; aoMover: (etapa: string) => void }) {
  const visita = c.proxima_visita as { data?: string; hora?: string } | null;
  const opcoes = MOVER_A_MAO_CORRETOR.filter((e) => e !== c.etapa);
  return (
    <li className="flex items-center gap-1 pr-1">
      <button type="button" onClick={aoAbrir} className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left active:bg-muted">
        <AvatarContato nome={c.nome} foto={c.foto_url} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5"><span className="truncate text-[15px] font-bold">{c.nome}</span><Temperatura valor={c.temperatura} /></span>
          <span className="block truncate text-[13px] text-muted-foreground">
            {[c.empreendimento, quandoNaLista(c.ultima_mensagem_em, new Date(agora))].filter(Boolean).join(' · ')}
          </span>
          {(visita?.data || c.aguardando_desde) && (
            <span className="mt-1 flex flex-wrap items-center gap-1.5">
              {visita?.data && (
                <span className="inline-flex items-center gap-1 rounded-full bg-mm-lilas px-2 py-0.5 text-[11px] font-extrabold text-primary">
                  <CalendarDays className="h-3 w-3" aria-hidden /> Visita {diaCurto(visita.data)} {visita.hora}
                </span>
              )}
              {c.aguardando_desde && <Espera desde={c.aguardando_desde} agora={agora} />}
            </span>
          )}
        </span>
      </button>
      {opcoes.length > 0 && !['vendido'].includes(c.etapa) && (
        <DropdownMenu>
          <DropdownMenuTrigger className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted" aria-label={`Mudar a etapa de ${c.nome}`}>
            <MoreHorizontal className="h-5 w-5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="tema-memude rounded-2xl">
            <DropdownMenuLabel>Mover para</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {opcoes.map((e) => (
              <DropdownMenuItem key={e} className="h-11 text-[15px]" onClick={() => aoMover(e)}>{rotuloEtapaCorretor(e)}</DropdownMenuItem>
            ))}
            <p className="max-w-[15rem] px-2 pb-1.5 pt-1 text-[11px] text-muted-foreground">As outras etapas mudam sozinhas com a visita e a venda.</p>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

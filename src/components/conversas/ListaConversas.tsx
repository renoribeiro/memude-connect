import { memo, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCheck, Inbox, Loader2, MessageSquarePlus, Pin, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ETAPA, FILTROS, PAPEL_DONO, type ConversaItem, type Etapa, type Filtro } from '@/lib/conversas/tipos';
import { estaNaoLida } from '@/lib/conversas/etiquetas';
import { nomeDaConversa, quandoNaLista } from '@/lib/conversas/formato';
import { useAgora } from '@/hooks/conversas/useAgora';
import { AvatarContato, ContadorNaoLidas, Espera, RotuloIA, Temperatura } from './pecas';
import { FiltroEtiqueta, SelosEtiquetas } from './Etiquetas';
import { FiltroChip } from './FiltroChip';
import { MenuContextoConversa, MenuConversa, type AcoesMenuConversa, type EstadoMenuConversa } from './MenuConversa';

const estadoMenu = (c: ConversaItem): EstadoMenuConversa => ({
  id: c.id, naoLida: estaNaoLida(c), fixada: !!c.fixada_em, arquivada: c.arquivada, etiquetas: c.etiquetas ?? [],
});

export const ItemConversa = memo(function ItemConversa({ c, ativa, agora, aoAbrir, semDono, acoes }: {
  c: ConversaItem; ativa: boolean; agora: number; aoAbrir: (id: string) => void;
  /** No app do corretor todas as conversas são dele: não repete o dono. */
  semDono?: boolean;
  /** Equipe: menu da conversa (não lida, fixar, etiquetas) no "⋮", no clique direito e no toque longo. */
  acoes?: AcoesMenuConversa;
}) {
  const nome = nomeDaConversa(c);
  const etapa = ETAPA[c.etapa as Etapa];
  const naoLida = estaNaoLida(c);
  const linha = (
    <div className={cn('group relative border-b border-mm-borda-suave transition',
      ativa ? 'bg-mm-lilas' : 'hover:bg-muted', naoLida && !ativa && 'bg-mm-rosa-palido/70', acoes && '[-webkit-touch-callout:none]')}>
    <button type="button" onClick={() => aoAbrir(c.id)} aria-current={ativa ? 'true' : undefined}
      className="flex w-full items-center gap-3 px-3 py-2.5 text-left">
      <span className="relative">
        <AvatarContato nome={nome} chave={c.id} foto={c.foto_url} />
        {etapa && <span className={cn('absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-card', etapa.ponto)} title={etapa.rotulo} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={cn('truncate text-[15px]', naoLida ? 'font-extrabold' : 'font-bold')}>{nome}</span>
          <Temperatura valor={c.temperatura} />
          <span className={cn('ml-auto shrink-0 text-[11px] tabular-nums', naoLida ? 'font-bold text-primary' : 'text-muted-foreground')}>
            {quandoNaLista(c.ultima_mensagem_em, new Date(agora))}
          </span>
        </span>
        <span className="mt-0.5 flex items-center gap-2">
          <span className={cn('min-w-0 flex-1 truncate text-[13px]', naoLida ? 'text-foreground' : 'text-muted-foreground')}>
            {c.ultima_direcao === 'saida' && <span className="text-muted-foreground">Você: </span>}
            {c.ultima_direcao === 'nota' && <span className="font-semibold text-mm-alerta">Nota: </span>}
            {c.ultima_previa ?? 'Conversa iniciada'}
          </span>
          {c.fixada_em && (
            <span className="shrink-0 text-muted-foreground" title="Fixada no topo pela equipe">
              <Pin className="h-3.5 w-3.5 rotate-45" aria-hidden /><span className="sr-only">Fixada</span>
            </span>
          )}
          <ContadorNaoLidas n={c.nao_lidas} marcada={!!c.marcada_nao_lida} />
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-1.5">
          {c.aguardando_desde && <Espera desde={c.aguardando_desde} agora={agora} compacto />}
          {!semDono && !c.anotacoes && (
            <span className="inline-flex items-center gap-1 rounded-full bg-mm-lilas px-1.5 py-0.5 text-[11px] font-bold text-primary">
              {PAPEL_DONO[c.dono_papel] ?? c.dono_papel}{c.dono_nome ? ` · ${c.dono_nome.split(' ')[0]}` : ' · fila'}
            </span>
          )}
          {c.alertas_abertos > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-mm-rosa-texto" title="Alertas abertos">
              <AlertTriangle className="h-3 w-3" /> {c.alertas_abertos}
            </span>
          )}
          {c.sugestoes_abertas > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-primary" title="Sugestões da IA esperando decisão">
              <RotuloIA /> {c.sugestoes_abertas}
            </span>
          )}
          <SelosEtiquetas etiquetas={c.etiquetas} />
        </span>
      </span>
    </button>
    {acoes && (
      // Computador: aparece ao passar o mouse ou com Tab. Celular: toque longo na linha (ou o menu do chat).
      <MenuConversa c={estadoMenu(c)} rotulo={`Opções da conversa com ${nome}`} {...acoes}
        className="absolute bottom-1.5 right-1.5 h-8 w-8 bg-card/95 text-muted-foreground opacity-0 shadow-sm transition-opacity hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:hidden" />
    )}
    </div>
  );
  return acoes ? <MenuContextoConversa c={estadoMenu(c)} {...acoes}>{linha}</MenuContextoConversa> : linha;
});

interface Props {
  /** "Marcar todas como lidas" (só a leitura de quem está logado). */
  aoMarcarTodasLidas?: () => void;
  marcandoTodas?: boolean;
  conversas: ConversaItem[];
  carregando: boolean;
  filtro: Filtro;
  aoFiltrar: (f: Filtro) => void;
  busca: string;
  aoBuscar: (b: string) => void;
  ativa: string | null;
  aoAbrir: (id: string) => void;
  aoNova?: () => void;
  totais?: Partial<Record<Filtro, number>>;
  erro?: boolean;
  aoTentar?: () => void;
  /** Equipe: filtro por etiqueta e menu de cada conversa. */
  etiqueta?: string | null;
  aoEtiqueta?: (id: string | null) => void;
  /** Equipe: filtro por chip (número da MeMude). */
  numero?: string | null;
  aoNumero?: (id: string | null) => void;
  acoes?: AcoesMenuConversa;
}

export function ListaConversas({
  conversas, carregando, filtro, aoFiltrar, busca, aoBuscar, ativa, aoAbrir, aoNova, totais, erro, aoTentar, etiqueta, aoEtiqueta, numero, aoNumero, acoes,
  aoMarcarTodasLidas, marcandoTodas,
}: Props) {
  const temNaoLidas = conversas.some(estaNaoLida) || (filtro !== 'nao_lidas' && !!totais?.nao_lidas);
  const agora = useAgora(20_000);
  const [texto, setTexto] = useState(busca);
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = setTimeout(() => aoBuscar(texto.trim()), 250);
    return () => clearTimeout(t);
  }, [texto, aoBuscar]);
  // Atalho: "/" ou Ctrl+K foca a busca
  useEffect(() => {
    const ouvir = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement;
      if (alvo?.closest('input, textarea, [contenteditable]')) return;
      if (e.key === '/' || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); campo.current?.focus(); }
    };
    window.addEventListener('keydown', ouvir);
    return () => window.removeEventListener('keydown', ouvir);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div className="space-y-2.5 border-b border-mm-borda-suave p-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input ref={campo} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Buscar nome ou telefone"
              aria-label="Buscar conversa" className="h-11 pl-9 pr-9" />
            {texto && (
              <button type="button" onClick={() => setTexto('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 hover:bg-muted" aria-label="Limpar busca">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          {aoNova && (
            <button type="button" onClick={aoNova} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-mm-acao text-white transition hover:bg-mm-acao/90 active:scale-95"
              aria-label="Nova conversa com um lead" title="Nova conversa com um lead">
              <MessageSquarePlus className="h-5 w-5" />
            </button>
          )}
        </div>
        {/* Abas numa linha só (rolam de lado) e, embaixo, os filtros de chip e etiqueta: nada fica por cima de nada */}
        <div className="relative">
          <div className="-mx-1 flex min-w-0 gap-1.5 overflow-x-auto px-1 pb-0.5 pr-6 [scrollbar-width:none]" role="tablist" aria-label="Filtrar conversas">
            {FILTROS.map((f) => (
              <button key={f.valor} type="button" role="tab" aria-selected={filtro === f.valor} onClick={() => aoFiltrar(f.valor)}
                className={cn('shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition',
                  filtro === f.valor ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-primary')}>
                {f.rotulo}
                {totais?.[f.valor] ? <span className="ml-1 opacity-80 tabular-nums">{totais[f.valor]}</span> : null}
              </button>
            ))}
          </div>
          {/* Sinal de que há mais abas à direita */}
          <div className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-card to-transparent" aria-hidden />
        </div>
        {(aoNumero || aoEtiqueta || aoMarcarTodasLidas) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {aoNumero && <FiltroChip valor={numero ?? null} aoMudar={aoNumero} />}
            {aoEtiqueta && <FiltroEtiqueta valor={etiqueta ?? null} aoMudar={aoEtiqueta} aoGerenciar={() => acoes?.aoGerenciarEtiquetas?.()} />}
            {aoMarcarTodasLidas && (
              <button type="button" onClick={aoMarcarTodasLidas} disabled={marcandoTodas || !temNaoLidas}
                title={numero ? 'Marca como lidas as conversas deste chip (só para você; o cliente não vê)' : 'Marca todas as conversas como lidas (só para você; o cliente não vê)'}
                className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-bold text-primary transition hover:bg-mm-lilas disabled:pointer-events-none disabled:opacity-40">
                {marcandoTodas ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />} Marcar todas como lidas
              </button>
            )}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {carregando ? (
          Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-mm-borda-suave px-3 py-3">
              <Skeleton className="h-11 w-11 rounded-full" />
              <div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-full" /></div>
            </div>
          ))
        ) : erro && !conversas.length ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <p className="font-extrabold">Não foi possível carregar as conversas</p>
            <p className="mt-1 text-sm text-muted-foreground">Confira a internet e tente de novo.</p>
            {aoTentar && <button type="button" onClick={aoTentar} className="mt-3 rounded-full bg-mm-acao px-5 py-2 text-sm font-bold text-white">Tentar de novo</button>}
          </div>
        ) : conversas.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <span className="mb-3 rounded-full bg-mm-lilas p-3"><Inbox className="h-6 w-6 text-primary" /></span>
            <p className="font-extrabold">
              {busca ? 'Nada encontrado' : filtro === 'sem_resposta' ? 'Ninguém esperando resposta' : filtro === 'nao_lidas' ? 'Tudo lido' : 'Nenhuma conversa aqui'}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              {busca ? 'Tente outro nome ou parte do telefone.'
                : etiqueta ? 'Nenhuma conversa com esta etiqueta neste filtro.'
                : filtro === 'sem_resposta' ? 'Todos os clientes foram respondidos.'
                : filtro === 'nao_lidas' ? 'Nenhuma conversa com mensagem nova ou marcada como não lida.'
                : 'Quando um cliente escrever para o número da MeMude, a conversa aparece aqui.'}
            </p>
            {etiqueta && aoEtiqueta && (
              <button type="button" onClick={() => aoEtiqueta(null)} className="mt-3 rounded-full border-[1.5px] border-primary px-4 py-1.5 text-sm font-bold text-primary">
                Mostrar todas as etiquetas
              </button>
            )}
          </div>
        ) : (
          conversas.map((c) => <ItemConversa key={c.id} c={c} ativa={c.id === ativa} agora={agora} aoAbrir={aoAbrir} acoes={acoes} />)
        )}
      </div>
    </div>
  );
}

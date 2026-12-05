import { Suspense, useCallback, useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { CalendarDays, CircleUserRound, House, Loader2, MessagesSquare, Users } from 'lucide-react';
import { useTheme } from 'next-themes';
import { cn } from '@/lib/utils';
import { useListaConversas, useTempoRealConversas } from '@/hooks/conversas/dados';
import { useConvites } from '@/hooks/conversas/useConvites';
import { useMensagensDoServiceWorker } from '@/hooks/conversas/usePush';
import { ConviteNovo } from '@/components/app/ConviteNovo';
import { BotaoAjuda, PedirAjuda } from '@/components/app/PedirAjuda';
import { RetornoDaVisita } from '@/components/app/RetornoDaVisita';
import type { VisitaParaContar } from '@/hooks/conversas/app';
import { useTelaLarga } from '@/hooks/useTelaLarga';
import { MenuLateral } from '@/components/app/MenuLateral';
import { lazyComRecarga } from '@/lib/recarregarVersao';
import type { ConversaItem } from '@/lib/conversas/tipos';
import AppInicio from './AppInicio';

// Telas sob demanda; se um deploy novo apagou o arquivo antigo, a página recarrega em vez de quebrar
const AppConversas = lazyComRecarga(() => import('./AppConversas'));
const AppChat = lazyComRecarga(() => import('./AppChat'));
const AppAgenda = lazyComRecarga(() => import('./AppAgenda'));
const AppClientes = lazyComRecarga(() => import('./AppClientes'));
const AppImoveis = lazyComRecarga(() => import('./AppImoveis'));
const AppPerfil = lazyComRecarga(() => import('./AppPerfil'));
const AppComissoes = lazyComRecarga(() => import('./AppComissoes'));

// Mesmas cinco abas do app MeMude Corretor, adaptadas ao atendimento
const ABAS = [
  { to: '/app', rotulo: 'Início', icone: House, fim: true },
  { to: '/app/conversas', rotulo: 'Conversas', icone: MessagesSquare },
  { to: '/app/agenda', rotulo: 'Agenda', icone: CalendarDays },
  { to: '/app/clientes', rotulo: 'Clientes', icone: Users },
  { to: '/app/perfil', rotulo: 'Meu perfil', icone: CircleUserRound },
];

function Carregando() {
  return <div className="flex flex-1 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-primary" /></div>;
}

type Lista = { conversas: ConversaItem[]; carregando: boolean; erro: boolean; tentar: () => void };

/** Computador: lista de conversas à esquerda e a conversa aberta à direita (sem trocar de tela). */
function ConversasDuasColunas(props: Lista) {
  const { id } = useParams<{ id: string }>();
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex w-[380px] shrink-0 flex-col border-r border-mm-borda-suave xl:w-[420px]">
        <AppConversas {...props} ativaId={id} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col bg-muted/30">
        {id ? <AppChat key={id} /> : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-mm-lilas text-primary"><MessagesSquare className="h-8 w-8" aria-hidden /></span>
            <p className="text-lg font-bold">Escolha uma conversa</p>
            <p className="max-w-xs text-sm text-muted-foreground">Seus clientes aparecem à esquerda. As mensagens saem pelo WhatsApp da MeMude.</p>
          </div>
        )}
      </div>
    </div>
  );
}

/** App do corretor: uma tela por vez, barra inferior, feito para o polegar. Também funciona no computador. */
export default function AppCorretor() {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const noChat = pathname.startsWith('/app/c/');
  const { data: conversas = [], isLoading: carregando, isError: erro, refetch } = useListaConversas('minhas', '');
  const { data: convites = [] } = useConvites(true);
  useTempoRealConversas();
  useMensagensDoServiceWorker();

  const [ajuda, setAjuda] = useState(false);
  // Com o chamado de cliente novo na tela, as gavetas do app esperam (sem perder o que foi digitado) e voltam depois
  const [conviteNaTela, setConviteNaTela] = useState(false);
  const larga = useTelaLarga();
  const rotaConversas = pathname.startsWith('/app/conversas') || noChat;
  // "Como foi a visita?": uma gaveta só no app inteiro (o "Contar" do Início e a cobrança 1 hora depois da visita)
  const [contando, setContando] = useState<VisitaParaContar | null>(null);
  const fecharContando = useCallback(() => setContando(null), []);
  const naoLidas = conversas.reduce((s, c) => s + (c.nao_lidas > 0 ? 1 : 0), 0);
  const lista = { conversas, carregando, erro, tentar: () => { refetch(); } };

  // /app?convite=… (notificação ou tela Hoje) abre aquele convite em tela cheia, mesmo com o prazo esgotado
  const [conviteAberto, setConviteAberto] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(search);
    const id = params.get('convite');
    if (!id) return;
    setConviteAberto(id);
    params.delete('convite');
    navigate({ pathname, search: params.toString() ? `?${params}` : '' }, { replace: true });
  }, [search, pathname, navigate]);
  // Identidade visual do app MeMude no documento inteiro (janelas, gavetas e avisos abrem fora desta árvore)
  useEffect(() => {
    document.documentElement.classList.add('tema-memude');
    return () => document.documentElement.classList.remove('tema-memude');
  }, []);
  // Barra do sistema no tom do app (#FAF9FD no claro); volta ao roxo do Connect ao sair
  const { resolvedTheme } = useTheme();
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) return;
    const antes = meta.content;
    meta.content = resolvedTheme === 'dark' ? '#110d1d' : '#FAF9FD';
    return () => { meta.content = antes; };
  }, [resolvedTheme]);
  // Ícone do app com contador (Android/desktop que suportam)
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (naoLidas) nav.setAppBadge?.(naoLidas).catch(() => undefined); else nav.clearAppBadge?.().catch(() => undefined);
  }, [naoLidas]);

  return (
    // Celular: tela cheia. Tablet: moldura de celular centralizada. Computador: menu lateral + conteúdo na largura certa.
    <div className="tema-memude relative flex h-[100dvh] overflow-hidden bg-background text-foreground md:max-lg:sombra-elevada md:max-lg:mx-auto md:max-lg:max-w-[480px] md:max-lg:border-x md:max-lg:border-mm-borda-suave">
      {larga && <MenuLateral abas={ABAS} naoLidas={naoLidas} aoPedirAjuda={() => setAjuda(true)} />}
      <div className="relative flex min-w-0 flex-1 flex-col">
      <RetornoDaVisita contando={contando} aoFecharContando={fecharContando} noChat={noChat} aoPedirAjuda={() => setAjuda(true)}
        pausado={conviteNaTela || ajuda} />
      <main data-sob-convite className={cn('flex min-h-0 flex-1 flex-col', larga && !rotaConversas && 'mx-auto w-full max-w-4xl')}>
        <Suspense fallback={<Carregando />}>
          <Routes>
            <Route index element={<AppInicio {...lista} aoContar={setContando} />} />
            <Route path="conversas" element={larga ? <ConversasDuasColunas {...lista} /> : <AppConversas {...lista} />} />
            <Route path="c/:id" element={larga ? <ConversasDuasColunas {...lista} /> : <AppChat />} />
            <Route path="agenda" element={<AppAgenda />} />
            <Route path="clientes" element={<AppClientes {...lista} />} />
            <Route path="imoveis" element={<AppImoveis />} />
            <Route path="perfil" element={<AppPerfil />} />
            <Route path="comissoes" element={<AppComissoes />} />
            {/* Endereços antigos (notificações e atalhos já instalados) */}
            <Route path="hoje" element={<Navigate to="/app/agenda" replace />} />
            <Route path="funil" element={<Navigate to="/app/clientes" replace />} />
            <Route path="eu" element={<Navigate to="/app/perfil" replace />} />
            <Route path="*" element={<Navigate to="/app" replace />} />
          </Routes>
        </Suspense>
      </main>

      {!noChat && !larga && (
        <BotaoAjuda aoTocar={() => setAjuda(true)} className="absolute bottom-[calc(80px+env(safe-area-inset-bottom))] right-4 z-30" />
      )}
      <PedirAjuda aberto={ajuda && !conviteNaTela} aoFechar={() => setAjuda(false)} />

      {!noChat && !larga && (
        <nav data-sob-convite className="grid shrink-0 grid-cols-5 border-t border-mm-borda-suave bg-card pb-[env(safe-area-inset-bottom)]" aria-label="Navegação do app">
          {ABAS.map((a) => (
            <NavLink key={a.to} to={a.to} end={a.fim}
              className={({ isActive }) => cn('relative flex h-[68px] flex-col items-center justify-center gap-1 text-[11px] transition active:scale-95',
                isActive ? 'font-bold text-primary' : 'font-semibold text-muted-foreground')}>
              {({ isActive }) => (
                <>
                  <a.icone className="h-6 w-6" strokeWidth={isActive ? 2 : 1.8} aria-hidden />
                  {a.rotulo}
                  {a.to === '/app/conversas' && naoLidas > 0 && (
                    <span className="absolute right-[calc(50%-1.5rem)] top-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-mm-acao px-1 text-[10px] font-extrabold text-white">
                      {naoLidas}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>
      )}

      </div>

      <ConviteNovo convites={convites} abrirId={conviteAberto} aoFecharAberto={() => setConviteAberto(null)} aoAceitar={(id) => navigate(id ? `/app/c/${id}` : '/app/agenda')}
        aoMudarVisivel={setConviteNaTela} />
    </div>
  );
}

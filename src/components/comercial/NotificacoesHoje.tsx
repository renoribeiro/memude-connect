import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatDistanceToNow } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { AlertTriangle, BellRing, Check, CheckCheck, MessagesSquare, UserRound } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { iconeNotificacao } from '@/components/notifications/NotificationSystem';
import { CHAVE_NOTIFICACOES, destinoNotificacao, useMarcarLidas, useNotificacoes } from '@/hooks/useNotificacoes';
import { useAlertas, useResolverAlerta } from '@/hooks/conversas/dados';
import { TIPO_ALERTA } from '@/lib/conversas/tipos';

const quando = (iso: string) => formatDistanceToNow(new Date(iso), { addSuffix: true, locale: ptBR });

const LIMITE = 4;

/**
 * Central de notificações da tela Hoje: visita realizada, cliente não veio, corretor aceitou, pedido de ajuda,
 * corretor que ainda não contou como foi. Mostra só o que está pendente: o que foi visto ou resolvido
 * (o banco marca sozinho quando o assunto se resolve) sai da lista e fica em "Ver histórico" por 30 dias.
 */
export function NotificacoesHoje() {
  const navegar = useNavigate();
  const qc = useQueryClient();
  const { data: todasNotificacoes = [], isLoading } = useNotificacoes();
  const marcar = useMarcarLidas();
  const [historico, setHistorico] = useState(false);
  const [todas, setTodas] = useState(false);
  const naoLidas = todasNotificacoes.filter((n) => !n.read);
  const lista = historico ? todasNotificacoes : naoLidas;
  const visiveis = todas ? lista : lista.slice(0, LIMITE);

  // Ao abrir a tela, tira o que já se resolveu com o tempo (ex.: lembrete de visita que já começou)
  useEffect(() => {
    supabase.rpc('notificacoes_limpar_resolvidas' as never).then(({ data }) => {
      if (Number(data) > 0) qc.invalidateQueries({ queryKey: CHAVE_NOTIFICACOES });
    });
  }, [qc]);

  return (
    <section className={cn('overflow-hidden rounded-xl border bg-card shadow-sm', naoLidas.length > 0 && 'border-primary/40')} aria-label="Notificações">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <BellRing className="h-4 w-4 text-primary" aria-hidden />
        <h2 className="text-sm font-semibold">Notificações</h2>
        {naoLidas.length > 0 && <span className="rounded-full bg-primary px-2 text-xs font-semibold text-primary-foreground tabular-nums">{naoLidas.length} nova{naoLidas.length > 1 ? 's' : ''}</span>}
        {naoLidas.length > 0 && (
          <Button size="sm" variant="ghost" className="ml-auto h-7" disabled={marcar.isPending} onClick={() => marcar.mutate(naoLidas.map((n) => n.id))}>
            <CheckCheck className="h-4 w-4" /> Marcar como lidas
          </Button>
        )}
      </header>
      {isLoading ? <div className="space-y-2 p-4"><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
        : !lista.length ? (
          <p className="px-4 py-3 text-center text-sm text-muted-foreground">
            Nada pendente. O que for resolvido sai daqui sozinho.
            {todasNotificacoes.length > 0 && (
              <button type="button" onClick={() => setHistorico(true)} className="ml-1 font-medium text-primary hover:underline">Ver histórico</button>
            )}
          </p>
        ) : (
          <>
            <ul className="divide-y">
              {visiveis.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => { if (!n.read) marcar.mutate([n.id]); navegar(destinoNotificacao(n)); }}
                    className={cn('flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-muted/60', !n.read && 'bg-primary/[0.04]')}>
                    <span className="mt-0.5 shrink-0">{iconeNotificacao(n)}</span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-sm', !n.read ? 'font-semibold' : 'font-medium')}>{n.title}</span>
                      <span className="line-clamp-2 block text-sm text-muted-foreground">{n.message}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">{quando(n.created_at)}</span>
                    </span>
                    {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-label="Não lida" />}
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex border-t text-sm font-medium">
              {lista.length > LIMITE && (
                <button type="button" onClick={() => setTodas((t) => !t)} className="flex-1 px-4 py-2 text-primary hover:bg-muted/60">
                  {todas ? 'Mostrar menos' : `Ver mais ${lista.length - LIMITE}`}
                </button>
              )}
              <button type="button" onClick={() => { setHistorico((h) => !h); setTodas(false); }} className="flex-1 px-4 py-2 text-muted-foreground hover:bg-muted/60">
                {historico ? 'Só as pendentes' : 'Ver histórico'}
              </button>
            </div>
          </>
        )}
    </section>
  );
}

/** Alertas das conversas (os mesmos da aba Alertas): sem resposta, sinal de compra, pedido de ajuda… */
export function AlertasHoje() {
  const { data: alertas = [] } = useAlertas();
  const resolver = useResolverAlerta();
  const [todos, setTodos] = useState(false);
  const ids = useMemo(() => [...new Set(alertas.map((a) => a.responsavel_id ?? a.solicitante_id).filter(Boolean))].sort() as string[], [alertas]);
  const { data: nomes } = useQuery({
    queryKey: ['comercial', 'nomes-responsaveis', ids],
    enabled: ids.length > 0,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data } = await supabase.from('profiles').select('user_id, first_name, last_name').in('user_id', ids);
      return new Map((data ?? []).map((p) => [p.user_id, [p.first_name, p.last_name].filter(Boolean).join(' ').trim()]));
    },
  });
  if (!alertas.length) return null;
  const visiveis = todos ? alertas : alertas.slice(0, 5);
  const responsavel = (id: string | null) => (id ? nomes?.get(id)?.split(' ').slice(0, 2).join(' ') || 'Equipe' : 'Sem responsável');
  return (
    <section className="overflow-hidden rounded-xl border border-amber-200 bg-card shadow-sm" aria-label="Alertas das conversas">
      <header className="flex items-center gap-2 border-b px-4 py-3">
        <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden />
        <h2 className="text-sm font-semibold">Alertas das conversas</h2>
        <span className="rounded-full bg-amber-100 px-2 text-xs font-semibold text-amber-800 tabular-nums">{alertas.length}</span>
        <Link to="/conversas?aba=alertas" className="ml-auto text-xs font-medium text-primary hover:underline">Ver todos</Link>
      </header>
      <ul className="divide-y">
        {visiveis.map((a) => (
          <li key={a.id} className="flex items-center gap-2 pr-3 hover:bg-muted/60">
            <Link to={a.conversa_id ? `/conversas?c=${a.conversa_id}` : '/conversas?aba=alertas'} className="flex min-w-0 flex-1 items-start gap-3 py-3 pl-4">
              <MessagesSquare className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{a.titulo}</span>
                <span className="block truncate text-xs text-muted-foreground">{TIPO_ALERTA[a.tipo]?.rotulo ?? a.tipo}{a.detalhe ? ` · ${a.detalhe}` : ''} · {quando(a.criado_em)}</span>
              </span>
            </Link>
            <span className="inline-flex max-w-[11rem] shrink-0 items-center gap-1 truncate rounded-full bg-muted px-2 py-0.5 text-xs font-medium" title="Responsável">
              <UserRound className="h-3 w-3 shrink-0" aria-hidden />
              <span className="truncate">{responsavel(a.responsavel_id ?? a.solicitante_id)}</span>
            </span>
            <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title="Marcar como resolvido" aria-label="Marcar como resolvido"
              disabled={resolver.isPending} onClick={() => resolver.mutate(a.id)}>
              <Check className="h-4 w-4" />
            </Button>
          </li>
        ))}
      </ul>
      {alertas.length > 5 && (
        <button type="button" onClick={() => setTodos((t) => !t)} className="w-full border-t px-4 py-2 text-sm font-medium text-primary hover:bg-muted/60">
          {todos ? 'Mostrar menos' : `Ver mais ${alertas.length - 5}`}
        </button>
      )}
    </section>
  );
}

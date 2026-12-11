import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { AlertTriangle, WifiOff } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

/**
 * Faixa no topo de todas as telas da equipe quando um chip do WhatsApp (MeMude Conversas) está desconectado.
 * Os dois fora: URGENTE (vermelho), nada é enviado nem recebido. Um fora: atenção (âmbar), só o outro funciona.
 * O status vem em tempo real do webhook da Evolution e é conferido a cada 5 min pelo servidor.
 */
export function AvisoChips() {
  const { isAdmin, isComercial } = useAuth();
  const equipe = isAdmin || isComercial;
  const { data: chips = [] } = useQuery({
    queryKey: ['chips-status'],
    enabled: equipe,
    refetchInterval: 60_000,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('conv_numeros').select('id, nome, status').eq('ativo', true);
      if (error) throw error;
      return data ?? [];
    },
  });
  if (!equipe || !chips.length) return null;
  const fora = chips.filter((c) => c.status === 'desconectado');
  if (!fora.length) return null;
  const todos = fora.length === chips.length;
  const nomes = fora.map((c) => c.nome).join(' e ');
  const acao = isAdmin
    ? <Link to="/conversas?aba=numeros" className="shrink-0 rounded-full bg-white/95 px-3 py-1 text-xs font-bold text-rose-700 hover:bg-white">Reconectar</Link>
    : <span className="shrink-0 text-xs font-semibold opacity-90">Avise o administrador</span>;

  return todos ? (
    <div role="alert" className="flex shrink-0 items-center gap-3 bg-rose-600 px-4 py-2.5 text-sm text-white">
      <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1"><strong>URGENTE:</strong> {chips.length === 1 ? 'o chip' : 'os chips'} do WhatsApp {chips.length === 1 ? 'está desconectado' : 'estão desconectados'} ({nomes}). Nenhuma mensagem do Connect está sendo enviada ou recebida.</p>
      {acao}
    </div>
  ) : (
    <div role="status" className="flex shrink-0 items-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-900">
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1"><strong>Chip {nomes} desconectado.</strong> As mensagens desse número não saem nem chegam; os avisos automáticos seguem pelo outro chip.</p>
      {isAdmin
        ? <Link to="/conversas?aba=numeros" className="shrink-0 text-xs font-bold text-amber-900 underline">Reconectar</Link>
        : <span className="shrink-0 text-xs font-semibold">Avise o administrador</span>}
    </div>
  );
}

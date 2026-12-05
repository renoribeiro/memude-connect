import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import type { Convite } from '@/lib/conversas/tipos';
import { cc } from './dados';

/** Erro de permissão (quem não é corretor): não tem convites. Qualquer outro erro (internet) não apaga a lista. */
const semPermissao = (e: { code?: string; message?: string }) => e.code === '42501' || /acesso/i.test(e.message ?? '');

/** Convites pendentes do corretor, com tempo real (o banco avisa quando a SDR manda um cliente). */
export function useConvites(ativo: boolean) {
  const qc = useQueryClient();
  const { profile, isCorretor } = useAuth();
  const consulta = useQuery({
    queryKey: cc.convites,
    enabled: ativo,
    refetchInterval: 30_000,
    queryFn: async (): Promise<Convite[]> => {
      const { data, error } = await supabase.rpc('corretor_meus_convites');
      if (error) {
        if (semPermissao(error)) return [];
        // Lança: o React Query mantém os convites que já estavam na tela até a próxima tentativa dar certo
        throw error;
      }
      return data ?? [];
    },
  });
  // Id do corretor, para o tempo real ouvir só os convites dele (e não a tabela inteira)
  const { data: corretorId } = useQuery({
    queryKey: ['conversas', 'meu-corretor-id', profile?.id],
    enabled: ativo && !!profile?.id && isCorretor,
    staleTime: Infinity,
    queryFn: async () => {
      const { data } = await supabase.from('corretores').select('id').eq('profile_id', profile!.id).is('deleted_at', null).maybeSingle();
      return data?.id ?? null;
    },
  });
  useEffect(() => {
    // Só corretor recebe convites; espera saber o id para filtrar (sem id encontrado, ouve sem filtro como antes)
    if (!ativo || !isCorretor || corretorId === undefined) return;
    const canal = supabase.channel(`convites-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'visita_convites', ...(corretorId ? { filter: `corretor_id=eq.${corretorId}` } : {}),
      }, () => qc.invalidateQueries({ queryKey: cc.convites }))
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [ativo, isCorretor, corretorId, qc]);
  return consulta;
}

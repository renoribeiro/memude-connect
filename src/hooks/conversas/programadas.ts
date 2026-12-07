// "Programar envio": mensagens programadas da conversa (lista com tempo real e ações).
// Tudo passa por funções do banco; o envio na hora marcada é da Edge Function conversas-programadas (pg_cron).
import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { chamarFuncao, mensagemErro } from '@/lib/conversas/servidor';
import { quandoProgramada } from '@/lib/conversas/programar';
import { cc } from './dados';

export interface MensagemProgramada {
  id: string;
  conversa_id: string;
  texto: string;
  enviar_em: string;
  tentar_em: string;
  status: 'agendada' | 'enviando' | 'erro';
  tentativas: number;
  erro: string | null;
  autor_id: string;
  autor_nome: string | null;
  criado_em: string;
  pode_editar: boolean;
  pode_cancelar: boolean;
}

export const chaveProgramadas = (conversaId: string) => ['conversas', 'programadas', conversaId] as const;

const rpc = async (nome: string, args: Record<string, unknown>) => {
  const { data, error } = await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(nome, args);
  if (error) throw error;
  return data;
};

/** Programadas pendentes da conversa (agendadas, saindo e não enviadas), atualizadas em tempo real. */
export function useMensagensProgramadas(conversaId: string | null) {
  const qc = useQueryClient();
  const consulta = useQuery({
    queryKey: chaveProgramadas(conversaId ?? '-'),
    enabled: !!conversaId,
    // Conferência de segurança caso o tempo real caia (só enquanto há programadas)
    refetchInterval: (q) => ((q.state.data as MensagemProgramada[] | undefined)?.length ? 60_000 : false),
    queryFn: async () => ((await rpc('mensagens_programadas_listar', { p_conversa: conversaId })) ?? []) as MensagemProgramada[],
  });

  useEffect(() => {
    if (!conversaId) return;
    const canal = supabase.channel(`programadas-${conversaId}-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mensagens_programadas', filter: `conversa_id=eq.${conversaId}` }, () => {
        qc.invalidateQueries({ queryKey: chaveProgramadas(conversaId) });
        // Envio com falha apaga a saída pendente do chat: recarrega as mensagens para a bolha sumir
        qc.invalidateQueries({ queryKey: cc.msgs(conversaId) });
      })
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [conversaId, qc]);

  return consulta;
}

function useAcaoProgramada<A extends { conversaId: string }>(fn: (a: A) => Promise<unknown>, sucesso?: (a: A) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (_d, a) => { if (sucesso) toast.success(sucesso(a)); },
    onError: (e) => toast.error(mensagemErro(e)),
    onSettled: (_d, _e, a) => qc.invalidateQueries({ queryKey: chaveProgramadas(a.conversaId) }),
  });
}

export const useProgramarMensagem = () => useAcaoProgramada(
  (a: { conversaId: string; texto: string; enviarEm: number }) =>
    rpc('mensagem_programada_criar', { p_conversa: a.conversaId, p_texto: a.texto, p_enviar_em: new Date(a.enviarEm).toISOString() }),
  (a) => `Mensagem programada para ${quandoProgramada(a.enviarEm)}`,
);

export const useEditarProgramada = () => useAcaoProgramada(
  (a: { conversaId: string; id: string; texto: string; enviarEm: number }) =>
    rpc('mensagem_programada_editar', { p_id: a.id, p_texto: a.texto, p_enviar_em: new Date(a.enviarEm).toISOString() }),
  (a) => `Programada para ${quandoProgramada(a.enviarEm)}`,
);

export const useCancelarProgramada = () => useAcaoProgramada(
  (a: { conversaId: string; id: string }) => rpc('mensagem_programada_cancelar', { p_id: a.id }),
  () => 'Mensagem programada cancelada',
);

/** "Enviar agora" e "Tentar de novo": a Edge Function confere a permissão e envia na hora. */
export function useEnviarProgramadaAgora() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { conversaId: string; id: string }) => {
      const r = await chamarFuncao<{ ok: boolean; status?: string; erro?: string | null }>('conversas-programadas', { id: a.id });
      if (r?.ok) return;
      if (r?.status === 'enviando') { toast.info('A mensagem já está saindo.'); return; }
      if (r?.status === 'cancelada') throw new Error(r.erro || 'A mensagem foi cancelada.');
      // Continua na fila (número desconectado, limite por minuto) ou falhou no WhatsApp
      toast.warning(r?.erro || 'A mensagem não saiu agora. Ela continua programada.');
    },
    onError: (e) => toast.error(mensagemErro(e)),
    onSettled: (_d, _e, a) => {
      qc.invalidateQueries({ queryKey: chaveProgramadas(a.conversaId) });
      qc.invalidateQueries({ queryKey: cc.msgs(a.conversaId) });
      qc.invalidateQueries({ queryKey: ['conversas', 'lista'] });
    },
  });
}

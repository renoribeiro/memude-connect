// Kit de recepção, telefones clicáveis e conversa de anotações (só a equipe comercial).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { chamarFuncao, mensagemErro } from '@/lib/conversas/servidor';
import type { MensagemKit } from '../../../supabase/functions/_shared/recepcao-kit';

export interface KitRecepcao {
  /** site: lido agora; cache: lido antes e o post não mudou; cadastro: o site não respondeu (kit básico do Connect) */
  fonte: 'site' | 'cache' | 'cadastro';
  empreendimento: { id: string; nome: string };
  mensagens: MensagemKit[];
  avisos: string[];
  erro: string | null;
  gerado_em: string;
}

const chaveKit = (id: string | null) => ['conversas', 'recepcao', id] as const;

export function useKitRecepcao(empreendimentoId: string | null) {
  return useQuery({
    queryKey: chaveKit(empreendimentoId),
    enabled: !!empreendimentoId,
    staleTime: 10 * 60_000,
    // Voltar para a aba não pode apagar o que a SDR editou no kit
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    queryFn: () => chamarFuncao<KitRecepcao>('conversas-recepcao', { empreendimento_id: empreendimentoId }),
  });
}

/** "Gerar de novo": lê o site outra vez mesmo que o post não tenha mudado. */
export function useGerarKitDeNovo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (empreendimentoId: string) => chamarFuncao<KitRecepcao>('conversas-recepcao', { empreendimento_id: empreendimentoId, forcar: true }),
    onSuccess: (kit, id) => qc.setQueryData(chaveKit(id), kit),
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

// ===== Textos do kit salvos pela equipe (padrão por empreendimento; qualificação e MCMV valem para todos) =====
export interface TextoSalvo { id: string; empreendimento_id: string | null; mensagem: string; texto: string; editado_por: string | null; editado_em: string }
const chaveTextos = (id: string | null) => ['conversas', 'recepcao-textos', id] as const;

export function useTextosRecepcao(empreendimentoId: string | null) {
  return useQuery({
    queryKey: chaveTextos(empreendimentoId),
    enabled: !!empreendimentoId,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await (supabase.from as unknown as (t: string) => ReturnType<typeof supabase.from>)('recepcao_textos')
        .select('id, empreendimento_id, mensagem, texto, editado_por, editado_em')
        .or(`empreendimento_id.eq.${empreendimentoId},empreendimento_id.is.null`);
      if (error) throw error;
      return (data ?? []) as unknown as TextoSalvo[];
    },
  });
}

/** Salva (ou volta ao texto do site, com texto null) o padrão de uma mensagem do kit. */
export function useSalvarTextoRecepcao() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { empreendimentoId: string; mensagem: string; texto: string | null }) => a.texto == null
      ? rpc<void>('recepcao_texto_restaurar', { p_empreendimento: a.empreendimentoId, p_mensagem: a.mensagem })
      : rpc<void>('recepcao_texto_salvar', { p_empreendimento: a.empreendimentoId, p_mensagem: a.mensagem, p_texto: a.texto }),
    onSuccess: (_d, a) => {
      qc.invalidateQueries({ queryKey: ['conversas', 'recepcao-textos'] });
      toast.success(a.texto == null ? 'Voltou ao texto do site' : 'Texto salvo como padrão');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

export function useEmpreendimentosAtivos(ativo: boolean) {
  return useQuery({
    queryKey: ['conversas', 'empreendimentos-ativos'],
    enabled: ativo,
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('empreendimentos').select('id, nome').eq('ativo', true).order('nome').limit(2000);
      if (error) throw error;
      return data ?? [];
    },
  });
}

const rpc = async <T>(nome: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(nome, args);
  if (error) throw error;
  return data as T;
};

/** Conversa mais recente com o telefone (null se ainda não existe). */
export const conversaPorTelefone = (telefone: string) => rpc<string | null>('conversa_por_telefone', { p_telefone: telefone });

/** Começa (ou reabre) a conversa com um telefone, com ou sem lead no CRM. */
export function useIniciarPorTelefone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { telefone: string; nome?: string | null }) =>
      rpc<string>('conversa_iniciar_telefone', { p_telefone: a.telefone, p_nome: a.nome?.trim() || null, p_numero: null }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversas', 'lista'] }),
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

/** A conversa é a de anotações do número ("Mensagens para mim")? */
/** A conversa é a de anotações do número? null enquanto não se sabe (aí nada de enviar, programar ou kit). */
export function useEhAnotacoes(conversaId: string | null): boolean | null {
  return useConferirAnotacoes(conversaId).anotacoes;
}

/** Igual a useEhAnotacoes, com o estado da conferência (carregando / falhou) e como tentar de novo. */
export function useConferirAnotacoes(conversaId: string | null) {
  const { data, isError, isFetching, refetch } = useQuery({
    queryKey: ['conversas', 'anotacoes', conversaId],
    enabled: !!conversaId,
    staleTime: Infinity,
    retry: 2,
    queryFn: async () => {
      const { data: linha, error } = await supabase.from('conversas').select('anotacoes' as never).eq('id', conversaId!).maybeSingle();
      if (error) throw error;
      return !!(linha as { anotacoes?: boolean } | null)?.anotacoes;
    },
  });
  const anotacoes: boolean | null = conversaId ? data ?? null : false;
  return { anotacoes, falhou: anotacoes == null && isError, tentando: isFetching, tentar: refetch };
}

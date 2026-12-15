import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { daquiDiasISO, hojeISO } from '@/lib/conversas/agenda';
import { mensagemErro } from '@/lib/conversas/servidor';
import { cc } from './dados';

/** Atividades pendentes do corretor (lembretes, retornos, tarefas da visita). */
export function useAtividades() {
  return useQuery({
    queryKey: cc.atividades,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('minhas_atividades');
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useConcluirAtividade() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('minha_atividade_concluir', { p_tarefa: id });
      if (error) throw error;
    },
    onSuccess: () => { toast.success('Atividade concluída'); qc.invalidateQueries({ queryKey: cc.atividades }); },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

/** Visita do corretor como o app precisa (vem de corretor_minhas_visitas: só as dele, com o nome do cliente). */
export interface VisitaApp {
  id: string; data_visita: string; horario_visita: string; status: string; online?: boolean | null;
  local_nome?: string | null; meeting_address?: string | null; meeting_neighborhood?: string | null; lead_id: string | null;
  leads: { nome: string | null } | null; empreendimentos: { nome: string | null; imagem_url: string | null } | null;
  /** Perfil do cliente que a equipe escreveu ao agendar (vem depois da migração 20261204170000; antes, fica vazio). */
  customer_profile?: string | null;
}

async function minhasVisitas(de: string, ate: string, status: string[], semResultado = false): Promise<VisitaApp[]> {
  const { data, error } = await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(
    'corretor_minhas_visitas', { p_de: de, p_ate: ate, p_status: status, p_sem_resultado: semResultado });
  if (error) throw error;
  return (data ?? []) as VisitaApp[];
}

/** Visitas do corretor de hoje até daqui 7 dias (só as dele, mesmo para quem também é da equipe). */
export function useMinhasVisitas() {
  return useQuery({
    queryKey: ['conversas', 'minhas-visitas'],
    // A SDR pode remarcar ou cancelar a qualquer momento, e a virada do dia muda o "hoje"
    refetchInterval: 60_000,
    queryFn: () => minhasVisitas(hojeISO(), daquiDiasISO(7), ['agendada', 'confirmada', 'aguardando_corretor']),
  });
}
export type MinhaVisita = NonNullable<ReturnType<typeof useMinhasVisitas>['data']>[number];

/** Conversa de cada lead (para abrir o chat a partir da visita). */
export function useConversaDoLead(leadIds: (string | null)[]) {
  const ids = [...new Set(leadIds.filter(Boolean) as string[])].sort();
  return useQuery({
    queryKey: ['conversas', 'por-lead', ids.join(',')],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data } = await supabase.from('conversas').select('id, lead_id').in('lead_id', ids);
      return Object.fromEntries((data ?? []).map((c) => [c.lead_id, c.id])) as Record<string, string>;
    },
  });
}

/** Clientes do corretor com a próxima visita e o empreendimento. */
export function useMeusClientes() {
  return useQuery({
    queryKey: cc.clientes,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('corretor_meus_clientes');
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Visitas do corretor que já aconteceram e ainda esperam ele contar como foram (últimos 7 dias). */
export function useVisitasParaContar() {
  return useQuery({
    queryKey: ['conversas', 'visitas-para-contar'],
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const lista = await minhasVisitas(daquiDiasISO(-7), hojeISO(), ['agendada', 'confirmada', 'realizada'], true);
      const agora = Date.now();
      // Só depois que a visita começou (antes disso não há o que contar); mais recentes primeiro
      return lista
        .filter((v) => new Date(`${v.data_visita}T${String(v.horario_visita).slice(0, 5)}:00-03:00`).getTime() <= agora)
        .reverse();
    },
  });
}
export type VisitaParaContar = NonNullable<ReturnType<typeof useVisitasParaContar>['data']>[number];

export type ResultadoVisita = 'vai_comprar' | 'pensando' | 'nao_gostou' | 'quer_outros' | 'no_show' | 'desistiu';

const CHAVE_PARA_CONTAR = ['conversas', 'visitas-para-contar'] as const;
const CHAVE_MINHAS_VISITAS = ['conversas', 'minhas-visitas'] as const;

export function useRegistrarVisita() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ visita, resultado, observacao }: { visita: string; resultado: ResultadoVisita; observacao?: string }) => {
      const { data, error } = await supabase.rpc('corretor_registrar_visita', {
        p_visita: visita, p_resultado: resultado, p_observacao: observacao?.trim() || null,
      });
      if (error) throw error;
      return data as { volta_para_sdr?: boolean };
    },
    // A visita some da tela na hora: a gaveta fecha e não dá para enviar duas vezes
    onMutate: async ({ visita }) => {
      await Promise.all([qc.cancelQueries({ queryKey: CHAVE_PARA_CONTAR }), qc.cancelQueries({ queryKey: CHAVE_MINHAS_VISITAS })]);
      const antes = {
        paraContar: qc.getQueryData<VisitaParaContar[]>(CHAVE_PARA_CONTAR),
        minhas: qc.getQueryData<MinhaVisita[]>(CHAVE_MINHAS_VISITAS),
      };
      qc.setQueryData<VisitaParaContar[]>(CHAVE_PARA_CONTAR, (a) => a?.filter((v) => v.id !== visita));
      qc.setQueryData<MinhaVisita[]>(CHAVE_MINHAS_VISITAS, (a) => a?.filter((v) => v.id !== visita));
      return antes;
    },
    onSuccess: (r) => {
      toast.success(r?.volta_para_sdr ? 'Obrigado! A equipe da MeMude assume o cliente daqui.' : 'Obrigado! O cliente continua com você.');
    },
    onError: (e, _v, antes) => {
      if (antes) {
        qc.setQueryData(CHAVE_PARA_CONTAR, antes.paraContar);
        qc.setQueryData(CHAVE_MINHAS_VISITAS, antes.minhas);
      }
      toast.error(mensagemErro(e));
    },
    onSettled: () => {
      // Só o que muda com o retorno da visita (não recarrega mídias nem mensagens)
      for (const chave of [CHAVE_PARA_CONTAR, CHAVE_MINHAS_VISITAS, cc.clientes, cc.atividades, ['conversas', 'lista'], ['conversas', 'uma']]) {
        qc.invalidateQueries({ queryKey: chave });
      }
    },
  });
}

/**
 * "Foi remarcada / não aconteceu ainda": avisa a equipe pelo mesmo canal do "Pedir ajuda"
 * (alerta no Connect + notificação para o closer), com o cliente e a data da visita.
 */
export function useAvisarVisitaNaoAconteceu() {
  return useMutation({
    mutationFn: ({ visita, resumo }: { visita: Pick<VisitaParaContar, 'id' | 'lead_id'>; resumo: string }) =>
      avisarEquipe({ leadId: visita.lead_id, texto: `Visita remarcada ou que ainda não aconteceu: ${resumo}. Por favor, ajustem a agenda.` }),
    onSuccess: () => toast.success('A equipe foi avisada e vai ajustar a visita.'),
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

/**
 * Recado do corretor para a equipe da MeMude pelo canal do "Pedir ajuda" (alerta no Connect + notificação),
 * ligado à conversa do cliente quando houver. Usado em "Pedir para remarcar" e "Pedir nova visita".
 */
async function avisarEquipe({ leadId, conversaId, texto, assunto = 'duvida' }: {
  leadId?: string | null; conversaId?: string | null; texto: string; assunto?: 'fechamento' | 'comercial' | 'duvida';
}) {
  let conversa = conversaId ?? null;
  if (!conversa && leadId) {
    const { data } = await supabase.from('conversas').select('id').eq('lead_id', leadId).limit(1).maybeSingle();
    conversa = data?.id ?? null;
  }
  const { error } = await supabase.rpc('corretor_pedir_ajuda', {
    p_assunto: assunto, p_texto: texto.slice(0, 600), p_conversa: conversa, p_urgente: false,
  });
  if (error) throw error;
}

/** "Pedir para remarcar" (gaveta da visita) e "Pedir nova visita" (ficha do cliente): avisa a equipe com o pedido claro. */
export function usePedirEquipe() {
  return useMutation({
    mutationFn: (a: { leadId?: string | null; conversaId?: string | null; texto: string; aviso: string }) => avisarEquipe(a),
    onSuccess: (_r, a) => toast.success(a.aviso),
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

/**
 * Corretor reagenda a visita que já é dele (agendada ou confirmada): a nova visita já fica Agendada com ele,
 * o cliente recebe a nova data sozinho e a SDR que agendou e o closer são avisados.
 */
export function useReagendarVisita() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ visita, data, hora, motivo }: { visita: string; data: string; hora: string; motivo?: string }) => {
      const { data: r, error } = await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(
        'corretor_reagendar_visita', { p_visita: visita, p_data: data, p_hora: hora, p_motivo: motivo?.trim() || null });
      if (error) throw error;
      return r as { visita_id?: string };
    },
    onSuccess: () => toast.success('Visita reagendada. O cliente recebe a nova data e a equipe foi avisada.'),
    onError: (e) => toast.error(mensagemErro(e)),
    onSettled: () => {
      for (const chave of [CHAVE_MINHAS_VISITAS, CHAVE_PARA_CONTAR, cc.clientes, cc.atividades]) qc.invalidateQueries({ queryKey: chave });
    },
  });
}

/** Corretor cria um lembrete (tarefa na Agenda); o celular avisa na hora marcada. */
export function useCriarLembrete() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ titulo, quando, conversa, lead }: { titulo: string; quando: Date; conversa?: string | null; lead?: string | null }) => {
      const { error } = await supabase.rpc('minha_atividade_criar', {
        p_titulo: titulo.trim(), p_quando: quando.toISOString(), p_conversa: conversa ?? undefined, p_lead: lead ?? undefined,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: cc.atividades });
      toast.success('Lembrete criado. O celular avisa na hora.');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

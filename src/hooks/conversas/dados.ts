import { useCallback, useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { chamarFuncao, mensagemErro, subirAnexo, tipoDoArquivo } from '@/lib/conversas/servidor';
import { linkAssinado, midiaGuardada } from '@/lib/conversas/midia';
import type { ConversaItem, Filtro, Mensagem, MensagemLocal, Numero } from '@/lib/conversas/tipos';
import { alternarEtiqueta, type Etiqueta, type EtiquetaResumo } from '@/lib/conversas/etiquetas';

export const cc = {
  raiz: ['conversas'] as const,
  lista: (filtro: string, busca: string, etiqueta: string | null = null, numero: string | null = null) =>
    ['conversas', 'lista', filtro, busca, etiqueta, numero] as const,
  msgs: (id: string) => ['conversas', 'msgs', id] as const,
  sugestoes: (id: string) => ['conversas', 'sugestoes', id] as const,
  donos: (id: string) => ['conversas', 'donos', id] as const,
  alertas: ['conversas', 'alertas'] as const,
  numeros: ['conversas', 'numeros'] as const,
  respostas: ['conversas', 'respostas'] as const,
  clientes: ['conversas', 'clientes'] as const,
  convites: ['conversas', 'convites'] as const,
  atividades: ['conversas', 'atividades'] as const,
  etiquetas: ['conversas', 'etiquetas'] as const,
  marcas: (id: string) => ['conversas', 'marcas', id] as const,
};

// ===== Tempo real =====

/** Id da linha que mudou (evento de tempo real), para atualizar só aquela conversa. */
const idDoEvento = (p: { new?: unknown; old?: unknown }, campo: string) =>
  ((p.new as Record<string, unknown> | null)?.[campo] ?? (p.old as Record<string, unknown> | null)?.[campo]) as string | undefined;

/** Mantém listas, sugestões e alertas atualizados (um canal só por tela, com agrupamento de eventos). */
export function useTempoRealConversas(ativo = true) {
  const qc = useQueryClient();
  const { user, isComercial } = useAuth();
  const uid = user?.id;
  useEffect(() => {
    // Corretor: só as conversas dele (a equipe acompanha todas)
    if (!ativo || (!isComercial && !uid)) return;
    let espera: ReturnType<typeof setTimeout> | null = null;
    const pendentes = new Map<string, readonly unknown[]>();
    const agendar = (chave: readonly unknown[]) => {
      pendentes.set(JSON.stringify(chave), chave);
      if (espera) return;
      espera = setTimeout(() => {
        espera = null;
        for (const k of pendentes.values()) qc.invalidateQueries({ queryKey: k });
        pendentes.clear();
      }, 400);
    };
    const doCorretor = isComercial ? {} : { filter: `dono_id=eq.${uid}` };
    const canal = supabase.channel(`conversas-geral-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversas', ...doCorretor }, (p) => {
        agendar(['conversas', 'lista']);
        agendar(cc.clientes);
        // Só a conversa que mudou (não recarrega as outras abertas)
        const id = idDoEvento(p, 'id');
        agendar(id ? ['conversas', 'uma', id] : ['conversas', 'uma']);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ia_sugestoes' }, (p) => {
        const id = idDoEvento(p, 'conversa_id');
        agendar(id ? cc.sugestoes(id) : ['conversas', 'sugestoes']);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conv_alertas' }, () => agendar(cc.alertas))
      .subscribe();
    return () => {
      if (espera) clearTimeout(espera);
      supabase.removeChannel(canal);
    };
  }, [ativo, qc, isComercial, uid]);
}

function mesclar(qc: QueryClient, conversaId: string, nova: Mensagem) {
  qc.setQueryData<MensagemLocal[]>(cc.msgs(conversaId), (atual) => {
    if (!atual) return atual;
    const idx = atual.findIndex((m) => m.id === nova.id);
    if (idx >= 0) {
      const copia = atual.slice();
      copia[idx] = { ...copia[idx], ...nova, local: undefined };
      return copia;
    }
    // A mensagem otimista vira a real quando o servidor confirma
    const local = atual.findIndex((m) => m.local && m.autor_id === nova.autor_id && m.tipo === nova.tipo
      && (m.texto ?? '') === (nova.texto ?? '') && nova.origem === 'app');
    if (local >= 0) {
      const copia = atual.slice();
      if (copia[local].previaUrl) URL.revokeObjectURL(copia[local].previaUrl!);
      copia[local] = nova;
      return copia;
    }
    return [...atual, nova].sort((a, b) => a.criado_em.localeCompare(b.criado_em));
  });
}

/** Ordem dos tiques de entrega (o que não está aqui, como "erro", não é comparado). */
const ORDEM_STATUS = ['pendente', 'enviada', 'entregue', 'lida'];
const ordemStatus = (s: string | null | undefined) => ORDEM_STATUS.indexOf(s ?? '');

// ===== Lista e mensagens =====

/** A lista traz as conversas mais recentes até este limite (a tela avisa quando chega nele). */
export const LIMITE_LISTA = 300;

/** `etiqueta`: filtra por uma etiqueta da equipe (só a equipe vê etiquetas). */
export function useListaConversas(filtro: Filtro, busca: string, ativo = true, etiqueta: string | null = null, numero: string | null = null) {
  return useQuery({
    queryKey: cc.lista(filtro, busca, etiqueta, numero),
    enabled: ativo,
    placeholderData: (anterior) => anterior,
    // O tempo real já atualiza a lista a cada mudança; isto é só a conferência de segurança (economiza tráfego)
    refetchInterval: 5 * 60_000,
    queryFn: async (): Promise<ConversaItem[]> => {
      // p_etiqueta só vai quando há filtro (sem ele, a chamada é a mesma de antes)
      const args: Record<string, unknown> = { p_filtro: filtro, p_busca: busca || null, p_limite: LIMITE_LISTA };
      if (etiqueta) args.p_etiqueta = etiqueta;
      if (numero) args.p_numero = numero;
      return ((await rpc('conversas_listar', args)) as ConversaItem[] | null) ?? [];
    },
  });
}

/**
 * Quantos clientes esperam resposta (todas as conversas, não só o filtro aberto). A chave fica fora de
 * ['conversas', 'lista'] para não ser recarregada a cada evento do tempo real: confere a cada minuto.
 */
export function useContagemAguardando(ativo = true) {
  return useQuery({
    queryKey: ['conversas', 'contagem-aguardando'] as const,
    enabled: ativo,
    staleTime: 60_000,
    refetchInterval: 60_000,
    queryFn: async (): Promise<number> =>
      (((await rpc('conversas_listar', { p_filtro: 'sem_resposta', p_busca: null, p_limite: LIMITE_LISTA })) as unknown[] | null) ?? []).length,
  });
}

/** Mensagens da conversa com tempo real; `limite` cresce com "carregar anteriores". */
export function useMensagens(conversaId: string | null, limite = 120) {
  const qc = useQueryClient();
  const buscarAnteriores = useRef(false);
  const consulta = useQuery({
    queryKey: cc.msgs(conversaId ?? '-'),
    enabled: !!conversaId,
    queryFn: async (): Promise<MensagemLocal[]> => {
      const anteriores = buscarAnteriores.current;
      buscarAnteriores.current = false;
      const atual = qc.getQueryData<MensagemLocal[]>(cc.msgs(conversaId!)) ?? [];
      const maisAntiga = atual.find((m) => !m.local);
      const confirmadas = atual.filter((m) => !m.local).length;
      // "Carregar anteriores": busca só o trecho antes da mensagem mais antiga já na tela (não baixa a conversa de novo)
      if (anteriores && maisAntiga && confirmadas < limite) {
        const { data, error } = await supabase.from('mensagens').select('*').eq('conversa_id', conversaId!)
          .lt('criado_em', maisAntiga.criado_em).order('criado_em', { ascending: false }).limit(limite - confirmadas);
        if (error) throw error;
        // Lê a tela de novo depois da espera: o que chegou pelo tempo real enquanto buscava não se perde
        const agora = qc.getQueryData<MensagemLocal[]>(cc.msgs(conversaId!)) ?? atual;
        const jaNaTela = new Set(agora.map((m) => m.id));
        return [...((data ?? []).reverse() as MensagemLocal[]).filter((m) => !jaNaTela.has(m.id)), ...agora];
      }
      const { data, error } = await supabase.from('mensagens').select('*').eq('conversa_id', conversaId!)
        .order('criado_em', { ascending: false }).limit(limite);
      if (error) throw error;
      const servidor = (data ?? []).reverse() as MensagemLocal[];
      // Lê a tela de novo depois da espera (o tempo real pode ter trazido mensagens e tiques enquanto buscava)
      const naTela = qc.getQueryData<MensagemLocal[]>(cc.msgs(conversaId!)) ?? [];
      const confirmadasNaTela = new Map(naTela.filter((m) => !m.local).map((m) => [m.id, m]));
      const doServidor = new Set(servidor.map((s) => s.id));
      const ultimaDoServidor = servidor.length ? Date.parse(servidor[servidor.length - 1].criado_em) : -Infinity;
      // Mesma mensagem nos dois: fica o status mais adiantado (o tique não volta atrás)
      const mescladas = servidor.map((s) => {
        const t = confirmadasNaTela.get(s.id);
        return t && ordemStatus(s.status) >= 0 && ordemStatus(t.status) > ordemStatus(s.status) ? { ...s, status: t.status } : s;
      });
      // Chegaram pelo tempo real depois do retrato do servidor
      const novasDoTempoReal = [...confirmadasNaTela.values()].filter((m) => !doServidor.has(m.id) && Date.parse(m.criado_em) > ultimaDoServidor);
      const doServidorETempoReal = novasDoTempoReal.length
        ? [...mescladas, ...novasDoTempoReal].sort((a, b) => Date.parse(a.criado_em) - Date.parse(b.criado_em))
        : mescladas;
      // Mantém as bolhas otimistas que o servidor ainda não confirmou (enviando ou com erro antes de gravar)
      const locais = naTela.filter((m) => m.local && !doServidorETempoReal.some((s) =>
        s.origem === 'app' && s.autor_id === m.autor_id && s.tipo === m.tipo && (s.texto ?? '') === (m.texto ?? '')));
      return [...doServidorETempoReal, ...locais];
    },
  });
  const { refetch } = consulta;
  useEffect(() => {
    if (limite <= 120) return;
    buscarAnteriores.current = true;
    refetch();
  }, [limite, refetch]);

  useEffect(() => {
    if (!conversaId) return;
    const canal = supabase.channel(`conversa-${conversaId}-${Math.random().toString(36).slice(2)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'mensagens', filter: `conversa_id=eq.${conversaId}` },
        (p) => { if (p.new && 'id' in p.new) mesclar(qc, conversaId, p.new as Mensagem); })
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [conversaId, qc]);

  return consulta;
}

// O telefone e o jid do cliente não saem do banco pela API (permissão por coluna): a equipe lê por conversa_telefone,
// o corretor nunca. O corretor também não lê a tabela leads: o resumo do lead vem de conversa_lead_resumo (sem telefone).
const COLUNAS_CONVERSA = 'id, numero_id, lead_id, nome_contato, dono_id, dono_papel, etapa, funil_etapa, funil_fase, ultima_mensagem_em, ultima_previa, ultima_direcao, aguardando_desde, resumo_ia, temperatura, ia_pendente_desde, ia_analisada_em, arquivada, criada_em, ia_falta, foto_url, foto_em, arquivada_em, conv_numeros(nome, status)';
const SEL_EQUIPE = `${COLUNAS_CONVERSA}, leads(id, nome, status_atendimento, qualificacao, empreendimento_id, fonte, observacoes, empreendimentos(nome))` as const;
type LeadResumo = { id: string; nome: string; status_atendimento: string | null; qualificacao: unknown; empreendimento_id: string | null;
  fonte: string | null; observacoes: string | null; empreendimentos: { nome: string } | null };

export function useConversa(conversaId: string | null, conferirCada?: number) {
  const { isComercial } = useAuth();
  return useQuery({
    queryKey: ['conversas', 'uma', conversaId, isComercial],
    enabled: !!conversaId,
    // Quem perde a conversa (transferida) não recebe o evento em tempo real (RLS): confere de tempos em tempos
    refetchInterval: conferirCada,
    queryFn: async () => {
      const { data, error } = await supabase.from('conversas')
        .select((isComercial ? SEL_EQUIPE : COLUNAS_CONVERSA) as typeof SEL_EQUIPE)
        .eq('id', conversaId!).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      if (isComercial) {
        const tel = await rpc('conversa_telefone', { p_conversa: conversaId });
        return { ...data, telefone: (tel as string | null) ?? '' };
      }
      const lead = await rpc('conversa_lead_resumo', { p_conversa: conversaId });
      return { ...data, leads: (lead as LeadResumo | null) ?? null, telefone: '' };
    },
  });
}

// ===== Envio =====

export interface PedidoEnvio {
  conversaId: string; texto?: string; arquivo?: File; duracaoS?: number; respondeA?: Mensagem | null; nota?: boolean;
}

export function useEnviarMensagem() {
  const qc = useQueryClient();
  const { user, profile } = useAuth();
  return useMutation({
    mutationFn: async (p: PedidoEnvio) => {
      if (p.nota) {
        const { error } = await supabase.rpc('conversa_nota', { p_conversa: p.conversaId, p_texto: p.texto ?? '' });
        if (error) throw error;
        return;
      }
      let anexo: Awaited<ReturnType<typeof subirAnexo>> | null = null;
      if (p.arquivo) anexo = await subirAnexo(p.arquivo, user!.id);
      await chamarFuncao('conversas-enviar', {
        acao: 'enviar', conversa_id: p.conversaId, texto: p.texto ?? null,
        tipo: anexo ? tipoDoArquivo(anexo.mime) : 'texto',
        midia_path: anexo?.path, midia_mime: anexo?.mime, midia_nome: anexo?.nome, midia_bytes: anexo?.bytes,
        duracao_s: p.duracaoS ?? null, responde_a: p.respondeA?.id ?? null,
      });
    },
    onMutate: async (p) => {
      if (p.nota) return undefined;
      // Enviou antes da conversa terminar de carregar: a carga é cancelada aqui e refeita no fim do envio
      const semDados = qc.getQueryData(cc.msgs(p.conversaId)) === undefined;
      await qc.cancelQueries({ queryKey: cc.msgs(p.conversaId) });
      const local: MensagemLocal = {
        id: `local-${crypto.randomUUID()}`, conversa_id: p.conversaId, wa_id: null, direcao: 'saida',
        tipo: p.arquivo ? tipoDoArquivo(p.arquivo.type) : 'texto', texto: p.texto?.trim() || null,
        midia_path: null, midia_mime: p.arquivo?.type ?? null, midia_nome: p.arquivo?.name ?? null, midia_bytes: p.arquivo?.size ?? null,
        duracao_s: p.duracaoS ?? null, transcricao: null, autor_id: user?.id ?? null,
        autor_nome: [profile?.first_name, profile?.last_name].filter(Boolean).join(' '), origem: 'app', status: 'pendente',
        erro: null, responde_a: p.respondeA?.id ?? null, criado_em: new Date().toISOString(), local: true,
        previaUrl: p.arquivo ? URL.createObjectURL(p.arquivo) : undefined, arquivo: p.arquivo,
      };
      qc.setQueryData<MensagemLocal[]>(cc.msgs(p.conversaId), (a) => [...(a ?? []), local]);
      return { localId: local.id, semDados };
    },
    onError: (e, p, ctx) => {
      if (ctx?.localId) {
        qc.setQueryData<MensagemLocal[]>(cc.msgs(p.conversaId), (a) => (a ?? []).map((m) => (m.id === ctx.localId
          ? { ...m, status: 'erro', erro: mensagemErro(e) } : m)));
      }
      toast.error(mensagemErro(e));
      // Sem permissão (ex.: conversa transferida): atualiza quem é o dono para a tela reagir
      qc.invalidateQueries({ queryKey: ['conversas', 'uma', p.conversaId] });
    },
    onSettled: (_d, _e, p, ctx) => {
      qc.invalidateQueries({ queryKey: ['conversas', 'lista'] });
      if (ctx?.semDados) qc.invalidateQueries({ queryKey: cc.msgs(p.conversaId) });
      // Se o tempo real atrasar, a lista de mensagens é recarregada do servidor
      setTimeout(() => {
        const atual = qc.getQueryData<MensagemLocal[]>(cc.msgs(p.conversaId));
        if (atual?.some((m) => m.local && m.status !== 'erro')) qc.invalidateQueries({ queryKey: cc.msgs(p.conversaId) });
      }, 4000);
    },
  });
}

export function useReenviar() {
  return useMutation({
    mutationFn: (mensagemId: string) => chamarFuncao('conversas-enviar', { acao: 'reenviar', mensagem_id: mensagemId }),
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

/** Marca como lida no Connect e, para quem responde, também no WhatsApp do cliente (✓✓ azul). Uma vez por mensagem nova. */
export function useMarcarLida() {
  const qc = useQueryClient();
  const ultima = useRef<string | null>(null);
  return useCallback((conversaId: string, ultimaMensagemId: string, noWhatsApp: boolean) => {
    const chave = `${conversaId}:${ultimaMensagemId}:${noWhatsApp}`;
    if (ultima.current === chave) return;
    ultima.current = chave;
    supabase.rpc('conversa_marcar_lida', { p_conversa: conversaId }).then(() => {
      qc.invalidateQueries({ queryKey: ['conversas', 'lista'] });
      qc.invalidateQueries({ queryKey: cc.marcas(conversaId) });
    });
    if (noWhatsApp) chamarFuncao('conversas-enviar', { acao: 'lida', conversa_id: conversaId }).catch(() => undefined);
  }, [qc]);
}

// ===== Ações da conversa =====

// O que muda com uma ação na conversa (dono, etapa, funil, lead). Mídias, mensagens e números não são recarregados.
const CHAVES_DA_CONVERSA = ['lista', 'uma', 'clientes', 'funil', 'donos', 'alertas', 'por-lead', 'minhas-visitas'] as const;

/** Recarrega só as consultas `['conversas', <chave>, ...]` indicadas (em vez de tudo que começa com 'conversas'). */
function invalidarConversas(qc: QueryClient, chaves: readonly string[]) {
  return qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === cc.raiz[0] && chaves.includes(String(q.queryKey[1])) });
}

function useAcao<A>(fn: (a: A) => Promise<unknown>, sucesso?: string | ((a: A) => string), chaves: readonly string[] = CHAVES_DA_CONVERSA) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (_d, a) => {
      if (sucesso) toast.success(typeof sucesso === 'function' ? sucesso(a) : sucesso);
      invalidarConversas(qc, chaves);
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

const rpc = async (nome: string, args: Record<string, unknown>) => {
  const { data, error } = await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(nome, args);
  if (error) throw error;
  return data;
};

export const useAssumir = () => useAcao((id: string) => rpc('conversa_assumir', { p_conversa: id }), 'Agora a conversa é sua');
export const useTransferir = () => useAcao(
  (a: { id: string; para: string | null; papel: string; motivo?: string; nome?: string }) =>
    rpc('conversa_transferir', { p_conversa: a.id, p_para: a.para, p_papel: a.papel, p_motivo: a.motivo ?? null }),
  (a) => (a.nome ? `Conversa transferida para ${a.nome}` : 'Conversa devolvida para a fila da SDR'),
);
export const useArquivar = () => useAcao(
  (a: { id: string; arquivar: boolean }) => rpc('conversa_arquivar', { p_conversa: a.id, p_arquivar: a.arquivar }),
  (a) => (a.arquivar ? 'Conversa arquivada' : 'Conversa de volta à caixa de entrada'),
);
/** Equipe: renomeia o cliente (ficha do lead e nome da conversa). */
export const useRenomear = () => useAcao(
  (a: { id: string; nome: string }) => rpc('conversa_renomear', { p_conversa: a.id, p_nome: a.nome }),
  'Nome atualizado',
);
export const useMoverEtapa = () => useAcao((a: { id: string; etapa: string }) => rpc('conversa_mover_etapa', { p_conversa: a.id, p_etapa: a.etapa }));

/** Funil único do cliente: status do lead (planilha) antes da visita; etapa do CRM Kanban a partir da visita agendada. */
export interface FunilCliente {
  fase: 'lead' | 'kanban' | null;
  etapa: string | null;
  chave?: string;
  card_id?: string | null;
  lead_id?: string;
  opcoes: { nome: string; cor: string | null; bloqueada: boolean }[];
  pode_mover: boolean;
}
export function useFunilConversa(id: string | null | undefined) {
  return useQuery({
    queryKey: [...cc.raiz, 'funil', id],
    enabled: !!id,
    queryFn: async () => (await rpc('conversa_funil', { p_conversa: id })) as FunilCliente,
  });
}
export const useMoverFunil = () => useAcao(
  (a: { id: string; etapa: string }) => rpc('conversa_mover_funil', { p_conversa: a.id, p_etapa: a.etapa }),
  (a) => `Movido para ${a.etapa}`,
);
export const useVincularLead = () => useAcao((a: { id: string; lead: string }) => rpc('conversa_vincular_lead', { p_conversa: a.id, p_lead: a.lead }), 'Lead vinculado');
export const useIniciarConversa = () => useAcao((a: { lead: string; numero?: string }) => rpc('conversa_iniciar', { p_lead: a.lead, p_numero: a.numero ?? null }));

// ===== Não lida, fixar e etiquetas (equipe) =====

/** Marcas da conversa aberta (cabeçalho e ficha), também quando ela não está no filtro da lista. Só para a equipe. */
export interface MarcasConversa { fixada_em: string | null; marcada_nao_lida: boolean; etiquetas: EtiquetaResumo[] }
export function useMarcasConversa(conversaId: string | null, ativo = true) {
  return useQuery({
    queryKey: cc.marcas(conversaId ?? '-'),
    enabled: !!conversaId && ativo,
    queryFn: async () => (await rpc('conversa_marcas', { p_conversa: conversaId })) as MarcasConversa,
  });
}

export function useEtiquetas(ativo = true) {
  return useQuery({
    queryKey: cc.etiquetas,
    enabled: ativo,
    staleTime: 60_000,
    queryFn: async () => ((await rpc('conv_etiquetas_listar', {})) as Etiqueta[] | null) ?? [],
  });
}

type Marcas = Pick<ConversaItem, 'fixada_em' | 'marcada_nao_lida' | 'etiquetas' | 'nao_lidas'>;

/** Aplica a mudança na hora em todas as listas e nas marcas da conversa (o servidor confirma em seguida). */
function corrigirMarcas(qc: QueryClient, id: string, mudar: (atual: Partial<Marcas>) => Partial<Marcas>) {
  qc.setQueriesData<ConversaItem[]>({ queryKey: ['conversas', 'lista'] }, (lista) =>
    lista?.map((c) => (c.id === id ? { ...c, ...mudar(c) } : c)));
  qc.setQueryData<MarcasConversa>(cc.marcas(id), (m) => {
    if (!m) return m;
    const { nao_lidas: _n, ...resto } = mudar(m);
    return { ...m, ...resto } as MarcasConversa;
  });
}

function useMarca<A extends { id: string }>(fn: (a: A) => Promise<unknown>, otimista: (a: A, atual: Partial<Marcas>) => Partial<Marcas>,
  sucesso?: (a: A) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onMutate: async (a) => {
      await qc.cancelQueries({ queryKey: ['conversas', 'lista'] });
      corrigirMarcas(qc, a.id, (c) => otimista(a, c));
    },
    onSuccess: (_d, a) => { if (sucesso) toast.success(sucesso(a)); },
    onError: (e) => toast.error(mensagemErro(e)),
    onSettled: () => invalidarConversas(qc, ['lista', 'marcas', 'etiquetas']),
  });
}

/** "Marcar todas como lidas": só a leitura de quem está logado (do chip filtrado, se houver); nada vai para o WhatsApp dos clientes. */
export function useMarcarTodasLidas() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (numero: string | null) => (await rpc('conversas_marcar_todas_lidas', { p_numero: numero })) as number,
    onSuccess: (n) => {
      toast.success(n === 1 ? '1 conversa marcada como lida' : n ? `${n} conversas marcadas como lidas` : 'Já estava tudo lido');
      qc.invalidateQueries({ queryKey: cc.raiz });
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

/** "Marcar como não lida" / "Marcar como lida": só para quem está logado; não muda nada no WhatsApp do cliente. */
export const useMarcarNaoLida = () => useMarca(
  (a: { id: string; naoLida: boolean }) => rpc(a.naoLida ? 'conversa_marcar_nao_lida' : 'conversa_marcar_lida', { p_conversa: a.id }),
  (a) => (a.naoLida ? { marcada_nao_lida: true } : { marcada_nao_lida: false, nao_lidas: 0 }),
);

/** Fixar no topo da lista (vale para a equipe toda). */
export const useFixarConversa = () => useMarca(
  (a: { id: string; fixar: boolean }) => rpc('conversa_fixar', { p_conversa: a.id, p_fixar: a.fixar }),
  (a) => ({ fixada_em: a.fixar ? new Date().toISOString() : null }),
  (a) => (a.fixar ? 'Conversa fixada no topo' : 'Conversa desafixada'),
);

/** Põe ou tira uma etiqueta da conversa. */
export const useEtiquetarConversa = () => useMarca(
  (a: { id: string; etiqueta: EtiquetaResumo; aplicar: boolean }) =>
    rpc('conversa_etiquetar', { p_conversa: a.id, p_etiqueta: a.etiqueta.id, p_aplicar: a.aplicar }),
  (a, c) => ({ etiquetas: alternarEtiqueta(c.etiquetas, a.etiqueta, a.aplicar) }),
);

export const useSalvarEtiqueta = () => useAcao(
  (a: { id?: string | null; nome: string; cor: string }) => rpc('conv_etiqueta_salvar', { p_id: a.id ?? null, p_nome: a.nome, p_cor: a.cor }),
  (a) => (a.id ? 'Etiqueta atualizada' : 'Etiqueta criada'),
  ['etiquetas', 'lista', 'marcas'],
);
export const useExcluirEtiqueta = () => useAcao(
  (id: string) => rpc('conv_etiqueta_excluir', { p_id: id }), 'Etiqueta excluída', ['etiquetas', 'lista', 'marcas'],
);

// ===== IA =====

export function useSugestoes(conversaId: string | null) {
  return useQuery({
    queryKey: cc.sugestoes(conversaId ?? '-'),
    enabled: !!conversaId,
    queryFn: async () => {
      const { data, error } = await supabase.from('ia_sugestoes').select('*').eq('conversa_id', conversaId!).eq('status', 'aberta')
        .order('criada_em', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useDecidirSugestao() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: { id: string; aceitar: boolean; valor?: Record<string, unknown> }) => {
      const { error } = await supabase.rpc('ia_sugestao_decidir', { p_sugestao: a.id, p_aceitar: a.aceitar, p_valor: (a.valor ?? null) as never });
      if (error) throw error;
    },
    onSuccess: (_d, a) => {
      if (a.aceitar) toast.success('Feito! Ficou registrado no Connect.');
      invalidarConversas(qc, ['sugestoes', ...CHAVES_DA_CONVERSA]);
      qc.invalidateQueries({ queryKey: ['comercial'] });
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

export function useHistoricoDono(conversaId: string | null) {
  return useQuery({
    queryKey: cc.donos(conversaId ?? '-'),
    enabled: !!conversaId,
    queryFn: async () => {
      const { data, error } = await supabase.from('conversa_donos').select('*').eq('conversa_id', conversaId!)
        .order('criado_em', { ascending: false }).limit(20);
      if (error) throw error;
      return data ?? [];
    },
  });
}

// ===== Alertas =====

export function useAlertas(ativo = true) {
  return useQuery({
    queryKey: cc.alertas,
    enabled: ativo,
    refetchInterval: 120_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('conv_alertas').select('*').is('resolvido_em', null)
        .order('criado_em', { ascending: false }).limit(200);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export const useResolverAlerta = () => useAcao((id: string) => rpc('conv_alerta_resolver', { p_alerta: id }), undefined, ['alertas']);

// ===== Respostas rápidas =====

export function useRespostasRapidas() {
  return useQuery({
    queryKey: cc.respostas,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('respostas_rapidas').select('*').order('atalho');
      if (error) throw error;
      return data ?? [];
    },
  });
}

export const useSalvarResposta = () => useAcao(
  (a: { id?: string | null; atalho: string; titulo: string; texto: string; equipe: boolean }) =>
    rpc('resposta_rapida_salvar', { p_id: a.id ?? null, p_atalho: a.atalho, p_titulo: a.titulo, p_texto: a.texto, p_equipe: a.equipe }),
  'Resposta rápida salva',
  ['respostas'],
);
export const useExcluirResposta = () => useAcao((id: string) => rpc('resposta_rapida_excluir', { p_id: id }), 'Resposta rápida excluída', ['respostas']);

// ===== Números (admin) =====

export function useNumeros(ativo = true) {
  return useQuery({
    queryKey: cc.numeros,
    enabled: ativo,
    queryFn: async (): Promise<Numero[]> => {
      const { data, error } = await supabase.from('conv_numeros').select('*').order('criado_em');
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useAcaoNumero() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (corpo: Record<string, unknown>) => chamarFuncao<{ numero?: Numero; qr?: string; codigo_pareamento?: string | null; ok?: boolean }>(
      'conversas-numeros', corpo),
    onSettled: () => qc.invalidateQueries({ queryKey: cc.numeros }),
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

// ===== Desempenho =====

export function useDesempenho(dias: number) {
  return useQuery({
    queryKey: ['conversas', 'desempenho', dias],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('conversas_desempenho', { p_dias: dias });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/** Lista de conversas a partir da equipe (para transferir). */
export function useCorretoresComApp() {
  return useQuery({
    queryKey: ['conversas', 'corretores-app'],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.from('corretores').select('id, status, profiles!inner(user_id, first_name, last_name)')
        .is('deleted_at', null).not('profiles.user_id', 'is', null);
      if (error) throw error;
      return (data ?? []).map((c) => {
        const p = c.profiles as unknown as { user_id: string; first_name: string | null; last_name: string | null };
        return { corretorId: c.id, userId: p.user_id, nome: [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Corretor', ativo: c.status === 'ativo' };
      }).sort((a, b) => a.nome.localeCompare(b.nome));
    },
  });
}

// ===== Mídia =====

/** Endereço para mostrar a mídia. Fotos e áudios (guardar) vêm do aparelho depois da primeira vez. */
export function useMidiaUrl(path: string | null | undefined, guardar = false) {
  return useQuery({
    queryKey: ['conversas', 'midia', path, guardar],
    enabled: !!path,
    // Guardadas: o endereço local pode ser descartado da memória (limite de itens), então confere ao montar
    // (é barato: vem da memória ou do cache do aparelho) e sai do cache do React Query depois de 10 min sem uso
    staleTime: guardar ? 0 : 50 * 60_000,
    gcTime: guardar ? 10 * 60_000 : 55 * 60_000,
    refetchOnWindowFocus: !guardar,
    queryFn: () => (guardar ? midiaGuardada(path!) : linkAssinado(path!)),
  });
}

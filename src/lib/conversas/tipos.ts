import type { Database } from '@/integrations/supabase/types';
import type { EtiquetaResumo } from './etiquetas';

type Fn = Database['public']['Functions'];
type Tab = Database['public']['Tables'];

/**
 * Marcas da lista (conversas_listar, migração 20261207140300). O tipo gerado diz só "Json" para as etiquetas.
 * Fixada e etiquetas vêm só para a equipe (nulos para o corretor); marcada_nao_lida é de quem está logado.
 */
export interface MarcasDaLista { fixada_em?: string | null; marcada_nao_lida?: boolean | null; etiquetas?: EtiquetaResumo[] | null }
export type ConversaItem = Omit<Fn['conversas_listar']['Returns'][number], keyof MarcasDaLista> & MarcasDaLista;
export type Mensagem = Tab['mensagens']['Row'];
export type Sugestao = Tab['ia_sugestoes']['Row'];
export type Alerta = Tab['conv_alertas']['Row'];
export type Numero = Tab['conv_numeros']['Row'];

/** Para que serve cada número: qualificação (SDR, antes da visita) ou pós-visita (corretor e closer, depois do aceite). */
export type FuncaoNumero = 'geral' | 'qualificacao' | 'pos_visita';
export const FUNCOES_NUMERO: { valor: FuncaoNumero; rotulo: string; descricao: string }[] = [
  { valor: 'qualificacao', rotulo: 'Qualificação', descricao: 'SDR recebe e qualifica o lead, até o corretor aceitar a visita' },
  { valor: 'pos_visita', rotulo: 'Pós-visita', descricao: 'Corretor e closer falam com o cliente depois do aceite' },
  { valor: 'geral', rotulo: 'Geral', descricao: 'Um número só para tudo (como antes)' },
];
export const funcaoDoNumero = (n: Pick<Numero, 'id'> & { funcao?: string | null }): FuncaoNumero =>
  n.funcao === 'qualificacao' || n.funcao === 'pos_visita' ? n.funcao : 'geral';
export type RespostaRapida = Tab['respostas_rapidas']['Row'];
export type ClienteCorretor = Fn['corretor_meus_clientes']['Returns'][number];
export type Convite = Fn['corretor_meus_convites']['Returns'][number];
export type Desempenho = Fn['conversas_desempenho']['Returns'][number];
export type AtividadeMinha = Fn['minhas_atividades']['Returns'][number];

export type Etapa = 'novo' | 'em_atendimento' | 'visita_marcada' | 'visitou' | 'documentacao' | 'vendido' | 'perdido';

/** Chaves resumidas do funil único (cores e filtros). O nome exato vem do lead (planilha) ou do card do CRM Kanban. */
export const ETAPAS: { valor: Etapa; rotulo: string; cor: string; ponto: string }[] = [
  // Selos da identidade MeMude: 11 px, 800, pílula sem borda; roxo para o andamento, rosa para visita/proposta
  { valor: 'novo', rotulo: 'Novo', cor: 'bg-mm-lilas text-primary', ponto: 'bg-mm-campo' },
  { valor: 'em_atendimento', rotulo: 'Em conversa', cor: 'bg-mm-lilas text-primary', ponto: 'bg-primary' },
  { valor: 'visita_marcada', rotulo: 'Visita Agendada', cor: 'bg-mm-rosa-claro text-mm-rosa-texto', ponto: 'bg-mm-rosa' },
  { valor: 'visitou', rotulo: 'Visita Realizada', cor: 'bg-mm-rosa-claro text-mm-rosa-texto', ponto: 'bg-mm-rosa-texto' },
  { valor: 'documentacao', rotulo: 'Documentação', cor: 'bg-mm-alerta-fundo text-mm-alerta', ponto: 'bg-mm-alerta' },
  { valor: 'vendido', rotulo: 'Venda Realizada', cor: 'bg-mm-sucesso-fundo text-mm-sucesso', ponto: 'bg-mm-sucesso' },
  { valor: 'perdido', rotulo: 'Bolsão', cor: 'bg-muted text-muted-foreground', ponto: 'bg-mm-divisor' },
];
export const ETAPA = Object.fromEntries(ETAPAS.map((e) => [e.valor, e])) as Record<Etapa, (typeof ETAPAS)[number]>;

export const TEMPERATURA: Record<string, { rotulo: string; cor: string; emoji: string }> = {
  quente: { rotulo: 'Quente', cor: 'text-mm-rosa-texto', emoji: '🔥' },
  morno: { rotulo: 'Morno', cor: 'text-mm-alerta', emoji: '🌤️' },
  frio: { rotulo: 'Frio', cor: 'text-primary', emoji: '❄️' },
};

export const PAPEL_DONO: Record<string, string> = { sdr: 'SDR', corretor: 'Corretor', closer: 'Closer' };

/**
 * Rótulos só do app do corretor parceiro (sem o jargão interno da equipe: SDR, closer, Bolsão…).
 * A tela da equipe continua com ETAPAS e PAPEL_DONO.
 */
export const ROTULO_ETAPA_CORRETOR: Partial<Record<Etapa, string>> = {
  em_atendimento: 'Em conversa com a equipe',
  perdido: 'Sem interesse',
};
export const rotuloEtapaCorretor = (etapa: string) =>
  ROTULO_ETAPA_CORRETOR[etapa as Etapa] ?? ETAPAS.find((e) => e.valor === etapa)?.rotulo ?? etapa;
/** O corretor move à mão só para Documentação e Sem interesse (Bolsão); visita e venda andam sozinhas. */
export const MOVER_A_MAO_CORRETOR: string[] = ['documentacao', 'perdido'];
export const PAPEL_CORRETOR: Record<string, string> = { sdr: 'Equipe MeMude', corretor: 'Corretor', closer: 'Equipe MeMude' };

export const FILTROS = [
  { valor: 'todas', rotulo: 'Todas' },
  { valor: 'minhas', rotulo: 'Minhas' },
  { valor: 'sem_resposta', rotulo: 'Aguardando' },
  { valor: 'nao_lidas', rotulo: 'Não lidas' },
  { valor: 'sdr', rotulo: 'SDR' },
  { valor: 'corretores', rotulo: 'Corretores' },
  { valor: 'arquivadas', rotulo: 'Arquivadas' },
] as const;
export type Filtro = (typeof FILTROS)[number]['valor'];

export const TIPO_ALERTA: Record<string, { rotulo: string; tom: 'perigo' | 'aviso' | 'sucesso' }> = {
  sem_resposta: { rotulo: 'Sem resposta', tom: 'perigo' },
  pos_visita_esquecido: { rotulo: 'Esfriando', tom: 'aviso' },
  sinal_compra: { rotulo: 'Sinal de compra', tom: 'sucesso' },
  contato_pessoal: { rotulo: 'Contato pessoal', tom: 'perigo' },
  numero_caiu: { rotulo: 'Número caiu', tom: 'perigo' },
  confirmar_ia: { rotulo: 'Confirme o que a IA entendeu', tom: 'aviso' },
  pedido_ajuda: { rotulo: 'Corretor pediu ajuda', tom: 'perigo' },
};

/** Mensagem que ainda não voltou do servidor (envio otimista). */
export interface MensagemLocal extends Mensagem { local?: true; previaUrl?: string; arquivo?: File }

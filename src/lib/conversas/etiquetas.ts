/** Etiquetas, fixados e "não lida" das conversas (equipe). Regras puras, sem acesso ao banco. */

/** Mesmo limite das funções do banco (conv_etiqueta_salvar e conversa_fixar). */
export const LIMITE_ETIQUETAS = 12;
export const LIMITE_FIXADAS = 5;
export const MAX_NOME_ETIQUETA = 24;

/**
 * Paleta fixa das etiquetas, só com tons da identidade MeMude (com versão escura pelos tokens mm-*).
 * Rosa cheio fica de fora: na marca ele é só da ação principal. As chaves são as mesmas da restrição no banco.
 */
export const CORES_ETIQUETA = [
  { valor: 'lilas', rotulo: 'Lilás', classe: 'bg-mm-lilas text-primary' },
  { valor: 'roxo', rotulo: 'Roxo', classe: 'bg-primary text-primary-foreground' },
  { valor: 'contorno', rotulo: 'Contorno roxo', classe: 'border border-primary/60 bg-card text-primary' },
  { valor: 'rosa', rotulo: 'Rosa', classe: 'bg-mm-rosa-claro text-mm-rosa-texto' },
  { valor: 'verde', rotulo: 'Verde', classe: 'bg-mm-sucesso-fundo text-mm-sucesso' },
  { valor: 'amarelo', rotulo: 'Amarelo', classe: 'bg-mm-alerta-fundo text-mm-alerta' },
  { valor: 'cinza', rotulo: 'Cinza', classe: 'bg-muted text-muted-foreground' },
] as const;
export type CorEtiqueta = (typeof CORES_ETIQUETA)[number]['valor'];

export interface EtiquetaResumo { id: string; nome: string; cor: string }
export interface Etiqueta extends EtiquetaResumo { conversas: number }

/** Classe do selo da etiqueta; cor desconhecida (ex.: removida da paleta) cai no lilás. */
export const classeEtiqueta = (cor: string | null | undefined) =>
  (CORES_ETIQUETA.find((c) => c.valor === cor) ?? CORES_ETIQUETA[0]).classe;

/** Nome como o banco grava: sem espaços sobrando. */
export const limparNomeEtiqueta = (nome: string) => nome.replace(/\s+/g, ' ').trim();

/** Erro em português para o nome da etiqueta, ou null se dá para salvar. `existentes` exclui a própria etiqueta ao renomear. */
export function erroNomeEtiqueta(nome: string, existentes: readonly EtiquetaResumo[], idAtual?: string | null): string | null {
  const limpo = limparNomeEtiqueta(nome);
  if (!limpo) return 'Dê um nome para a etiqueta';
  if (limpo.length > MAX_NOME_ETIQUETA) return `O nome pode ter até ${MAX_NOME_ETIQUETA} letras`;
  const igual = existentes.some((e) => e.id !== idAtual && e.nome.toLocaleLowerCase('pt-BR') === limpo.toLocaleLowerCase('pt-BR'));
  return igual ? 'Já existe uma etiqueta com esse nome' : null;
}

/** Selos que cabem na linha da lista: os primeiros `max` e quantos ficaram de fora. */
export function etiquetasVisiveis<T>(etiquetas: readonly T[] | null | undefined, max = 2): { visiveis: T[]; resto: number } {
  const todas = etiquetas ?? [];
  return { visiveis: todas.slice(0, max), resto: Math.max(0, todas.length - max) };
}

/** Lista de etiquetas da conversa depois de pôr ou tirar uma (atualização otimista; ordem por nome, como o banco). */
export function alternarEtiqueta(atuais: readonly EtiquetaResumo[] | null | undefined, etiqueta: EtiquetaResumo, aplicar: boolean): EtiquetaResumo[] {
  const sem = (atuais ?? []).filter((e) => e.id !== etiqueta.id);
  if (!aplicar) return sem;
  return [...sem, etiqueta].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }));
}

/** Não lida para quem está logado: tem mensagem do cliente depois da última leitura ou foi marcada como não lida. */
export const estaNaoLida = (c: { nao_lidas?: number | null; marcada_nao_lida?: boolean | null }) =>
  (c.nao_lidas ?? 0) > 0 || !!c.marcada_nao_lida;

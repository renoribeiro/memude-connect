// Kit de recepção (MeMude Conversas): as mensagens padrão de primeiro atendimento de um empreendimento.
// Módulo puro (sem Deno nem navegador): usado pela Edge Function conversas-recepcao e pelos testes do Vitest.
//
// Regra de ouro do kit: os dados vêm SEMPRE do site memude.com.br (nunca de memória). A IA só LÊ o site e devolve
// campos; o texto das mensagens é montado AQUI, em código, a partir dos modelos fixos (mais previsível que pedir o
// texto pronto ao modelo). A construtora vem só do cadastro do Connect: nunca é chutada.

export const MARCADOR_NOME = '{{NOME}}';
export const MENSAGEM_QUALIFICACAO = 'Você procura o imóvel para moradia ou investimento?';
export const MENSAGEM_MCMV = 'Esse empreendimento pode ser comprado pelo Minha Casa, Minha Vida. Dependendo da sua renda, você pode ter '
  + 'subsídio do governo para ajudar na entrada e ainda usar o seu FGTS. Quer que eu faça uma simulação para você?';
/** Renda mínima sugerida até este valor: provavelmente Minha Casa, Minha Vida. */
export const RENDA_MCMV = 4500;
/** Entrega a menos de tantos dias: avisa para confirmar a data. */
export const DIAS_ENTREGA_PROXIMA = 90;

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

export type IdMensagem = 'apresentacao' | 'empreendimento' | 'localizacao' | 'qualificacao' | 'mcmv';
export interface MensagemKit { id: IdMensagem; titulo: string; texto: string; opcional?: boolean }

export interface Endereco { logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null }
export interface Tipologia { area: string; quartos: number | null }

/** O que se sabe do empreendimento (lido do site; construtora do cadastro). */
export interface DadosKit {
  nome: string;
  construtora: string | null;
  /** Região como o anúncio vende, já com a preposição: "do Bairro de Fátima", "da Messejana". */
  regiao: string | null;
  /** Endereço oficial (bairro como o Google Maps registra, quando houver). */
  endereco: Endereco;
  /** Bairro/região que o anúncio usa quando é diferente do oficial (ex.: "Bairro de Fátima" para um prédio no Parreão). */
  bairro_anuncio: string | null;
  /** Bairro que o Google Maps registra (iframe do site). */
  bairro_mapa: string | null;
  menor: Tipologia | null;
  maior: Tipologia | null;
  garden: boolean;
  /** Diferencial da planta para a variação "mesmo número de quartos" (ex.: "jardim privativo (Garden)"). */
  diferencial: string | null;
  /** "Primeiro empreendimento do [conceito]" (ex.: { nome: "Parque Vitória Messejana", descricao: "um parque residencial planejado" }). */
  conceito: { nome: string; descricao: string } | null;
  lazer: string[];
  /** Data de entrega como está no site (dd/mm/aaaa). */
  entrega: string | null;
  mcmv: boolean;
  renda: number | null;
  argumento_bairro: string | null;
  /** Construtora que o site mostra (só para o aviso; a mensagem usa a do cadastro). */
  construtora_site: string | null;
}

// ===== Texto =====

const EMOJI = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\u{FE0F}|\u{200D}/gu;

/** Tira emoji, marcação do WhatsApp (* _ ~ `), quebras de linha e espaços repetidos. */
export function limparTexto(v: unknown, max = 200): string {
  if (typeof v !== 'string') return '';
  return v.replace(EMOJI, '').replace(/[*_~`•]/g, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

const PEQUENAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'para', 'pra', 'a', 'o', 'as', 'os', 'em', 'no', 'na', 'ao', 'à']);

/** "piscina adulto e infantil" → "Piscina Adulto e Infantil" (conectivos em minúsculas, siglas mantidas). */
export function iniciaisMaiusculas(item: string): string {
  const limpo = limparTexto(item, 80);
  const tudoMaiusculo = limpo === limpo.toLocaleUpperCase('pt-BR');
  return limpo.split(' ').map((p, i) => {
    if (!p) return p;
    const min = p.toLocaleLowerCase('pt-BR');
    if (i > 0 && PEQUENAS.has(min)) return min;
    // sigla (ex.: PCD), a não ser que o item inteiro esteja em maiúsculas
    if (!tudoMaiusculo && p.length > 1 && p.length <= 4 && p === p.toLocaleUpperCase('pt-BR') && /\p{L}/u.test(p)) return p;
    return p.split('-').map((s) => (s ? s.charAt(0).toLocaleUpperCase('pt-BR') + s.slice(1).toLocaleLowerCase('pt-BR') : s)).join('-');
  }).join(' ');
}

const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
/** Mesmo bairro? (ignora acento, caixa, pontuação e o prefixo "bairro"). */
export const mesmoBairro = (a: string | null, b: string | null) =>
  !!a && !!b && semAcento(a).replace(/^bairro (de |do |da )?/, '') === semAcento(b).replace(/^bairro (de |do |da )?/, '');

// ===== Entrega =====

/** "31/10/2028" (ou "2028-10-31") → { mesAno: "Outubro/2028", data }. */
export function formatarEntrega(bruto: string | null | undefined): { mesAno: string; data: Date } | null {
  const t = (bruto ?? '').trim();
  let d: number, m: number, a: number;
  const br = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (br) [d, m, a] = [Number(br[1]), Number(br[2]), Number(br[3])];
  else if (iso) [a, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else return null;
  if (m < 1 || m > 12 || d < 1 || d > 31 || a < 2000 || a > 2100) return null;
  return { mesAno: `${MESES[m - 1]}/${a}`, data: new Date(Date.UTC(a, m - 1, d)) };
}

export type SituacaoEntrega = 'futura' | 'proxima' | 'passou';

export function situacaoEntrega(bruto: string | null | undefined, hoje = new Date()): SituacaoEntrega | null {
  const e = formatarEntrega(bruto);
  if (!e) return null;
  const dias = (e.data.getTime() - Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), hoje.getUTCDate())) / 86_400_000;
  if (dias < 0) return 'passou';
  return dias <= DIAS_ENTREGA_PROXIMA ? 'proxima' : 'futura';
}

// ===== Endereço e mapa =====

/**
 * Separa o endereço do site/cadastro: "Rua Santa Quitéria, 342 - Parreão , Fortaleza - CE",
 * "Rua Franceses, 214, no bairro Presidente Kennedy, em Fortaleza/CE , Fortaleza - CE".
 */
export function partesEndereco(bruto: string | null | undefined): Endereco {
  const vazio: Endereco = { logradouro: null, numero: null, bairro: null, cidade: null, uf: null };
  let t = limparTexto(bruto, 300).replace(/\s+[–—]\s+/g, ' - ');
  if (!t) return vazio;
  let cidade: string | null = null;
  let uf: string | null = null;
  // ", Fortaleza - CE" no fim (campos cidade/UF do site) e "em Fortaleza/CE" no texto
  const fim = t.match(/,\s*([^,]+?)\s*[-/]\s*([A-Z]{2})\s*(?:,\s*\d{5}-?\d{3})?\s*$/);
  if (fim) { cidade = fim[1].trim(); uf = fim[2]; t = t.slice(0, fim.index).trim(); }
  const emCidade = t.match(/,?\s*(?:em\s+)?([^,]+?)\s*\/\s*([A-Z]{2})\s*$/);
  if (emCidade) { cidade = cidade ?? emCidade[1].replace(/^em\s+/i, '').trim(); uf = uf ?? emCidade[2]; t = t.slice(0, emCidade.index).trim(); }
  t = t.replace(/,?\s*\d{5}-?\d{3}\s*$/, '').replace(/[,\s-]+$/, '');
  const partes = t.split(/\s*,\s*|\s+-\s+/).map((p) => p.trim()).filter(Boolean);
  if (!partes.length) return { ...vazio, cidade, uf };
  const logradouro = partes.shift()!;
  let numero: string | null = null;
  // "2090 (Jacarecanga)": número e bairro na mesma parte
  const numeroEBairro = partes[0]?.match(/^(?:n[º°o]\.?\s*)?(\d+[A-Za-z]?)\s*\(([^()]+)\)$/i);
  if (numeroEBairro) { partes.shift(); numero = numeroEBairro[1]; partes.unshift(numeroEBairro[2].trim()); }
  if (!numero && partes[0] && /^(n[º°o]\.?\s*)?(\d+[A-Za-z]?|s\/?n)$/i.test(partes[0])) numero = partes.shift()!.replace(/^n[º°o]\.?\s*/i, '');
  const bairroBruto = partes.find((p) => !/^(apto|apt|bloco|torre|lote|quadra|qd|lt|km)\b/i.test(p)) ?? null;
  // "(Jacarecanga)" no endereço do site: o bairro sai sem os parênteses
  const bairro = bairroBruto
    ? bairroBruto.replace(/[()]/g, ' ').replace(/^\s*(no\s+)?bairro\s+/i, '').replace(/\s+/g, ' ').trim() || null
    : null;
  return { logradouro, numero, bairro, cidade, uf };
}

/**
 * Bairro que o Google Maps registra, lido do iframe do site
 * (…!2sR.%20Franceses%2C%20214%20-%20Presidente%20Kennedy%2C%20Fortaleza%20-%20CE%2C%2060355-507!5e…).
 */
export function enderecoDoMapa(iframeSrc: string | null | undefined): { texto: string; bairro: string | null; cidade: string | null; uf: string | null } | null {
  const m = (iframeSrc ?? '').match(/!2s([^!]+)!/);
  if (!m) return null;
  let texto: string;
  try { texto = decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch { return null; }
  texto = limparTexto(texto, 300);
  // "R. Franceses, 214 - Presidente Kennedy, Fortaleza - CE, 60355-507"
  const r = texto.match(/\s-\s([^,]+),\s*([^,]+?)\s*-\s*([A-Z]{2})\b/);
  if (r) return { texto, bairro: r[1].trim(), cidade: r[2].trim(), uf: r[3] };
  const s = texto.match(/,\s*([^,]+?)\s*-\s*([A-Z]{2})\b/);
  return { texto, bairro: null, cidade: s?.[1].trim() ?? null, uf: s?.[2] ?? null };
}

const cidadeUf = (e: Endereco) => `${e.cidade || 'Fortaleza'}/${e.uf || 'CE'}`;

/** "Rua Santa Quitéria, 342, Parreão" */
export function linhaEndereco(e: Endereco): string {
  return [e.logradouro, e.numero, e.bairro].filter(Boolean).join(', ');
}

/** Link do Google Maps: espaços viram +, acentos ficam. Só escapa o que quebraria o link. */
export function linkMapa(e: Endereco): string | null {
  if (!e.logradouro) return null;
  const q = [e.logradouro, e.numero, e.bairro, e.cidade || 'Fortaleza', e.uf || 'CE'].filter(Boolean).join(', ')
    .replace(/[%#&?+]/g, (c) => encodeURIComponent(c)).replace(/\s+/g, '+');
  return `https://maps.google.com/?q=${q}`;
}

// ===== Página do site =====

const ENTIDADES: Record<string, string> = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', ndash: '–', mdash: '—', ordm: 'º', ordf: 'ª', sup2: '²' };

/** HTML → texto (sem tags, entidades decodificadas). */
export function textoDoHtml(html: string | null | undefined): string {
  return (html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<sup>\s*2\s*<\/sup>/gi, '²')
    .replace(/<(br|p|div|li|h\d|tr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z0-9]+);/gi, (t, n) => ENTIDADES[n.toLowerCase()] ?? t)
    .replace(/[ \t\xa0]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

export interface DadosPagina {
  endereco: string | null;
  iframe: string | null;
  entrega: string | null;
  construtora: string | null;
  caracteristicas: string[];
  itens: string[];
  plantas: { nome: string; area: string | null; quartos: string | null }[];
}

/** Lê os campos do modelo de página do site (Toolset: localização, características, "para você", plantas). */
export function extrairDaPagina(html: string | null | undefined): DadosPagina {
  const h = html ?? '';
  const txt = (s: string | undefined) => (s ? limparTexto(textoDoHtml(s), 300) || null : null);
  const loc = h.match(/class=["']text-38["'][^>]*>\s*localiza[çc][ãa]o\s*<\/div>\s*(?:<[^>]*>\s*)*?<div[^>]*class=["']text-44["'][^>]*>([\s\S]*?)<\/div>/i);
  const iframe = h.match(/<iframe[^>]+src=["'](https:\/\/www\.google\.com\/maps\/embed[^"']+)["']/i);
  const entrega = h.match(/Previs[ãa]o de Entrega:\s*([0-9]{1,2}\/[0-9]{1,2}\/[0-9]{4})/i);
  const construtora = h.match(/>\s*Construtora:\s*([^<]{2,80})</i);
  const blocoEntre = (inicio: RegExp, fim: RegExp) => {
    const i = h.search(inicio);
    if (i < 0) return '';
    const resto = h.slice(i);
    const f = resto.slice(20).search(fim);
    return f < 0 ? resto.slice(0, 20000) : resto.slice(0, f + 20);
  };
  const carac = blocoEntre(/class=["']text-38["'][^>]*>\s*caracter[íi]sticas/i, /class=["']text-38["']/i);
  const paraVoce = blocoEntre(/class=["']text-38["'][^>]*>\s*para voc[êe]/i, /class=["']text-38["']/i);
  const plantasHtml = blocoEntre(/class=["']text-38["'][^>]*>\s*tipos de plantas/i, /class=["']text-38["']/i);
  const todos = (bloco: string, re: RegExp) => [...bloco.matchAll(re)].map((m) => txt(m[1])).filter((v): v is string => !!v);
  const plantas = [...plantasHtml.matchAll(/class=["']text-41[^"']*["'][^>]*>([\s\S]*?)<\/div>([\s\S]*?)(?=class=["']text-41|$)/gi)].map((m) => {
    const det = todos(m[2], /class=["']text-4[23]["'][^>]*>([\s\S]*?)<\/div>/gi);
    return {
      nome: txt(m[1]) ?? '',
      area: det.find((d) => /m²|m2/i.test(d)) ?? null,
      quartos: det.find((d) => /quarto/i.test(d)) ?? null,
    };
  }).filter((p) => p.nome && (p.area || p.quartos));
  return {
    endereco: txt(loc?.[1]),
    iframe: iframe?.[1]?.replace(/&amp;/g, '&') ?? null,
    entrega: entrega?.[1] ?? null,
    construtora: construtora ? limparTexto(construtora[1], 80) || null : null,
    caracteristicas: todos(carac, /class=["']text-39["'][^>]*>([\s\S]*?)<\/div>/gi),
    itens: todos(paraVoce, /class=["']text-40[^"']*["'][^>]*>([\s\S]*?)<\/div>/gi),
    plantas,
  };
}

/** Renda mínima citada no texto ("renda familiar a partir de R$ 3.200"). */
export function rendaNoTexto(texto: string | null | undefined): number | null {
  const valores = [...(texto ?? '').matchAll(/renda[^$\n]{0,40}R\$\s*([\d.]+(?:,\d{2})?)/gi)]
    .map((m) => Number(m[1].replace(/\./g, '').replace(',', '.')))
    .filter((v) => v >= 1000 && v <= 50000);
  return valores.length ? Math.min(...valores) : null;
}

export const citaMcmv = (texto: string | null | undefined) => /minha\s+casa,?\s+minha\s+vida|\bMCMV\b/i.test(texto ?? '');

const SO_INFRA = /^(portaria|guarita|eclusa|elevador(es)?|gerador|medi[çc][ãa]o individual|seguran[çc]a|cftv|port[ãa]o|interfone|acesso inteligente)\b/i;

/** Sem IA: monta os dados só com os campos da página (características "53-65m²" e "2-3 Quartos"). */
export function dadosSemIA(nome: string, pagina: DadosPagina, enderecoCadastro: string | null): Omit<DadosKit, 'construtora'> {
  const mapa = enderecoDoMapa(pagina.iframe);
  const end = partesEndereco(pagina.endereco ?? enderecoCadastro);
  const area = pagina.caracteristicas.map((c) => c.match(/^(\d+(?:,\d+)?)\s*(?:-\s*(\d+(?:,\d+)?))?\s*m/i)).find(Boolean);
  const quartos = pagina.caracteristicas.map((c) => c.match(/^(\d)\s*(?:-\s*(\d))?\s*quarto/i)).find(Boolean);
  const qMin = quartos ? Number(quartos[1]) : null;
  const qMax = quartos ? Number(quartos[2] ?? quartos[1]) : null;
  const bairro = mapa?.bairro ?? end.bairro;
  return {
    nome,
    regiao: bairro ? `de ${bairro}` : null,
    endereco: { ...end, bairro, cidade: end.cidade ?? mapa?.cidade ?? null, uf: end.uf ?? mapa?.uf ?? null },
    bairro_anuncio: end.bairro && bairro && !mesmoBairro(end.bairro, bairro) ? end.bairro : null,
    bairro_mapa: mapa?.bairro ?? null,
    menor: area ? { area: area[1], quartos: qMin } : null,
    maior: area ? { area: area[2] ?? area[1], quartos: qMax } : null,
    garden: pagina.plantas.some((p) => /garden/i.test(p.nome)),
    diferencial: null,
    conceito: null,
    lazer: pagina.itens.filter((i) => !SO_INFRA.test(i)).map(iniciaisMaiusculas),
    entrega: pagina.entrega,
    mcmv: false,
    renda: null,
    argumento_bairro: null,
    construtora_site: pagina.construtora,
  };
}

// ===== Saneamento do que a IA devolve =====

const AREA_OK = /^\d{1,4}(,\d{1,2})?$/;
const normalizarArea = (v: unknown) => {
  const s = limparTexto(String(v ?? ''), 12).replace(/m²|m2/gi, '').replace('.', ',').trim();
  return AREA_OK.test(s) ? s : null;
};
const quartosOk = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 6 ? v as number : null);
const PREPOSICAO = /^(do|da|de|dos|das)\s+\S/i;
const PREPOSICAO_INICIO = /^(do|da|de|dos|das)\s+/i;

/** Confere e limpa os campos que a IA devolveu (nada de emoji, marcação, valores fora do formato). */
export function sanearDados(bruto: Record<string, unknown>, base: Omit<DadosKit, 'construtora'>): Omit<DadosKit, 'construtora'> {
  const tip = (t: unknown): Tipologia | null => {
    const o = (t ?? {}) as Record<string, unknown>;
    const area = normalizarArea(o.area);
    return area ? { area, quartos: quartosOk(o.quartos) } : null;
  };
  const end = (bruto.endereco ?? {}) as Record<string, unknown>;
  const s = (v: unknown, max = 120) => limparTexto(v, max) || null;
  const regiao = s(bruto.regiao, 80);
  const conceito = (bruto.conceito ?? null) as Record<string, unknown> | null;
  const lazer = Array.isArray(bruto.lazer)
    ? [...new Set((bruto.lazer as unknown[]).map((i) => iniciaisMaiusculas(String(i ?? ''))).filter((i) => i.length >= 3 && i.length <= 60 && !SO_INFRA.test(i)))].slice(0, 30)
    : [];
  const menor = tip(bruto.menor) ?? base.menor;
  const maior = tip(bruto.maior) ?? base.maior;
  const endereco: Endereco = {
    logradouro: s(end.logradouro) ?? base.endereco.logradouro,
    numero: s(end.numero, 12) ?? base.endereco.numero,
    // O bairro oficial é o que o Google Maps registra, quando o site tem o mapa
    bairro: base.bairro_mapa ?? s(end.bairro, 60) ?? base.endereco.bairro,
    cidade: s(end.cidade, 60) ?? base.endereco.cidade,
    uf: (s(end.uf, 2) ?? base.endereco.uf)?.toUpperCase() ?? null,
  };
  const anuncio = s(bruto.bairro_anuncio, 60);
  return {
    ...base,
    regiao: regiao ? (PREPOSICAO.test(regiao) ? regiao : `de ${regiao}`) : base.regiao,
    endereco,
    bairro_anuncio: anuncio && !mesmoBairro(anuncio, endereco.bairro) ? anuncio : base.bairro_anuncio,
    menor,
    maior,
    garden: typeof bruto.garden === 'boolean' ? bruto.garden : base.garden,
    diferencial: s(bruto.diferencial, 80),
    conceito: conceito && s(conceito.nome, 80) && s(conceito.descricao, 80)
      ? { nome: s(conceito.nome, 80)!, descricao: s(conceito.descricao, 80)!.replace(/^(é\s+)?/i, '') }
      : null,
    lazer: lazer.length ? lazer : base.lazer,
    mcmv: bruto.mcmv === true || base.mcmv,
    argumento_bairro: s(bruto.argumento_bairro, 300),
  };
}

// ===== Montagem das mensagens =====

const nQuartos = (q: number) => `${q} ${q === 1 ? 'quarto' : 'quartos'}`;

function fraseTipologia(d: DadosKit): string {
  const { nome, menor, maior } = d;
  if (!menor && !maior) return `No ${nome} temos aptos. com várias opções de planta`;
  const a = menor ?? maior!;
  const b = maior ?? menor!;
  const mesmoQuartos = a.quartos != null && (b.quartos == null || b.quartos === a.quartos);
  const opcoes = d.diferencial ? `, com opções de ${d.diferencial}` : d.garden ? ', com opções Garden' : '';
  if (a.area === b.area) {
    return `No ${nome} temos aptos. de ${a.quartos ? `${nQuartos(a.quartos)} com ` : ''}${a.area}m²${opcoes}`;
  }
  if (mesmoQuartos || (a.quartos == null && b.quartos == null)) {
    const q = a.quartos ? `${nQuartos(a.quartos)}, de ` : '';
    return `No ${nome} temos aptos. de ${q}${a.area}m² até ${b.area}m²${opcoes}`;
  }
  const qa = a.quartos ? ` (${nQuartos(a.quartos)})` : '';
  const qb = b.quartos ? ` (${nQuartos(b.quartos)})` : '';
  return `No ${nome} temos aptos. de ${a.area}m²${qa} até ${b.area}m²${qb}${d.garden ? ', com opções Garden' : ''}`;
}

export interface Montagem { mensagens: MensagemKit[]; avisos: string[] }

/** Monta as mensagens (1 com o marcador do nome de quem atende) e os avisos, a partir dos dados. */
export function montarKit(d: DadosKit, hoje = new Date()): Montagem {
  const avisos: string[] = [];
  const mensagens: MensagemKit[] = [];
  const e = d.endereco;
  const entrega = formatarEntrega(d.entrega);
  const situacao = situacaoEntrega(d.entrega, hoje);
  const bairroRef = d.bairro_anuncio ?? e.bairro;
  const regiao = d.regiao ?? (bairroRef ? `de ${bairroRef}` : `de ${e.cidade || 'Fortaleza'}`);

  // 1 — Apresentação
  mensagens.push({
    id: 'apresentacao', titulo: 'Apresentação',
    texto: `${MARCADOR_NOME}, especialista nos imóveis da região ${regiao}. Vou te ajudar com a busca e aquisição do seu novo imóvel.`,
  });

  // 2 — Sobre o empreendimento
  const da = d.construtora ? ` da ${d.construtora}` : '';
  let frase2 = d.conceito
    ? `É o primeiro empreendimento do ${d.conceito.nome}, ${d.conceito.descricao}${da}`
    : `É um empreendimento${da}`;
  frase2 += situacao === 'passou' && entrega ? `, pronto para morar (entregue em ${entrega.mesAno})` : ', recém lançado';
  if (d.lazer.length) frase2 += `, com área de lazer completa (${d.lazer.join(', ')} e muito mais)`;
  if (entrega && situacao !== 'passou') frase2 += `, e entrega prevista pra ${entrega.mesAno}`;
  let texto2 = `${fraseTipologia(d)}. ${frase2}.`;
  if (e.logradouro) {
    // Lúmina Fátima: "Parreão (região do Bairro de Fátima)": o bairro oficial e o que o anúncio vende
    const regiaoAnuncio = d.bairro_anuncio
      ? (d.regiao && mesmoBairro(d.regiao.replace(PREPOSICAO_INICIO, ''), d.bairro_anuncio) ? d.regiao : `de ${d.bairro_anuncio}`)
      : null;
    const bairro = e.bairro ? `${e.bairro}${regiaoAnuncio ? ` (região ${regiaoAnuncio})` : ''}` : null;
    texto2 += `\n\nO empreendimento fica em ótima localização, na ${[e.logradouro, e.numero, bairro].filter(Boolean).join(', ')}, ${cidadeUf(e)}.`;
  }
  mensagens.push({ id: 'empreendimento', titulo: 'Sobre o empreendimento', texto: texto2 });

  // 3 — Localização
  const link = linkMapa(e);
  if (link) {
    mensagens.push({
      id: 'localizacao', titulo: 'Localização',
      texto: `Segue a localização do *${d.nome}*:\n\n📍 Endereço: ${linhaEndereco(e)}, ${cidadeUf(e)}\n\nLink no mapa: ${link}`,
    });
  } else {
    avisos.push('Endereço não encontrado no site nem no cadastro: a mensagem de localização ficou de fora.');
  }

  // 4 — Qualificação (sempre igual)
  mensagens.push({ id: 'qualificacao', titulo: 'Qualificação', texto: MENSAGEM_QUALIFICACAO });

  // Verificações finais
  if (d.bairro_anuncio && e.bairro && !mesmoBairro(d.bairro_anuncio, e.bairro)) {
    avisos.push(`Bairro: o anúncio vende "${d.bairro_anuncio}", mas o Google Maps registra "${e.bairro}". As mensagens trazem os dois. `
      + (d.argumento_bairro ?? `Se o cliente perguntar, explique que o endereço oficial é ${e.bairro}, mas o empreendimento fica na região de ${d.bairro_anuncio}, com acesso a tudo o que ela oferece.`));
  }
  if (!d.construtora) {
    avisos.push('Construtora não encontrada no cadastro: a mensagem 2 saiu sem ela.'
      + (d.construtora_site ? ` O site mostra "${d.construtora_site}"; confira e cadastre no Connect.` : ''));
  }
  if (!entrega) avisos.push('Data de entrega não encontrada no site: a mensagem 2 saiu sem ela.');
  else if (situacao === 'passou') avisos.push(`A entrega prevista (${entrega.mesAno}) já passou: o texto diz que o imóvel está pronto. Confirme com a construtora.`);
  else if (situacao === 'proxima') avisos.push(`A entrega está muito próxima (${entrega.mesAno}). Confirme a data com a construtora antes de enviar.`);
  if (!d.menor && !d.maior) avisos.push('Metragens não encontradas no site: revise a mensagem 2.');
  if (!d.lazer.length) avisos.push('Área de lazer não encontrada no site: revise a mensagem 2.');
  const mcmv = d.mcmv || (d.renda != null && d.renda <= RENDA_MCMV);
  if (mcmv) {
    const motivo = d.renda != null && d.renda <= RENDA_MCMV
      ? `renda mínima sugerida de R$ ${d.renda.toLocaleString('pt-BR')}`
      : 'o site cita o programa';
    avisos.push(`Provável Minha Casa, Minha Vida (${motivo}). Há uma 5ª mensagem opcional sobre subsídio e FGTS.`);
    mensagens.push({ id: 'mcmv', titulo: 'Minha Casa, Minha Vida', texto: MENSAGEM_MCMV, opcional: true });
  }
  return { mensagens, avisos };
}

/** Kit mínimo quando o site não abre: só com o cadastro do Connect (localização + pergunta de qualificação). */
export function kitDoCadastro(nome: string, endereco: string | null, bairroCadastro: string | null): Montagem {
  const e = partesEndereco(endereco);
  if (!e.bairro && bairroCadastro) e.bairro = bairroCadastro;
  const mensagens: MensagemKit[] = [];
  const link = linkMapa(e);
  if (link) {
    mensagens.push({
      id: 'localizacao', titulo: 'Localização',
      texto: `Segue a localização do *${limparTexto(nome, 120)}*:\n\n📍 Endereço: ${linhaEndereco(e)}, ${cidadeUf(e)}\n\nLink no mapa: ${link}`,
    });
  }
  mensagens.push({ id: 'qualificacao', titulo: 'Qualificação', texto: MENSAGEM_QUALIFICACAO });
  return {
    mensagens,
    avisos: [link
      ? 'Kit básico, montado só com o cadastro do Connect (o site não respondeu). Confira o endereço antes de enviar.'
      : 'Kit básico, montado só com o cadastro do Connect (o site não respondeu). O cadastro não tem endereço.'],
  };
}

// ===== Validação =====

/** Confere as regras de estilo do kit. Devolve a lista de problemas (vazia = ok). */
export function validarKit(mensagens: MensagemKit[], nome: string): string[] {
  const erros: string[] = [];
  const por = (id: IdMensagem) => mensagens.find((m) => m.id === id);
  for (const m of mensagens) {
    const emojis = m.texto.match(EMOJI) ?? [];
    if (m.id === 'localizacao') {
      if (emojis.length !== 1 || emojis[0] !== '📍') erros.push('Mensagem de localização deve ter só o 📍');
    } else if (emojis.length) {
      erros.push(`Emoji na mensagem "${m.titulo}"`);
    }
    const asteriscos = (m.texto.match(/\*/g) ?? []).length;
    if (m.id === 'localizacao') {
      if (asteriscos !== 2 || !m.texto.includes(`*${nome}*`)) erros.push('Negrito só no nome do empreendimento, na mensagem 3');
    } else if (asteriscos) {
      erros.push(`Negrito fora do lugar na mensagem "${m.titulo}"`);
    }
    if (/^\s*([-•]|\d+[.)])\s/m.test(m.texto)) erros.push(`Lista ou marcador na mensagem "${m.titulo}"`);
  }
  const q = por('qualificacao');
  if (!q || q.texto !== MENSAGEM_QUALIFICACAO) erros.push('A pergunta de qualificação deve ser sempre a mesma');
  const a = por('apresentacao');
  if (a && !a.texto.startsWith(`${MARCADOR_NOME}, especialista nos imóveis da região `)) erros.push('Apresentação fora do modelo');
  const e = por('empreendimento');
  if (e) {
    if (!e.texto.includes('aptos.')) erros.push('Mensagem 2 deve usar "aptos."');
    if (/entrega prevista (para|p\/)/i.test(e.texto)) erros.push('Use "entrega prevista pra"');
    if (e.texto.includes('(') && /área de lazer completa \(/.test(e.texto) && !/ e muito mais\)/.test(e.texto)) erros.push('Lazer deve fechar com "e muito mais"');
  }
  const l = por('localizacao');
  if (l && !/^Segue a localização do \*[^*\n]+\*:\n\n📍 Endereço: [^\n]+\n\nLink no mapa: https:\/\/maps\.google\.com\/\?q=\S+$/u.test(l.texto)) {
    erros.push('Mensagem de localização fora do modelo');
  }
  return erros;
}

/** Troca o marcador pelo nome completo de quem está atendendo. */
export const aplicarNome = (texto: string, nome: string) => texto.split(MARCADOR_NOME).join(nome.trim());

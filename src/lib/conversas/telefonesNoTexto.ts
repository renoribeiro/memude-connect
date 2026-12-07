// Telefones dentro do texto das mensagens (só a equipe vê como link; o app do corretor mostra texto puro).
// Conservador de propósito: na dúvida NÃO vira link. Datas, valores, CEP, CPF, CNPJ, protocolos e códigos ficam como texto.
import { telefoneCanonico } from '@/lib/comercial/telefone';

/** DDDs válidos no Brasil (Anatel). */
const DDDS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49,
  51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89,
  91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

const SEP = '[ \\t\\u00a0-]';
/** Um trecho com cara de número: começa em +, ( ou dígito; só dígitos, espaços, hífen e parênteses no meio (ponto não). */
const CANDIDATO = /\+?\(?\d[\d \t\xa0()-]*\d\)?/g;
/** Formato de telefone brasileiro: [+][55] (DDD) [9] 9999-9999, com ou sem separadores. */
const FORMATO_BR = new RegExp(`^(\\+?55${SEP}*)?(\\(${SEP}*0?\\d{2}${SEP}*\\)|0?\\d{2})${SEP}*(9${SEP}?)?\\d{4}${SEP}?\\d{4}$`);
/** Internacional: sempre com + e código do país. */
const FORMATO_INT = new RegExp(`^\\+[1-9]\\d{0,3}(${SEP}?\\(?\\d{1,5}\\)?)+$`);
/** Palavras logo antes do número que indicam que NÃO é telefone. */
const CONTEXTO_RUIM = /(cpf|cnpj|rg|protocolo|pedido|matr[ií]cula|c[oó]digo|c[oó]d|cep|boleto|conta|ag[eê]ncia|nota|nf|nfe|chave|pix|id|senha|n[º°]\.?|no\.|n\.|r\$|us\$|€|\$)\s*[:#.-]?\s*$/i;
const ANTES_RUIM = /[\p{L}\p{N}/.,@#$&%_=+-]/u;
const DEPOIS_RUIM = /^([.,]\d|[\p{L}\p{N}@/%&_=]|\.\p{L})/u;

function cpfValido(d: string): boolean {
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let s = 0;
    for (let i = 0; i < n; i += 1) s += Number(d[i]) * (n + 1 - i);
    const r = (s * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

/** Confere um trecho candidato e devolve o telefone canônico (55DDDNÚMERO, ou o internacional com "+": sem o "+" ele seria lido como brasileiro). */
export function validarTelefone(bruto: string): string | null {
  const t = bruto.trim();
  const d = t.replace(/\D/g, '');
  const mais = t.startsWith('+');
  const separado = /[ \t\xa0()-]/.test(t);
  if (mais && !d.startsWith('55')) {
    if (d.length < 10 || d.length > 15 || !FORMATO_INT.test(t)) return null;
    return `+${d}`;
  }
  if (!FORMATO_BR.test(t)) return null;
  let nac = d;
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) nac = d.slice(2);
  else if (mais) return null;
  else if ((d.length === 11 || d.length === 12) && d.startsWith('0')) nac = d.slice(1);
  if (nac.length !== 10 && nac.length !== 11) return null;
  if (!DDDS.has(Number(nac.slice(0, 2)))) return null;
  const assinante = nac.slice(2);
  if (assinante.length === 9 && assinante[0] !== '9') return null;
  if (assinante.length === 8 && !/^[2-9]/.test(assinante)) return null;
  if (!separado && !mais) {
    // Sem nenhuma formatação, só aceita celular (9 + 8 dígitos), e nunca algo que seja um CPF válido
    if (assinante.length !== 9) return null;
    if (d.length === 11 && cpfValido(d)) return null;
  }
  return telefoneCanonico(nac.length === 10 || nac.length === 11 ? `55${nac}` : d);
}

const ROTULOS = /^(tel|telefone|fone|cel|celular|whats|whatsapp|zap|contato|n[uú]mero|numero|ligar|liga|ligue)$/i;
const CONECTIVOS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'di', 'del', 'van', 'von']);

/**
 * Nome no começo da linha de uma lista de contatos ("Yana  55 85 99723-6431", "2. Felipe Fernandes - 85 99732-5585").
 * Só aceita se parecer nome: palavras com inicial maiúscula (ou conectivos), sem números, até 6 palavras.
 */
export function nomeAntesDoNumero(linhaAntes: string): string | null {
  const t = linhaAntes
    .replace(/^\s*(?:[-•*·>]+|\d{1,3}[.)-])\s*/, '')
    .replace(/[\s:–—|·•,;=-]+$/, '')
    .replace(/\*/g, '')
    .trim();
  if (!t || t.length > 60 || /\d/.test(t)) return null;
  const palavras = t.split(/\s+/);
  if (palavras.length > 6) return null;
  if (palavras.length === 1 && ROTULOS.test(palavras[0])) return null;
  const ok = palavras.every((p, i) => (i > 0 && CONECTIVOS.has(p)) || /^[\p{Lu}][\p{L}'’.-]*$/u.test(p));
  return ok ? t : null;
}

export interface TelefoneAchado { inicio: number; fim: number; texto: string; telefone: string; nome: string | null }

/** Acha os telefones do texto (posições no texto original). */
export function acharTelefones(texto: string): TelefoneAchado[] {
  const achados: TelefoneAchado[] = [];
  for (const m of texto.matchAll(CANDIDATO)) {
    let bruto = m[0];
    let inicio = m.index ?? 0;
    // Número entre parênteses ("(85 99723-6431)"): os parênteses de fora não fazem parte dele
    if (bruto.startsWith('(') && bruto.endsWith(')') && bruto.indexOf(')') === bruto.length - 1 && /^\(\s*\d{2}\s*\)/.test(bruto) === false) {
      bruto = bruto.slice(1, -1);
      inicio += 1;
    }
    // Parêntese sobrando no fim não faz parte do número
    if (bruto.endsWith(')') && (bruto.match(/\(/g) ?? []).length < (bruto.match(/\)/g) ?? []).length) bruto = bruto.slice(0, -1);
    bruto = bruto.replace(/[ \t\xa0(-]+$/, '');
    const fim = inicio + bruto.length;
    const antes = texto.slice(0, inicio);
    if (antes && ANTES_RUIM.test(antes.slice(-1))) continue;
    if (DEPOIS_RUIM.test(texto.slice(fim))) continue;
    if (CONTEXTO_RUIM.test(antes.slice(-24))) continue;
    const telefone = validarTelefone(bruto);
    if (!telefone) continue;
    const linhaAntes = antes.slice(antes.lastIndexOf('\n') + 1);
    achados.push({ inicio, fim, texto: bruto, telefone, nome: nomeAntesDoNumero(linhaAntes) });
  }
  return achados;
}

export type PedacoTelefone = { tipo: 'texto'; valor: string } | { tipo: 'telefone'; valor: string; telefone: string; nome: string | null };

/** Divide o texto em pedaços de texto e de telefone (para renderizar os números como link). */
export function dividirTelefones(texto: string): PedacoTelefone[] {
  const out: PedacoTelefone[] = [];
  let ultimo = 0;
  for (const a of acharTelefones(texto)) {
    if (a.inicio > ultimo) out.push({ tipo: 'texto', valor: texto.slice(ultimo, a.inicio) });
    out.push({ tipo: 'telefone', valor: a.texto, telefone: a.telefone, nome: a.nome });
    ultimo = a.fim;
  }
  if (ultimo < texto.length) out.push({ tipo: 'texto', valor: texto.slice(ultimo) });
  return out;
}

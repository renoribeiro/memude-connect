// "Programar envio": sugestões, validação e textos de data/hora, sempre no fuso de Fortaleza (UTC−3 o ano todo).
import { FUSO, instanteFortaleza, MINUTO, UM_DIA } from './agenda';

/** Até quantos dias à frente dá para programar (o banco confere o mesmo). */
export const MAX_DIAS_PROGRAMAR = 30;
/** Antecedência mínima ao escolher o horário. */
export const ANTECEDENCIA_MIN_MS = MINUTO;
/** "Hoje às 18:00" só aparece se faltar pelo menos isto. */
const FOLGA_SUGESTAO_MS = 5 * MINUTO;

const dataFmt = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const horaFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const semanaFmt = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, weekday: 'short' });

/** Data (AAAA-MM-DD) e hora (HH:MM) de um instante, em Fortaleza. */
export function partesFortaleza(ms: number): { data: string; hora: string } {
  const d = new Date(ms);
  return { data: dataFmt.format(d), hora: horaFmt.format(d) };
}

/** Instante a partir dos campos de data (AAAA-MM-DD) e hora (HH:MM) em Fortaleza; null se incompletos ou inválidos. */
export function instanteDosCampos(data: string, hora: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora)) return null;
  const ms = instanteFortaleza(data, hora);
  if (Number.isNaN(ms)) return null;
  // Rejeita datas que o navegador "ajeita" (ex.: 31/02)
  return partesFortaleza(ms).data === data ? ms : null;
}

export interface SugestaoHorario { rotulo: string; instante: number }

/** Atalhos: "Hoje às 18:00" (se ainda der tempo) e "Amanhã às 9:00". */
export function sugestoesHorario(agora = Date.now()): SugestaoHorario[] {
  const hoje = partesFortaleza(agora).data;
  const amanha = partesFortaleza(agora + UM_DIA).data; // Fortaleza não tem horário de verão
  const lista: SugestaoHorario[] = [];
  const hoje18 = instanteFortaleza(hoje, '18:00');
  if (hoje18 - agora >= FOLGA_SUGESTAO_MS) lista.push({ rotulo: 'Hoje às 18:00', instante: hoje18 });
  lista.push({ rotulo: 'Amanhã às 9:00', instante: instanteFortaleza(amanha, '09:00') });
  return lista;
}

/** Mensagem de erro do horário escolhido, ou null se está bom. */
export function validarHorario(instante: number | null | undefined, agora = Date.now()): string | null {
  if (instante == null || Number.isNaN(instante)) return 'Escolha a data e a hora';
  if (instante - agora < ANTECEDENCIA_MIN_MS) return 'Escolha um horário no futuro';
  if (instante - agora > MAX_DIAS_PROGRAMAR * UM_DIA) return `Programe para no máximo ${MAX_DIAS_PROGRAMAR} dias`;
  return null;
}

/** Limites do campo de data (hoje até hoje + 30 dias). */
export function limitesData(agora = Date.now()): { min: string; max: string } {
  return { min: partesFortaleza(agora).data, max: partesFortaleza(agora + MAX_DIAS_PROGRAMAR * UM_DIA).data };
}

/** Horário que o cliente pode estranhar (antes das 8h ou a partir das 21h). */
export function foraDoHorarioComercial(instante: number): boolean {
  const h = Number(partesFortaleza(instante).hora.slice(0, 2));
  return h < 8 || h >= 21;
}

/** "hoje às 18:00", "amanhã às 09:00" ou "qui, 10/12 às 09:00". */
export function quandoProgramada(iso: string | number, agora = Date.now()): string {
  const ms = typeof iso === 'number' ? iso : new Date(iso).getTime();
  const { data, hora } = partesFortaleza(ms);
  if (data === partesFortaleza(agora).data) return `hoje às ${hora}`;
  if (data === partesFortaleza(agora + UM_DIA).data) return `amanhã às ${hora}`;
  const semana = semanaFmt.format(new Date(ms)).replace('.', '');
  return `${semana}, ${data.slice(8, 10)}/${data.slice(5, 7)} às ${hora}`;
}

/** "1 programada", "2 programadas". */
export const rotuloContagem = (n: number) => `${n} programada${n === 1 ? '' : 's'}`;

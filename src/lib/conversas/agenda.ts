/** Datas do app do corretor, sempre no fuso de Fortaleza. */
export const FUSO = 'America/Fortaleza';

export const MINUTO = 60_000;
export const UM_DIA = 86_400_000;

// Prazos do app do corretor (em minutos, contados do horário marcado da visita)
/** O app passa a pedir o "Como foi a visita?" (gaveta obrigatória) 1 hora depois do início. */
export const COBRAR_RETORNO_APOS_MIN = 60;
/** "Ainda em andamento": a gaveta obrigatória volta 1 hora depois (uma vez só por visita). */
export const ADIAR_RETORNO_MIN = 60;
/** "Foi remarcada / não aconteceu ainda": a equipe é avisada e a gaveta volta em 1 dia se a visita seguir aberta. */
export const ADIAR_REMARCADA_MIN = 24 * 60;
/** Visita presencial sai do cartão "Sua próxima visita" 1 hora depois do início. */
export const PROXIMA_PRESENCIAL_ATE_MIN = 60;
/** Sala da visita online: abre 15 min antes e fica aberta até 3 horas depois do início. */
export const SALA_ABRE_ANTES_MIN = 15;
export const SALA_FECHA_DEPOIS_MIN = 180;

/**
 * Data (AAAA-MM-DD) + hora (HH:MM[:SS]) no fuso de Fortaleza (UTC−3 o ano todo) → instante em ms.
 * Use sempre este, em vez de montar `${data}T${hora}:00-03:00` à mão.
 */
export const instanteFortaleza = (data: string, hora: string) =>
  new Date(`${String(data).slice(0, 10)}T${String(hora).slice(0, 5)}:00-03:00`).getTime();

const isoDe = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(d);

export const hojeISO = () => isoDe(new Date());
export const daquiDiasISO = (dias: number) => isoDe(new Date(Date.now() + dias * UM_DIA));
export const isoDoInstante = (iso: string) => isoDe(new Date(iso));

export function diaRotulo(iso: string): string {
  if (iso === hojeISO()) return 'Hoje';
  if (iso === daquiDiasISO(1)) return 'Amanhã';
  const s = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' }).format(new Date(`${iso}T12:00:00`));
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export const horaDe = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** "Bom dia", "Boa tarde" ou "Boa noite" pela hora de Fortaleza. */
export function periodoDoDia(agora = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: 'numeric', hourCycle: 'h23' }).format(agora));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

export const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "Hoje", "Amanhã" ou "02/12" (cabe no selo do horário). */
export function diaCurto(iso: string): string {
  if (iso === hojeISO()) return 'Hoje';
  if (iso === daquiDiasISO(1)) return 'Amanhã';
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

import { UM_DIA } from './agenda';

/**
 * Adiamentos da gaveta obrigatória "Como foi a visita?", guardados no aparelho (por visita).
 * "Ainda em andamento" adia uma vez só; "Foi remarcada" avisa a equipe uma vez só. Depois disso a gaveta volta a ser obrigatória.
 */
export interface AdiamentoRetorno { ate: number; adiou?: boolean; avisou?: boolean }
export type Adiamentos = Record<string, AdiamentoRetorno>;

const CHAVE = 'memude:como-foi-adiado';
// A lista do "Como foi" cobre os últimos 7 dias: o que for mais antigo que isso sai do aparelho
const GUARDAR_POR = 8 * UM_DIA;

export function lerAdiamentos(): Adiamentos {
  try {
    const bruto = JSON.parse(localStorage.getItem(CHAVE) ?? '{}') as Adiamentos;
    return bruto && typeof bruto === 'object' ? bruto : {};
  } catch { return {}; }
}

/** Grava o adiamento da visita e devolve a lista atualizada. */
export function gravarAdiamento(visitaId: string, motivo: 'andamento' | 'remarcada', ate: number): Adiamentos {
  const agora = Date.now();
  const atual = lerAdiamentos();
  const limpo: Adiamentos = Object.fromEntries(Object.entries(atual).filter(([, a]) => a && a.ate > agora - GUARDAR_POR));
  const antes = limpo[visitaId];
  limpo[visitaId] = {
    ate,
    adiou: antes?.adiou || motivo === 'andamento',
    avisou: antes?.avisou || motivo === 'remarcada',
  };
  try { localStorage.setItem(CHAVE, JSON.stringify(limpo)); } catch { /* aparelho sem espaço: vale só nesta sessão */ }
  return limpo;
}

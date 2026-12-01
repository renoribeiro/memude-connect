// Bônus da venda: valor extra pago pela construtora, com imposto e divisão próprios.
// O banco calcula os mesmos valores (colunas geradas em venda_bonus); aqui é só para mostrar na tela antes de salvar.

export type StatusBonus = 'pendente' | 'aprovada' | 'paga' | 'cancelada';

export interface BonusForm {
  /** id do banco; ausente enquanto o bônus ainda não foi salvo */
  id?: string;
  chave: string;
  descricao: string;
  valor: string;
  impostoPercentual: string;
  percentualCorretor: string;
  status: StatusBonus;
  dataPagamento: string; // yyyy-MM-dd ou ''
}

export interface BonusBanco {
  id: string;
  descricao: string | null;
  valor: number;
  imposto_percentual: number;
  percentual_corretor: number;
  status: StatusBonus;
  data_pagamento: string | null;
}

const numero = (texto: string) => {
  const n = Number(String(texto).replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};

export function calcularBonus(b: Pick<BonusForm, 'valor' | 'impostoPercentual' | 'percentualCorretor'>) {
  const valor = Math.max(0, numero(b.valor) || 0);
  const imposto = Math.min(100, Math.max(0, numero(b.impostoPercentual) || 0));
  const parte = Math.min(100, Math.max(0, numero(b.percentualCorretor) || 0));
  const liquido = valor - valor * imposto / 100;
  return { valor, imposto: valor * imposto / 100, liquido, corretor: liquido * parte / 100, memude: liquido * (100 - parte) / 100 };
}

/** Mensagem do primeiro problema encontrado, ou null se todos os bônus estão certos. */
export function validarBonus(lista: BonusForm[]): string | null {
  for (const [i, b] of lista.entries()) {
    const n = i + 1;
    const valor = numero(b.valor);
    if (!(valor > 0)) return `Bônus ${n}: informe um valor maior que zero.`;
    const imposto = numero(b.impostoPercentual);
    const parte = numero(b.percentualCorretor);
    if (!(imposto >= 0 && imposto <= 100)) return `Bônus ${n}: o imposto deve estar entre 0 e 100%.`;
    if (!(parte >= 0 && parte <= 100)) return `Bônus ${n}: a parte do corretor deve estar entre 0 e 100%.`;
  }
  return null;
}

export function bonusDoBanco(b: BonusBanco): BonusForm {
  return {
    id: b.id,
    chave: b.id,
    descricao: b.descricao ?? '',
    valor: String(b.valor),
    impostoPercentual: String(b.imposto_percentual),
    percentualCorretor: String(b.percentual_corretor),
    status: b.status,
    dataPagamento: b.data_pagamento ?? '',
  };
}

export function bonusParaBanco(b: BonusForm, vendaId: string) {
  return {
    ...(b.id ? { id: b.id } : {}),
    venda_id: vendaId,
    descricao: b.descricao.trim() || null,
    valor: Math.round(numero(b.valor) * 100) / 100,
    imposto_percentual: numero(b.impostoPercentual),
    percentual_corretor: numero(b.percentualCorretor),
    status: b.status,
    data_pagamento: b.dataPagamento || null,
  };
}

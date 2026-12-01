import { describe, expect, it } from 'vitest';
import { bonusParaBanco, calcularBonus, validarBonus, type BonusForm } from './bonus';

const base: BonusForm = {
  chave: 'a', descricao: '', valor: '3000', impostoPercentual: '13.02', percentualCorretor: '50',
  status: 'pendente', dataPagamento: '',
};

describe('bônus da venda', () => {
  it('desconta o imposto e divide o líquido entre corretor e MeMude', () => {
    const c = calcularBonus(base);
    expect(c.liquido).toBeCloseTo(2609.4, 2);
    expect(c.corretor).toBeCloseTo(1304.7, 2);
    expect(c.memude).toBeCloseTo(1304.7, 2);
  });

  it('bônus só do corretor ou só da MeMude', () => {
    expect(calcularBonus({ ...base, impostoPercentual: '0', percentualCorretor: '100' }).memude).toBe(0);
    expect(calcularBonus({ ...base, impostoPercentual: '0', percentualCorretor: '0' }).corretor).toBe(0);
  });

  it('aceita vírgula como separador decimal', () => {
    expect(calcularBonus({ ...base, valor: '350,50', impostoPercentual: '0' }).valor).toBe(350.5);
  });

  it('valida valor e porcentagens', () => {
    expect(validarBonus([base])).toBeNull();
    expect(validarBonus([{ ...base, valor: '0' }])).toMatch(/maior que zero/);
    expect(validarBonus([{ ...base, percentualCorretor: '120' }])).toMatch(/parte do corretor/);
    expect(validarBonus([{ ...base, impostoPercentual: '-1' }])).toMatch(/imposto/);
  });

  it('monta a linha do banco sem id quando é novo', () => {
    expect(bonusParaBanco({ ...base, descricao: '  Campanha  ' }, 'v1')).toEqual({
      venda_id: 'v1', descricao: 'Campanha', valor: 3000, imposto_percentual: 13.02, percentual_corretor: 50,
      status: 'pendente', data_pagamento: null,
    });
    expect(bonusParaBanco({ ...base, id: 'b1' }, 'v1')).toHaveProperty('id', 'b1');
  });
});

import { describe, expect, it } from 'vitest';
import {
  alternarEtiqueta, classeEtiqueta, CORES_ETIQUETA, erroNomeEtiqueta, estaNaoLida, etiquetasVisiveis, limparNomeEtiqueta, MAX_NOME_ETIQUETA,
} from './etiquetas';

const quente = { id: '1', nome: 'Quente', cor: 'rosa' };
const fgts = { id: '2', nome: 'FGTS', cor: 'verde' };

describe('estaNaoLida', () => {
  it('conta mensagens do cliente e a marca manual', () => {
    expect(estaNaoLida({ nao_lidas: 2 })).toBe(true);
    expect(estaNaoLida({ nao_lidas: 0, marcada_nao_lida: true })).toBe(true);
    expect(estaNaoLida({ nao_lidas: 0, marcada_nao_lida: false })).toBe(false);
    expect(estaNaoLida({ nao_lidas: null })).toBe(false);
    expect(estaNaoLida({})).toBe(false);
  });
});

describe('nome da etiqueta', () => {
  it('limpa espaços', () => {
    expect(limparNomeEtiqueta('  Visita   amanhã ')).toBe('Visita amanhã');
  });
  it('exige nome, respeita o tamanho e não repete (sem diferenciar maiúsculas)', () => {
    expect(erroNomeEtiqueta('   ', [])).toBe('Dê um nome para a etiqueta');
    expect(erroNomeEtiqueta('a'.repeat(MAX_NOME_ETIQUETA + 1), [])).toMatch(/até 24/);
    expect(erroNomeEtiqueta('quente', [quente])).toBe('Já existe uma etiqueta com esse nome');
    expect(erroNomeEtiqueta('Quente', [quente], '1')).toBeNull();
    expect(erroNomeEtiqueta('Investidor', [quente, fgts])).toBeNull();
  });
});

describe('selos na lista', () => {
  it('mostra até o máximo e conta o resto', () => {
    expect(etiquetasVisiveis([1, 2, 3, 4])).toEqual({ visiveis: [1, 2], resto: 2 });
    expect(etiquetasVisiveis([1], 2)).toEqual({ visiveis: [1], resto: 0 });
    expect(etiquetasVisiveis(null)).toEqual({ visiveis: [], resto: 0 });
  });
  it('cor desconhecida cai no lilás', () => {
    expect(classeEtiqueta('verde')).toContain('sucesso');
    expect(classeEtiqueta('neon')).toBe(CORES_ETIQUETA[0].classe);
  });
});

describe('alternarEtiqueta', () => {
  it('põe em ordem de nome e não duplica', () => {
    expect(alternarEtiqueta([quente], fgts, true).map((e) => e.nome)).toEqual(['FGTS', 'Quente']);
    expect(alternarEtiqueta([quente, fgts], fgts, true)).toHaveLength(2);
  });
  it('tira a etiqueta', () => {
    expect(alternarEtiqueta([fgts, quente], fgts, false)).toEqual([quente]);
    expect(alternarEtiqueta(null, fgts, false)).toEqual([]);
  });
});

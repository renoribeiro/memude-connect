import { describe, expect, it } from 'vitest';
import {
  foraDoHorarioComercial, instanteDosCampos, limitesData, partesFortaleza, quandoProgramada, rotuloContagem, sugestoesHorario,
  validarHorario,
} from './programar';

// Segunda-feira, 07/12/2026, em Fortaleza (UTC−3)
const em = (dataHora: string) => Date.parse(`${dataHora}-03:00`);
const MIN = 60_000;
const DIA = 86_400_000;

describe('partesFortaleza / instanteDosCampos', () => {
  it('lê data e hora no fuso de Fortaleza, mesmo quando em UTC já é outro dia', () => {
    expect(partesFortaleza(Date.parse('2026-12-08T02:30:00Z'))).toEqual({ data: '2026-12-07', hora: '23:30' });
  });
  it('monta o instante a partir dos campos', () => {
    expect(instanteDosCampos('2026-12-10', '09:00')).toBe(Date.parse('2026-12-10T12:00:00Z'));
  });
  it('recusa campos incompletos ou datas que não existem', () => {
    expect(instanteDosCampos('', '09:00')).toBeNull();
    expect(instanteDosCampos('2026-12-10', '')).toBeNull();
    expect(instanteDosCampos('2026-02-31', '10:00')).toBeNull();
  });
});

describe('sugestoesHorario', () => {
  it('de manhã: hoje às 18:00 e amanhã às 9:00', () => {
    const s = sugestoesHorario(em('2026-12-07T10:00:00'));
    expect(s.map((x) => x.rotulo)).toEqual(['Hoje às 18:00', 'Amanhã às 9:00']);
    expect(s[0].instante).toBe(Date.parse('2026-12-07T21:00:00Z'));
    expect(s[1].instante).toBe(Date.parse('2026-12-08T12:00:00Z'));
  });
  it('perto das 18:00 não sugere hoje', () => {
    expect(sugestoesHorario(em('2026-12-07T17:57:00')).map((x) => x.rotulo)).toEqual(['Amanhã às 9:00']);
  });
  it('tarde da noite (já é outro dia em UTC): amanhã é o dia seguinte em Fortaleza', () => {
    const s = sugestoesHorario(em('2026-12-07T23:30:00'));
    expect(s).toEqual([{ rotulo: 'Amanhã às 9:00', instante: Date.parse('2026-12-08T12:00:00Z') }]);
  });
});

describe('validarHorario', () => {
  const agora = em('2026-12-07T10:00:00');
  it('exige data e hora', () => {
    expect(validarHorario(null, agora)).toBe('Escolha a data e a hora');
    expect(validarHorario(Number.NaN, agora)).toBe('Escolha a data e a hora');
  });
  it('exige horário no futuro (pelo menos 1 minuto)', () => {
    expect(validarHorario(agora - MIN, agora)).toBe('Escolha um horário no futuro');
    expect(validarHorario(agora + 30_000, agora)).toBe('Escolha um horário no futuro');
    expect(validarHorario(agora + 2 * MIN, agora)).toBeNull();
  });
  it('no máximo 30 dias', () => {
    expect(validarHorario(agora + 30 * DIA, agora)).toBeNull();
    expect(validarHorario(agora + 31 * DIA, agora)).toBe('Programe para no máximo 30 dias');
  });
});

describe('quandoProgramada', () => {
  const agora = em('2026-12-07T10:00:00');
  it('hoje e amanhã por extenso', () => {
    expect(quandoProgramada('2026-12-07T21:00:00Z', agora)).toBe('hoje às 18:00');
    expect(quandoProgramada('2026-12-08T12:00:00Z', agora)).toBe('amanhã às 09:00');
  });
  it('outros dias com dia da semana e data', () => {
    expect(quandoProgramada('2026-12-10T12:00:00Z', agora)).toBe('qui, 10/12 às 09:00');
  });
});

describe('apoio', () => {
  it('horário comercial de 8h a 21h', () => {
    expect(foraDoHorarioComercial(em('2026-12-08T07:59:00'))).toBe(true);
    expect(foraDoHorarioComercial(em('2026-12-08T08:00:00'))).toBe(false);
    expect(foraDoHorarioComercial(em('2026-12-08T20:59:00'))).toBe(false);
    expect(foraDoHorarioComercial(em('2026-12-08T21:00:00'))).toBe(true);
  });
  it('limites do campo de data', () => {
    expect(limitesData(em('2026-12-07T10:00:00'))).toEqual({ min: '2026-12-07', max: '2027-01-06' });
  });
  it('contagem', () => {
    expect(rotuloContagem(1)).toBe('1 programada');
    expect(rotuloContagem(3)).toBe('3 programadas');
  });
});

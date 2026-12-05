import { describe, expect, it } from 'vitest';
import { instanteFortaleza } from './agenda';

describe('instanteFortaleza', () => {
  it('converte data + hora de Fortaleza (UTC−3) no instante certo', () => {
    expect(new Date(instanteFortaleza('2026-12-04', '14:30')).toISOString()).toBe('2026-12-04T17:30:00.000Z');
  });
  it('aceita hora com segundos e data com horário junto', () => {
    expect(instanteFortaleza('2026-12-04T00:00:00', '09:00:00')).toBe(instanteFortaleza('2026-12-04', '09:00'));
  });
  it('visita tarde da noite não muda de dia', () => {
    expect(new Date(instanteFortaleza('2026-12-31', '22:00')).toISOString()).toBe('2027-01-01T01:00:00.000Z');
  });
});

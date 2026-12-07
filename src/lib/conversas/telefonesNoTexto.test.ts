import { describe, expect, it } from 'vitest';
import { acharTelefones, dividirTelefones, nomeAntesDoNumero, validarTelefone } from './telefonesNoTexto';

const tels = (t: string) => acharTelefones(t).map((a) => a.telefone);

describe('telefones no texto', () => {
  it('reconhece os formatos brasileiros comuns', () => {
    for (const t of ['55 85 99723-6431', '+55 (85) 99723-6431', '85997236431', '(85) 9 9723-6431', '+5585997236431',
      '5585997236431', '85 99723-6431', '(85) 99723 6431', '085 99723-6431', '+55 85 9 9723 6431']) {
      expect(tels(`Contato: ${t}`), t).toEqual(['5585997236431']);
    }
  });

  it('reconhece fixo com DDD só quando formatado', () => {
    expect(tels('Escritório (85) 3222-1234')).toEqual(['558532221234']);
    expect(tels('fixo 8532221234')).toEqual([]);
  });

  it('número entre parênteses', () => {
    const [a] = acharTelefones('liga pra ela (85 99723-6431) amanhã');
    expect(a.texto).toBe('85 99723-6431');
    expect(a.telefone).toBe('5585997236431');
  });

  it('internacional com +', () => {
    expect(tels('Cliente em Portugal +351 912 345 678')).toEqual(['+351912345678']);
    expect(tels('EUA: +1 (415) 555-0100')).toEqual(['+14155550100']);
  });

  it('não confunde datas, valores, CEP, CPF, CNPJ, protocolos e códigos', () => {
    const textos = [
      'Visita dia 07/12/2026 às 14:30',
      'Valor R$ 450.000,00 com entrada de R$ 45.000',
      'CEP 60355-507',
      'CPF 123.456.789-09',
      'CPF: 52998224725',
      'CNPJ 12.345.678/0001-90',
      'Protocolo 85997236431',
      'Pedido nº 85997236431',
      'Código 2026120712345',
      'Matrícula 110.321',
      'Área de 10.100,98m² e 460 vagas',
      'Boleto 23793 38128 60000 000000 00000 000000',
      'Data 2026-12-07',
      'Unidade 1204 bloco 3',
      'Chave pix 85997236431',
      'senha 8599723643',
      'Telefone 0800 123 4567',
      'link https://site.com/85997236431',
      'email 85997236431@gmail.com',
    ];
    for (const t of textos) expect(tels(t), t).toEqual([]);
  });

  it('não aceita CPF válido escrito como número solto, mas aceita celular solto', () => {
    expect(validarTelefone('52998224725')).toBeNull();
    expect(validarTelefone('85997236431')).toBe('5585997236431');
  });

  it('não aceita DDD inexistente nem celular sem o 9', () => {
    expect(validarTelefone('(20) 99723-6431')).toBeNull();
    expect(validarTelefone('85 89723-64310')).toBeNull();
    expect(validarTelefone('55 85 19723-6431')).toBeNull();
  });

  it('acha vários números, cada um com o nome da linha', () => {
    const lista = 'Yana  55 85 99723-6431\nFelipe Fernandes  55 85 99732-5585\nMaria da Silva - (85) 98888-7777\n2. João Pedro: 85 99999-0000';
    const r = acharTelefones(lista);
    expect(r.map((a) => [a.nome, a.telefone])).toEqual([
      ['Yana', '5585997236431'],
      ['Felipe Fernandes', '5585997325585'],
      ['Maria da Silva', '5585988887777'],
      ['João Pedro', '5585999990000'],
    ]);
  });

  it('não inventa nome quando a linha é uma frase', () => {
    expect(acharTelefones('Me liga no 85 99723-6431')[0].nome).toBeNull();
    expect(acharTelefones('Telefone: 85 99723-6431')[0].nome).toBeNull();
    expect(acharTelefones('85 99723-6431')[0].nome).toBeNull();
  });

  it('dividirTelefones mantém o texto e as quebras de linha', () => {
    const t = 'Yana  55 85 99723-6431\nFelipe  55 85 99732-5585\n';
    const p = dividirTelefones(t);
    expect(p.map((x) => x.valor).join('')).toBe(t);
    expect(p.filter((x) => x.tipo === 'telefone')).toHaveLength(2);
    expect(p[0]).toEqual({ tipo: 'texto', valor: 'Yana  ' });
  });

  it('nomeAntesDoNumero', () => {
    expect(nomeAntesDoNumero('Yana  ')).toBe('Yana');
    expect(nomeAntesDoNumero('- Ana Maria de Souza: ')).toBe('Ana Maria de Souza');
    expect(nomeAntesDoNumero('*Carlos* ')).toBe('Carlos');
    expect(nomeAntesDoNumero('cliente novo ')).toBeNull();
    expect(nomeAntesDoNumero('Apto 302 ')).toBeNull();
    expect(nomeAntesDoNumero('Whatsapp ')).toBeNull();
  });
});

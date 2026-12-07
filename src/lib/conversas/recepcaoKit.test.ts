import { describe, expect, it } from 'vitest';
import {
  aplicarNome, dadosSemIA, enderecoDoMapa, extrairDaPagina, formatarEntrega, iniciaisMaiusculas, kitDoCadastro, linkMapa, MARCADOR_NOME,
  MENSAGEM_QUALIFICACAO, mesmoBairro, montarKit, partesEndereco, rendaNoTexto, sanearDados, situacaoEntrega, validarKit, type DadosKit,
} from '../../../supabase/functions/_shared/recepcao-kit';

const HOJE = new Date('2026-12-07T12:00:00Z');

const LUMINA: DadosKit = {
  nome: 'Lúmina Fátima',
  construtora: 'Riva Incorporadora',
  regiao: 'do Bairro de Fátima',
  endereco: { logradouro: 'Rua Santa Quitéria', numero: '342', bairro: 'Parreão', cidade: 'Fortaleza', uf: 'CE' },
  bairro_anuncio: 'Bairro de Fátima',
  bairro_mapa: 'Parreão',
  menor: { area: '48,18', quartos: 2 },
  maior: { area: '61,53', quartos: 3 },
  garden: true,
  diferencial: null,
  conceito: null,
  lazer: ['Piscina Adulto e Infantil', 'Fitness', 'Espaço Crossfit', 'Espaço Gourmet', 'Salão de Festas', 'Churrasqueira Gourmet', 'Coworking',
    'Minimercado', 'Brinquedoteca', 'Playground', 'Espaço Gamer', 'Espaço Futmesa', 'Pet Place com Pet Care', 'Car Wash'],
  entrega: '30/06/2028',
  mcmv: false,
  renda: null,
  argumento_bairro: null,
  construtora_site: null,
};

const VITORIA: DadosKit = {
  ...LUMINA,
  nome: 'Vitória Íris',
  construtora: 'Victa Engenharia',
  regiao: 'da Messejana',
  endereco: { logradouro: 'Rua Antero de Quental', numero: '383', bairro: 'Messejana', cidade: 'Fortaleza', uf: 'CE' },
  bairro_anuncio: null,
  bairro_mapa: 'Messejana',
  menor: { area: '40', quartos: 2 },
  maior: { area: '63', quartos: 2 },
  diferencial: 'jardim privativo (Garden)',
  conceito: { nome: 'Parque Vitória Messejana', descricao: 'um parque residencial planejado' },
  lazer: ['Piscina', 'Salão de Festas', '2 Churrasqueiras', '2 Quadras', 'Fitness', 'Playground', 'Espaço Picnic', 'Horta', 'Praças e Redário'],
  entrega: '31/10/2028',
};

describe('kit de recepção — montagem', () => {
  it('Lúmina Fátima: mensagem 2 igual ao exemplo da skill', () => {
    const { mensagens, avisos } = montarKit(LUMINA, HOJE);
    expect(mensagens.find((m) => m.id === 'empreendimento')!.texto).toBe(
      'No Lúmina Fátima temos aptos. de 48,18m² (2 quartos) até 61,53m² (3 quartos), com opções Garden. É um empreendimento da Riva Incorporadora, '
      + 'recém lançado, com área de lazer completa (Piscina Adulto e Infantil, Fitness, Espaço Crossfit, Espaço Gourmet, Salão de Festas, '
      + 'Churrasqueira Gourmet, Coworking, Minimercado, Brinquedoteca, Playground, Espaço Gamer, Espaço Futmesa, Pet Place com Pet Care, Car Wash '
      + 'e muito mais), e entrega prevista pra Junho/2028.\n\nO empreendimento fica em ótima localização, na Rua Santa Quitéria, 342, Parreão '
      + '(região do Bairro de Fátima), Fortaleza/CE.',
    );
    expect(mensagens[0].texto).toBe(`${MARCADOR_NOME}, especialista nos imóveis da região do Bairro de Fátima. Vou te ajudar com a busca e aquisição do seu novo imóvel.`);
    expect(mensagens.find((m) => m.id === 'localizacao')!.texto).toBe(
      'Segue a localização do *Lúmina Fátima*:\n\n📍 Endereço: Rua Santa Quitéria, 342, Parreão, Fortaleza/CE\n\n'
      + 'Link no mapa: https://maps.google.com/?q=Rua+Santa+Quitéria,+342,+Parreão,+Fortaleza,+CE',
    );
    expect(mensagens[3]).toMatchObject({ id: 'qualificacao', texto: MENSAGEM_QUALIFICACAO });
    expect(mensagens).toHaveLength(4);
    expect(avisos.some((a) => a.includes('Bairro de Fátima') && a.includes('Parreão'))).toBe(true);
    expect(validarKit(mensagens, LUMINA.nome)).toEqual([]);
  });

  it('Vitória Íris: variação mesmo nº de quartos + conceito maior', () => {
    const { mensagens, avisos } = montarKit(VITORIA, HOJE);
    expect(mensagens[1].texto).toBe(
      'No Vitória Íris temos aptos. de 2 quartos, de 40m² até 63m², com opções de jardim privativo (Garden). É o primeiro empreendimento do '
      + 'Parque Vitória Messejana, um parque residencial planejado da Victa Engenharia, recém lançado, com área de lazer completa (Piscina, '
      + 'Salão de Festas, 2 Churrasqueiras, 2 Quadras, Fitness, Playground, Espaço Picnic, Horta, Praças e Redário e muito mais), e entrega '
      + 'prevista pra Outubro/2028.\n\nO empreendimento fica em ótima localização, na Rua Antero de Quental, 383, Messejana, Fortaleza/CE.',
    );
    expect(mensagens[0].texto).toContain('da região da Messejana.');
    expect(avisos).toEqual([]);
    expect(validarKit(mensagens, VITORIA.nome)).toEqual([]);
  });

  it('sem construtora no cadastro: tira a oração e avisa (com a dica do site)', () => {
    const { mensagens, avisos } = montarKit({ ...LUMINA, construtora: null, construtora_site: 'Direcional' }, HOJE);
    expect(mensagens[1].texto).toContain('. É um empreendimento, recém lançado, com área de lazer');
    expect(mensagens[1].texto).not.toContain(' da Riva');
    expect(avisos.some((a) => a.startsWith('Construtora não encontrada no cadastro') && a.includes('Direcional'))).toBe(true);
  });

  it('entrega que já passou vira "pronto para morar" e avisa; muito próxima só avisa', () => {
    const passou = montarKit({ ...LUMINA, entrega: '31/03/2026' }, HOJE);
    expect(passou.mensagens[1].texto).toContain('pronto para morar (entregue em Março/2026)');
    expect(passou.mensagens[1].texto).not.toContain('entrega prevista');
    expect(passou.mensagens[1].texto).not.toContain('recém lançado');
    expect(passou.avisos.some((a) => a.includes('já passou'))).toBe(true);
    const proxima = montarKit({ ...LUMINA, entrega: '15/01/2027' }, HOJE);
    expect(proxima.mensagens[1].texto).toContain('entrega prevista pra Janeiro/2027');
    expect(proxima.avisos.some((a) => a.includes('muito próxima'))).toBe(true);
  });

  it('MCMV: 5ª mensagem opcional e aviso', () => {
    const { mensagens, avisos } = montarKit({ ...VITORIA, renda: 3200 }, HOJE);
    expect(mensagens).toHaveLength(5);
    expect(mensagens[4]).toMatchObject({ id: 'mcmv', opcional: true });
    expect(mensagens[4].texto).toMatch(/subsídio/);
    expect(mensagens[4].texto).toMatch(/FGTS/);
    expect(avisos.some((a) => a.includes('Minha Casa, Minha Vida'))).toBe(true);
    expect(validarKit(mensagens, VITORIA.nome)).toEqual([]);
    expect(montarKit({ ...VITORIA, renda: 9000 }, HOJE).mensagens).toHaveLength(4);
    expect(montarKit({ ...VITORIA, mcmv: true }, HOJE).mensagens).toHaveLength(5);
  });

  it('aplica o nome de quem está atendendo', () => {
    const { mensagens } = montarKit(LUMINA, HOJE);
    expect(aplicarNome(mensagens[0].texto, 'Ramon Nicoletti ')).toMatch(/^Ramon Nicoletti, especialista nos imóveis da região do Bairro de Fátima\./);
  });
});

describe('kit de recepção — validação', () => {
  const base = montarKit(LUMINA, HOJE).mensagens;
  const trocar = (id: string, texto: string) => base.map((m) => (m.id === id ? { ...m, texto } : m));

  it('pega emoji fora do lugar, negrito fora do nome e pergunta diferente', () => {
    expect(validarKit(trocar('empreendimento', `${base[1].texto} 😍`), LUMINA.nome).join()).toMatch(/Emoji/);
    expect(validarKit(trocar('empreendimento', base[1].texto.replace('Riva', '*Riva*')), LUMINA.nome).join()).toMatch(/Negrito/);
    expect(validarKit(trocar('qualificacao', 'Você procura para morar?'), LUMINA.nome).join()).toMatch(/qualificação/);
    expect(validarKit(trocar('localizacao', base[2].texto.replace('📍 ', '')), LUMINA.nome).join()).toMatch(/📍/);
    expect(validarKit(trocar('empreendimento', base[1].texto.replace('prevista pra', 'prevista para')), LUMINA.nome).join()).toMatch(/pra/);
    expect(validarKit(trocar('empreendimento', `- ${base[1].texto}`), LUMINA.nome).join()).toMatch(/Lista/);
  });
});

describe('kit de recepção — dados', () => {
  it('formata a data de entrega', () => {
    expect(formatarEntrega('31/10/2028')?.mesAno).toBe('Outubro/2028');
    expect(formatarEntrega('01/03/2030')?.mesAno).toBe('Março/2030');
    expect(formatarEntrega('2027-02-28')?.mesAno).toBe('Fevereiro/2027');
    expect(formatarEntrega('13/13/2028')).toBeNull();
    expect(formatarEntrega('em breve')).toBeNull();
    expect(situacaoEntrega('06/12/2026', HOJE)).toBe('passou');
    expect(situacaoEntrega('07/12/2026', HOJE)).toBe('proxima');
    expect(situacaoEntrega('31/10/2028', HOJE)).toBe('futura');
    expect(situacaoEntrega(null, HOJE)).toBeNull();
  });

  it('monta o link do Maps com + e acentos', () => {
    expect(linkMapa({ logradouro: 'Rua Antero de Quental', numero: '383', bairro: 'Messejana', cidade: null, uf: null }))
      .toBe('https://maps.google.com/?q=Rua+Antero+de+Quental,+383,+Messejana,+Fortaleza,+CE');
    expect(linkMapa({ logradouro: 'Av. Dom Luís', numero: '500', bairro: 'Aldeota', cidade: 'Fortaleza', uf: 'CE' }))
      .toBe('https://maps.google.com/?q=Av.+Dom+Luís,+500,+Aldeota,+Fortaleza,+CE');
    expect(linkMapa({ logradouro: 'Rua A & B', numero: null, bairro: 'Centro', cidade: 'Caucaia', uf: 'CE' }))
      .toBe('https://maps.google.com/?q=Rua+A+%26+B,+Centro,+Caucaia,+CE');
    expect(linkMapa({ logradouro: null, numero: null, bairro: 'Centro', cidade: null, uf: null })).toBeNull();
  });

  it('separa os endereços do cadastro e do site', () => {
    expect(partesEndereco('Rua Santa Quitéria, 342 - Parreão , Fortaleza - CE'))
      .toEqual({ logradouro: 'Rua Santa Quitéria', numero: '342', bairro: 'Parreão', cidade: 'Fortaleza', uf: 'CE' });
    expect(partesEndereco('Rua Antero de Quental, 383 – Messejana , Fortaleza - CE'))
      .toEqual({ logradouro: 'Rua Antero de Quental', numero: '383', bairro: 'Messejana', cidade: 'Fortaleza', uf: 'CE' });
    expect(partesEndereco('Rua Franceses, 214, no bairro Presidente Kennedy, em Fortaleza/CE , Fortaleza - CE'))
      .toEqual({ logradouro: 'Rua Franceses', numero: '214', bairro: 'Presidente Kennedy', cidade: 'Fortaleza', uf: 'CE' });
    expect(partesEndereco('Av. Central, s/n, Cumbuco, Caucaia - CE'))
      .toEqual({ logradouro: 'Av. Central', numero: 's/n', bairro: 'Cumbuco', cidade: 'Caucaia', uf: 'CE' });
    expect(partesEndereco('')).toEqual({ logradouro: null, numero: null, bairro: null, cidade: null, uf: null });
  });

  it('lê o bairro que o Google Maps registra no iframe', () => {
    const src = 'https://www.google.com/maps/embed?pb=!1m18!3m3!1m2!1s0x7c7498089c0984b%3A0x5b82011b5e41932b!2sR.%20Franceses%2C%20214%20-%20Presidente%20Kennedy%2C%20Fortaleza%20-%20CE%2C%2060355-507!5e0!3m2';
    expect(enderecoDoMapa(src)).toMatchObject({ bairro: 'Presidente Kennedy', cidade: 'Fortaleza', uf: 'CE' });
    expect(enderecoDoMapa('https://www.google.com/maps/embed?pb=!1m18')).toBeNull();
  });

  it('Title Case do lazer', () => {
    expect(iniciaisMaiusculas('piscina adulto e infantil')).toBe('Piscina Adulto e Infantil');
    expect(iniciaisMaiusculas('PET PLACE COM PET CARE')).toBe('Pet Place com Pet Care');
    expect(iniciaisMaiusculas('vaga PCD')).toBe('Vaga PCD');
    expect(iniciaisMaiusculas('espaço 😍 *gourmet*')).toBe('Espaço Gourmet');
  });

  it('renda no texto', () => {
    expect(rendaNoTexto('Renda familiar a partir de R$ 3.200,00')).toBe(3200);
    expect(rendaNoTexto('Apartamentos a partir de R$ 250.000')).toBeNull();
  });

  const PAGINA = `
    <div class="item item-cod"><div class="text-40"> Construtora: Moura Dubeux </div></div>
    <div class="item item-cod"><div class="text-40"> Previsão de Entrega: 01/03/2030 </div></div>
    <div class="text-38">características</div>
    <div class="infos-ofertas"><div class="item"><img src="x.png"><div class="text-39"><small>R$ </small>481.000</div></div>
    <div class="item"><div class="text-39">53-65m<sup>2</sup></div></div>
    <div class="item"><div class="text-39">2-3 Quartos</div></div><div class="item"><div class="text-39">1 Suíte</div></div></div>
    <div class="text-38">para você</div>
    <div class="infos-ofertas"><div class="item item-50"><img src="c.png"><div class="text-40 text-40-att">Academia</div></div>
    <div class="item item-50"><div class="text-40 text-40-att">Portaria</div></div>
    <div class="item item-50"><div class="text-40 text-40-att">Piscina Adulto</div></div></div>
    <div class="frame-315"><div class="text-38">tipos de plantas</div>
    <div class="text-41 text-41-ajuste">Apartamento Smart</div><div class="infos-4"><div class="text-42">53 m<sup>2</sup></div><div class="text-43">2 Quartos</div></div>
    <div class="text-41 text-41-ajuste">Garden Comfort</div><div class="infos-4"><div class="text-42">65 m<sup>2</sup></div><div class="text-43">3 Quartos</div></div></div>
    <div class="frame-315"><div class="text-38">localização</div>
    <div class="text-44">Rua Franceses, 214, no bairro Presidente Kennedy, em Fortaleza/CE , Fortaleza - CE</div>
    <div><iframe src="https://www.google.com/maps/embed?pb=!1m18!2sR.%20Franceses%2C%20214%20-%20Presidente%20Kennedy%2C%20Fortaleza%20-%20CE%2C%2060355-507!5e0" width="600"></iframe></div></div>`;

  it('extrai os campos da página do site', () => {
    const p = extrairDaPagina(PAGINA);
    expect(p.endereco).toBe('Rua Franceses, 214, no bairro Presidente Kennedy, em Fortaleza/CE , Fortaleza - CE');
    expect(p.entrega).toBe('01/03/2030');
    expect(p.construtora).toBe('Moura Dubeux');
    expect(p.caracteristicas).toEqual(['R$ 481.000', '53-65m²', '2-3 Quartos', '1 Suíte']);
    expect(p.itens).toEqual(['Academia', 'Portaria', 'Piscina Adulto']);
    expect(p.plantas).toEqual([
      { nome: 'Apartamento Smart', area: '53 m²', quartos: '2 Quartos' },
      { nome: 'Garden Comfort', area: '65 m²', quartos: '3 Quartos' },
    ]);
    expect(enderecoDoMapa(p.iframe)?.bairro).toBe('Presidente Kennedy');
  });

  it('sem IA: dados só da página; com IA: campos saneados', () => {
    const base = dadosSemIA('Mood Boulevard', extrairDaPagina(PAGINA), null);
    expect(base).toMatchObject({
      menor: { area: '53', quartos: 2 }, maior: { area: '65', quartos: 3 }, garden: true, lazer: ['Academia', 'Piscina Adulto'],
      entrega: '01/03/2030', bairro_mapa: 'Presidente Kennedy',
      endereco: { logradouro: 'Rua Franceses', numero: '214', bairro: 'Presidente Kennedy', cidade: 'Fortaleza', uf: 'CE' },
    });
    const d = sanearDados({
      regiao: 'Presidente Kennedy', menor: { area: '53,43m²', quartos: 2 }, maior: { area: '65.57', quartos: 3 }, garden: true,
      lazer: ['piscina adulto e infantil', 'Portaria', '🎉 salão de festas', 'x'], conceito: { nome: '', descricao: '' },
      endereco: { logradouro: 'Rua Franceses', numero: '214', bairro: 'Kennedy' }, bairro_anuncio: 'presidente kennedy',
    }, base);
    expect(d.regiao).toBe('de Presidente Kennedy');
    expect(d.menor).toEqual({ area: '53,43', quartos: 2 });
    expect(d.maior).toEqual({ area: '65,57', quartos: 3 });
    expect(d.lazer).toEqual(['Piscina Adulto e Infantil', 'Salão de Festas']);
    expect(d.conceito).toBeNull();
    expect(d.endereco.bairro).toBe('Presidente Kennedy'); // o do Google Maps vence
    expect(d.bairro_anuncio).toBeNull();
    const kit = montarKit({ ...d, construtora: 'Moura Dubeux' }, HOJE);
    expect(validarKit(kit.mensagens, 'Mood Boulevard')).toEqual([]);
  });

  it('kit básico só com o cadastro', () => {
    const k = kitDoCadastro('Lúmina Fátima', 'Rua Santa Quitéria, 342 - Parreão , Fortaleza - CE', null);
    expect(k.mensagens.map((m) => m.id)).toEqual(['localizacao', 'qualificacao']);
    expect(k.mensagens[0].texto).toContain('https://maps.google.com/?q=Rua+Santa+Quitéria,+342,+Parreão,+Fortaleza,+CE');
    expect(validarKit(k.mensagens, 'Lúmina Fátima')).toEqual([]);
    expect(kitDoCadastro('X', null, 'Centro').mensagens.map((m) => m.id)).toEqual(['qualificacao']);
  });
});

describe('bairro entre parênteses no endereço do site (Flor do Sertão)', () => {
  it('tira os parênteses e não repete a região', () => {
    expect(partesEndereco('Rua Júlio Pinto, 2090 (Jacarecanga), Fortaleza - CE')).toMatchObject({ numero: '2090', bairro: 'Jacarecanga' });
    expect(partesEndereco('Rua Júlio Pinto, 2090 - (Jacarecanga) , Fortaleza - CE')).toMatchObject({ numero: '2090', bairro: 'Jacarecanga' });
    expect(mesmoBairro('(Jacarecanga', 'Jacarecanga')).toBe(true);
    expect(mesmoBairro('Bairro de Fátima', 'Parreão')).toBe(false);
  });
});

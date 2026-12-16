// MeMude Conversas — Kit de recepção: as mensagens padrão de primeiro atendimento de um empreendimento.
// Só a equipe comercial (admin, SDR, closer). O corretor nunca usa.
//
//   POST { empreendimento_id, forcar? }  → { fonte, empreendimento, mensagens, avisos, erro?, gerado_em }
//
// Dados SEMPRE do site memude.com.br (a API REST do WordPress não expõe os campos wpcf_emp_*, então a página do imóvel
// é lida também). A construtora vem só do cadastro do Connect: nunca é chutada. A IA (gpt-4o-mini) só lê o site e devolve
// campos; o texto é montado em código pelos modelos fixos (_shared/recepcao-kit.ts) e conferido por validarKit.
// Cache por empreendimento (recepcao_kits): refaz quando o post muda (campo modified) ou com "Gerar de novo".
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { autorizar, ErroHttp, json, lerJson, preflight, responderErro } from '../_shared/fase1-http.ts';
import {
  citaMcmv, dadosSemIA, type DadosKit, type DadosPagina, extrairDaPagina, kitDoCadastro, limparTexto, montarKit, type Montagem,
  rendaNoTexto, sanearDados, textoDoHtml, validarKit,
} from '../_shared/recepcao-kit.ts';

const SITE = 'https://memude.com.br';
const UA_BOT = 'Memude Sync Bot/1.0';
const UA_NAVEGADOR = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const OPENAI = 'https://api.openai.com/v1';
const MODELO = 'gpt-4o-mini';
const uuidOk = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

interface Post { id: number; modified: string; link: string; title?: { rendered?: string }; content?: { rendered?: string }; class_list?: string[] }
type DadosSemConstrutora = Omit<DadosKit, 'construtora'>;
/** avisos: só os da leitura do site (página que não abriu, IA que não respondeu); os outros são refeitos a cada pedido. */
interface Cache { empreendimento_id: string; wp_modified: string | null; dados: DadosSemConstrutora; avisos: string[] | null; gerado_em: string }

async function buscarPost(wpId: number): Promise<Post> {
  const url = `${SITE}/wp-json/wp/v2/posts/${wpId}?_fields=id,modified,link,title,content,class_list`;
  const r = await fetch(url, { headers: { 'User-Agent': UA_BOT, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
  if (r.status === 404) throw new ErroHttp(404, 'O post deste empreendimento não existe mais no site');
  if (!r.ok) throw new Error(`site ${r.status}`);
  const p = await r.json() as Post;
  if (!p?.id || !p.modified) throw new Error('resposta inesperada do site');
  return p;
}

/** Página do imóvel (os campos do Toolset só aparecem nela). Tenta como robô e depois como navegador. */
async function buscarPagina(link: string): Promise<string | null> {
  let url: URL;
  try { url = new URL(link); } catch { return null; }
  if (!/(^|\.)memude\.com\.br$/.test(url.hostname)) return null;
  for (const ua of [UA_BOT, UA_NAVEGADOR]) {
    try {
      const r = await fetch(url.toString(), { headers: { 'User-Agent': ua, Accept: 'text/html' }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) continue;
      const html = await r.text();
      if (/class=["']text-38["']/.test(html)) return html.slice(0, 1_500_000);
    } catch { /* tenta o próximo */ }
  }
  return null;
}

async function chaveOpenAI(db: SupabaseClient) {
  const env = Deno.env.get('OPENAI_API_KEY');
  if (env) return env;
  const { data } = await db.from('system_settings').select('value').eq('key', 'openai_api_key').maybeSingle();
  return data?.value ? String(data.value) : null;
}

const nulo = (t: string) => ({ type: [t, 'null'] });
const TIPOLOGIA = {
  anyOf: [
    { type: 'object', additionalProperties: false, required: ['area', 'quartos'], properties: { area: { type: 'string' }, quartos: nulo('integer') } },
    { type: 'null' },
  ],
};
const ESQUEMA = {
  name: 'kit_recepcao',
  strict: true,
  schema: {
    type: 'object', additionalProperties: false,
    required: ['regiao', 'bairro_anuncio', 'endereco', 'menor', 'maior', 'garden', 'diferencial', 'conceito', 'lazer', 'mcmv', 'argumento_bairro'],
    properties: {
      regiao: { type: 'string' },
      bairro_anuncio: nulo('string'),
      endereco: {
        type: 'object', additionalProperties: false, required: ['logradouro', 'numero', 'bairro', 'cidade', 'uf'],
        properties: { logradouro: nulo('string'), numero: nulo('string'), bairro: nulo('string'), cidade: nulo('string'), uf: nulo('string') },
      },
      menor: TIPOLOGIA,
      maior: TIPOLOGIA,
      garden: { type: 'boolean' },
      diferencial: nulo('string'),
      conceito: {
        anyOf: [
          { type: 'object', additionalProperties: false, required: ['nome', 'descricao'], properties: { nome: { type: 'string' }, descricao: { type: 'string' } } },
          { type: 'null' },
        ],
      },
      lazer: { type: 'array', items: { type: 'string' } },
      mcmv: { type: 'boolean' },
      argumento_bairro: nulo('string'),
    },
  },
};

const INSTRUCOES = `Você lê a página de um empreendimento imobiliário do site memude.com.br e devolve SÓ os campos pedidos, em JSON.
Use APENAS o que está no texto recebido. Nunca invente nem complete de memória. Se não souber, use null.
Campos:
- regiao: a região como o anúncio vende o imóvel, já com a preposição certa, para a frase "especialista nos imóveis da região ___" (ex.: "do Bairro de Fátima", "da Messejana", "da Parquelândia", "do Cumbuco"). Se o anúncio usa um bairro/região diferente do endereço oficial ("localizado na região do Bairro de Fátima"), use o do anúncio.
- bairro_anuncio: o bairro/região que o anúncio vende quando é DIFERENTE do bairro oficial do endereço ou do Google Maps (ex.: "Bairro de Fátima" para um prédio no Parreão). Senão null.
- endereco: logradouro com o tipo por extenso como no site (ex.: "Rua Santa Quitéria"), número, bairro oficial, cidade e UF (2 letras).
- menor / maior: a MENOR e a MAIOR metragem privativa, com vírgula decimal e sem "m²" (ex.: "48,18"), e quantos quartos cada uma tem. Prefira as metragens exatas da descrição; senão as das plantas/características. Se a descrição não liga metragem a quartos, use as plantas.
- garden: true se há opções Garden / jardim privativo / térreo com garden.
- diferencial: só quando todas as plantas têm o mesmo nº de quartos e há uma opção especial a destacar (ex.: "jardim privativo (Garden)"); senão null.
- conceito: só se a descrição diz que é o primeiro empreendimento de um conceito maior (ex.: { "nome": "Parque Vitória Messejana", "descricao": "um parque residencial planejado" }); senão null.
- lazer: a lista COMPLETA de itens de lazer e áreas comuns, na ordem da descrição, com iniciais maiúsculas (ex.: "Piscina Adulto e Infantil", "Pet Place com Pet Care", "2 Churrasqueiras"). Junte "piscina adulto" e "piscina infantil" em "Piscina Adulto e Infantil". Não inclua itens de segurança ou infraestrutura (portaria, guarita, eclusa, elevador, gerador, vagas). Sem "e muito mais".
- mcmv: true se o texto cita Minha Casa Minha Vida ou renda mínima de até R$ 4.500.
- argumento_bairro: só quando há bairro_anuncio: 1 ou 2 frases curtas, em português do Brasil, para o atendente explicar ao cliente por que o endereço oficial cita outro bairro (ex.: fica na divisa, a poucos minutos do ponto que dá nome à região). Senão null.
Sem emojis e sem asteriscos em nenhum campo.`;

async function lerComIA(chave: string, nome: string, post: Post, pagina: DadosPagina, base: DadosSemConstrutora): Promise<DadosSemConstrutora> {
  const descricao = textoDoHtml(post.content?.rendered).slice(0, 6000);
  const entrada = [
    `Empreendimento: ${nome}`,
    `Descrição (site):\n${descricao}`,
    `Endereço (site): ${pagina.endereco ?? '—'}`,
    `Bairro no Google Maps: ${base.bairro_mapa ?? '—'}`,
    `Características (site): ${pagina.caracteristicas.join(' | ') || '—'}`,
    `Itens "para você" (site): ${pagina.itens.join(' | ') || '—'}`,
    `Plantas (site): ${pagina.plantas.map((p) => [p.nome, p.area, p.quartos].filter(Boolean).join(' · ')).join(' | ') || '—'}`,
    `Categorias (site): ${(post.class_list ?? []).filter((c) => c.startsWith('category-') || c.startsWith('cidade-')).join(' ') || '—'}`,
  ].join('\n\n');
  const r = await fetch(`${OPENAI}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({
      model: MODELO, temperature: 0.2, max_tokens: 900,
      response_format: { type: 'json_schema', json_schema: ESQUEMA },
      messages: [{ role: 'system', content: INSTRUCOES }, { role: 'user', content: entrada }],
    }),
  });
  if (!r.ok) throw new Error(`openai ${r.status}`);
  const corpo = await r.json() as { choices?: Array<{ message?: { content?: string } }> };
  const txt = corpo.choices?.[0]?.message?.content;
  if (!txt) throw new Error('openai sem resposta');
  return sanearDados(JSON.parse(txt) as Record<string, unknown>, base);
}

interface Emp {
  id: string; nome: string; endereco: string | null; wp_post_id: number | null; renda_sugerida: number | null;
  construtoras: { nome: string | null } | null; bairros: { nome: string | null } | null;
}

function resposta(emp: Emp, fonte: 'site' | 'cache' | 'cadastro', m: Montagem, extra: { erro?: string; gerado_em?: string; avisos?: string[] } = {}) {
  const problemas = fonte === 'cadastro' ? [] : validarKit(m.mensagens, limparTexto(emp.nome, 120));
  if (problemas.length) console.warn('kit fora do modelo', emp.id, problemas.join('; '));
  return {
    fonte,
    empreendimento: { id: emp.id, nome: emp.nome },
    mensagens: m.mensagens,
    avisos: [...(extra.avisos ?? []), ...m.avisos, ...(problemas.length ? [`Revise antes de enviar: ${problemas.join('; ')}.`] : [])],
    erro: extra.erro ?? null,
    gerado_em: extra.gerado_em ?? new Date().toISOString(),
  };
}

/** Junta os dados guardados com o que muda sem refazer a leitura do site (construtora do cadastro, data de hoje). */
const compor = (emp: Emp, dados: DadosSemConstrutora) => montarKit({
  ...dados,
  nome: limparTexto(emp.nome, 120),
  construtora: limparTexto(emp.construtoras?.nome, 80) || null,
  renda: dados.renda ?? (emp.renda_sugerida ? Number(emp.renda_sugerida) : null),
});

const dataBR = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit' }).format(new Date(iso));

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    if (req.method !== 'POST') throw new ErroHttp(405, 'Método não permitido');
    const { servico: db, userId } = await autorizar(req, 'comercial');
    const b = await lerJson<{ empreendimento_id?: string; forcar?: boolean }>(req, 4 * 1024);
    if (!uuidOk(b.empreendimento_id)) throw new ErroHttp(400, 'Escolha o empreendimento');

    const { data: emp, error } = await db.from('empreendimentos')
      .select('id, nome, endereco, wp_post_id, renda_sugerida, construtoras(nome), bairros(nome)')
      .eq('id', b.empreendimento_id).maybeSingle();
    if (error) throw error;
    if (!emp) throw new ErroHttp(404, 'Empreendimento não encontrado');
    const e = emp as unknown as Emp;
    const basico = () => kitDoCadastro(e.nome, e.endereco, e.bairros?.nome ?? null);

    const { data: cacheRow } = await db.from('recepcao_kits').select('empreendimento_id, wp_modified, dados, avisos, gerado_em')
      .eq('empreendimento_id', e.id).maybeSingle();
    const cache = cacheRow as Cache | null;

    if (!e.wp_post_id) {
      return json(req, resposta(e, 'cadastro', basico(), { erro: 'Este empreendimento não está ligado a um post do site.' }));
    }

    let post: Post;
    try {
      post = await buscarPost(e.wp_post_id);
    } catch (err) {
      console.warn('site indisponível', e.wp_post_id, (err as Error).message);
      if (err instanceof ErroHttp && err.status === 404) {
        return json(req, resposta(e, 'cadastro', basico(), { erro: err.message }));
      }
      if (cache) {
        return json(req, resposta(e, 'cache', compor(e, cache.dados), {
          gerado_em: cache.gerado_em,
          avisos: [`Não consegui abrir o site agora: usando o kit lido do site em ${dataBR(cache.gerado_em)}.`, ...(cache.avisos ?? [])],
        }));
      }
      return json(req, resposta(e, 'cadastro', basico(), { erro: 'Não consegui abrir o site memude.com.br agora.' }));
    }

    // Mesmo post de antes: usa o que já foi lido (refazer só com "Gerar de novo", no máximo 1 vez a cada 30 s).
    // Leitura incompleta (página fora do ar, IA sem resposta) tenta de novo sozinha, no máximo a cada 30 min
    // (sem isso, cada abertura do kit baixaria a página e chamaria a IA de novo enquanto o site estiver com problema).
    const idade = cache ? Date.now() - new Date(cache.gerado_em).getTime() : Infinity;
    const recente = idade < 30_000;
    const retentar = !!cache?.avisos?.length && idade >= 30 * 60_000;
    if (cache && cache.wp_modified === post.modified && (recente || (!b.forcar && !retentar))) {
      return json(req, resposta(e, 'cache', compor(e, cache.dados), { gerado_em: cache.gerado_em, avisos: cache.avisos ?? [] }));
    }

    const avisos: string[] = [];
    const html = await buscarPagina(post.link);
    if (!html) avisos.push('A página do imóvel não abriu: metragens, entrega e endereço vieram só da descrição do site. Confira.');
    const pagina = extrairDaPagina(html);
    const descricao = textoDoHtml(post.content?.rendered);
    const base: DadosSemConstrutora = {
      ...dadosSemIA(limparTexto(e.nome, 120), pagina, e.endereco),
      mcmv: citaMcmv(descricao),
      renda: rendaNoTexto(descricao),
    };
    let dados = base;
    const chave = await chaveOpenAI(db);
    try {
      if (!chave) throw new Error('sem chave da OpenAI');
      dados = await lerComIA(chave, e.nome, post, pagina, base);
    } catch (err) {
      console.warn('IA do kit falhou', e.id, (err as Error).message);
      avisos.push('A IA não respondeu: as mensagens foram montadas só com os campos da página. Revise antes de enviar.');
    }

    const gerado = new Date().toISOString();
    // mensagens: retrato do kit na hora da leitura (a resposta é sempre remontada a partir de dados)
    const { error: eUp } = await db.from('recepcao_kits').upsert({
      empreendimento_id: e.id, wp_post_id: e.wp_post_id, wp_modified: post.modified, dados,
      mensagens: compor(e, dados).mensagens, avisos, gerado_em: gerado, gerado_por: userId,
    }, { onConflict: 'empreendimento_id' });
    if (eUp) console.warn('cache do kit não salvo', eUp.message);

    return json(req, resposta(e, 'site', compor(e, dados), { gerado_em: gerado, avisos }));
  } catch (err) {
    return responderErro(req, err);
  }
});

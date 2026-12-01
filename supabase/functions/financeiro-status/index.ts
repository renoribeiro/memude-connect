// Lê no MeMude Financeiro quais vendas já foram recebidas e marca como "Paga" aqui no Connect.
//
// Segurança e limites:
//  - No Financeiro é SÓ LEITURA: chama a função core_status_pagamentos, que não altera nada lá.
//  - A chamada é assinada com a mesma chave que a integração já usa (HMAC + validade de 5 minutos).
//  - Aqui, só muda a venda para "Paga" quando TODOS os títulos dela no Financeiro estão recebidos.
//    Nunca volta uma venda de "Paga" para pendente e nunca mexe em venda histórica ou cancelada.
//  - A data em que o dinheiro entrou fica em venda_financeiro_status (a previsão da venda não é alterada,
//    porque o Financeiro usa esse campo como vencimento dos títulos em aberto).
// Quem chama: o pg_cron (de hora em hora, com segredo interno) e a tela de Vendas ao abrir (equipe comercial).
import { autorizar, ErroHttp, json, preflight, responderErro } from '../_shared/fase1-http.ts';

const FINANCEIRO_URL = Deno.env.get('FINANCEIRO_URL') ?? 'https://syeidxevgupqziwirwdz.supabase.co';
// Chave publicável do Financeiro: é pública por natureza (como a do app). A proteção real é a assinatura.
const FINANCEIRO_CHAVE = Deno.env.get('FINANCEIRO_PUBLISHABLE_KEY') ?? 'sb_publishable_G2wkyg-4DxTUXGX-Hlj3Dw_aEx6b157';
const INTERVALO_MINIMO_MS = 2 * 60 * 1000; // a tela não refaz a leitura se alguém leu há menos de 2 minutos

type Situacao = {
  core_venda_id: string;
  total: number | string;
  recebido: number | string;
  titulos: number;
  titulos_recebidos: number;
  ultimo_recebimento: string | null;
};

async function assinar(segredo: string, texto: string): Promise<string> {
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = new Uint8Array(await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(texto)));
  return Array.from(assinatura, (b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  try {
    if (req.method !== 'POST') throw new ErroHttp(405, 'Método não permitido');
    const interno = Boolean(req.headers.get('x-internal-secret') ?? req.headers.get('x-cron-secret'));
    const { servico } = await autorizar(req, interno ? 'interno' : 'comercial');

    if (!interno) {
      const { data: ultima } = await servico.from('venda_financeiro_status')
        .select('atualizado_em').order('atualizado_em', { ascending: false }).limit(1).maybeSingle();
      if (ultima && Date.now() - new Date(ultima.atualizado_em).getTime() < INTERVALO_MINIMO_MS)
        return json(req, { ok: true, pulado: true });
    }

    const { data: config, error: erroConfig } = await servico.rpc('get_finance_webhook_config');
    if (erroConfig || !config?.secret) throw new ErroHttp(503, 'Integração com o Financeiro indisponível');

    const ts = Math.floor(Date.now() / 1000);
    const resposta = await fetch(`${FINANCEIRO_URL}/rest/v1/rpc/core_status_pagamentos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: FINANCEIRO_CHAVE },
      body: JSON.stringify({ p_ts: ts, p_assinatura: await assinar(config.secret, `${ts}.status-pagamentos`) }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!resposta.ok) {
      console.error('Financeiro respondeu', resposta.status, (await resposta.text()).slice(0, 300));
      throw new ErroHttp(502, 'Não foi possível ler o Financeiro agora');
    }
    const linhas = (await resposta.json()) as Situacao[];

    const ids = linhas.map((l) => l.core_venda_id);
    const { data: vendas, error: erroVendas } = ids.length
      ? await servico.from('vendas').select('id, status, historica').in('id', ids)
      : { data: [], error: null };
    if (erroVendas) throw erroVendas;
    const porId = new Map((vendas ?? []).map((v) => [v.id, v]));

    const agora = new Date().toISOString();
    const quitadas: string[] = [];
    const resumo = linhas.filter((l) => porId.has(l.core_venda_id)).map((l) => {
      const total = Number(l.total) || 0;
      const recebido = Number(l.recebido) || 0;
      const venda = porId.get(l.core_venda_id)!;
      const tudoRecebido = l.titulos > 0 && l.titulos_recebidos === l.titulos && recebido >= total - 0.01;
      if (tudoRecebido && !venda.historica && (venda.status === 'pendente' || venda.status === 'aprovada'))
        quitadas.push(venda.id);
      return {
        venda_id: venda.id, total, recebido, titulos: l.titulos, titulos_recebidos: l.titulos_recebidos,
        ultimo_recebimento: l.ultimo_recebimento, atualizado_em: agora,
      };
    });

    if (resumo.length) {
      const { error } = await servico.from('venda_financeiro_status').upsert(resumo, { onConflict: 'venda_id' });
      if (error) throw error;
    }
    if (quitadas.length) {
      const { error } = await servico.from('vendas').update({ status: 'paga' })
        .in('id', quitadas).in('status', ['pendente', 'aprovada']).eq('historica', false);
      if (error) throw error;
      await servico.from('venda_financeiro_status').update({ marcada_paga_em: agora }).in('venda_id', quitadas);
    }

    return json(req, { ok: true, lidas: resumo.length, marcadas_pagas: quitadas.length });
  } catch (erro) {
    return responderErro(req, erro);
  }
});

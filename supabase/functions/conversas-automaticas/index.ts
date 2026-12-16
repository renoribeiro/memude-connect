// MeMude Conversas — mensagens automáticas da visita para o CLIENTE (agendamento, corretor definido, lembretes D-2/D-1/D0,
// visita realizada e não comparecimento). Programadas no banco (visita_mensagens_auto) a cada mudança da visita;
// o pg_cron chama esta função só quando há mensagem vencida. Uma por vez, com ritmo humano, pelo número da MeMude.
// Liga/desliga: fase1_config.mensagens_auto (desligado, nada sai).
// MSG 3C: vem com 'foto' (caminho no bucket público avatares). A foto é copiada para o bucket das conversas (o chat mostra)
// e sai como imagem com a legenda; se a cópia falhar, a apresentação sai só em texto.
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';
import { autorizar, json, preflight, responderErro } from '../_shared/fase1-http.ts';
import { BUCKET, evo, evolution, extensao } from '../_shared/conversas.ts';

interface Item { id: string; mensagem_id: string; conversa_id?: string; foto?: string | null; instancia: string; telefone: string; texto: string }

/** Copia a foto do perfil para a conversa e devolve um link temporário para o WhatsApp baixar. */
async function prepararFoto(db: SupabaseClient, it: Item): Promise<{ url: string; mime: string } | null> {
  if (!it.foto || !it.conversa_id) return null;
  try {
    const arq = await db.storage.from('avatares').download(it.foto);
    if (arq.error || !arq.data) throw new Error(arq.error?.message ?? 'foto não encontrada');
    const mime = arq.data.type && arq.data.type.startsWith('image/') ? arq.data.type : 'image/jpeg';
    const caminho = `${it.conversa_id}/${it.mensagem_id}.${extensao(mime, it.foto)}`;
    const up = await db.storage.from(BUCKET).upload(caminho, arq.data, { contentType: mime, upsert: true });
    if (up.error) throw up.error;
    const { error } = await db.from('mensagens').update({ midia_path: caminho, midia_mime: mime, midia_bytes: arq.data.size }).eq('id', it.mensagem_id);
    if (error) throw error;
    const link = await db.storage.from(BUCKET).createSignedUrl(caminho, 900);
    if (link.error || !link.data?.signedUrl) throw new Error(link.error?.message ?? 'link da foto');
    return { url: link.data.signedUrl, mime };
  } catch (err) {
    console.warn('foto do corretor indisponível, vai só o texto', it.id, (err as Error).message);
    await db.from('mensagens').update({ tipo: 'texto', midia_path: null, midia_mime: null, midia_bytes: null }).eq('id', it.mensagem_id);
    return null;
  }
}

const atraso = (texto: string) => Math.min(3500, Math.max(900, 500 + texto.length * 25));

/** Grava o resultado de um envio que já saiu; tenta de novo uma vez se o banco falhar. */
async function registrarEnvio(gravar: () => PromiseLike<{ error: unknown }>): Promise<boolean> {
  for (let i = 0; i < 2; i += 1) {
    const { error } = await gravar();
    if (!error) return true;
    await new Promise((r) => setTimeout(r, 800));
  }
  return false;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    const { servico: db } = await autorizar(req, 'interno');
    const { data, error } = await db.rpc('vma_reivindicar', { p_limite: 10 });
    if (error) throw error;
    const itens = (data ?? []) as Item[];
    if (!itens.length) return json(req, { ok: true, enviadas: 0 });
    const e = await evolution(db);
    let enviadas = 0;
    const falhas: string[] = [];
    for (const it of itens) {
      let waId: string | undefined;
      const foto = await prepararFoto(db, it);
      try {
        const numero = it.telefone.replace(/\D/g, '');
        const r = foto
          ? await evo<{ key?: { id?: string } }>(e, `/message/sendMedia/${it.instancia}`, {
            body: { number: numero, mediatype: 'image', mimetype: foto.mime, media: foto.url, caption: it.texto, fileName: 'corretor.jpg', delay: atraso(it.texto) },
            timeoutMs: 40_000,
          })
          : await evo<{ key?: { id?: string } }>(e, `/message/sendText/${it.instancia}`, {
            body: { number: numero, text: it.texto, delay: atraso(it.texto), linkPreview: true },
          });
        waId = r?.key?.id;
        if (!waId) throw new Error('O WhatsApp não confirmou o envio');
      } catch (err) {
        // Tempo esgotado: o banco espera a confirmação do WhatsApp em vez de reenviar (evita mensagem repetida)
        const msg = (err as Error).message ?? 'falha no envio';
        falhas.push(msg);
        await db.rpc('vma_resultado', { p_id: it.id, p_wa_id: null, p_erro: msg.slice(0, 300) });
        continue;
      }
      // Saiu: registra como enviada (nunca como erro); se o banco falhar, a recuperação acha o wa_id
      if (!(await registrarEnvio(() => db.rpc('vma_resultado', { p_id: it.id, p_wa_id: waId, p_erro: null })))) {
        console.error('envio sem registro', it.id, waId);
      }
      enviadas += 1;
    }
    return json(req, { ok: true, enviadas, falhas: falhas.length });
  } catch (err) {
    return responderErro(req, err);
  }
});

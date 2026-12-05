// MeMude Conversas — foto de perfil do WhatsApp dos clientes.
// O pg_cron chama a cada 10 min só quando há conversa sem foto (ou com foto de mais de 7 dias).
// O link do WhatsApp expira em poucos dias: a imagem é copiada para o armazenamento PRIVADO
// (bucket "conversas", arquivo <conversa>/foto-perfil.jpg). Só quem vê a conversa consegue abrir a foto,
// e sempre por link temporário (antes ficava num bucket público com link permanente).
// conversas.foto_url guarda o caminho ("<conversa>/foto-perfil.jpg?v=<quando>"), não um link.
// Cliente sem foto pública no WhatsApp fica com as iniciais.
// Limpeza: conversa arquivada há 30 dias ou cliente "NÃO INTERESSADO" parado há 30 dias → a cópia é apagada.
import { autorizar, json, preflight, responderErro } from '../_shared/fase1-http.ts';
import { evo, evolution } from '../_shared/conversas.ts';

const LIMITE_BYTES = 1_500_000;
const BUCKET = 'conversas';
const caminhoFoto = (conversa: string) => `${conversa}/foto-perfil.jpg`;
// ?v= faz o aparelho buscar a foto nova quando ela muda
const valorFoto = (conversa: string) => `${caminhoFoto(conversa)}?v=${Date.now()}`;

type Db = Awaited<ReturnType<typeof autorizar>>['servico'];

/** Apaga as cópias que ninguém vai ver (arquivo primeiro; o link só some se o arquivo saiu). */
async function limpar(db: Db): Promise<number> {
  const { data, error } = await db.rpc('conv_fotos_para_apagar', { p_limite: 200 });
  if (error) { console.warn('limpeza: lista', error.message); return 0; }
  const ids = ((data ?? []) as { conversa_id: string }[]).map((r) => r.conversa_id);
  if (!ids.length) return 0;
  const { error: eRm } = await db.storage.from(BUCKET).remove(ids.map(caminhoFoto));
  if (eRm) { console.warn('limpeza: arquivos', eRm.message); return 0; }
  // Sobras do bucket público antigo, se houver
  await db.storage.from('avatares').remove(ids.map((id) => `clientes/${id}.jpg`));
  const { data: n, error: eUp } = await db.rpc('conv_fotos_apagadas', { p_ids: ids });
  if (eUp) { console.warn('limpeza: links', eUp.message); return 0; }
  return Number(n ?? 0);
}

/** Fotos antigas (bucket público avatares/clientes/): copia para o bucket privado e apaga a pública. */
async function migrarAntigas(db: Db): Promise<number> {
  const { data, error } = await db.from('conversas').select('id')
    .like('foto_url', '%/object/public/avatares/clientes/%').limit(50);
  if (error) { console.warn('migração: lista', error.message); return 0; }
  let n = 0;
  for (const { id } of (data ?? []) as { id: string }[]) {
    const antigo = `clientes/${id}.jpg`;
    const { data: arq, error: eDl } = await db.storage.from('avatares').download(antigo);
    if (eDl || !arq) {
      // Arquivo sumiu: limpa o link e a foto é buscada de novo no WhatsApp
      await db.from('conversas').update({ foto_url: null, foto_em: null }).eq('id', id);
      continue;
    }
    const { error: eUp } = await db.storage.from(BUCKET).upload(caminhoFoto(id), arq, { contentType: 'image/jpeg', upsert: true });
    if (eUp) { console.warn('migração: envio', id, eUp.message); continue; }
    const { error: eGr } = await db.from('conversas').update({ foto_url: valorFoto(id) }).eq('id', id);
    if (eGr) { console.warn('migração: link', id, eGr.message); continue; }
    await db.storage.from('avatares').remove([antigo]);
    n += 1;
  }
  // Sobras sem conversa apontando para elas
  if (!(data ?? []).length) {
    const { data: resto } = await db.storage.from('avatares').list('clientes', { limit: 100 });
    const nomes = (resto ?? []).map((o) => `clientes/${o.name}`).filter((p) => /\.jpg$/.test(p));
    if (nomes.length) await db.storage.from('avatares').remove(nomes);
  }
  return n;
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  try {
    const { servico: db } = await autorizar(req, 'interno');
    const migradas = await migrarAntigas(db);
    const { data, error } = await db.rpc('conv_fotos_pendentes', { p_limite: 15 });
    if (error) throw error;
    const fila = (data ?? []) as { conversa_id: string; instancia: string; telefone: string }[];
    let fotos = 0;
    let sem = 0;
    const e = fila.length ? await evolution(db) : null;
    for (const c of fila) {
      try {
        if (!/^conversas-[a-z0-9-]{2,40}$/.test(c.instancia)) continue; // só números da plataforma
        const r = await evo<{ profilePictureUrl?: string | null }>(e!, `/chat/fetchProfilePictureUrl/${c.instancia}`, {
          body: { number: c.telefone.replace(/\D/g, '') }, timeoutMs: 15_000,
        });
        const url = r?.profilePictureUrl;
        if (!url || !/^https:\/\//.test(url)) { await db.rpc('conv_foto_gravar', { p_conversa: c.conversa_id, p_url: null }); sem += 1; continue; }
        const img = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        const tipo = img.headers.get('content-type') ?? '';
        if (!img.ok || !tipo.startsWith('image/')) { sem += 1; continue; }
        const bytes = new Uint8Array(await img.arrayBuffer());
        if (bytes.length > LIMITE_BYTES) { sem += 1; continue; }
        const { error: eUp } = await db.storage.from(BUCKET).upload(caminhoFoto(c.conversa_id), bytes, { contentType: 'image/jpeg', upsert: true });
        if (eUp) throw eUp;
        await db.rpc('conv_foto_gravar', { p_conversa: c.conversa_id, p_url: valorFoto(c.conversa_id) });
        fotos += 1;
      } catch (err) {
        console.warn('foto não obtida', c.conversa_id, (err as Error).message);
      }
    }
    const apagadas = await limpar(db);
    return json(req, { ok: true, fotos, sem_foto: sem, fila: fila.length, apagadas, migradas });
  } catch (err) {
    return responderErro(req, err);
  }
});

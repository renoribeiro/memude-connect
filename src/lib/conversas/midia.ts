import { supabase } from '@/integrations/supabase/client';

/** Link temporário (1 h) para ver a mídia de uma conversa visível ao usuário. */
export async function linkAssinado(path: string) {
  const { data, error } = await supabase.storage.from('conversas').createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

// Fotos e áudios ficam guardados no aparelho: cada arquivo é baixado uma vez só (antes, cada abertura do app
// gerava um link novo e baixava tudo de novo, gastando o tráfego do Supabase). O cache é apagado ao sair da conta.
const CACHE_MIDIA = 'memude-midia-v1';
const MAX_GUARDAR = 8 * 1024 * 1024;
const MAX_ITENS = 400;
// Endereços locais (blob:) abertos na memória: só os 30 usados por último; os mais antigos são liberados
const MAX_EM_MEMORIA = 30;
const emMemoria = new Map<string, string>();

function lembrar(path: string, url: string): string {
  const ja = emMemoria.get(path);
  // Duas telas pediram a mesma mídia ao mesmo tempo: fica um endereço só
  if (ja && ja !== url) URL.revokeObjectURL(url);
  const final = ja ?? url;
  emMemoria.delete(path);
  emMemoria.set(path, final);
  while (emMemoria.size > MAX_EM_MEMORIA) {
    const [antigo, endereco] = emMemoria.entries().next().value as [string, string];
    emMemoria.delete(antigo);
    URL.revokeObjectURL(endereco);
  }
  return final;
}

/** `id` identifica a versão guardada (padrão: o próprio caminho; a foto do cliente usa o caminho com ?v=). */
export async function midiaGuardada(path: string, id: string = path): Promise<string> {
  const ja = emMemoria.get(id);
  if (ja) return lembrar(id, ja);
  if (typeof caches === 'undefined') return linkAssinado(path);
  const chave = `${location.origin}/__midia/${encodeURIComponent(id)}`;
  let cache: Cache;
  try { cache = await caches.open(CACHE_MIDIA); } catch { return linkAssinado(path); }
  let resp = await cache.match(chave);
  if (!resp) {
    const baixada = await fetch(await linkAssinado(path));
    if (!baixada.ok) throw new Error('Não foi possível baixar a mídia');
    const blob = await baixada.blob();
    if (blob.size <= MAX_GUARDAR) {
      await cache.put(chave, new Response(blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream' } })).catch(() => undefined);
      // Mantém o cache enxuto: sai o que foi guardado primeiro
      void cache.keys().then((ks) => (ks.length > MAX_ITENS ? Promise.all(ks.slice(0, ks.length - MAX_ITENS).map((k) => cache.delete(k))) : null));
    }
    resp = new Response(blob);
  }
  return lembrar(id, URL.createObjectURL(await resp.blob()));
}

/** Foto do cliente: valor de conversas.foto_url que não é link ("<conversa>/foto-perfil.jpg?v=..."), no bucket privado. */
export const ehFotoPrivada = (foto: string | null | undefined): foto is string => !!foto && !/^(https?:|blob:|data:)/.test(foto);

/** Abre a foto privada do cliente (link temporário; fica guardada no aparelho até a foto mudar). */
export const fotoClienteGuardada = (foto: string) => midiaGuardada(foto.split('?')[0], foto);

/** Apaga as mídias guardadas no aparelho (ao sair da conta ou trocar de pessoa). */
export async function limparMidiaGuardada() {
  emMemoria.forEach((u) => URL.revokeObjectURL(u));
  emMemoria.clear();
  if (typeof caches !== 'undefined') await caches.delete(CACHE_MIDIA).catch(() => undefined);
}

import { supabase } from '@/integrations/supabase/client';
import { chamarFuncao } from './servidor';

export type EstadoPush = 'carregando' | 'indisponivel' | 'instalar' | 'negado' | 'inativo' | 'ativo';

const ehIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
export const instalado = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export function registrarServiceWorker() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  return navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
}

const PRAZO_PUSH_MS = 15_000;
const ERRO_PRAZO = 'O celular demorou para ativar as notificações. Confira a internet e tente de novo.';

/** Falha em vez de girar para sempre (ex.: service worker que não registrou nunca fica "ready"). */
function comPrazo<T>(promessa: Promise<T>, ms = PRAZO_PUSH_MS, mensagem = ERRO_PRAZO): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const prazo = new Promise<never>((_, rejeitar) => { t = setTimeout(() => rejeitar(new Error(mensagem)), ms); });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(t));
}

export async function estadoPush(): Promise<EstadoPush> {
  // No iPhone o push só existe com o app instalado na tela de início
  if (ehIOS() && !instalado()) return 'instalar';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'indisponivel';
  if (Notification.permission === 'denied') return 'negado';
  const reg = await comPrazo(navigator.serviceWorker.getRegistration('/'));
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'ativo' : 'inativo';
}

function chaveParaBytes(b64: string): Uint8Array {
  const p = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(p + '='.repeat((4 - (p.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function ativarPush(): Promise<void> {
  const permissao = await Notification.requestPermission();
  if (permissao !== 'granted') throw new Error('Para receber avisos de cliente novo, permita as notificações no navegador.');
  const registro = await comPrazo(registrarServiceWorker());
  if (!registro) throw new Error('Não foi possível preparar as notificações neste navegador. Feche e abra o app e tente de novo.');
  const reg = await comPrazo(navigator.serviceWorker.ready);
  const { chave } = await comPrazo(chamarFuncao<{ chave: string }>('conversas-push', undefined, 'GET'));
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await comPrazo(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveParaBytes(chave) }));
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  const { error } = await supabase.rpc('push_inscrever', {
    p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_user_agent: navigator.userAgent.slice(0, 300),
  });
  if (error) throw error;
}

/** Garante que a inscrição deste aparelho pertence a quem está logado agora (troca de usuário no mesmo celular). */
export async function revincularPush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (!sub || Notification.permission !== 'granted') return;
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await supabase.rpc('push_inscrever', {
    p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_user_agent: navigator.userAgent.slice(0, 300),
  });
}

export async function desativarPush(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await supabase.rpc('push_remover', { p_endpoint: sub.endpoint });
  await sub.unsubscribe();
}

// Um só AudioContext para o app inteiro. iPhone e Chrome só liberam som depois de um toque na tela:
// o primeiro toque destrava o contexto e os bipes seguintes (inclusive os do chamado) saem com som.
let contexto: AudioContext | null = null;
function obterAudio(): AudioContext | null {
  try {
    if (!contexto || contexto.state === 'closed') {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      contexto = new Ctx();
    }
    if (contexto.state === 'suspended') contexto.resume().catch(() => undefined);
    return contexto;
  } catch { return null; }
}
// Som do chamado: vinheta da MeMude (campainha de carteiro + "MeMude!"). Baixa uma vez e fica na memória;
// enquanto não carregou (ou se falhar), o chamado toca os bipes de sempre.
const SOM_CHAMADO = '/sons/chamado-memude.wav';
let somChamado: AudioBuffer | null = null;
let carregandoSom = false;
function carregarSomChamado(ctx: AudioContext) {
  if (somChamado || carregandoSom) return;
  carregandoSom = true;
  fetch(SOM_CHAMADO)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    // Forma com callbacks: o Safari antigo não devolve promessa no decodeAudioData
    .then((b) => new Promise<AudioBuffer>((ok, falha) => { ctx.decodeAudioData(b, ok, falha); }))
    .then((buf) => { somChamado = buf; })
    .catch(() => undefined)
    .finally(() => { carregandoSom = false; });
}

if (typeof window !== 'undefined') {
  // Na captura: vale mesmo quando o toque é numa tela que não deixa o evento subir (ex.: o chamado de cliente novo)
  const destravar = () => { const ctx = obterAudio(); if (ctx) carregarSomChamado(ctx); window.removeEventListener('pointerdown', destravar, true); window.removeEventListener('keydown', destravar, true); };
  window.addEventListener('pointerdown', destravar, true);
  window.addEventListener('keydown', destravar, true);
}

/** Avisa com o app aberto: bipe curto para mensagem nova; forte = chamado de cliente novo (vinheta da MeMude). */
export function tocarAviso(forte = false) {
  try {
    const ctx = obterAudio();
    if (forte) navigator.vibrate?.([250, 100, 250, 100, 500]);
    if (!ctx) return;
    if (forte) {
      if (somChamado) {
        const fonte = ctx.createBufferSource();
        const g = ctx.createGain();
        g.gain.value = 0.9;
        fonte.buffer = somChamado;
        fonte.connect(g).connect(ctx.destination);
        fonte.start();
        return;
      }
      carregarSomChamado(ctx);
    }
    const notas = forte ? [880, 1175, 1568] : [988, 1319];
    notas.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.13;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.25);
    });
  } catch { /* sem áudio */ }
}

import { useEffect, useState } from 'react';
import { instalado } from '@/lib/conversas/push';

type EventoInstalar = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

// O navegador avisa uma vez só, logo ao abrir: guarda o aviso aqui para qualquer tela usar depois
let guardado: EventoInstalar | null = null;
const ouvintes = new Set<(e: EventoInstalar | null) => void>();
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    guardado = e as EventoInstalar;
    ouvintes.forEach((f) => f(guardado));
  });
  window.addEventListener('appinstalled', () => { guardado = null; ouvintes.forEach((f) => f(null)); });
}

/** Instalação do app (PWA): já instalado, pode abrir o pedido do navegador ou só por instrução (iPhone). */
export function useInstalarApp() {
  const [evento, setEvento] = useState<EventoInstalar | null>(guardado);
  useEffect(() => {
    ouvintes.add(setEvento);
    return () => { ouvintes.delete(setEvento); };
  }, []);
  const ios = typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
  return {
    instalado: instalado(),
    ios,
    podePedir: !!evento,
    instalar: async () => {
      if (!evento) return;
      await evento.prompt();
      guardado = null;
      setEvento(null);
    },
  };
}

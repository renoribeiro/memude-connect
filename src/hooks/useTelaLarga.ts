import { useEffect, useState } from 'react';

const CONSULTA = '(min-width: 1024px)';

/** Computador (tela de 1024px ou mais): o app do corretor troca a barra de baixo por menu lateral e abre conversas em duas colunas. */
export function useTelaLarga() {
  const [larga, setLarga] = useState(() => typeof window !== 'undefined' && window.matchMedia(CONSULTA).matches);
  useEffect(() => {
    const mq = window.matchMedia(CONSULTA);
    const mudou = () => setLarga(mq.matches);
    mudou();
    mq.addEventListener('change', mudou);
    return () => mq.removeEventListener('change', mudou);
  }, []);
  return larga;
}

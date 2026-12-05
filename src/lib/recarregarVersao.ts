import { lazy, type ComponentType } from 'react';

// Depois de um deploy, quem está com o app aberto ainda pede os arquivos da versão antiga (que não existem mais).
// Recarregar busca a versão nova. Uma vez por minuto no máximo, para nunca entrar em ciclo de recarga.
const CHAVE = 'memude:recarregou-versao';
const INTERVALO_MS = 60_000;

/** Recarrega a página para pegar a versão nova. Devolve false se não recarregou (sem internet ou recarregou há pouco). */
export function recarregarPorVersaoNova(): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  try {
    const ultima = Number(sessionStorage.getItem(CHAVE) ?? 0);
    if (Date.now() - ultima < INTERVALO_MS) return false;
    sessionStorage.setItem(CHAVE, String(Date.now()));
  } catch { return false; }
  window.location.reload();
  return true;
}

/** Arquivo do app que falhou ao carregar (versão velha): `vite:preloadError` recarrega uma vez. */
export function ouvirVersaoNova() {
  window.addEventListener('vite:preloadError', (evento) => {
    if (recarregarPorVersaoNova()) evento.preventDefault();
  });
}

/** `lazy` que, se a tela não carregar por causa de um deploy novo, recarrega a página em vez de quebrar. */
export function lazyComRecarga<T extends ComponentType<any>>(importar: () => Promise<{ default: T }>) {
  return lazy(() => importar().catch((erro: unknown) => {
    // Recarregando: a promessa fica pendente (o Suspense segue mostrando o carregando até a página nova abrir)
    if (recarregarPorVersaoNova()) return new Promise<{ default: T }>(() => undefined);
    throw erro;
  }));
}

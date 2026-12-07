import { createContext, useContext } from 'react';

/**
 * Quem abre a conversa de um telefone clicado no texto de uma mensagem. Só a tela da equipe (/conversas) fornece;
 * sem fornecedor (app do corretor), os números ficam como texto puro: o corretor nunca lida com telefone de cliente.
 */
export type AbrirTelefone = (telefone: string, nome: string | null) => void;

export const TelefoneClicavelContext = createContext<AbrirTelefone | null>(null);

export const useAbrirTelefone = () => useContext(TelefoneClicavelContext);

import { useQuery } from '@tanstack/react-query';
import { Copy, Video } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/integrations/supabase/client';

/** Hora no fuso de Fortaleza (as visitas são marcadas nesse fuso). */
const horaDe = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit' });

type Links = {
  cliente?: string; corretor?: string;
  cliente_entrou_em?: string | null; corretor_entrou_em?: string | null;
  duracao_minutos?: number | null; resultado_automatico?: 'no_show' | 'ninguem_entrou' | 'compareceu' | null;
};

const RESULTADO: Record<string, string> = {
  compareceu: 'O cliente entrou na sala.',
  no_show: 'O cliente não entrou: marcado como não compareceu.',
  ninguem_entrou: 'Ninguém entrou na sala.',
};

/** Sala MeMude da visita online: links pessoais (cliente e corretor) e presença lida da videochamada. */
export function SalaOnlineVisita({ visitaId }: { visitaId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['visita-sala', visitaId],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data: r, error } = await supabase.rpc('visita_sala_links', { p_visita: visitaId });
      if (error) throw error;
      return r as Links;
    },
  });

  const copiar = async (texto: string | undefined, quem: string) => {
    if (!texto) return;
    try {
      await navigator.clipboard.writeText(texto);
      toast.success(`Link do ${quem} copiado`);
    } catch {
      toast.error('Não foi possível copiar. Selecione o link e copie manualmente.');
    }
  };

  return (
    <section className="rounded-xl border border-primary/30 bg-primary/5 p-4" aria-labelledby="sala-online-titulo">
      <h3 id="sala-online-titulo" className="flex items-center gap-2 text-sm font-semibold"><Video className="h-4 w-4 text-primary" aria-hidden /> Sala online</h3>
      <p className="mt-1 text-xs text-muted-foreground">Cada um entra com o seu link. A sala abre 15 minutos antes do horário; o cliente entra pelo celular, sem instalar nada. Não use o link do cliente para entrar: a presença dele seria registrada por engano.</p>
      {isLoading ? <Skeleton className="mt-3 h-9 w-full" /> : isError || !data ? (
        <p className="mt-3 text-sm text-destructive">Não foi possível carregar os links da sala.</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => copiar(data.cliente, 'cliente')}><Copy /> Copiar link do cliente</Button>
            <Button size="sm" variant="outline" onClick={() => copiar(data.corretor, 'corretor')}><Copy /> Link do corretor</Button>
          </div>
          {(data.cliente_entrou_em || data.corretor_entrou_em || data.resultado_automatico) && (
            <ul className="mt-3 space-y-1 text-sm">
              {data.corretor_entrou_em && <li>Corretor entrou às <strong>{horaDe(data.corretor_entrou_em)}</strong></li>}
              {data.cliente_entrou_em && <li>Cliente entrou às <strong>{horaDe(data.cliente_entrou_em)}</strong></li>}
              {data.duracao_minutos != null && <li>Duração da chamada: <strong>{data.duracao_minutos} min</strong></li>}
              {data.resultado_automatico && <li className="text-muted-foreground">{RESULTADO[data.resultado_automatico]}</li>}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

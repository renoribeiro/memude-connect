import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Copy, Headphones, Loader2, LogIn, Sparkles, Video } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { supabase } from '@/integrations/supabase/client';

/** Hora no fuso de Fortaleza (as visitas são marcadas nesse fuso). */
const horaDe = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit' });
const dataDe = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Fortaleza' });

type Links = {
  cliente?: string; corretor?: string; equipe?: string;
  cliente_entrou_em?: string | null; corretor_entrou_em?: string | null;
  duracao_minutos?: number | null; resultado_automatico?: 'no_show' | 'ninguem_entrou' | 'compareceu' | null;
};
type Conteudo = {
  aceite_gravacao_em?: string | null; processamento?: 'aguardando' | 'pronto' | 'sem_gravacao' | 'erro' | null;
  resumo?: string | null; transcricao?: string | null; tem_audio?: boolean; audio_apaga_em?: string | null;
};

const RESULTADO: Record<string, string> = {
  compareceu: 'O cliente entrou na sala.',
  no_show: 'O cliente não entrou: marcado como não compareceu.',
  ninguem_entrou: 'Ninguém entrou na sala.',
};

/**
 * Visita online. Chamado pelo app: Sala MeMude (links, presença, resumo). Chamado manual: o corretor não tem o app
 * e faz a reunião pelo Meet dele; a sala MeMude não é usada (nem alerta de ausência nem encerramento automático).
 */
export function SalaOnlineVisita({ visitaId, manual = false }: { visitaId: string; manual?: boolean }) {
  if (manual) {
    return (
      <section className="rounded-xl border border-primary/30 bg-primary/5 p-4" aria-labelledby="sala-online-titulo">
        <h3 id="sala-online-titulo" className="flex items-center gap-2 text-sm font-semibold"><Video className="h-4 w-4 text-primary" aria-hidden /> Reunião online pelo Meet do corretor</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Chamado manual: o corretor cria o link da reunião (Meet) e manda para o cliente pelo WhatsApp dele.
          Confirme com o corretor que o link foi enviado e, depois do horário, registre como foi a visita.
        </p>
      </section>
    );
  }
  return <SalaMeMude visitaId={visitaId} />;
}

/** Sala MeMude da visita online: links pessoais, presença, e (com aceite do cliente) resumo da IA, transcrição e áudio. */
function SalaMeMude({ visitaId }: { visitaId: string }) {
  const [abrindoAudio, setAbrindoAudio] = useState(false);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['visita-sala', visitaId],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data: r, error } = await supabase.rpc('visita_sala_links', { p_visita: visitaId });
      if (error) throw error;
      return r as Links;
    },
  });
  const { data: conteudo } = useQuery({
    queryKey: ['visita-sala-conteudo', visitaId],
    refetchInterval: (q) => ((q.state.data as Conteudo | undefined)?.processamento === 'aguardando' ? 60_000 : false),
    queryFn: async () => {
      const { data: r, error } = await supabase.rpc('visita_sala_conteudo', { p_visita: visitaId });
      if (error) throw error;
      return r as Conteudo;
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

  const ouvir = async () => {
    setAbrindoAudio(true);
    const { data: r, error } = await supabase.functions.invoke('sala-gravacao', { body: { visita_id: visitaId } });
    setAbrindoAudio(false);
    const link = (r as { link?: string } | null)?.link;
    if (error || !link) {
      const corpo = await (error as { context?: Response } | null)?.context?.json?.().catch(() => null);
      toast.error(corpo?.erro ?? 'Não foi possível abrir a gravação.');
      return;
    }
    window.open(link, '_blank', 'noopener');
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
            {data.equipe && (
              <Button size="sm" variant="ghost" asChild>
                <a href={data.equipe} target="_blank" rel="noreferrer noopener"><LogIn /> Entrar na sala (equipe)</a>
              </Button>
            )}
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

      {conteudo && (conteudo.aceite_gravacao_em || conteudo.processamento) && (
        <div className="mt-4 space-y-3 border-t border-primary/20 pt-3">
          <p className="text-xs text-muted-foreground">
            {conteudo.aceite_gravacao_em
              ? <>O cliente aceitou a gravação do áudio em {dataDe(conteudo.aceite_gravacao_em)} às {horaDe(conteudo.aceite_gravacao_em)}.</>
              : 'O cliente não aceitou a gravação: nada foi gravado.'}
          </p>
          {conteudo.processamento === 'aguardando' && (
            <p className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin text-primary" /> Preparando o resumo da chamada…</p>
          )}
          {conteudo.processamento === 'erro' && <p className="text-sm text-destructive">Não foi possível preparar o resumo desta chamada.</p>}
          {conteudo.resumo && (
            <div className="rounded-lg bg-card p-3">
              <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary"><Sparkles className="h-3.5 w-3.5" aria-hidden /> Resumo da IA</p>
              <p className="whitespace-pre-line text-sm">{conteudo.resumo}</p>
            </div>
          )}
          {conteudo.transcricao && (
            <details className="rounded-lg bg-card p-3 text-sm">
              <summary className="cursor-pointer font-medium">Ver transcrição completa</summary>
              <p className="mt-2 max-h-80 overflow-y-auto whitespace-pre-line text-muted-foreground">{conteudo.transcricao}</p>
              <p className="mt-2 text-xs text-muted-foreground">Transcrição automática: pode ter erros de palavras.</p>
            </details>
          )}
          {conteudo.tem_audio && (
            <Button size="sm" variant="outline" disabled={abrindoAudio} onClick={ouvir}>
              {abrindoAudio ? <Loader2 className="animate-spin" /> : <Headphones />} Ouvir gravação
              {conteudo.audio_apaga_em && <span className="text-xs text-muted-foreground">(apagada em {dataDe(conteudo.audio_apaga_em)})</span>}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

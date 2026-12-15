import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, Bot, CheckCircle2, ChevronDown, Copy, Hand, Send, ThumbsUp, User, UserRound, Users } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { FUSO } from '@/lib/comercial/datas';

/**
 * Peças visuais dos dois "passo a passo" do chamado (manual e pelo app): etapas, caminhos, quem faz o quê
 * e o estado de cada envio automático. Só exibem; não mudam nada no fluxo.
 */

export type Envio = { texto?: string; status: string | null; enviar_em: string | null; enviada_em: string | null; erro: string | null };

export const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });

/** Aviso no grupo da equipe (fila visita_grupo_avisos), no mesmo formato dos envios ao cliente. */
export interface AvisoGrupo { status: string; template: string | null; enviado_em: string | null; erro: string | null }

export function useAvisoGrupo(visitaId: string, intervalo = 60_000) {
  return useQuery({
    queryKey: ['comercial', 'aviso-grupo', visitaId],
    refetchInterval: intervalo,
    queryFn: async () => {
      // Tabela nova (fora dos tipos gerados): consulta sem tipagem
      const tabela = (supabase as unknown as { from: (t: string) => { select: (c: string) => { eq: (k: string, v: string) => { maybeSingle: () => Promise<{ data: unknown; error: unknown }> } } } }).from('visita_grupo_avisos');
      const { data, error } = await tabela.select('status, template, enviado_em, erro').eq('visita_id', visitaId).maybeSingle();
      if (error) return null;
      return data as unknown as AvisoGrupo | null;
    },
  });
}

export function envioDoGrupo(g: AvisoGrupo | null | undefined): Envio | undefined {
  if (!g) return undefined;
  const status = g.status === 'enviado' ? 'enviada' : g.status === 'erro' ? 'erro' : g.status === 'cancelado' ? 'cancelada' : 'agendada';
  return { status, enviar_em: null, enviada_em: g.enviado_em, erro: g.erro };
}

export function Etapa({ numero, titulo, selo, feito, children }: { numero: number; titulo: string; selo?: ReactNode; feito?: boolean; children: ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-4">
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <span className={cn('flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold', feito ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground')}>{numero}</span>
        <h3 className="text-base font-bold">{titulo}</h3>
        {selo}
      </header>
      {children}
    </section>
  );
}

export function Seta() {
  return <div className="flex justify-center py-1 text-muted-foreground" aria-hidden><ArrowDown className="h-5 w-5" /></div>;
}

export const TONS = {
  ok: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  ruim: 'border-rose-300 bg-rose-50 text-rose-900',
  espera: 'border-amber-300 bg-amber-50 text-amber-900',
} as const;

export function Selo({ tom, children }: { tom: keyof typeof TONS; children: ReactNode }) {
  return <span className={cn('rounded-full border px-2 py-0.5 text-xs font-semibold', TONS[tom])}>{children}</span>;
}

export function Legenda({ nota }: { nota: string }) {
  return (
    <div className="flex flex-wrap gap-2 text-xs">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300 bg-sky-50 px-2.5 py-1 font-semibold text-sky-800"><Bot className="h-3.5 w-3.5" /> O Connect faz sozinho</span>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900"><Hand className="h-3.5 w-3.5" /> Você faz</span>
      <span className="text-muted-foreground">{nota}</span>
    </div>
  );
}

export function Caminho({ tom, icone: Icone, titulo, ativo, children }: {
  tom: keyof typeof TONS; icone: typeof ThumbsUp; titulo: string; ativo?: boolean; children: ReactNode;
}) {
  return (
    <div className={cn('rounded-lg border-2 p-3', ativo ? TONS[tom] : 'border-border bg-background')}>
      <p className={cn('mb-2 flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm font-bold', TONS[tom])}>
        <Icone className="h-4 w-4" /> {titulo}
        {ativo && <CheckCircle2 className="ml-auto h-4 w-4" aria-label="É este" />}
      </p>
      <ol className="space-y-2">{children}</ol>
    </div>
  );
}

export function Quem({ quem }: { quem: 'connect' | 'voce' }) {
  return quem === 'connect'
    ? <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sky-700" title="O Connect faz sozinho"><Bot className="h-3.5 w-3.5" /></span>
    : <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800" title="Você faz"><Hand className="h-3.5 w-3.5" /></span>;
}

export function Passo({ quem, children }: { quem: 'connect' | 'voce'; children: ReactNode }) {
  return <li className="flex gap-2 text-sm leading-snug"><Quem quem={quem} /><div className="min-w-0">{children}</div></li>;
}

export function Linha({ quem, icone: Icone, children }: { quem: 'connect' | 'voce'; icone: typeof User; children: ReactNode }) {
  return (
    <li className={cn('flex gap-2 rounded-lg border p-2.5 text-sm leading-snug', quem === 'connect' ? 'border-sky-200 bg-sky-50/60' : 'border-amber-200 bg-amber-50/60')}>
      <Quem quem={quem} /><Icone className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" /><div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

/** Estado de um envio automático. `semEnvio` é o texto quando nada foi programado (ex.: perto demais da visita). */
export function StatusEnvio({ envio, carregando, semEnvio = 'ainda não programada', copiavel = true }: {
  envio?: Envio; carregando: boolean; semEnvio?: string; copiavel?: boolean;
}) {
  if (carregando) return <span className="text-xs text-muted-foreground">conferindo…</span>;
  if (!envio?.status) return <span className="text-xs text-muted-foreground">{semEnvio}</span>;
  if (envio.status === 'enviada') {
    return <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Enviada{envio.enviada_em ? ` às ${hora(envio.enviada_em)}` : ''}</span>;
  }
  if (envio.status === 'agendada') {
    const futura = envio.enviar_em && new Date(envio.enviar_em).getTime() > Date.now() + 60_000;
    const dia = futura && new Date(envio.enviar_em!).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: FUSO });
    const hoje = new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: FUSO });
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700">
        <Send className="h-3.5 w-3.5" /> {futura ? `Programada para ${dia === hoje ? '' : `${dia} `}${hora(envio.enviar_em!)}` : 'Saindo agora…'}
      </span>
    );
  }
  if (envio.status === 'cancelada') return <span className="text-xs text-muted-foreground">Cancelada</span>;
  return <span className="text-xs font-semibold text-rose-700">Não saiu{copiavel ? ': copie e mande você' : ''}{envio.erro ? ` (${envio.erro.slice(0, 60)})` : ''}</span>;
}

export function Mensagem({ para, nome, titulo, envio, carregando, quando, onCopiar, semEnvio }: {
  para: 'cliente' | 'corretor' | 'grupo'; nome?: string; titulo: string; envio?: Envio; carregando: boolean; quando: string; onCopiar: () => void;
  semEnvio?: string;
}) {
  const [ver, setVer] = useState(false);
  const Icone = para === 'cliente' ? UserRound : para === 'grupo' ? Users : User;
  const rotulo = para === 'grupo' ? 'Para o grupo da equipe' : `Para o ${para}${nome ? ` · ${nome}` : ''}`;
  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-3">
      <div className="mb-1 flex items-center gap-2">
        <span className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-bold uppercase',
          para === 'cliente' ? 'bg-violet-100 text-violet-800' : para === 'grupo' ? 'bg-indigo-100 text-indigo-800' : 'bg-teal-100 text-teal-800')}>
          <Icone className="h-3.5 w-3.5" /> {rotulo}
        </span>
        <Quem quem="connect" />
      </div>
      <p className="text-sm font-semibold">{titulo}</p>
      <p className="text-xs text-muted-foreground">{quando}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <StatusEnvio envio={envio} carregando={carregando} semEnvio={semEnvio} />
        {envio?.texto && (
          <button type="button" className="ml-auto inline-flex items-center gap-0.5 text-xs font-medium text-primary hover:underline" onClick={() => setVer((x) => !x)}>
            {ver ? 'Esconder' : 'Ver a mensagem'} <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', ver && 'rotate-180')} />
          </button>
        )}
      </div>
      {ver && envio?.texto && (
        <div className="mt-2 space-y-2">
          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg rounded-tl-none bg-[#dcf8c6] p-2.5 font-sans text-xs text-neutral-900 shadow-sm">{envio.texto}</pre>
          <Button size="sm" variant="outline" className="h-7" onClick={onCopiar}><Copy /> Copiar</Button>
        </div>
      )}
    </div>
  );
}

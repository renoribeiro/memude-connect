import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, MessagesSquare } from 'lucide-react';
import { RotuloIA } from '@/components/conversas/pecas';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { Skeleton } from '@/components/ui/skeleton';
import { Temperatura } from '@/components/conversas/pecas';
import { formatarDataHora } from '@/lib/comercial/datas';
import { cn } from '@/lib/utils';
import { HistoricoLead } from './HistoricoLead';
import { useFichaExtra, VisitasDoCliente } from './VisitasDoCliente';

const CAMPOS: [string, string][] = [['renda', 'Renda'], ['entrada_fgts', 'Entrada/FGTS'], ['prazo', 'Prazo'], ['finalidade', 'Finalidade'], ['regiao', 'Região']];

/** Perfil único do cliente: o mesmo em Leads, CRM, visita e app (a IA atualiza a partir de todas as conversas dele). */
export function usePerfilCliente(leadId: string | null | undefined) {
  return useQuery({
    queryKey: ['comercial', 'perfil-cliente', leadId ?? ''],
    enabled: !!leadId,
    retry: false,
    // Pela função do banco: o corretor não lê a tabela leads (ela tem telefone e e-mail)
    queryFn: async () => {
      const chamar = supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>;
      const { data, error } = await chamar('cliente_perfil', { p_lead: leadId });
      if (error) throw error;
      return data as {
        perfil_ia: string | null; perfil_falta: string | null; perfil_temperatura: string | null; perfil_ia_em: string | null;
        qualificacao: Record<string, unknown> | null; status_atendimento: string | null; conversa_id: string | null;
      } | null;
    },
  });
}

/**
 * Perfil unificado do cliente (o mesmo em Leads, CRM e Agenda): o resumo da IA e, logo abaixo, todas as visitas
 * com o perfil que a SDR passou, como foi segundo o corretor, o retorno dele e o próximo passo.
 */
export function PerfilCliente({
  leadId, className, titulo = 'Perfil do cliente', comVisitas = true, comHistorico = false, abrirVisitas = true, aoAbrirVisita, visitaAtual,
}: {
  leadId: string | null | undefined; className?: string; titulo?: string; comVisitas?: boolean;
  /** Mostra também o histórico de negociação (notas, mudanças de etapa e atividades). */
  comHistorico?: boolean;
  /** Clicar na visita abre o painel dela (só a equipe comercial). */
  abrirVisitas?: boolean;
  aoAbrirVisita?: (visitaId: string) => void; visitaAtual?: string | null;
}) {
  const { data: p, isLoading } = usePerfilCliente(leadId);
  const { data: extra } = useFichaExtra(leadId);
  const { isComercial } = useAuth();
  const navegar = useNavigate();
  if (!leadId) return null;
  const q = (p?.qualificacao ?? {}) as Record<string, unknown>;
  const campos = CAMPOS.filter(([k]) => typeof q[k] === 'string' && q[k]);

  return (
    <div className={cn('space-y-3', className)}>
    <section className="rounded-xl border bg-card p-4" aria-label={titulo}>
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold"><RotuloIA /> {titulo}</h3>
        {p?.perfil_temperatura && <Temperatura valor={p.perfil_temperatura} comRotulo />}
        {p?.conversa_id && (
          <Link to={`/conversas?c=${p.conversa_id}`} className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
            <MessagesSquare className="h-3.5 w-3.5" aria-hidden /> Conversa
          </Link>
        )}
      </div>
      {isLoading ? <Skeleton className="h-14 w-full" /> : (
        <>
          <p className="rounded-lg bg-mm-lilas p-3 text-sm leading-relaxed">
            {p?.perfil_ia ?? 'Ainda sem resumo: ele aparece quando o cliente conversar pelo número da MeMude.'}
          </p>
          {p?.perfil_falta && (
            <p className="mt-2 flex items-start gap-1.5 text-sm"><ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-mm-acao" aria-hidden />
              <span><strong>Próximo passo:</strong> {p.perfil_falta}</span></p>
          )}
          {campos.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {campos.map(([k, rotulo]) => (
                <span key={k} className="rounded-full border border-mm-borda-suave px-2.5 py-0.5 text-xs"><span className="text-muted-foreground">{rotulo}:</span> <strong>{String(q[k])}</strong></span>
              ))}
            </div>
          )}
          {extra?.funil && (
            <p className="mt-2.5 text-xs">
              <span className="text-muted-foreground">{!isComercial ? 'Etapa:' : extra.funil.fase === 'kanban' ? 'Etapa no CRM:' : 'Status do lead:'}</span>{' '}
              <strong>{extra.funil.etapa}</strong>
            </p>
          )}
          {p?.perfil_ia_em && <p className="mt-2 text-[11px] text-muted-foreground">Resumo da conversa atualizado pela IA em {formatarDataHora(p.perfil_ia_em)}</p>}
        </>
      )}
    </section>
    {comVisitas && (
      <VisitasDoCliente leadId={leadId} destacar={visitaAtual}
        aoAbrir={abrirVisitas ? aoAbrirVisita ?? ((id) => navegar(`/hoje?visita=${id}`)) : undefined} />
    )}
    {comHistorico && (
      <section className="rounded-xl border bg-card p-4" aria-label="Histórico de negociação">
        <HistoricoLead leadId={leadId} />
      </section>
    )}
    </div>
  );
}

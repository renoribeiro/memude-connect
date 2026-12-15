import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { mensagemErro } from '@/lib/conversas/servidor';

const TIPOS = [
  { valor: 'cliente', rotulo: 'Cliente' },
  { valor: 'corretor', rotulo: 'Corretor' },
  { valor: 'equipe', rotulo: 'Equipe MeMude' },
  { valor: 'fornecedor', rotulo: 'Fornecedor' },
  { valor: 'parceiro', rotulo: 'Parceiro (construtora, banco…)' },
  { valor: 'outro', rotulo: 'Outro (engano, pessoal…)' },
] as const;

interface Tipo { tipo: string; origem: 'manual' | 'ia' | 'cadastro' | null; motivo: string | null }

const rpc = async <T,>(nome: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await (supabase.rpc as unknown as (n: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: Error | null }>)(nome, args);
  if (error) throw error;
  return data as T;
};

/**
 * Quem é o contato: só cliente fica em Leads. Corretor, equipe, fornecedor, parceiro e outros continuam nas Conversas,
 * mas saem da lista de Leads (vão para a lixeira, com histórico). Vem do cadastro, da IA ou desta marcação (que vale sobre as outras).
 */
export function TipoContato({ conversaId }: { conversaId: string }) {
  const qc = useQueryClient();
  const chave = ['conversas', 'tipo-contato', conversaId];
  const { data, isLoading } = useQuery({ queryKey: chave, queryFn: () => rpc<Tipo>('contato_tipo_da_conversa', { p_conversa: conversaId }) });
  const marcar = useMutation({
    mutationFn: (tipo: string) => rpc<{ tipo: string; removidos?: number; mantidos?: number; lead_id?: string }>('contato_marcar_tipo', { p_conversa: conversaId, p_tipo: tipo }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['conversas'] });
      qc.invalidateQueries({ queryKey: ['comercial'] });
      if (r.tipo === 'cliente') toast.success('Marcado como cliente: está em Leads');
      else if (r.mantidos) toast.info('Marcado como não cliente. O lead ficou em Leads porque já tem visita, card ou venda.');
      else toast.success(r.removidos ? 'Marcado como não cliente: saiu de Leads (está na lixeira)' : 'Marcado como não cliente');
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  if (isLoading || !data) return null;
  const origem = data.origem === 'ia' ? 'pela IA' : data.origem === 'cadastro' ? 'pelo cadastro' : data.origem === 'manual' ? 'pela equipe' : null;
  return (
    <div className="space-y-1.5">
      <label htmlFor={`tipo-contato-${conversaId}`} className="flex items-center gap-2 text-[13px] font-semibold">
        Tipo de contato {marcar.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
      </label>
      <Select value={data.tipo} disabled={marcar.isPending} onValueChange={(v) => v !== data.tipo && marcar.mutate(v)}>
        <SelectTrigger id={`tipo-contato-${conversaId}`} className="h-10"><SelectValue /></SelectTrigger>
        <SelectContent className="tema-memude rounded-2xl">
          {TIPOS.map((t) => <SelectItem key={t.valor} value={t.valor}>{t.rotulo}</SelectItem>)}
        </SelectContent>
      </Select>
      <p className="text-[11px] text-muted-foreground">
        {data.tipo === 'cliente'
          ? 'Só clientes entram em Leads.'
          : `Não é cliente${origem ? ` (identificado ${origem})` : ''}: fica fora de Leads.`}
        {data.motivo && data.tipo !== 'cliente' && <span className="block truncate" title={data.motivo}>{data.motivo}</span>}
      </p>
    </div>
  );
}

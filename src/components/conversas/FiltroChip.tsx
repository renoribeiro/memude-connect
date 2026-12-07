import { Smartphone } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useNumeros } from '@/hooks/conversas/dados';
import { FUNCOES_NUMERO, funcaoDoNumero } from '@/lib/conversas/tipos';
import { telefoneLegivel } from '@/lib/conversas/formato';

/** "MeMude Qualificação" → "Qualificação" (o botão fica curto; o menu mostra o nome inteiro). */
const nomeCurto = (nome: string) => nome.replace(/^MeMude\s+/i, '');

/**
 * Filtro por chip (número da MeMude) na lista da equipe. Só filtra a lista: ninguém perde acesso a nenhuma conversa.
 * Some quando há só um número ativo.
 */
export function FiltroChip({ valor, aoMudar }: { valor: string | null; aoMudar: (id: string | null) => void }) {
  const { data: numeros = [] } = useNumeros();
  const ativos = numeros.filter((n) => n.ativo);
  if (ativos.length < 2) return null;
  const atual = ativos.find((n) => n.id === valor) ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={atual ? `Mostrando só o chip ${atual.nome}. Trocar chip` : 'Filtrar por chip'}
          className={cn('flex max-w-[9rem] shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            atual ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-primary')}>
          <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">{atual ? nomeCurto(atual.nome) : 'Chip'}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="tema-memude w-64 rounded-2xl">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Mostrar conversas do chip</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={valor ?? ''} onValueChange={(v) => aoMudar(v || null)}>
          <DropdownMenuRadioItem value="" className="h-10">Todos os chips</DropdownMenuRadioItem>
          {ativos.map((n) => (
            <DropdownMenuRadioItem key={n.id} value={n.id} className="py-2">
              <span className="min-w-0">
                <span className="block truncate font-bold">{n.nome}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[FUNCOES_NUMERO.find((f) => f.valor === funcaoDoNumero(n))?.rotulo, n.telefone ? telefoneLegivel(n.telefone) : null]
                    .filter(Boolean).join(' · ')}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

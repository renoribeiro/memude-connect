import { useState } from 'react';
import { CalendarRange, Check, ChevronDown, Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { descreverMeses, listaMeses, mesAtual } from '@/lib/comercial/periodo';

/**
 * Escolha do mês: tocar no mês mostra só ele (e fecha). Para ver vários meses juntos, use o "+" ao lado
 * ou os atalhos (este mês, últimos 3, últimos 6).
 */
export function SeletorMeses({ valor, onChange, multiplo = true, className }: {
  valor: string[];
  onChange: (meses: string[]) => void;
  multiplo?: boolean;
  className?: string;
}) {
  const meses = listaMeses(12, 1);
  const atual = mesAtual();
  const ultimos = (n: number) => meses.filter((m) => m.chave <= atual).slice(0, n).map((m) => m.chave);
  const [aberto, setAberto] = useState(false);
  const soEste = (chave: string) => { onChange([chave]); setAberto(false); };
  const alternar = (chave: string) => {
    if (!multiplo) return soEste(chave);
    const novo = valor.includes(chave) ? valor.filter((c) => c !== chave) : [...valor, chave];
    onChange(novo.length ? novo.sort() : [chave]);
  };

  return (
    <Popover open={aberto} onOpenChange={setAberto}>
      <PopoverTrigger asChild>
        <Button variant="outline" className={cn('justify-between gap-2', className)}>
          <span className="flex items-center gap-2"><CalendarRange className="h-4 w-4 text-primary" />{descreverMeses(valor)}</span>
          <ChevronDown className="h-4 w-4 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-2">
        {multiplo && (
          <div className="mb-2 flex flex-wrap gap-1 border-b pb-2">
            {[['Este mês', [atual]], ['Últimos 3', ultimos(3)], ['Últimos 6', ultimos(6)]].map(([rotulo, chaves]) => (
              <Button key={rotulo as string} size="sm" variant="secondary" className="h-7 px-2 text-xs"
                onClick={() => { onChange([...(chaves as string[])].sort()); setAberto(false); }}>{rotulo as string}</Button>
            ))}
          </div>
        )}
        {multiplo && <p className="mb-1.5 px-1 text-[11px] text-muted-foreground">Toque no mês para ver só ele. Use + para somar meses.</p>}
        <ul className="max-h-72 overflow-y-auto" role="listbox" aria-multiselectable={multiplo} aria-label="Meses">
          {meses.map((m) => {
            const marcado = valor.includes(m.chave);
            return (
              <li key={m.chave} className="flex items-center gap-1">
                <button type="button" role="option" aria-selected={marcado} onClick={() => soEste(m.chave)}
                  className={cn('flex flex-1 items-center justify-between rounded-md px-2 py-1.5 text-sm hover:bg-muted',
                    marcado && 'font-medium text-primary')}>
                  <span>{m.rotuloLongo}{m.chave === atual && <span className="ml-1 text-xs text-muted-foreground">(atual)</span>}</span>
                  {marcado && <Check className="h-4 w-4" />}
                </button>
                {multiplo && (
                  <button type="button" onClick={() => alternar(m.chave)}
                    aria-label={marcado ? `Tirar ${m.rotuloLongo} da soma` : `Somar ${m.rotuloLongo} aos meses escolhidos`}
                    title={marcado ? 'Tirar da soma' : 'Somar aos meses escolhidos'}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-primary">
                    {marcado ? <Minus className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

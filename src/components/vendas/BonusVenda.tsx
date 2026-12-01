import { Gift, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatCurrency } from '@/utils/formatters';
import { calcularBonus, type BonusForm, type StatusBonus } from '@/lib/vendas/bonus';

interface Props {
  lista: BonusForm[];
  onChange: (lista: BonusForm[]) => void;
  /** Valores iniciais de um bônus novo: os mesmos imposto e divisão da venda */
  impostoPadrao: string;
  parteCorretorPadrao: string;
  semCorretor: boolean;
}

const QUEM: { rotulo: string; parte: string }[] = [
  { rotulo: 'Dividido', parte: '50' },
  { rotulo: 'Só do corretor', parte: '100' },
  { rotulo: 'Só da MeMude', parte: '0' },
];

/** Bônus da construtora: cada um com valor, imposto, de quem é e situação do pagamento. */
export default function BonusVenda({ lista, onChange, impostoPadrao, parteCorretorPadrao, semCorretor }: Props) {
  const alterar = (chave: string, campos: Partial<BonusForm>) =>
    onChange(lista.map((b) => (b.chave === chave ? { ...b, ...campos } : b)));

  const adicionar = () => onChange([...lista, {
    chave: crypto.randomUUID(), descricao: '', valor: '', impostoPercentual: impostoPadrao,
    percentualCorretor: semCorretor ? '0' : parteCorretorPadrao, status: 'pendente', dataPagamento: '',
  }]);

  return (
    <section className="space-y-3" aria-labelledby="bonus-titulo">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 id="bonus-titulo" className="flex items-center gap-2 text-sm font-semibold"><Gift className="h-4 w-4 text-primary" /> Bônus</h4>
          <p className="text-xs text-muted-foreground">Valor extra pago pela construtora. Se tiver parte do corretor, ele vê no app.</p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={adicionar}>
          <Plus className="mr-1 h-4 w-4" /> Adicionar bônus
        </Button>
      </div>

      {lista.map((b, i) => {
        const c = calcularBonus(b);
        const id = (campo: string) => `bonus-${b.chave}-${campo}`;
        return (
          <div key={b.chave} className="space-y-3 rounded-lg border p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-muted-foreground">Bônus {i + 1}</span>
              <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-red-600 hover:bg-red-50 hover:text-red-700"
                aria-label={`Remover bônus ${i + 1}`} onClick={() => onChange(lista.filter((x) => x.chave !== b.chave))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor={id('descricao')}>Descrição</Label>
                <Input id={id('descricao')} placeholder="Ex.: Campanha de vendas da construtora" maxLength={120}
                  value={b.descricao} onChange={(e) => alterar(b.chave, { descricao: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id('valor')}>Valor (R$) *</Label>
                <Input id={id('valor')} type="number" step="0.01" min={0} placeholder="3000.00"
                  value={b.valor} onChange={(e) => alterar(b.chave, { valor: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id('imposto')}>Imposto (%)</Label>
                <Input id={id('imposto')} type="number" step="0.01" min={0} max={100}
                  value={b.impostoPercentual} onChange={(e) => alterar(b.chave, { impostoPercentual: e.target.value })} />
              </div>
              <div className="col-span-2 space-y-1.5">
                <Label htmlFor={id('quem')}>De quem é</Label>
                <div className="flex gap-2">
                  <Select value={QUEM.find((q) => q.parte === b.percentualCorretor)?.parte ?? 'outro'}
                    onValueChange={(v) => v !== 'outro' && alterar(b.chave, { percentualCorretor: v })}>
                    <SelectTrigger id={id('quem')} className="flex-1"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {QUEM.map((q) => <SelectItem key={q.parte} value={q.parte} disabled={semCorretor && q.parte !== '0'}>{q.rotulo}</SelectItem>)}
                      <SelectItem value="outro" disabled>Outra divisão</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input aria-label="Parte do corretor no bônus (%)" type="number" step="1" min={0} max={100} className="w-20"
                    value={b.percentualCorretor} disabled={semCorretor} onChange={(e) => alterar(b.chave, { percentualCorretor: e.target.value })} />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id('status')}>Situação</Label>
                <Select value={b.status} onValueChange={(v: StatusBonus) => alterar(b.chave, { status: v })}>
                  <SelectTrigger id={id('status')}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pendente">Pendente</SelectItem>
                    <SelectItem value="aprovada">Aprovado</SelectItem>
                    <SelectItem value="paga">Pago</SelectItem>
                    <SelectItem value="cancelada">Cancelado</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={id('data')}>{b.status === 'paga' ? 'Pago em' : 'Previsão'}</Label>
                <Input id={id('data')} type="date" value={b.dataPagamento} onChange={(e) => alterar(b.chave, { dataPagamento: e.target.value })} />
              </div>
            </div>
            {c.valor > 0 && (
              <p className="text-xs text-muted-foreground">
                Líquido {formatCurrency(c.liquido)} · corretor <strong className="text-blue-700 dark:text-blue-300">{formatCurrency(c.corretor)}</strong>
                {' '}· MeMude <strong className="text-emerald-700 dark:text-emerald-300">{formatCurrency(c.memude)}</strong>
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}

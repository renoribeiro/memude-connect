import { useEffect, useState } from 'react';
import { CalendarX2, Flame, Hourglass, Loader2, MessageSquareText, Search, ThumbsDown, UserX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useAcaoVisita } from '@/hooks/comercial/dados';

type Resultado = 'vai_comprar' | 'pensando' | 'quer_outros' | 'nao_gostou' | 'no_show' | 'desistiu';

// As mesmas 6 opções que o corretor vê no app: a ficha do cliente fica com a mesma qualidade de informação
const OPCOES: { valor: Resultado; titulo: string; texto: string; icone: typeof Flame; aposVisita: boolean }[] = [
  { valor: 'vai_comprar', titulo: 'Visitou e vai comprar', texto: 'O closer recebe o alerta de compra.', icone: Flame, aposVisita: true },
  { valor: 'pensando', titulo: 'Gostou e está pensando', texto: 'Segue no acompanhamento.', icone: Hourglass, aposVisita: true },
  { valor: 'quer_outros', titulo: 'Visitou e quer ver mais opções', texto: 'Segue no acompanhamento com outras opções.', icone: Search, aposVisita: true },
  { valor: 'nao_gostou', titulo: 'Visitou e não gostou', texto: 'A conversa volta para a SDR.', icone: ThumbsDown, aposVisita: true },
  { valor: 'no_show', titulo: 'Não compareceu', texto: 'Cria a tarefa de remarcar.', icone: CalendarX2, aposVisita: false },
  { valor: 'desistiu', titulo: 'Desistiu e não visitou', texto: 'A visita é cancelada e volta para a SDR.', icone: UserX, aposVisita: false },
];

/**
 * Chamado manual (corretor sem app): a equipe (Closer/SDR) pergunta ao corretor e registra como foi a visita,
 * com as mesmas opções e o mesmo relato obrigatório do app do corretor.
 */
export function ComoFoiVisitaEquipe({ visitaId, corretor, jaRealizada, aberto, onOpenChange }: {
  visitaId: string; corretor?: string | null; jaRealizada?: boolean; aberto: boolean; onOpenChange: (v: boolean) => void;
}) {
  const acao = useAcaoVisita();
  const [escolha, setEscolha] = useState<Resultado | null>(null);
  const [relato, setRelato] = useState('');
  useEffect(() => { if (aberto) { setEscolha(null); setRelato(''); } }, [aberto, visitaId]);

  // Visita já marcada como realizada: só as opções de quem visitou
  const opcoes = jaRealizada ? OPCOES.filter((o) => o.aposVisita) : OPCOES;
  const curto = relato.trim().length < 10;
  const quem = corretor?.split(' ')[0] || 'o corretor';
  const salvar = () => {
    if (!escolha || curto || acao.isPending) return;
    acao.mutate({
      rpc: 'visita_registrar_como_foi',
      args: { p_visita: visitaId, p_resultado: escolha, p_observacao: relato.trim() },
      sucesso: `Registrado: ${OPCOES.find((o) => o.valor === escolha)?.titulo}`,
    }, { onSuccess: () => onOpenChange(false) });
  };

  return (
    <Dialog open={aberto} onOpenChange={(v) => !acao.isPending && onOpenChange(v)}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Como foi a visita?</DialogTitle>
          <DialogDescription>Chamado manual: pergunte a {quem} e registre aqui o que ele contou.</DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="Como foi a visita" className="grid gap-2 sm:grid-cols-2">
          {opcoes.map((o) => {
            const Icone = o.icone;
            const marcado = escolha === o.valor;
            return (
              <button key={o.valor} type="button" role="radio" aria-checked={marcado} onClick={() => setEscolha(o.valor)}
                className={cn('flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors',
                  marcado ? 'border-primary bg-primary/10 ring-1 ring-primary' : 'bg-card hover:bg-muted')}>
                <Icone className={cn('mt-0.5 h-4 w-4 shrink-0', marcado ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold leading-tight">{o.titulo}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{o.texto}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cfe-relato" className="flex items-center gap-1.5"><MessageSquareText className="h-4 w-4" aria-hidden /> O que {quem} contou</Label>
          <Textarea id="cfe-relato" rows={4} maxLength={1000} value={relato} onChange={(e) => setRelato(e.target.value)}
            placeholder="Interesse, objeções, condições, quem decide, próximo passo combinado" />
          <p className={cn('text-xs', curto && relato ? 'font-medium text-rose-600' : 'text-muted-foreground')}>
            {curto ? 'Escreva pelo menos uma frase: é o que fica na ficha do cliente.' : `${relato.trim().length}/1000`}
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={acao.isPending} onClick={() => onOpenChange(false)}>Voltar</Button>
          <Button disabled={!escolha || curto || acao.isPending} onClick={salvar}>
            {acao.isPending && <Loader2 className="animate-spin" />} Registrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

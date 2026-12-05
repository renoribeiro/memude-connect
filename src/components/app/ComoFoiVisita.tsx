import { useEffect, useState } from 'react';
import { CalendarClock, CalendarX2, Clock, Flame, HelpCircle, Hourglass, Loader2, Search, ThumbsDown, UserX, WifiOff } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { useAvisarVisitaNaoAconteceu, useRegistrarVisita, type ResultadoVisita, type VisitaParaContar } from '@/hooks/conversas/app';
import { quandoCurto } from './Chamado';

const OPCOES: { valor: ResultadoVisita; titulo: string; texto: string; icone: typeof Flame; motivo?: boolean }[] = [
  { valor: 'vai_comprar', titulo: 'Visitou e vai comprar', texto: 'A equipe da MeMude é avisada para te ajudar a fechar.', icone: Flame },
  { valor: 'pensando', titulo: 'Gostou e está pensando', texto: 'O cliente continua com você.', icone: Hourglass },
  { valor: 'quer_outros', titulo: 'Visitou e quer ver mais opções', texto: 'O cliente continua com você: mostre outras opções.', icone: Search, motivo: true },
  { valor: 'nao_gostou', titulo: 'Visitou e não gostou', texto: 'A equipe da MeMude assume e procura outra opção para o cliente.', icone: ThumbsDown, motivo: true },
  { valor: 'no_show', titulo: 'Não compareceu', texto: 'A equipe da MeMude fala com o cliente para remarcar.', icone: CalendarX2 },
  { valor: 'desistiu', titulo: 'Desistiu e não visitou', texto: 'A visita é cancelada e a equipe da MeMude assume o cliente.', icone: UserX },
];

const nomeLead = (v: VisitaParaContar) => (v.leads as { nome?: string } | null)?.nome ?? 'Cliente';
const nomeEmp = (v: VisitaParaContar) => (v.empreendimentos as { nome?: string } | null)?.nome ?? 'Empreendimento';

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const atualizar = () => setOnline(navigator.onLine);
    window.addEventListener('online', atualizar);
    window.addEventListener('offline', atualizar);
    return () => { window.removeEventListener('online', atualizar); window.removeEventListener('offline', atualizar); };
  }, []);
  return online;
}

/**
 * Depois da visita, o corretor conta como foi em um toque; o cliente segue o caminho certo sozinho.
 * Na versão obrigatória dá para adiar uma vez ("ainda em andamento"), avisar a equipe que a visita foi remarcada
 * e pedir ajuda (a gaveta volta quando a ajuda fecha).
 */
export function ComoFoiVisita({ visita, aberto, aoFechar, obrigatorio, aoAdiar, aoAvisarRemarcada, aoPedirAjuda }: {
  visita: VisitaParaContar | null; aberto: boolean; aoFechar: () => void; obrigatorio?: boolean;
  /** "Ainda em andamento — lembrar em 1 hora" (só aparece se ainda pode adiar). */
  aoAdiar?: () => void;
  /** Chamado depois que a equipe foi avisada de que a visita foi remarcada / não aconteceu ainda. */
  aoAvisarRemarcada?: () => void;
  aoPedirAjuda?: () => void;
}) {
  const registrar = useRegistrarVisita();
  const avisar = useAvisarVisitaNaoAconteceu();
  const online = useOnline();
  const [escolha, setEscolha] = useState<ResultadoVisita | null>(null);
  const [motivo, setMotivo] = useState('');
  useEffect(() => { setEscolha(null); setMotivo(''); }, [visita?.id]);

  const opcao = OPCOES.find((o) => o.valor === escolha);
  // O retorno escrito é obrigatório em todos os casos: é ele que a equipe lê no perfil do cliente
  const faltaMotivo = motivo.trim().length < 10;
  const enviar = () => {
    if (!visita || !escolha || faltaMotivo || registrar.isPending) return;
    if (!navigator.onLine) toast('Sem internet: o envio fica para quando voltar. Deixe o app aberto.');
    // A visita sai da tela na hora (atualização otimista); se o envio falhar, ela volta com o aviso do erro
    registrar.mutate({ visita: visita.id, resultado: escolha, observacao: motivo });
    aoFechar();
  };
  const avisarRemarcada = () => {
    if (!visita || !aoAvisarRemarcada) return;
    const resumo = `${nomeLead(visita)} · ${nomeEmp(visita)} · ${quandoCurto(visita.data_visita, String(visita.horario_visita))}`;
    avisar.mutate({ visita, resumo }, { onSuccess: aoAvisarRemarcada });
  };

  return (
    <Drawer open={aberto} dismissible={!obrigatorio} onOpenChange={(v) => !v && !obrigatorio && aoFechar()}>
      <DrawerContent semAlca={obrigatorio} className="tema-memude max-h-[92dvh] bg-card">
        <div className="overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
          {obrigatorio && (
            <p className="mb-2 rounded-xl bg-mm-alerta-fundo px-3 py-2 text-[13px] font-semibold text-mm-alerta">Antes de continuar, conte como foi esta visita.</p>
          )}
          {!online && (
            <p role="status" className="mb-2 flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-[13px] font-semibold">
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden /> Sem internet: o envio fica para quando voltar.
            </p>
          )}
          <DrawerTitle className="text-[18px] font-extrabold tracking-[-0.01em]">Como foi a visita?</DrawerTitle>
          {visita && (
            <DrawerDescription className="mt-0.5 text-[15px]">
              {nomeLead(visita)} · {nomeEmp(visita)} · {quandoCurto(visita.data_visita, String(visita.horario_visita))}
            </DrawerDescription>
          )}
          <div className="mt-4 space-y-2" role="radiogroup" aria-label="Resultado da visita">
            {OPCOES.map((o) => (
              <button key={o.valor} type="button" role="radio" aria-checked={escolha === o.valor} onClick={() => setEscolha(o.valor)}
                className={cn('flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left transition active:scale-[0.99]',
                  escolha === o.valor ? 'border-primary bg-mm-lilas' : 'border-mm-borda-suave bg-card')}>
                <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl',
                  escolha === o.valor ? 'bg-primary text-primary-foreground' : 'bg-mm-lilas text-primary')}>
                  <o.icone className="h-5 w-5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-bold">{o.titulo}</span>
                  <span className="block text-[13px] text-muted-foreground">{o.texto}</span>
                </span>
              </button>
            ))}
          </div>
          {escolha && (
            <div className="mt-4 space-y-1.5">
              <label htmlFor="como-foi-motivo" className="text-[15px] font-bold">
                {opcao?.motivo ? 'O que ele achou? *' : escolha === 'no_show' || escolha === 'desistiu' ? 'O que aconteceu? *' : 'Conte como foi *'}
              </label>
              <Textarea id="como-foi-motivo" rows={3} maxLength={1000} value={motivo} onChange={(e) => setMotivo(e.target.value)} className="text-base"
                placeholder={opcao?.motivo ? 'Ex.: achou a planta pequena, quer 3 quartos e mais perto do trabalho' : escolha === 'no_show' ? 'Ex.: esperei 30 min, liguei e não atendeu' : escolha === 'desistiu' ? 'Ex.: avisou que comprou em outro lugar e não quer mais visitar' : 'Ex.: gostou da área de lazer, vai conversar com a esposa e responde até sexta'} />
              <p className={cn('text-[13px]', faltaMotivo && motivo.trim() ? 'text-mm-rosa-texto' : 'text-muted-foreground')}>
                {faltaMotivo ? 'Escreva pelo menos uma frase. ' : ''}A equipe da MeMude recebe na hora e isso fica no perfil do cliente.
              </p>
            </div>
          )}
          <Button variant="acao" size="lg" className="mt-5 h-14 w-full rounded-full text-[18px] font-extrabold"
            disabled={!escolha || faltaMotivo || registrar.isPending} onClick={enviar}>
            {registrar.isPending && <Loader2 className="h-5 w-5 animate-spin" />} Enviar
          </Button>
          {(aoAdiar || aoAvisarRemarcada || aoPedirAjuda) && (
            <div className="mt-3 space-y-1">
              {aoAdiar && (
                <Button variant="ghost" className="h-11 w-full text-[15px] font-bold text-primary" onClick={aoAdiar}>
                  <Clock className="h-4 w-4" aria-hidden /> Ainda em andamento — lembrar em 1 hora
                </Button>
              )}
              {aoAvisarRemarcada && (
                <Button variant="ghost" className="h-11 w-full text-[15px] font-bold text-primary" disabled={avisar.isPending} onClick={avisarRemarcada}>
                  {avisar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarClock className="h-4 w-4" aria-hidden />} Foi remarcada / não aconteceu ainda
                </Button>
              )}
              {aoAvisarRemarcada && <p className="px-2 text-center text-[13px] text-muted-foreground">A equipe da MeMude é avisada para ajustar a visita.</p>}
              {aoPedirAjuda && (
                <Button variant="ghost" className="h-11 w-full text-[15px] font-semibold text-muted-foreground" onClick={aoPedirAjuda}>
                  <HelpCircle className="h-4 w-4" aria-hidden /> Pedir ajuda
                </Button>
              )}
            </div>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

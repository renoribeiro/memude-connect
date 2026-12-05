import { useEffect, useMemo, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useAgora } from '@/hooks/conversas/useAgora';
import { useVisitasParaContar, type VisitaParaContar } from '@/hooks/conversas/app';
import { ADIAR_REMARCADA_MIN, ADIAR_RETORNO_MIN, COBRAR_RETORNO_APOS_MIN, MINUTO, instanteFortaleza } from '@/lib/conversas/agenda';
import { gravarAdiamento, lerAdiamentos } from '@/lib/conversas/retornoVisita';
import { ComoFoiVisita } from './ComoFoiVisita';

const inicioDa = (v: VisitaParaContar) => instanteFortaleza(v.data_visita, String(v.horario_visita));
const nomeLead = (v: VisitaParaContar) => (v.leads as { nome?: string } | null)?.nome ?? 'cliente';

/**
 * Única gaveta "Como foi a visita?" do app (aberta pelo "Contar" do Início ou cobrada sozinha).
 * Cobrança: só para corretor, 1 hora depois do início; nunca cobre uma conversa aberta (lá vira uma faixa no topo).
 */
export function RetornoDaVisita({ contando, aoFecharContando, pausado, noChat, aoPedirAjuda }: {
  /** Visita escolhida no Início ("Contar como foi"). */
  contando: VisitaParaContar | null; aoFecharContando: () => void;
  /** Chamado de cliente novo ou ajuda na tela: a gaveta espera e volta depois. */
  pausado: boolean;
  noChat: boolean;
  aoPedirAjuda: () => void;
}) {
  const { isCorretor } = useAuth();
  const agora = useAgora(MINUTO);
  const { data: paraContar = [] } = useVisitasParaContar();
  const [adiamentos, setAdiamentos] = useState(lerAdiamentos);
  const [abrirDaFaixa, setAbrirDaFaixa] = useState(false);

  // A mais antiga que já passou de 1 hora do início e não foi adiada neste aparelho
  const cobrar = useMemo(() => (!isCorretor ? null : paraContar
    .filter((v) => inicioDa(v) + COBRAR_RETORNO_APOS_MIN * MINUTO <= agora && !((adiamentos[v.id]?.ate ?? 0) > agora))
    .sort((a, b) => inicioDa(a) - inicioDa(b))[0] ?? null), [isCorretor, paraContar, adiamentos, agora]);

  // "Contar" do Início vale enquanto a visita estiver na lista (ao enviar ela some na hora e a gaveta fecha)
  const manual = contando && paraContar.some((v) => v.id === contando.id) ? contando : null;
  useEffect(() => { if (contando && !manual) aoFecharContando(); }, [contando, manual, aoFecharContando]);
  useEffect(() => { if (!cobrar) setAbrirDaFaixa(false); }, [cobrar]);

  const daFaixa = !manual && abrirDaFaixa ? cobrar : null;
  const visita = manual ?? daFaixa ?? cobrar;
  const obrigatorio = !manual && !daFaixa && !!cobrar;
  const aberto = !!visita && !pausado && !(obrigatorio && noChat);
  const faixa = !!cobrar && noChat && !manual && !daFaixa;
  const adiamento = visita ? adiamentos[visita.id] : undefined;

  const fechar = () => {
    if (manual) aoFecharContando();
    else setAbrirDaFaixa(false);
  };
  const adiar = (motivo: 'andamento' | 'remarcada', minutos: number) => {
    if (!visita) return;
    setAdiamentos(gravarAdiamento(visita.id, motivo, Date.now() + minutos * MINUTO));
    fechar();
  };

  return (
    <>
      {faixa && (
        <div role="status" className="flex shrink-0 items-center gap-3 border-b border-mm-borda-rosa bg-mm-rosa-palido px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
          <ClipboardCheck className="h-5 w-5 shrink-0 text-mm-rosa-texto" aria-hidden />
          <p className="min-w-0 flex-1 text-[13px] font-semibold leading-snug">Falta contar como foi a visita com {nomeLead(cobrar)}.</p>
          <Button variant="contorno" className="h-11 shrink-0 px-4" onClick={() => setAbrirDaFaixa(true)}>Contar como foi</Button>
        </div>
      )}
      <ComoFoiVisita visita={visita} aberto={aberto} aoFechar={fechar} obrigatorio={obrigatorio}
        aoAdiar={!manual && !adiamento?.adiou ? () => adiar('andamento', ADIAR_RETORNO_MIN) : undefined}
        aoAvisarRemarcada={!adiamento?.avisou ? () => adiar('remarcada', ADIAR_REMARCADA_MIN) : undefined}
        aoPedirAjuda={aoPedirAjuda} />
    </>
  );
}

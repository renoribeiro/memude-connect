// "Programar envio": janela de data e hora, faixa das programadas acima da caixa de texto e selo no topo da conversa.
import { useId, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, CalendarClock, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAgora } from '@/hooks/conversas/useAgora';
import {
  useCancelarProgramada, useEditarProgramada, useEnviarProgramadaAgora, type MensagemProgramada,
} from '@/hooks/conversas/programadas';
import {
  foraDoHorarioComercial, instanteDosCampos, limitesData, partesFortaleza, quandoProgramada, rotuloContagem, sugestoesHorario, validarHorario,
} from '@/lib/conversas/programar';

// ===== Janela "Programar envio" =====

interface PropsDialog {
  aberto: boolean;
  aoFechar: () => void;
  /** Texto a programar (na edição, valor inicial do campo). */
  texto: string;
  /** Edição: o texto pode ser alterado e o horário começa no já escolhido. */
  edicao?: { instante: number } | null;
  /** Motivo que impede programar (ex.: anexo). */
  bloqueio?: string | null;
  /** Observação que não impede (ex.: a citação não vai junto). */
  aviso?: string | null;
  salvando?: boolean;
  aoConfirmar: (texto: string, instante: number) => void;
}

export function ProgramarDialog(props: PropsDialog) {
  return (
    <Dialog open={props.aberto} onOpenChange={(v) => !v && props.aoFechar()}>
      <DialogContent className="tema-memude max-w-md">
        {/* Monta de novo a cada abertura: começa sempre das sugestões (ou do horário da edição) */}
        {props.aberto && <ConteudoProgramar {...props} />}
      </DialogContent>
    </Dialog>
  );
}

function ConteudoProgramar({ aoFechar, texto, edicao, bloqueio, aviso, salvando, aoConfirmar }: PropsDialog) {
  const agora = useAgora(30_000);
  const ids = useId();
  const [sugestoes] = useState(() => sugestoesHorario());
  const [escolha, setEscolha] = useState<number | 'outro'>(() => (edicao || !sugestoes.length ? 'outro' : 0));
  const inicial = useMemo(() => partesFortaleza(edicao?.instante ?? sugestoes[sugestoes.length - 1]?.instante ?? Date.now()), [edicao, sugestoes]);
  const [data, setData] = useState(inicial.data);
  const [hora, setHora] = useState(inicial.hora);
  const [textoEditado, setTextoEditado] = useState(texto);
  const limites = limitesData(agora);

  const instante = escolha === 'outro' ? instanteDosCampos(data, hora) : sugestoes[escolha]?.instante ?? null;
  const erro = validarHorario(instante, agora);
  const textoFinal = (edicao ? textoEditado : texto).trim();
  const podeConfirmar = !bloqueio && !erro && !!textoFinal && !salvando;

  const confirmar = () => { if (podeConfirmar && instante != null) aoConfirmar(textoFinal, instante); };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{edicao ? 'Editar mensagem programada' : 'Programar envio'}</DialogTitle>
        <DialogDescription>
          A mensagem sai sozinha no horário escolhido, com a sua assinatura, como se você tivesse enviado. Horário de Fortaleza.
        </DialogDescription>
      </DialogHeader>

      {bloqueio && (
        <p role="alert" className="flex items-start gap-2 rounded-[14px] bg-mm-alerta-fundo px-3 py-2 text-[13px] font-semibold text-mm-alerta">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {bloqueio}
        </p>
      )}

      {edicao ? (
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-texto`} className="text-[13px] font-bold">Mensagem</Label>
          <Textarea id={`${ids}-texto`} value={textoEditado} onChange={(e) => setTextoEditado(e.target.value)} rows={4} maxLength={4000}
            className="text-base sm:text-[15px]" />
        </div>
      ) : texto.trim() ? (
        <div>
          <p className="mb-1.5 text-[13px] font-bold">Mensagem</p>
          <p className="line-clamp-4 whitespace-pre-wrap rounded-2xl bg-mm-lilas px-3 py-2 text-[15px]">{texto.trim()}</p>
        </div>
      ) : null}
      {aviso && !bloqueio && <p className="text-[13px] text-muted-foreground">{aviso}</p>}

      <fieldset disabled={!!bloqueio} className="space-y-2 disabled:opacity-60">
        <legend className="mb-1.5 text-[13px] font-bold">Quando enviar</legend>
        <div role="radiogroup" aria-label="Quando enviar" className="grid gap-1.5">
          {sugestoes.map((s, i) => (
            <OpcaoHorario key={s.rotulo} marcada={escolha === i} onClick={() => setEscolha(i)}>{s.rotulo}</OpcaoHorario>
          ))}
          <OpcaoHorario marcada={escolha === 'outro'} onClick={() => setEscolha('outro')}>Escolher data e hora</OpcaoHorario>
        </div>
        {escolha === 'outro' && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div className="space-y-1">
              <Label htmlFor={`${ids}-data`} className="text-[13px] font-bold">Data</Label>
              <Input id={`${ids}-data`} type="date" value={data} min={limites.min} max={limites.max} onChange={(e) => setData(e.target.value)}
                className="h-12 text-base" required />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${ids}-hora`} className="text-[13px] font-bold">Hora</Label>
              <Input id={`${ids}-hora`} type="time" value={hora} step={60} onChange={(e) => setHora(e.target.value)}
                className="h-12 text-base" required />
            </div>
          </div>
        )}
      </fieldset>

      {!bloqueio && (
        <div aria-live="polite" className="min-h-[20px] text-[13px]">
          {erro
            ? <p className="font-semibold text-mm-rosa-texto">{erro}</p>
            : instante != null && (
              <>
                <p className="font-bold text-primary">Sai {quandoProgramada(instante, agora)}</p>
                {foraDoHorarioComercial(instante) && (
                  <p className="text-mm-alerta">Fora do horário comercial. Confira se o cliente não vai estranhar.</p>
                )}
              </>
            )}
        </div>
      )}

      <DialogFooter className="gap-2 sm:gap-0">
        <Button variant="ghost" className="h-11" onClick={aoFechar}>Voltar</Button>
        <Button variant="acao" className="h-11" onClick={confirmar} disabled={!podeConfirmar}>
          {salvando && <Loader2 className="h-4 w-4 animate-spin" />} {edicao ? 'Salvar' : 'Programar'}
        </Button>
      </DialogFooter>
    </>
  );
}

function OpcaoHorario({ marcada, onClick, children }: { marcada: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={marcada} onClick={onClick}
      className={cn('flex min-h-[44px] w-full items-center gap-3 rounded-2xl border px-3 py-2 text-left text-[15px] font-bold transition',
        marcada ? 'border-primary bg-mm-lilas text-primary ring-1 ring-primary' : 'border-mm-borda-suave hover:bg-muted')}>
      <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2', marcada ? 'border-primary' : 'border-muted-foreground/50')} aria-hidden>
        {marcada && <span className="h-2 w-2 rounded-full bg-primary" />}
      </span>
      {children}
    </button>
  );
}

// ===== Selo no topo da conversa =====

export function SeloProgramadas({ itens, className }: { itens: MensagemProgramada[]; className?: string }) {
  if (!itens.length) return null;
  const falhas = itens.filter((m) => m.status === 'erro').length;
  const rotulo = falhas ? `${falhas} não enviada${falhas > 1 ? 's' : ''}` : rotuloContagem(itens.length);
  return (
    <span role="status" title="Mensagens programadas nesta conversa"
      className={cn('inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-extrabold',
        falhas ? 'bg-mm-rosa-palido text-mm-rosa-texto' : 'bg-mm-lilas text-primary', className)}>
      {falhas ? <AlertTriangle className="h-3 w-3" aria-hidden /> : <CalendarClock className="h-3 w-3" aria-hidden />}
      {rotulo}
    </span>
  );
}

// ===== Faixa acima da caixa de texto =====

const botaoFaixa = 'h-9 rounded-full px-3 text-[13px] font-bold [@media(pointer:coarse)]:h-11';

export function FaixaProgramadas({ conversaId, itens, podeResponder }: { conversaId: string; itens: MensagemProgramada[]; podeResponder: boolean }) {
  const [aberta, setAberta] = useState(false);
  const [editando, setEditando] = useState<MensagemProgramada | null>(null);
  const [cancelando, setCancelando] = useState<MensagemProgramada | null>(null);
  const agora = useAgora(30_000);
  const editar = useEditarProgramada();
  const cancelar = useCancelarProgramada();
  const enviarAgora = useEnviarProgramadaAgora();
  const idLista = useId();

  if (!itens.length) return null;
  // Não enviadas primeiro (pedem ação); depois por horário
  const ordenadas = [...itens].sort((a, b) => Number(b.status === 'erro') - Number(a.status === 'erro') || a.enviar_em.localeCompare(b.enviar_em));
  const visiveis = aberta ? ordenadas : ordenadas.slice(0, 1);

  return (
    <section aria-label="Mensagens programadas" className="border-t border-mm-borda-suave bg-card px-3 pt-2">
      <div className="flex items-center gap-2 pb-1">
        <CalendarClock className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <p className="flex-1 text-[13px] font-extrabold text-primary">{itens.length === 1 ? 'Mensagem programada' : `${itens.length} mensagens programadas`}</p>
        {itens.length > 1 && (
          <Button variant="ghost" className={botaoFaixa} onClick={() => setAberta((v) => !v)} aria-expanded={aberta} aria-controls={idLista}>
            {aberta ? <>Mostrar menos <ChevronUp className="h-4 w-4" /></> : <>Ver todas <ChevronDown className="h-4 w-4" /></>}
          </Button>
        )}
      </div>
      <ul id={idLista} className="max-h-60 space-y-2 overflow-y-auto pb-2">
        {visiveis.map((m) => {
          const ocupada = (enviarAgora.isPending && enviarAgora.variables?.id === m.id) || (cancelar.isPending && cancelar.variables?.id === m.id);
          const atrasada = m.status === 'agendada' && new Date(m.tentar_em).getTime() <= agora;
          return (
            <li key={m.id} className={cn('rounded-2xl border px-3 py-2', m.status === 'erro' ? 'border-mm-borda-rosa bg-mm-rosa-palido' : 'border-mm-borda-suave bg-background')}>
              <p className="text-[13px] font-bold">
                {m.status === 'erro'
                  ? <span className="text-mm-rosa-texto">Não enviada · era para {quandoProgramada(m.enviar_em, agora)}</span>
                  : <>Programada para {quandoProgramada(m.enviar_em, agora)}</>}
                {!m.pode_editar && m.autor_nome && <span className="font-semibold text-muted-foreground"> · por {m.autor_nome.split(' ')[0]}</span>}
              </p>
              <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-[15px] text-foreground">{m.texto}</p>
              {m.status === 'enviando' && (
                <p className="mt-1 flex items-center gap-1.5 text-[13px] text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Enviando…</p>
              )}
              {m.status === 'agendada' && m.erro && <p className="mt-1 text-[13px] text-mm-alerta">{m.erro}</p>}
              {m.status === 'agendada' && !m.erro && atrasada && <p className="mt-1 text-[13px] text-muted-foreground">Saindo em instantes.</p>}
              {m.status === 'erro' && m.erro && <p className="mt-1 text-[13px] text-mm-rosa-texto">{m.erro}</p>}
              {m.status !== 'enviando' && (m.pode_editar || m.pode_cancelar) && (
                <div className="mt-1.5 flex flex-wrap justify-end gap-1">
                  {m.pode_cancelar && (
                    <Button variant="ghost" className={botaoFaixa} disabled={ocupada} onClick={() => setCancelando(m)}>Cancelar</Button>
                  )}
                  {m.pode_editar && podeResponder && (
                    <Button variant="ghost" className={botaoFaixa} disabled={ocupada} onClick={() => setEditando(m)}>Editar</Button>
                  )}
                  {m.pode_editar && podeResponder && (
                    <Button variant="contorno" className={botaoFaixa} disabled={ocupada}
                      onClick={() => enviarAgora.mutate({ conversaId, id: m.id })}>
                      {enviarAgora.isPending && enviarAgora.variables?.id === m.id && <Loader2 className="h-4 w-4 animate-spin" />}
                      {m.status === 'erro' ? 'Tentar de novo' : 'Enviar agora'}
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <ProgramarDialog aberto={!!editando} aoFechar={() => setEditando(null)} texto={editando?.texto ?? ''}
        edicao={editando ? { instante: new Date(editando.enviar_em).getTime() } : null} salvando={editar.isPending}
        aoConfirmar={(texto, instante) => editando && editar.mutate({ conversaId, id: editando.id, texto, enviarEm: instante }, { onSuccess: () => setEditando(null) })} />

      <AlertDialog open={!!cancelando} onOpenChange={(v) => !v && setCancelando(null)}>
        <AlertDialogContent className="tema-memude">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar a mensagem programada?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelando && !cancelando.pode_editar
                ? `Ela não será enviada. ${cancelando.autor_nome?.split(' ')[0] ?? 'Quem programou'} recebe um aviso.`
                : 'Ela não será enviada.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full font-bold">Voltar</AlertDialogCancel>
            <AlertDialogAction className="rounded-full bg-destructive font-bold text-destructive-foreground hover:bg-destructive/90" onClick={() => {
              if (cancelando) cancelar.mutate({ conversaId, id: cancelando.id });
              setCancelando(null);
            }}>Cancelar mensagem</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

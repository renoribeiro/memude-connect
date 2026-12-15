import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CalendarClock, Loader2, MapPin, MessageCircle, Navigation, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { useIniciarConversa } from '@/hooks/conversas/dados';
import { useConversaDoLead, usePedirEquipe, useReagendarVisita, type MinhaVisita } from '@/hooks/conversas/app';
import { diaRotulo, hojeISO } from '@/lib/conversas/agenda';
import { FotoEmpreendimento, quandoCurto } from './Chamado';
import { BotaoSala } from './BotaoSala';

export const nomeClienteDa = (v: Pick<MinhaVisita, 'leads'>) => (v.leads as { nome?: string } | null)?.nome ?? 'Cliente';
export const empreendimentoDa = (v: Pick<MinhaVisita, 'empreendimentos'>) =>
  v.empreendimentos as { nome?: string | null; imagem_url?: string | null } | null;

/** Endereço completo da visita (o que existir: local, endereço, bairro). */
export const enderecoDa = (v: Pick<MinhaVisita, 'local_nome' | 'meeting_address' | 'meeting_neighborhood'>) =>
  [v.local_nome, v.meeting_address, v.meeting_neighborhood].filter(Boolean).join(' · ');

/** Link do Google Maps a partir do endereço da visita. */
export function linkComoChegar(v: Pick<MinhaVisita, 'local_nome' | 'meeting_address' | 'meeting_neighborhood'>) {
  const destino = [v.local_nome, v.meeting_address, v.meeting_neighborhood, 'Fortaleza'].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(destino)}`;
}

/** Status da visita nas palavras do corretor. */
export const STATUS_VISITA_CORRETOR: Record<string, string> = {
  aguardando_corretor: 'Falta você aceitar', agendada: 'Agendada', confirmada: 'Confirmada pelo cliente', realizada: 'Realizada',
};

/** Gaveta "Visita": tudo da visita num lugar só (quando, onde, o que a equipe já sabe do cliente) e as ações. */
export function DetalheVisita({ visita, aoFechar }: { visita: MinhaVisita | null; aoFechar: () => void }) {
  const navigate = useNavigate();
  const iniciar = useIniciarConversa();
  const pedir = usePedirEquipe();
  const reagendar = useReagendarVisita();
  const [novaData, setNovaData] = useState('');
  const [novaHora, setNovaHora] = useState('');
  const { data: conversaDoLead = {} } = useConversaDoLead(visita?.lead_id ? [visita.lead_id] : []);
  const [remarcando, setRemarcando] = useState(false);
  const [motivo, setMotivo] = useState('');
  useEffect(() => { setRemarcando(false); setMotivo(''); setNovaData(''); setNovaHora(String(visita?.horario_visita ?? '').slice(0, 5)); }, [visita?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const v = visita;
  const cliente = v ? nomeClienteDa(v) : '';
  const emp = v ? empreendimentoDa(v) : null;
  const endereco = v ? enderecoDa(v) : '';
  const quando = v ? quandoCurto(v.data_visita, String(v.horario_visita)) : '';

  const conversar = () => {
    if (!v?.lead_id) return;
    const conv = conversaDoLead[v.lead_id];
    if (conv) { aoFechar(); navigate(`/app/c/${conv}`); return; }
    iniciar.mutate({ lead: v.lead_id }, { onSuccess: (id) => { aoFechar(); navigate(`/app/c/${String(id)}`); } });
  };
  // Visita já aceita: o próprio corretor reagenda. Ainda esperando o aceite: só pede à equipe.
  const podeReagendar = !!v && ['agendada', 'confirmada'].includes(v.status);
  const novaNoFuturo = !!novaData && !!novaHora && new Date(`${novaData}T${novaHora}:00-03:00`).getTime() > Date.now();
  const mesmaData = !!v && novaData === v.data_visita && novaHora === String(v.horario_visita).slice(0, 5);
  const confirmarReagendar = () => {
    if (!v || !novaNoFuturo || mesmaData || reagendar.isPending) return;
    reagendar.mutate({ visita: v.id, data: novaData, hora: novaHora, motivo },
      { onSuccess: () => { setRemarcando(false); aoFechar(); } });
  };
  const pedirRemarcar = () => {
    if (!v) return;
    pedir.mutate({
      leadId: v.lead_id,
      texto: `Pedido para remarcar a visita: ${cliente} · ${emp?.nome ?? 'Empreendimento'} · ${quando}.${motivo.trim() ? ` Motivo: ${motivo.trim()}` : ''}`,
      aviso: 'Pedido enviado. A equipe da MeMude combina o novo horário com o cliente e te avisa.',
    }, { onSuccess: () => { setRemarcando(false); aoFechar(); } });
  };

  return (
    <Drawer open={!!v} onOpenChange={(o) => !o && aoFechar()}>
      <DrawerContent className="tema-memude max-h-[92dvh] bg-card">
        {v && (
          <div className="overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
            <DrawerTitle className="text-[18px] font-extrabold">Visita</DrawerTitle>
            <DrawerDescription className="sr-only">Detalhes da visita com {cliente}</DrawerDescription>

            <div className="mt-3 flex items-center gap-3">
              <FotoEmpreendimento url={emp?.imagem_url} nome={emp?.nome} className="h-14 w-14 shrink-0 rounded-2xl" />
              <div className="min-w-0">
                <p className="truncate text-[15px] font-extrabold">{emp?.nome ?? 'Empreendimento'}</p>
                <p className="truncate text-[13px] text-muted-foreground">com {cliente}</p>
              </div>
            </div>

            <dl className="mt-4 divide-y divide-mm-borda-suave rounded-2xl border border-mm-borda-suave">
              <div className="flex items-start gap-3 px-4 py-3">
                <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                <div className="min-w-0">
                  <dt className="sr-only">Quando</dt>
                  <dd className="text-[15px] font-bold">{diaRotulo(v.data_visita)} às {String(v.horario_visita).slice(0, 5)}</dd>
                  <dd className="text-[13px] text-muted-foreground">{STATUS_VISITA_CORRETOR[v.status] ?? v.status}{v.online ? ' · visita online' : ''}</dd>
                </div>
              </div>
              {!v.online && (
                <div className="flex items-start gap-3 px-4 py-3">
                  <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0">
                    <dt className="sr-only">Onde</dt>
                    <dd className="text-[15px]">{endereco || 'Local a confirmar com a equipe'}</dd>
                  </div>
                </div>
              )}
            </dl>

            {v.customer_profile && (
              <section className="mt-4">
                <h3 className="text-[13px] font-bold text-muted-foreground">O que a equipe já sabe do cliente</h3>
                <p className="mt-1 whitespace-pre-wrap rounded-2xl bg-mm-lilas p-3 text-[15px] leading-relaxed">{v.customer_profile}</p>
              </section>
            )}

            <div className="mt-5 space-y-2">
              <Button variant="acao" className="h-12 w-full text-[15px]" disabled={!v.lead_id || iniciar.isPending} onClick={conversar}>
                {iniciar.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />} Conversar com {cliente.split(' ')[0]}
              </Button>
              {v.online ? (
                <BotaoSala visitaId={v.id} data={v.data_visita} hora={String(v.horario_visita)} className="h-12" />
              ) : (
                <Button variant="contorno" asChild className="h-12 w-full text-[15px]">
                  <a href={linkComoChegar(v)} target="_blank" rel="noreferrer noopener"><Navigation className="h-4 w-4" /> Como chegar</a>
                </Button>
              )}
            </div>

            {remarcando && podeReagendar ? (
              <div className="mt-4 space-y-2 rounded-2xl bg-muted p-3">
                <p className="text-[15px] font-bold">Nova data da visita</p>
                <div className="grid grid-cols-[1fr_7rem] gap-2">
                  <div className="space-y-1">
                    <label htmlFor="reag-data" className="text-[13px] font-semibold">Dia</label>
                    <Input id="reag-data" type="date" min={hojeISO()} value={novaData} onChange={(e) => setNovaData(e.target.value)} className="h-11 text-base" />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="reag-hora" className="text-[13px] font-semibold">Horário</label>
                    <Input id="reag-hora" type="time" step={900} value={novaHora} onChange={(e) => setNovaHora(e.target.value)} className="h-11 text-base" />
                  </div>
                </div>
                {novaData && novaHora && !novaNoFuturo && <p className="text-[13px] font-semibold text-mm-rosa-texto">Escolha um dia e horário que ainda não passaram.</p>}
                {mesmaData && <p className="text-[13px] font-semibold text-mm-rosa-texto">É a mesma data de agora. Escolha outra.</p>}
                <label htmlFor="reag-motivo" className="text-[13px] font-bold">Motivo (opcional)</label>
                <Textarea id="reag-motivo" rows={2} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Ex.: o cliente pediu para quinta à tarde" className="text-base" />
                <div className="flex gap-2">
                  <Button variant="ghost" className="h-11 flex-1" onClick={() => setRemarcando(false)}>Voltar</Button>
                  <Button variant="acao" className="h-11 flex-1" disabled={!novaNoFuturo || mesmaData || reagendar.isPending} onClick={confirmarReagendar}>
                    {reagendar.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Reagendar
                  </Button>
                </div>
                <p className="text-[13px] text-muted-foreground">Combine antes com o cliente. Ele recebe a nova data sozinho, e a equipe da MeMude é avisada.</p>
              </div>
            ) : remarcando ? (
              <div className="mt-4 space-y-2 rounded-2xl bg-muted p-3">
                <label htmlFor="remarcar-motivo" className="text-[13px] font-bold">Por que precisa remarcar? (opcional)</label>
                <Textarea id="remarcar-motivo" rows={2} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Ex.: tive um imprevisto nesse horário" className="text-base" />
                <div className="flex gap-2">
                  <Button variant="ghost" className="h-11 flex-1" onClick={() => setRemarcando(false)}>Voltar</Button>
                  <Button variant="contorno" className="h-11 flex-1" disabled={pedir.isPending} onClick={pedirRemarcar}>
                    {pedir.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Enviar pedido
                  </Button>
                </div>
                <p className="text-[13px] text-muted-foreground">A equipe da MeMude fala com o cliente e marca o novo horário.</p>
              </div>
            ) : (
              <Button variant="ghost" className="mt-3 h-11 w-full text-[15px] font-bold text-primary" onClick={() => setRemarcando(true)}>
                <RefreshCw className="h-4 w-4" aria-hidden /> {podeReagendar ? 'Reagendar' : 'Pedir para remarcar'}
              </Button>
            )}
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

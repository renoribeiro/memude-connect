import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarCheck, Check, Clock, Copy, Loader2, PhoneCall, ThumbsDown, ThumbsUp, UserRound, Users } from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { registrarUsoMensagem, useConfigComercial, useVisita } from '@/hooks/comercial/dados';
import { useAbrirVisita } from '@/hooks/comercial/useAbrirVisita';
import { nomeCorretor } from '@/lib/comercial/nomes';
import { formatarDiaSemana, formatarHora } from '@/lib/comercial/datas';
import { Caminho, Etapa, Legenda, Linha, Mensagem, Passo, Selo, Seta, StatusEnvio, envioDoGrupo, useAvisoGrupo, type Envio } from './GuiaChamadoUi';

/**
 * Guia do chamado manual (WhatsApp): pop-up "passo a passo" que abre para quem agendou.
 * Mostra quem recebe cada mensagem, o que o Connect manda sozinho e o que a pessoa faz.
 * É só um guia: não muda nada no fluxo.
 */
const EVENTO = 'memude:guia-chamado-manual';

export function abrirGuiaChamadoManual(visitaId: string) {
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: { visitaId } }));
}

type Guia = Partial<Record<'msg1' | 'msg2a' | 'msg2b' | 'msg2c' | 'msg3' | 'msg4' | 'd1_corretor', Envio>>;

export function GuiaChamadoManual() {
  const [visitaId, setVisitaId] = useState<string | null>(null);

  useEffect(() => {
    const abrir = (e: Event) => {
      const id = (e as CustomEvent<{ visitaId?: string }>).detail?.visitaId;
      // Espera o painel da visita abrir, para o guia ficar por cima dele
      if (id) window.setTimeout(() => setVisitaId(id), 400);
    };
    window.addEventListener(EVENTO, abrir);
    return () => window.removeEventListener(EVENTO, abrir);
  }, []);

  return (
    <Dialog open={!!visitaId} onOpenChange={(v) => !v && setVisitaId(null)}>
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-4xl">
        {visitaId && <Conteudo visitaId={visitaId} fechar={() => setVisitaId(null)} />}
      </DialogContent>
    </Dialog>
  );
}

function Conteudo({ visitaId, fechar }: { visitaId: string; fechar: () => void }) {
  const { data, isLoading } = useVisita(visitaId);
  const { data: cfg } = useConfigComercial();
  const abrirVisita = useAbrirVisita();
  const { data: avisoGrupo, isLoading: carregandoGrupo } = useAvisoGrupo(visitaId, 8_000);
  const guia = useQuery({
    queryKey: ['comercial', 'guia-manual', visitaId],
    refetchInterval: 8_000,
    queryFn: async () => {
      const { data: r, error } = await supabase.rpc('visita_guia_manual' as never, { p_visita_id: visitaId } as never);
      if (error) throw error;
      return (r ?? {}) as Guia;
    },
  });

  if (isLoading || !data) {
    return <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Montando o passo a passo…</div>;
  }

  const { visita: v, convites, ciclo } = data;
  const reagendada = !!ciclo?.previous_visita_id;
  const lead = v.leads as { nome: string } | null;
  const emp = v.empreendimentos as { nome: string } | null;
  const convite = convites.find((c) => !c.resposta) ?? convites[0] ?? null;
  const corretor = nomeCorretor((convite?.corretores ?? v.corretores) as never) || 'o corretor';
  const primeiro = corretor.split(' ')[0];
  const prazo = cfg?.prazo_aceite_min ?? 15;
  // Aviso automático no grupo (Ajustes → "Avisar o grupo da equipe"); desligado, a MSG 4 volta a ser sua
  const grupoAuto = (cfg as { grupo_visita_auto?: boolean } | undefined)?.grupo_visita_auto !== false;
  const m = guia.data ?? {};
  const aceitou = ['agendada', 'confirmada', 'realizada', 'no_show'].includes(v.status);
  const recusou = v.status === 'aguardando_corretor' && !convites.some((c) => !c.resposta) && convites.some((c) => c.resposta === 'recusou');

  const copiar = async (chave: keyof Guia, destino: 'cliente' | 'corretor' | 'grupo') => {
    const texto = m[chave]?.texto;
    if (!texto) return;
    try {
      await navigator.clipboard.writeText(texto);
      toast.success('Mensagem copiada');
      registrarUsoMensagem(visitaId, chave, destino, 'copiar').catch(() => undefined);
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie.');
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-xl"><CalendarCheck className="h-5 w-5 text-primary" /> Chamado manual · passo a passo</DialogTitle>
        <DialogDescription className="text-sm">
          <strong className="text-foreground">{lead?.nome ?? 'Cliente'}</strong> · {emp?.nome ?? 'Empreendimento'} · {formatarDiaSemana(v.data_visita)} às {formatarHora(v.horario_visita)} · corretor <strong className="text-foreground">{corretor}</strong>
        </DialogDescription>
      </DialogHeader>

      <Legenda nota="As mensagens saem pelo chip de Qualificação, assinadas com o seu nome." />

      {/* PASSO 1 */}
      <Etapa numero={1} titulo="Agora, ao agendar" feito>
        <div className="grid gap-3 md:grid-cols-2">
          <Mensagem para="cliente" titulo="Confirmação da visita (MSG 1)" envio={m.msg1} carregando={guia.isLoading}
            quando="Sai agora. Fora das 8h–20h30, sai às 8h do dia seguinte." onCopiar={() => copiar('msg1', 'cliente')} />
          <Mensagem para="corretor" nome={primeiro} titulo="Chamado SIM/NÃO (MSG 2A)" envio={m.msg2a} carregando={guia.isLoading}
            quando="Sai agora, a qualquer hora." onCopiar={() => copiar('msg2a', 'corretor')} />
        </div>
      </Etapa>

      <Seta />

      {/* PASSO 2 */}
      <Etapa numero={2} titulo={`Espere a resposta de ${primeiro} (até ${prazo} min)`}
        selo={aceitou ? <Selo tom="ok">Ele aceitou</Selo> : recusou ? <Selo tom="ruim">Ele recusou</Selo> : <Selo tom="espera">Aguardando resposta</Selo>}>
        <div className="grid gap-3 lg:grid-cols-3">
          <Caminho tom="ok" icone={ThumbsUp} titulo="Respondeu SIM" ativo={aceitou}>
            <Passo quem="connect">Registra o aceite sozinho e te avisa. A visita vira <strong>Agendada</strong>.</Passo>
            <Passo quem="connect">Manda ao <strong>corretor</strong> a confirmação com o manual (MSG 2B).</Passo>
            <Passo quem="connect">
              Manda ao <strong>corretor</strong> o contato do cliente (WhatsApp) e o perfil (MSG 2C), para ele chamar o cliente.
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <StatusEnvio envio={m.msg2c} carregando={guia.isLoading} />
                <Button size="sm" variant="outline" className="h-7" disabled={!m.msg2c} onClick={() => copiar('msg2c', 'corretor')}><Copy /> Copiar contato</Button>
              </span>
            </Passo>
            <Passo quem="connect">{reagendada
              ? <>Manda ao <strong>cliente</strong> “Sua visita foi remarcada”, com a nova data.</>
              : <>Manda ao <strong>cliente</strong> quem é o corretor (MSG 3).</>}</Passo>
            {grupoAuto ? (
            <Passo quem="connect">
              Manda no <strong>grupo da equipe</strong> o “+1 visita agendada” (MSG 4).
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <StatusEnvio envio={envioDoGrupo(avisoGrupo)} carregando={carregandoGrupo} semEnvio={aceitou ? 'não saiu sozinho: copie e mande no grupo' : 'sai quando ele aceitar'} />
                {(avisoGrupo?.status === 'erro' || (aceitou && !avisoGrupo && !carregandoGrupo)) && (
                  <Button size="sm" variant="outline" className="h-7" disabled={!m.msg4} onClick={() => copiar('msg4', 'grupo')}><Copy /> Copiar MSG 4</Button>
                )}
              </span>
            </Passo>
            ) : (
            <Passo quem="voce">
              Copie e mande no <strong>grupo da equipe</strong> o “+1 visita agendada” (MSG 4).
              <Button size="sm" variant="outline" className="mt-1.5 h-7" disabled={!m.msg4} onClick={() => copiar('msg4', 'grupo')}><Copy /> Copiar MSG 4</Button>
            </Passo>
            )}
          </Caminho>
          <Caminho tom="ruim" icone={ThumbsDown} titulo="Respondeu NÃO" ativo={recusou}>
            <Passo quem="connect">Registra a recusa sozinho e te avisa.</Passo>
            <Passo quem="voce">Abra a visita e, em <strong>Escolha o próximo corretor</strong>, clique em <strong>Convidar</strong>.</Passo>
            <Passo quem="connect">Manda o chamado SIM/NÃO ao novo corretor. O passo 2 recomeça.</Passo>
          </Caminho>
          <Caminho tom="espera" icone={Clock} titulo={`Não respondeu em ${prazo} min`}>
            <Passo quem="voce">Ligue para {primeiro}.</Passo>
            <Passo quem="voce">
              Respondeu por ligação, áudio ou outra frase? Abra a visita e clique em <strong>SIM, aceitou</strong> ou <strong>NÃO, recusou</strong>. O resto acontece como nos outros caminhos.
            </Passo>
            <Passo quem="voce">Não atendeu? Em <strong>Escolher outro corretor</strong>, convide o próximo.</Passo>
          </Caminho>
        </div>
      </Etapa>

      <Seta />

      {/* PASSO 3 */}
      <Etapa numero={3} titulo="Depois do SIM, até o dia da visita">
        <ol className="space-y-2">
          <Linha quem="connect" icone={UserRound}>
            Lembra o <strong>cliente</strong> sozinho: 3 dias antes e na véspera (às 10h), no dia (pela manhã) e 30 min antes, sempre com o endereço do encontro.
          </Linha>
          <Linha quem="voce" icone={PhoneCall}>
            Na véspera aparece em <strong>Hoje</strong> a tarefa <strong>Confirmar visita (D-1)</strong>: mande ao corretor o lembrete “Visita amanhã”. O cliente recebe o dele sozinho e, se responder confirmando, a tarefa fecha sozinha.
            <Button size="sm" variant="outline" className="ml-2 h-7" disabled={!m.d1_corretor} onClick={() => copiar('d1_corretor', 'corretor')}><Copy /> Copiar lembrete do corretor</Button>
          </Linha>
          <Linha quem="voce" icone={Users}>
            No dia, a tarefa <strong>Confirmar visita de hoje (D0)</strong> também é sua (fecha sozinha se o cliente confirmar). Depois da visita, o <strong>closer</strong> registra <strong>como foi</strong> (com {primeiro}, que não tem o app). Se foi realizada, o Connect pede a avaliação ao cliente.
          </Linha>
        </ol>
      </Etapa>

      <DialogFooter className="mt-2 gap-2 sm:gap-2">
        <Button variant="outline" onClick={() => { abrirVisita(visitaId); fechar(); }}>Abrir a visita</Button>
        <Button onClick={fechar}><Check /> Entendi</Button>
      </DialogFooter>
    </>
  );
}


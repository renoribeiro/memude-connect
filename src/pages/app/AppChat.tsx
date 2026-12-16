import { useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AlarmClockPlus, Building2, ChevronDown, Info, LifeBuoy, MoreVertical, StickyNote } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NovoLembrete } from '@/components/app/NovoLembrete';
import { useTelaLarga } from '@/hooks/useTelaLarga';
import { PedirAjuda } from '@/components/app/PedirAjuda';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { ChatConversa } from '@/components/conversas/ChatConversa';
import { PainelCliente } from '@/components/conversas/PainelCliente';
import { RotuloIA } from '@/components/conversas/pecas';
import { ImoveisParaCliente } from '@/components/app/ImoveisParaCliente';
import { useQueryClient } from '@tanstack/react-query';
import { useConversa } from '@/hooks/conversas/dados';
import { useMinhasVisitas } from '@/hooks/conversas/app';
import { useAuth } from '@/hooks/useAuth';
import { diaRotulo } from '@/lib/conversas/agenda';

export default function AppChat() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, profile } = useAuth();
  const { data: conv, isLoading, isError } = useConversa(id ?? null, 30_000);
  const { data: visitas = [] } = useMinhasVisitas();
  const [painel, setPainel] = useState<'ficha' | 'imoveis' | null>(null);
  const larga = useTelaLarga();
  const [lembrete, setLembrete] = useState(false);
  const [ajuda, setAjuda] = useState(false);
  // Nota interna só pelo menu (longe do polegar que envia): a caixa mostra a faixa "o cliente NÃO vê"
  const [nota, setNota] = useState(false);

  const lead = conv?.leads as unknown as { nome?: string } | null;
  // O corretor não vê o telefone do cliente (o atendimento fica no WhatsApp da MeMude)
  const nome = lead?.nome || conv?.nome_contato || 'Cliente';
  const leadId = (conv as { lead_id?: string | null } | null | undefined)?.lead_id ?? null;
  // Primeira mensagem: modelo de apresentação com o nome do corretor, o empreendimento e o dia da visita
  const apresentacao = useMemo(() => {
    if (!conv) return null;
    const v = leadId ? visitas.find((x) => x.lead_id === leadId) : undefined;
    const emp = (v?.empreendimentos as { nome?: string } | null)?.nome;
    const quando = v ? `${diaRotulo(v.data_visita).toLowerCase()} às ${String(v.horario_visita).slice(0, 5)}` : null;
    const eu = profile?.first_name ? `Aqui é ${profile.first_name}, corretor parceiro da MeMude.` : 'Sou o corretor parceiro da MeMude.';
    const visita = emp && quando ? ` Vou te acompanhar na visita ao ${emp}, ${quando}.` : ' A partir de agora eu te acompanho por aqui.';
    return `Olá, ${nome.split(' ')[0]}! ${eu}${visita} Qualquer dúvida, é só me chamar.`;
  }, [conv, leadId, visitas, profile?.first_name, nome]);

  // Conversa que não é (mais) do corretor some da lista: volta para o início
  const location = useLocation();
  const qc = useQueryClient();
  // Só sai do chat se a conversa não existe mais para o corretor (erro de rede momentâneo não expulsa)
  const sumiu = !isLoading && !isError && conv === null;
  // Transferida: recarrega a lista antes de voltar, para ela não continuar aparecendo lá
  useEffect(() => { if (sumiu) qc.invalidateQueries({ queryKey: ['conversas', 'lista'] }); }, [sumiu, qc]);
  if (!id || sumiu) return <Navigate to="/app/conversas" replace />;
  const numero = conv?.conv_numeros as unknown as { nome?: string; status?: string } | null;
  // Aberto direto pela notificação não há tela anterior no app: volta para Conversas
  const voltar = () => (location.key === 'default' ? navigate('/app/conversas') : navigate(-1));
  const minha = !conv || conv.dono_id === user?.id;

  return (
    <>
      <ChatConversa key={id} conversaId={id} nome={conv ? nome : '…'} foto={conv?.foto_url} telefone="" etapa={conv?.etapa ?? 'novo'}
        subtitulo={numero?.status && numero.status !== 'aberto' ? 'WhatsApp da MeMude desconectado' : 'Pelo WhatsApp da MeMude'}
        numeroNome={numero?.nome} numeroStatus={numero?.status} podeResponder={minha} lerNoWhatsApp={!!conv && conv.dono_id === user?.id}
        compacto aoVoltar={larga ? undefined : voltar} aoAbrirFicha={() => setPainel('ficha')}
        notaInterna={nota} aoSairNota={() => setNota(false)} apresentacao={apresentacao}
        topo={conv ? <ResumoAnterior conv={conv as unknown as ConvResumo} /> : undefined}
        acoes={larga ? (
          // Computador: espaço sobra, todas as ações à vista
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="sm" className="h-11 rounded-full text-mm-roxo" onClick={() => setAjuda(true)}><LifeBuoy className="h-4 w-4" /> Pedir ajuda</Button>
            <Button variant="ghost" size="sm" className="h-11 rounded-full" onClick={() => setLembrete(true)}><AlarmClockPlus className="h-4 w-4" /> Lembrete</Button>
            <Button variant="ghost" size="sm" className="h-11 rounded-full" onClick={() => setPainel('imoveis')}><Building2 className="h-4 w-4" /> Imóveis</Button>
            {minha && <Button variant="ghost" size="sm" className="h-11 rounded-full" onClick={() => setNota(true)}><StickyNote className="h-4 w-4" /> Nota interna</Button>}
            <Button variant="ghost" size="sm" className="h-11 rounded-full" onClick={() => setPainel('ficha')}><Info className="h-4 w-4" /> Ficha</Button>
          </div>
        ) : (
          // Celular: a ficha à vista e o resto no menu (o nome do cliente não fica cortado)
          <div className="flex shrink-0">
            <Button variant="ghost" size="icon" className="h-11 w-11 rounded-full" onClick={() => setPainel('ficha')} aria-label="Ficha do cliente">
              <Info className="h-5 w-5" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-11 w-11 rounded-full" aria-label="Mais ações"><MoreVertical className="h-5 w-5" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="tema-memude w-60">
                <DropdownMenuItem className="h-11 gap-3 text-[15px]" onSelect={() => setPainel('imoveis')}><Building2 className="h-5 w-5" /> Imóveis para enviar</DropdownMenuItem>
                <DropdownMenuItem className="h-11 gap-3 text-[15px]" onSelect={() => setLembrete(true)}><AlarmClockPlus className="h-5 w-5" /> Criar lembrete</DropdownMenuItem>
                {minha && <DropdownMenuItem className="h-11 gap-3 text-[15px]" onSelect={() => setNota(true)}><StickyNote className="h-5 w-5" /> Escrever nota interna</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuItem className="h-11 gap-3 text-[15px] font-semibold text-mm-roxo" onSelect={() => setAjuda(true)}><LifeBuoy className="h-5 w-5" /> Pedir ajuda à equipe</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )} />
      <PedirAjuda aberto={ajuda} aoFechar={() => setAjuda(false)} conversaId={id} />
      <NovoLembrete aberto={lembrete} aoFechar={() => setLembrete(false)} conversaId={id} nomeCliente={conv ? nome : null} />
      <Drawer open={!!painel} onOpenChange={(v) => !v && setPainel(null)}>
        <DrawerContent className="tema-memude max-h-[88dvh] bg-card">
          <DrawerTitle className="sr-only">{painel === 'imoveis' ? 'Imóveis' : 'Ficha do cliente'}</DrawerTitle>
          <div className="overflow-y-auto pb-[env(safe-area-inset-bottom)]">
            {painel === 'ficha' && <PainelCliente conversaId={id} equipe={false} />}
            {painel === 'imoveis' && <ImoveisParaCliente conversaId={id} aoEnviar={() => setPainel(null)} />}
          </div>
        </DrawerContent>
      </Drawer>
    </>
  );
}

const CAMPOS: [string, string][] = [['renda', 'Renda'], ['entrada_fgts', 'Entrada/FGTS'], ['prazo', 'Prazo'], ['finalidade', 'Finalidade'], ['regiao', 'Região']];
type ConvResumo = { resumo_ia: string | null; ia_falta?: string | null; leads?: { qualificacao?: Record<string, unknown> | null } | null };

/**
 * O corretor não vê o atendimento da equipe antes dele (privacidade): recebe o resumo da IA e o que já se sabe do cliente.
 * É o único lugar do app com esse resumo (a ficha não repete).
 */
function ResumoAnterior({ conv }: { conv: ConvResumo }) {
  const q = conv.leads?.qualificacao ?? {};
  const campos = CAMPOS.filter(([k]) => typeof q[k] === 'string' && q[k]);
  return (
    <details open className="group mx-auto mb-3 max-w-md rounded-2xl border border-mm-borda-suave bg-card p-3.5 text-left">
      <summary className="flex min-h-[28px] cursor-pointer list-none items-center gap-2 text-[13px] font-extrabold text-primary">
        Resumo do atendimento antes de você <RotuloIA />
        <ChevronDown className="ml-auto h-4 w-4 transition group-open:rotate-180" aria-hidden />
      </summary>
      <p className="mt-2 text-[15px] leading-relaxed">{conv.resumo_ia ?? 'Ainda sem resumo. Use a ficha do cliente para ver o que já se sabe.'}</p>
      {conv.ia_falta && <p className="mt-1.5 text-[13px]"><strong>Próximo passo:</strong> {conv.ia_falta}</p>}
      {campos.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {campos.map(([k, rotulo]) => (
            <span key={k} className="rounded-full bg-mm-lilas px-2.5 py-1 text-[13px] font-semibold text-primary">{rotulo}: {String(q[k])}</span>
          ))}
        </div>
      )}
      <p className="mt-2.5 text-[11px] text-muted-foreground">Por privacidade, a conversa da equipe com o cliente antes de você não aparece aqui.</p>
    </details>
  );
}

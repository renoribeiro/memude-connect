import { useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AlarmClockPlus, Building2, ChevronDown, Info, LifeBuoy, MoreVertical, Sparkles } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NovoLembrete } from '@/components/app/NovoLembrete';
import { useTelaLarga } from '@/hooks/useTelaLarga';
import { PedirAjuda } from '@/components/app/PedirAjuda';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { ChatConversa } from '@/components/conversas/ChatConversa';
import { PainelCliente } from '@/components/conversas/PainelCliente';
import { ImoveisParaCliente } from '@/components/app/ImoveisParaCliente';
import { useConversa } from '@/hooks/conversas/dados';
import { useAuth } from '@/hooks/useAuth';

export default function AppChat() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: conv, isLoading, isError } = useConversa(id ?? null, 30_000);
  const [painel, setPainel] = useState<'ficha' | 'imoveis' | null>(null);
  const larga = useTelaLarga();
  const [lembrete, setLembrete] = useState(false);
  const [ajuda, setAjuda] = useState(false);

  // Conversa que não é (mais) do corretor some da lista: volta para o início
  const location = useLocation();
  // Só sai do chat se a conversa não existe mais para o corretor (erro de rede momentâneo não expulsa)
  if (!id || (!isLoading && !isError && conv === null)) return <Navigate to="/app/conversas" replace />;
  const lead = conv?.leads as unknown as { nome?: string } | null;
  const numero = conv?.conv_numeros as unknown as { nome?: string; status?: string } | null;
  // O corretor não vê o telefone do cliente (o atendimento fica no WhatsApp da MeMude)
  const nome = lead?.nome || conv?.nome_contato || 'Cliente';
  // Aberto direto pela notificação não há tela anterior no app: volta para Conversas
  const voltar = () => (location.key === 'default' ? navigate('/app/conversas') : navigate(-1));

  return (
    <>
      <ChatConversa key={id} conversaId={id} nome={conv ? nome : '…'} foto={conv?.foto_url} telefone="" etapa={conv?.etapa ?? 'novo'}
        subtitulo={numero?.status && numero.status !== 'aberto' ? 'WhatsApp da MeMude desconectado' : 'Pelo WhatsApp da MeMude'}
        numeroNome={numero?.nome} numeroStatus={numero?.status} podeResponder={!conv || conv.dono_id === user?.id} lerNoWhatsApp={!!conv && conv.dono_id === user?.id}
        compacto aoVoltar={larga ? undefined : voltar} aoAbrirFicha={() => setPainel('ficha')}
        topo={conv ? <ResumoAnterior conv={conv as unknown as ConvResumo} /> : undefined}
        acoes={larga ? (
          // Computador: espaço sobra, todas as ações à vista
          <div className="flex shrink-0 items-center gap-1">
            <Button variant="ghost" size="sm" className="h-9 rounded-full text-mm-roxo" onClick={() => setAjuda(true)}><LifeBuoy className="h-4 w-4" /> Pedir ajuda</Button>
            <Button variant="ghost" size="sm" className="h-9 rounded-full" onClick={() => setLembrete(true)}><AlarmClockPlus className="h-4 w-4" /> Lembrete</Button>
            <Button variant="ghost" size="sm" className="h-9 rounded-full" onClick={() => setPainel('imoveis')}><Building2 className="h-4 w-4" /> Imóveis</Button>
            <Button variant="ghost" size="sm" className="h-9 rounded-full" onClick={() => setPainel('ficha')}><Info className="h-4 w-4" /> Ficha</Button>
          </div>
        ) : (
          // Celular: a ficha à vista e o resto no menu (o nome do cliente não fica cortado)
          <div className="flex shrink-0">
            <Button variant="ghost" size="icon" className="h-10 w-10 rounded-full" onClick={() => setPainel('ficha')} aria-label="Ficha do cliente">
              <Info className="h-5 w-5" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-10 w-10 rounded-full" aria-label="Mais ações"><MoreVertical className="h-5 w-5" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="tema-memude w-56">
                <DropdownMenuItem className="h-11 gap-3 text-[15px] font-semibold text-mm-roxo" onSelect={() => setAjuda(true)}><LifeBuoy className="h-5 w-5" /> Pedir ajuda ao closer</DropdownMenuItem>
                <DropdownMenuItem className="h-11 gap-3 text-[15px]" onSelect={() => setLembrete(true)}><AlarmClockPlus className="h-5 w-5" /> Criar lembrete</DropdownMenuItem>
                <DropdownMenuItem className="h-11 gap-3 text-[15px]" onSelect={() => setPainel('imoveis')}><Building2 className="h-5 w-5" /> Imóveis para enviar</DropdownMenuItem>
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

/** O corretor não vê o atendimento da SDR (privacidade): recebe o resumo da IA e o que já se sabe do cliente. */
function ResumoAnterior({ conv }: { conv: ConvResumo }) {
  const q = conv.leads?.qualificacao ?? {};
  const campos = CAMPOS.filter(([k]) => typeof q[k] === 'string' && q[k]);
  return (
    <details open className="group mx-auto mb-3 max-w-md rounded-2xl border border-mm-borda-suave bg-card p-3.5 text-left shadow-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-[13px] font-extrabold text-primary">
        <Sparkles className="h-4 w-4" aria-hidden /> Resumo do atendimento antes de você
        <ChevronDown className="ml-auto h-4 w-4 transition group-open:rotate-180" aria-hidden />
      </summary>
      <p className="mt-2 text-[14px] leading-relaxed">{conv.resumo_ia ?? 'A IA ainda não resumiu esta conversa. Use a ficha do cliente para ver o que já se sabe.'}</p>
      {conv.ia_falta && <p className="mt-1.5 text-[13px]"><strong>Próximo passo:</strong> {conv.ia_falta}</p>}
      {campos.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {campos.map(([k, rotulo]) => (
            <span key={k} className="rounded-full bg-mm-lilas px-2.5 py-1 text-[12px] font-semibold text-primary">{rotulo}: {String(q[k])}</span>
          ))}
        </div>
      )}
      <p className="mt-2.5 text-[11px] text-muted-foreground">Por privacidade, a conversa da equipe com o cliente antes de você não aparece aqui.</p>
    </details>
  );
}

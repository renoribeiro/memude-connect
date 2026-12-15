import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlarmClock, Archive, ArchiveRestore, ArrowRightLeft, Building2, CalendarDays, CalendarPlus, Check, ClipboardList, Copy, ExternalLink, Hand, History,
  Loader2, MoreHorizontal, MoveRight, Pencil, Sparkles, UserRoundPlus, X,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { VisitasDoCliente } from '@/components/comercial/VisitasDoCliente';
import { usePedirEquipe } from '@/hooks/conversas/app';
import { AgendarVisitaDialog } from '@/components/comercial/AgendarVisitaDialog';
import { PerfilCliente } from '@/components/comercial/PerfilCliente';
import { haQuanto, telefoneLegivel } from '@/lib/conversas/formato';
import { ETAPAS, MOVER_A_MAO_CORRETOR, PAPEL_CORRETOR, PAPEL_DONO, rotuloEtapaCorretor, TIPO_ALERTA, type Sugestao } from '@/lib/conversas/tipos';
import {
  useAlertas, useArquivar, useAssumir, useConversa, useDecidirSugestao, useFunilConversa, useHistoricoDono, useMoverEtapa, useMoverFunil,
  useRenomear, useResolverAlerta, useSugestoes,
} from '@/hooks/conversas/dados';
import { useAuth } from '@/hooks/useAuth';
import { AvatarContato, EtapaBadge, RotuloIA, Temperatura } from './pecas';
import { TransferirDialog } from './TransferirDialog';
import { EtiquetasDaConversa } from './Etiquetas';
import { VincularLead } from './VincularLead';
import { BotaoAgendarTarefa } from '@/components/comercial/AgendarTarefaDialog';
import { TipoContato } from './TipoContato';

const ICONE: Record<string, typeof Sparkles> = { crm: ClipboardList, etapa: MoveRight, lembrete: AlarmClock, empreendimento: Building2, resposta: Sparkles };
const ROTULO_CAMPO: Record<string, string> = {
  renda: 'Renda', entrada_fgts: 'Entrada/FGTS', prazo: 'Prazo', finalidade: 'Finalidade', regiao: 'Região', status_atendimento: 'Status',
};
const moeda = (v: number | null | undefined) => (v ? v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }) : null);

function CartaoSugestao({ s }: { s: Sugestao }) {
  const decidir = useDecidirSugestao();
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const Icone = ICONE[s.tipo] ?? Sparkles;
  const c = (s.conteudo ?? {}) as Record<string, unknown>;
  const ocupado = decidir.isPending;
  const campos = s.tipo === 'crm'
    ? [...(c.status_atendimento ? [['status_atendimento', String(c.status_atendimento)]] : []),
      ...Object.entries((c.qualificacao ?? {}) as Record<string, string>)]
    : [];
  const itens = s.tipo === 'empreendimento' ? (c.itens as { id: string; nome: string; valor_min: number | null; afinidade: number }[] ?? []) : [];

  return (
    <div className="rounded-2xl border border-mm-borda-suave bg-card p-3">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 rounded-lg bg-mm-lilas p-1 text-primary"><Icone className="h-3.5 w-3.5" aria-hidden /></span>
        <p className="flex-1 text-sm font-bold leading-snug">{s.titulo}</p>
      </div>
      {campos.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-xl bg-muted p-2.5 text-xs">
          {campos.map(([k, v]) => (
            <div key={k} className="contents"><dt className="text-muted-foreground">{ROTULO_CAMPO[k] ?? k}</dt><dd className="font-bold">{v}</dd></div>
          ))}
        </dl>
      )}
      {s.tipo === 'lembrete' && Boolean(c.quando) && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Fortaleza', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(String(c.quando)))}
          {' · vai para a sua agenda'}
        </p>
      )}
      {itens.length > 0 && (
        <div className="mt-2 space-y-1" role="radiogroup" aria-label="Imóveis sugeridos">
          {itens.map((i) => (
            <button key={i.id} type="button" role="radio" aria-checked={escolhido === i.id} onClick={() => setEscolhido(i.id)}
              className={cn('flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition',
                escolhido === i.id ? 'border-primary bg-mm-lilas' : 'border-mm-borda-suave hover:bg-muted')}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{i.nome}</span>
                {moeda(i.valor_min) && <span className="text-muted-foreground">a partir de <span className="preco text-primary">{moeda(i.valor_min)}</span></span>}
              </span>
              <span className="shrink-0 rounded-full bg-mm-sucesso-fundo px-1.5 py-0.5 text-[11px] font-extrabold text-mm-sucesso tabular-nums">{i.afinidade}%</span>
            </button>
          ))}
        </div>
      )}
      <div className="mt-2.5 flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" className="h-8" disabled={ocupado} onClick={() => decidir.mutate({ id: s.id, aceitar: false })}>
          <X className="h-3.5 w-3.5" /> Descartar
        </Button>
        <Button size="sm" variant="acao" className="h-8" disabled={ocupado || (s.tipo === 'empreendimento' && !escolhido)}
          onClick={() => decidir.mutate({ id: s.id, aceitar: true, valor: s.tipo === 'empreendimento' ? { ...c, escolhido } : undefined })}>
          {ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
          {s.tipo === 'empreendimento' ? 'Definir interesse' : s.tipo === 'lembrete' ? 'Criar lembrete' : 'Aplicar'}
        </Button>
      </div>
    </div>
  );
}

function Secao({ titulo, icone: Icone, ia, children, extra }: { titulo: string; icone?: typeof Sparkles; ia?: boolean; children: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-[15px] text-foreground">
        {Icone && <Icone className="h-4 w-4 text-primary" aria-hidden />} {titulo} {ia && <RotuloIA />} {extra && <span className="ml-auto font-normal tracking-normal">{extra}</span>}
      </h3>
      {children}
    </section>
  );
}

/** Ficha da conversa: cliente, IA, alertas e ações (direita no computador, gaveta no celular). */
export function PainelCliente({ conversaId, equipe, aoGerenciarEtiquetas }: {
  conversaId: string; equipe: boolean;
  /** Equipe: abre a janela "Etiquetas da equipe". */
  aoGerenciarEtiquetas?: () => void;
}) {
  const { user } = useAuth();
  const { data: conv, isLoading } = useConversa(conversaId);
  const { data: sugestoes = [] } = useSugestoes(conversaId);
  const { data: alertas = [] } = useAlertas();
  const { data: historico = [] } = useHistoricoDono(conversaId);
  const assumir = useAssumir();
  const arquivar = useArquivar();
  const mover = useMoverEtapa();
  const { data: funil } = useFunilConversa(conversaId);
  const moverFunil = useMoverFunil();
  const resolver = useResolverAlerta();
  const [transferindo, setTransferindo] = useState(false);
  const [agendando, setAgendando] = useState(false);
  const pedir = usePedirEquipe();
  const [pedindoVisita, setPedindoVisita] = useState(false);
  const [pedidoVisita, setPedidoVisita] = useState('');
  const renomear = useRenomear();
  const [nomeNovo, setNomeNovo] = useState<string | null>(null);

  if (isLoading || !conv) {
    return <div className="space-y-3 p-4"><Skeleton className="mx-auto h-20 w-20 rounded-full" /><Skeleton className="h-5 w-2/3 mx-auto" /><Skeleton className="h-24 w-full" /></div>;
  }
  const lead = conv.leads as unknown as { id: string; nome: string; status_atendimento: string | null; empreendimento_id: string | null; fonte: string | null; observacoes: string | null; empreendimentos: { nome: string } | null } | null;
  const numero = conv.conv_numeros as unknown as { nome: string; status: string } | null;
  const nome = lead?.nome || conv.nome_contato || (equipe ? telefoneLegivel(conv.telefone) : 'Cliente');
  const minha = conv.dono_id === user?.id;
  const meusAlertas = alertas.filter((a) => a.conversa_id === conversaId);
  const outras = sugestoes.filter((s) => s.tipo !== 'resposta');

  const copiar = () => navigator.clipboard.writeText(telefoneLegivel(conv.telefone)).then(() => toast.success('Telefone copiado'));

  return (
    <div className="space-y-5 p-4">
      <div className="text-center">
        <AvatarContato nome={nome} chave={conversaId} foto={conv?.foto_url} tamanho="xl" className="mx-auto" />
        {nomeNovo !== null ? (
          <form className="mx-auto mt-2 flex max-w-xs items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              const limpo = nomeNovo.trim();
              if (limpo.length < 2 || renomear.isPending) return;
              if (limpo === nome) { setNomeNovo(null); return; }
              renomear.mutate({ id: conversaId, nome: limpo }, { onSuccess: () => setNomeNovo(null) });
            }}>
            <Input autoFocus value={nomeNovo} maxLength={120} aria-label="Nome do cliente" className="h-9 text-center"
              onChange={(e) => setNomeNovo(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setNomeNovo(null)} />
            <Button type="submit" size="icon" className="h-9 w-9 shrink-0" disabled={nomeNovo.trim().length < 2 || renomear.isPending} aria-label="Salvar nome">
              {renomear.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            </Button>
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" onClick={() => setNomeNovo(null)} aria-label="Cancelar">
              <X className="h-4 w-4" />
            </Button>
          </form>
        ) : (
          <h2 className="mt-2 flex items-center justify-center gap-1 text-xl leading-tight">
            {nome}
            {equipe && !(conv as { anotacoes?: boolean }).anotacoes && (
              <button type="button" onClick={() => setNomeNovo(lead?.nome || conv.nome_contato || '')} title="Renomear cliente"
                className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-primary" aria-label="Renomear cliente">
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </h2>
        )}
        {/* Telefone só para a equipe: o corretor atende pelo WhatsApp da MeMude */}
        {equipe && (
          <button type="button" onClick={copiar} className="mt-0.5 inline-flex items-center gap-1 rounded-md px-1 text-sm text-muted-foreground hover:text-primary">
            {telefoneLegivel(conv.telefone)} <Copy className="h-3 w-3" aria-label="Copiar telefone" />
          </button>
        )}
        <div className="mt-2 flex items-center justify-center gap-3 text-xs text-muted-foreground">
          <Temperatura valor={conv.temperatura} comRotulo />
          {numero && <span>via {numero.nome}</span>}
        </div>
      </div>

      {/* Corretor: o que ele pode fazer pelo cliente (sem o jargão da equipe); arquivar fica no menu */}
      {!equipe && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <Button variant="contorno" className="h-11 flex-1" onClick={() => setPedindoVisita((v) => !v)} aria-expanded={pedindoVisita}>
              <CalendarDays className="h-4 w-4" /> Pedir nova visita
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" className="h-11 w-11 shrink-0 rounded-full" aria-label="Mais ações"><MoreHorizontal className="h-5 w-5" /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="tema-memude w-56">
                <DropdownMenuItem className="h-11 gap-3 text-[15px]" disabled={arquivar.isPending}
                  onSelect={() => arquivar.mutate({ id: conversaId, arquivar: !conv.arquivada })}>
                  {conv.arquivada ? <ArchiveRestore className="h-5 w-5" /> : <Archive className="h-5 w-5" />} {conv.arquivada ? 'Desarquivar conversa' : 'Arquivar conversa'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {pedindoVisita && (
            <div className="space-y-2 rounded-2xl bg-muted p-3">
              <label htmlFor="pedido-visita" className="text-[13px] font-bold">O que o cliente quer ver? (opcional)</label>
              <Textarea id="pedido-visita" rows={2} maxLength={300} value={pedidoVisita} onChange={(e) => setPedidoVisita(e.target.value)}
                placeholder="Ex.: quer outra opção com 3 quartos, perto do trabalho" className="text-base" />
              <Button variant="contorno" className="h-11 w-full" disabled={pedir.isPending}
                onClick={() => pedir.mutate({
                  conversaId,
                  texto: `Pedido de nova visita para ${nome}.${pedidoVisita.trim() ? ` O que o cliente quer: ${pedidoVisita.trim()}.` : ''} Por favor, agendem e me mandem o convite.`,
                  aviso: 'Pedido enviado. A equipe da MeMude agenda a nova visita e você recebe o convite no app.',
                }, { onSuccess: () => { setPedindoVisita(false); setPedidoVisita(''); } })}>
                {pedir.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Enviar pedido à equipe
              </Button>
            </div>
          )}
        </div>
      )}

      {equipe && (
      <div className="grid grid-cols-2 gap-2">
        {equipe && !minha && (
          <Button variant="contorno" size="sm" className="h-10" onClick={() => assumir.mutate(conversaId)} disabled={assumir.isPending}>
            <Hand className="h-4 w-4" /> Assumir
          </Button>
        )}
        {equipe && (
          <Button variant="outline" size="sm" className="h-10" onClick={() => setTransferindo(true)}>
            <ArrowRightLeft className="h-4 w-4" /> Transferir
          </Button>
        )}
        {lead && equipe && (
          <Button variant="outline" size="sm" className="h-10" onClick={() => setAgendando(true)}>
            <CalendarPlus className="h-4 w-4" /> Agendar visita
          </Button>
        )}
        {equipe && !(conv as { anotacoes?: boolean }).anotacoes && (
          <BotaoAgendarTarefa size="sm" className="h-10" conversaId={conversaId} lead={lead ? { id: lead.id, nome: lead.nome } : null} />
        )}
        <Button variant="outline" size="sm" className="h-10" disabled={arquivar.isPending}
          onClick={() => arquivar.mutate({ id: conversaId, arquivar: !conv.arquivada })}>
          {conv.arquivada ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />} {conv.arquivada ? 'Desarquivar' : 'Arquivar'}
        </Button>
      </div>
      )}

      {/* Etiquetas são só da equipe: o corretor parceiro não vê */}
      {equipe && <EtiquetasDaConversa conversaId={conversaId} aoGerenciar={aoGerenciarEtiquetas} />}

      {/* Só cliente vai para Leads: corretor, equipe, fornecedor e parceiro ficam só nas Conversas */}
      {equipe && !(conv as { anotacoes?: boolean }).anotacoes && <TipoContato conversaId={conversaId} />}

      {/* Corretor: etapa atual; à mão só Documentação e Sem interesse (o resto anda sozinho, igual à tela Clientes) */}
      {!equipe && (
        <div className="space-y-2">
          <p className="flex items-center gap-2 text-[13px] font-bold text-muted-foreground">Etapa <EtapaBadge etapa={conv.etapa} corretor /></p>
          {minha && conv.etapa !== 'vendido' && (
            <div className="flex flex-wrap gap-2">
              {MOVER_A_MAO_CORRETOR.filter((e) => e !== conv.etapa).map((e) => (
                <Button key={e} variant="outline" className="h-11" disabled={mover.isPending} onClick={() => mover.mutate({ id: conversaId, etapa: e })}>
                  Mover para {rotuloEtapaCorretor(e)}
                </Button>
              ))}
            </div>
          )}
          <p className="text-[13px] text-muted-foreground">As outras etapas mudam sozinhas com a visita e a venda.</p>
        </div>
      )}

      {!equipe ? null : funil?.fase ? (
        <div className="space-y-1.5">
          <label htmlFor="etapa-conversa" className="text-[13px] font-semibold">
            {funil.fase === 'kanban' ? 'Etapa no CRM (Kanban)' : 'Status do lead'}
          </label>
          <Select value={funil.etapa ?? undefined} disabled={!funil.pode_mover || moverFunil.isPending}
            onValueChange={(v) => moverFunil.mutate({ id: conversaId, etapa: v })}>
            <SelectTrigger id="etapa-conversa" className="h-12 font-semibold"><SelectValue /></SelectTrigger>
            <SelectContent className="tema-memude rounded-2xl">
              {funil.opcoes.map((o) => (
                <SelectItem key={o.nome} value={o.nome} disabled={o.bloqueada && o.nome !== funil.etapa}>
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-primary" style={o.cor ? { backgroundColor: o.cor } : undefined} />
                    {o.nome}{o.bloqueada ? ' (pelo botão VENDIDO no CRM)' : ''}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground">
            Com {PAPEL_DONO[conv.dono_papel] ?? conv.dono_papel}{minha ? ' (você)' : ''}.{' '}
            {funil.fase === 'kanban'
              ? 'É o mesmo card do CRM: anda sozinho com a visita, a venda e a IA.'
              : 'São as etapas da planilha de leads. Ao agendar a visita, o cliente passa para o funil do CRM.'}
          </p>
        </div>
      ) : (
      <div className="space-y-1.5">
        <label htmlFor="etapa-conversa" className="text-[13px] font-semibold">Etapa</label>
        <Select value={conv.etapa} onValueChange={(v) => mover.mutate({ id: conversaId, etapa: v })}>
          <SelectTrigger id="etapa-conversa" className="h-12 font-semibold"><SelectValue /></SelectTrigger>
          <SelectContent className="tema-memude rounded-2xl">
            {ETAPAS.map((e) => (
              <SelectItem key={e.valor} value={e.valor}>
                <span className="flex items-center gap-2"><span className={cn('h-2 w-2 rounded-full', e.ponto)} />{e.rotulo}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-[11px] text-muted-foreground">
          Com {PAPEL_DONO[conv.dono_papel] ?? conv.dono_papel}{minha ? ' (você)' : ''}. Vincule a conversa a um lead para usar o funil.
        </p>
      </div>
      )}

      {meusAlertas.length > 0 && (
        <Secao titulo="Alertas" icone={AlarmClock}>
          {meusAlertas.map((a) => (
            <div key={a.id} className={cn('flex items-start gap-2 rounded-[14px] border p-2.5 text-sm',
              TIPO_ALERTA[a.tipo]?.tom === 'sucesso' ? 'border-mm-sucesso/20 bg-mm-sucesso-fundo' : 'border-mm-borda-rosa bg-mm-rosa-palido')}>
              <div className="min-w-0 flex-1">
                <p className={cn('font-bold', TIPO_ALERTA[a.tipo]?.tom === 'sucesso' ? 'text-mm-sucesso' : 'text-mm-rosa-texto')}>{TIPO_ALERTA[a.tipo]?.rotulo ?? a.tipo}</p>
                <p className="text-xs text-muted-foreground">{a.detalhe ?? a.titulo} · {haQuanto(a.criado_em)}</p>
              </div>
              <Button variant="ghost" className="h-11 shrink-0 px-3 text-[13px]" onClick={() => resolver.mutate(a.id)}>Resolvido</Button>
            </div>
          ))}
        </Secao>
      )}

      {/* O corretor já vê o resumo no topo da conversa: aqui não repete */}
      {equipe && conv.resumo_ia && (
        <Secao titulo="Resumo" ia>
          <p className="rounded-[14px] bg-mm-lilas p-3 text-sm leading-relaxed text-foreground">{conv.resumo_ia}</p>
        </Secao>
      )}

      {outras.length > 0 && (
        <Secao titulo="Sugestões" ia extra={<span className="text-[11px] text-muted-foreground">a ficha se atualiza sozinha; estas dependem de você</span>}>
          <div className="space-y-2">{outras.map((s) => <CartaoSugestao key={s.id} s={s} />)}</div>
        </Secao>
      )}

      {equipe && (
      <Secao titulo="Lead no CRM" icone={ClipboardList}>
        {lead ? (
          <div className="rounded-2xl border border-mm-borda-suave p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold">{lead.nome}</span>
              {lead.status_atendimento && <span className="rounded-full bg-mm-lilas px-2 py-0.5 text-[11px] font-extrabold text-primary">{lead.status_atendimento}</span>}
            </div>
            {lead.empreendimentos?.nome && <p className="mt-1 text-xs text-muted-foreground">Interesse: {lead.empreendimentos.nome}</p>}
            {equipe && (
              <Button asChild variant="link" size="sm" className="mt-1 h-auto p-0 text-xs text-mm-acao">
                <Link to={`/leads/${lead.id}`}>Abrir ficha completa <ExternalLink className="h-3 w-3" /></Link>
              </Button>
            )}
          </div>
        ) : <VincularLead conversaId={conversaId} />}
      </Secao>
      )}
      {!equipe && lead?.empreendimentos?.nome && (
        <p className="text-[15px]"><span className="text-muted-foreground">Interesse:</span> <strong>{lead.empreendimentos.nome}</strong></p>
      )}

      {lead && !equipe && <VisitasDoCliente leadId={lead.id} />}

      {lead && equipe && (
        <Secao titulo="Ficha do cliente" icone={ClipboardList}>
          {/* A mesma ficha de Leads, CRM e visita: resumo da IA, perfil que a SDR passou, visitas com o retorno do corretor
              e o resumo da IA do atendimento online, e (para a equipe) o histórico de negociação */}
          <PerfilCliente leadId={lead.id} titulo="Resumo da conversa (IA)" comHistorico={equipe} abrirVisitas={equipe} />
        </Secao>
      )}

      {historico.length > 0 && (
        <Secao titulo="Quem atendeu" icone={History}>
          <ol className="space-y-1.5 border-l-2 border-mm-divisor pl-3 text-xs">
            {historico.map((h) => (
              <li key={h.id}>
                <span className="font-semibold">{h.motivo}</span>
                <span className="text-muted-foreground"> · {(equipe ? PAPEL_DONO : PAPEL_CORRETOR)[h.dono_papel] ?? h.dono_papel} · {haQuanto(h.criado_em)}</span>
              </li>
            ))}
          </ol>
        </Secao>
      )}

      {!lead && !equipe && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><UserRoundPlus className="h-3.5 w-3.5" /> A equipe da MeMude completa a ficha deste cliente.</p>
      )}

      {equipe && <TransferirDialog key={conversaId} aberto={transferindo} aoFechar={() => setTransferindo(false)} conversaId={conversaId} donoAtual={conv.dono_id} />}
      {lead && agendando && (
        <AgendarVisitaDialog aberto={agendando} onOpenChange={setAgendando}
          lead={{ id: lead.id, nome: lead.nome, empreendimento_id: lead.empreendimento_id, fonte: lead.fonte, observacoes: lead.observacoes }}
          onAgendada={() => undefined} />
      )}
    </div>
  );
}

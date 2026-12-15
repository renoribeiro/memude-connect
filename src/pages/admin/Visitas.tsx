import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Calendar, CalendarSync, Clock, MapPin, Plus, Star, User } from "lucide-react";
import { SincronizarAgenda } from "@/components/agenda/SincronizarAgenda";
import { supabase } from "@/integrations/supabase/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { VisitaModal } from "@/components/modals/VisitaModal";
import { VisitaActions } from "@/components/actions/VisitaActions";
import { VisitaDetails } from "@/components/modals/VisitaDetails";
import { ReagendarDialog, type Visita as VisitaFluxo } from "@/components/comercial/AcoesVisita";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { useAuth } from "@/hooks/useAuth";
import { cn } from "@/lib/utils";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { parseLocalDate, isSameLocalDay } from "@/utils/dateHelpers";
import { SeletorMeses } from "@/components/comercial/SeletorMeses";
import { ResumoVisitasMes, rotuloVisita } from "@/components/visitas/ResumoVisitasMes";
import { descreverMeses, mes, mesAtual } from "@/lib/comercial/periodo";

interface Visita {
  id: string;
  visit_code?: string;
  lead_id: string;
  corretor_id?: string | null;
  data_visita: string;
  horario_visita: string;
  status: string;
  avaliacao_lead?: number;
  comentarios_lead?: string;
  feedback_corretor?: string;
  deleted_at?: string | null;
  planilha_extra?: unknown;
  leads: { nome: string; telefone: string } | null;
  corretores?: { profiles: { first_name: string; last_name: string } | null } | null;
  empreendimentos?: { nome: string } | null;
}

const COR_STATUS: Record<string, string> = {
  aguardando_corretor: "bg-amber-50 text-amber-800 ring-amber-600/20",
  agendada: "bg-primary/10 text-primary ring-primary/20",
  confirmada: "bg-primary/10 text-primary ring-primary/20",
  realizada: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
  no_show: "bg-rose-50 text-rose-700 ring-rose-600/20",
  cancelada: "bg-slate-100 text-slate-600 ring-slate-500/20",
  reagendada: "bg-slate-100 text-slate-600 ring-slate-500/20",
};

const TODOS = "todos";
const SEM_CORRETOR = "sem_corretor";

const nomeCorretor = (v: Visita) =>
  [v.corretores?.profiles?.first_name, v.corretores?.profiles?.last_name].filter(Boolean).join(" ") || "Corretor sem nome";

/** Tela de visitas: resumo do período e a lista completa, da mais recente para a mais antiga. */
export default function Visitas() {
  const { profile } = useAuth();
  const [meses, setMeses] = useState<string[]>(() => [mesAtual()]);
  const [modalAberto, setModalAberto] = useState(false);
  const [detalheAberto, setDetalheAberto] = useState(false);
  const [visitaId, setVisitaId] = useState<string | undefined>();
  const [sincronizar, setSincronizar] = useState(false);
  // Remarcar pelo fluxo da visita: cria a nova visita ligada e convida o corretor de novo
  const [remarcando, setRemarcando] = useState<VisitaFluxo | null>(null);
  const [corretor, setCorretor] = useState<string>(TODOS);

  const ordenados = [...meses].sort();
  const de = mes(ordenados[0]).de;
  const ate = mes(ordenados[ordenados.length - 1]).ate;

  const { data: visitas = [], isLoading } = useQuery({
    queryKey: ["visitas", "periodo", de, ate],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("visitas")
        .select("*, leads(nome, telefone), corretores!visitas_corretor_id_fkey(profiles(first_name, last_name)), empreendimentos(nome)")
        .is("deleted_at", null)
        .gte("data_visita", de)
        .lte("data_visita", ate)
        .order("data_visita", { ascending: false })
        .order("horario_visita", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return data as Visita[];
    },
  });

  // Meses podem não ser contínuos (ex.: setembro e novembro): fica só o que foi escolhido.
  const dosMeses = useMemo(() => visitas.filter((v) => meses.includes(v.data_visita.slice(0, 7))), [visitas, meses]);

  // Corretores com visita nos meses escolhidos, em ordem alfabética, com a contagem de cada um.
  const corretores = useMemo(() => {
    const mapa = new Map<string, { nome: string; total: number }>();
    for (const v of dosMeses) {
      if (!v.corretor_id) continue;
      const atual = mapa.get(v.corretor_id) ?? { nome: nomeCorretor(v), total: 0 };
      atual.total += 1;
      mapa.set(v.corretor_id, atual);
    }
    return [...mapa.entries()].map(([id, c]) => ({ id, ...c })).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [dosMeses]);
  const semCorretor = dosMeses.filter((v) => !v.corretor_id).length;

  const doPeriodo = useMemo(() => {
    if (corretor === TODOS) return dosMeses;
    if (corretor === SEM_CORRETOR) return dosMeses.filter((v) => !v.corretor_id);
    return dosMeses.filter((v) => v.corretor_id === corretor);
  }, [dosMeses, corretor]);

  // Nome guardado na escolha: se o corretor não tiver visita nos meses novos, o filtro continua legível.
  const [nomeEscolhido, setNomeEscolhido] = useState("");
  const escolherCorretor = (id: string) => {
    setCorretor(id);
    setNomeEscolhido(corretores.find((c) => c.id === id)?.nome ?? "");
  };
  const filtroCorretor = corretor === TODOS ? null : corretor === SEM_CORRETOR ? "sem corretor" : nomeEscolhido || "corretor escolhido";

  if (!profile) return null;

  const hoje = new Date();
  const amanha = new Date(); amanha.setDate(amanha.getDate() + 1);
  const ehHoje = (d: string) => isSameLocalDay(d, hoje);
  const ehAmanha = (d: string) => isSameLocalDay(d, amanha);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold">Visitas</h1>
            <p className="text-muted-foreground">
              {descreverMeses(meses)} · hoje {doPeriodo.filter((v) => ehHoje(v.data_visita)).length}, amanhã {doPeriodo.filter((v) => ehAmanha(v.data_visita)).length}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SeletorMeses valor={meses} onChange={setMeses} />
            <Select value={corretor} onValueChange={escolherCorretor}>
              <SelectTrigger className="h-9 w-60" aria-label="Filtrar por corretor">
                <User className="mr-1.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <SelectValue placeholder="Todos os corretores" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODOS}>Todos os corretores</SelectItem>
                {corretores.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.nome} ({c.total})</SelectItem>
                ))}
                {semCorretor > 0 && <SelectItem value={SEM_CORRETOR}>Sem corretor ({semCorretor})</SelectItem>}
                {corretor !== TODOS && corretor !== SEM_CORRETOR && !corretores.some((c) => c.id === corretor) && (
                  <SelectItem value={corretor}>{nomeEscolhido || "Corretor escolhido"} (0)</SelectItem>
                )}
              </SelectContent>
            </Select>
            <Button variant="outline" onClick={() => setSincronizar(true)}>
              <CalendarSync className="mr-1.5 h-4 w-4" /> Sincronizar agenda
            </Button>
            <Button onClick={() => { setVisitaId(undefined); setModalAberto(true); }}>
              <Plus className="mr-1.5 h-4 w-4" /> Nova visita
            </Button>
          </div>
        </div>

        <ResumoVisitasMes visitas={doPeriodo} periodo={descreverMeses(meses) + (filtroCorretor ? ` · ${filtroCorretor}` : "")} />

        <section className="rounded-xl border bg-card shadow-sm">
          <header className="flex items-center justify-between border-b px-5 py-3">
            <h2 className="text-sm font-semibold">Visitas do período <span className="ml-1 rounded-full bg-muted px-2 py-0.5 text-xs tabular-nums">{doPeriodo.length}</span></h2>
            <div className="flex items-center gap-3">
              {filtroCorretor && (
                <button type="button" onClick={() => setCorretor(TODOS)} className="text-xs font-medium text-primary hover:underline">
                  Limpar filtro
                </button>
              )}
              <span className="text-xs text-muted-foreground">Mais recentes primeiro</span>
            </div>
          </header>
          {isLoading ? (
            <div className="space-y-2 p-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full" />)}</div>
          ) : !doPeriodo.length ? (
            <p className="px-5 py-12 text-center text-sm text-muted-foreground">Nenhuma visita em {descreverMeses(meses)}{filtroCorretor ? ` para ${filtroCorretor}` : ""}.</p>
          ) : (
            <ul className="divide-y">
              {doPeriodo.map((v) => (
                <li key={v.id} className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-muted/40">
                  <div className="w-14 shrink-0 text-center">
                    <p className="text-xl font-bold leading-none tabular-nums text-primary">{v.data_visita.slice(8, 10)}</p>
                    <p className="mt-0.5 text-[11px] font-medium uppercase text-muted-foreground">
                      {format(parseLocalDate(v.data_visita), "MMM", { locale: ptBR })}
                    </p>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate font-semibold">{v.leads?.nome || "Lead sem nome"}</h3>
                      <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", COR_STATUS[v.status] ?? COR_STATUS.cancelada)}>
                        {rotuloVisita(v)}
                      </span>
                      {ehHoje(v.data_visita) && <Badge variant="outline" className="border-blue-200 bg-blue-50 text-blue-700">Hoje</Badge>}
                      {ehAmanha(v.data_visita) && <Badge variant="outline" className="border-orange-200 bg-orange-50 text-orange-700">Amanhã</Badge>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                      <span className="inline-flex items-center gap-1"><Calendar className="h-3 w-3" />{format(parseLocalDate(v.data_visita), "EEE, dd/MM", { locale: ptBR })}</span>
                      <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{v.horario_visita?.slice(0, 5)}</span>
                      {v.empreendimentos && <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{v.empreendimentos.nome}</span>}
                      {v.corretores?.profiles && (
                        <span className="inline-flex items-center gap-1"><User className="h-3 w-3" />{v.corretores.profiles.first_name} {v.corretores.profiles.last_name}</span>
                      )}
                      {v.avaliacao_lead ? (
                        <span className="inline-flex items-center gap-1"><Star className="h-3 w-3 fill-amber-400 text-amber-400" />{v.avaliacao_lead}/5</span>
                      ) : null}
                    </div>
                  </div>
                  <VisitaActions
                    visitaId={v.id}
                    status={v.status}
                    leadId={v.lead_id || ""}
                    deletedAt={v.deleted_at}
                    onEdit={() => { setVisitaId(v.id); setModalAberto(true); }}
                    onView={() => { setVisitaId(v.id); setDetalheAberto(true); }}
                    onRemarcar={() => setRemarcando(v as unknown as VisitaFluxo)}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>

        {remarcando && (
          <ReagendarDialog aberto={!!remarcando} onOpenChange={(a) => { if (!a) setRemarcando(null); }} visita={remarcando}
            corretorNome={[(remarcando as { corretores?: { profiles?: { first_name?: string; last_name?: string } } }).corretores?.profiles?.first_name, (remarcando as { corretores?: { profiles?: { first_name?: string; last_name?: string } } }).corretores?.profiles?.last_name].filter(Boolean).join(' ') || null}
            onReagendada={() => setRemarcando(null)} />
        )}

        <VisitaModal isOpen={modalAberto} onClose={() => { setModalAberto(false); setVisitaId(undefined); }} visitaId={visitaId} />

        <Dialog open={detalheAberto} onOpenChange={setDetalheAberto}>
          <DialogContent className="max-w-2xl">
            <DialogHeader><DialogTitle>Detalhes da visita</DialogTitle></DialogHeader>
            {visitaId && <VisitaDetails visitaId={visitaId} />}
          </DialogContent>
        </Dialog>

        <Dialog open={sincronizar} onOpenChange={setSincronizar}>
          <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
            <DialogHeader><DialogTitle>Sincronizar agenda</DialogTitle></DialogHeader>
            <p className="-mt-2 text-sm text-muted-foreground">Todas as visitas da equipe na sua agenda, com o nome do corretor. Atualiza sozinho.</p>
            <SincronizarAgenda />
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  );
}

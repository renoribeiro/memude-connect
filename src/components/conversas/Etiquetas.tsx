import { useState } from 'react';
import { Check, Loader2, Pencil, Plus, Settings2, Tag, Trash2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  classeEtiqueta, CORES_ETIQUETA, erroNomeEtiqueta, etiquetasVisiveis, LIMITE_ETIQUETAS, limparNomeEtiqueta, MAX_NOME_ETIQUETA,
  type Etiqueta, type EtiquetaResumo,
} from '@/lib/conversas/etiquetas';
import { useEtiquetarConversa, useEtiquetas, useExcluirEtiqueta, useMarcasConversa, useSalvarEtiqueta } from '@/hooks/conversas/dados';

/** Selo da etiqueta (11 px, pílula, cor da paleta da marca). `aoRemover` mostra o X para tirar da conversa. */
export function SeloEtiqueta({ etiqueta, className, aoRemover }: { etiqueta: EtiquetaResumo; className?: string; aoRemover?: () => void }) {
  return (
    <span className={cn('inline-flex min-w-0 max-w-[11rem] items-center gap-0.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-extrabold leading-4',
      classeEtiqueta(etiqueta.cor), className)}>
      <span className="truncate">{etiqueta.nome}</span>
      {aoRemover && (
        <button type="button" onClick={aoRemover} aria-label={`Tirar a etiqueta ${etiqueta.nome}`}
          className="-mr-1 ml-0.5 rounded-full p-0.5 opacity-80 transition hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-3 w-3" aria-hidden />
        </button>
      )}
    </span>
  );
}

/** Selos de uma conversa em uma linha: os primeiros `max` e "+N" para o resto. */
export function SelosEtiquetas({ etiquetas, max = 2, className }: { etiquetas: EtiquetaResumo[] | null | undefined; max?: number; className?: string }) {
  const { visiveis, resto } = etiquetasVisiveis(etiquetas, max);
  if (!visiveis.length) return null;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1', className)}>
      {visiveis.map((e) => <SeloEtiqueta key={e.id} etiqueta={e} />)}
      {resto > 0 && (
        <span className="shrink-0 text-[11px] font-extrabold text-muted-foreground" title={(etiquetas ?? []).slice(max).map((e) => e.nome).join(', ')}>
          +{resto}<span className="sr-only"> etiquetas</span>
        </span>
      )}
    </span>
  );
}

/** Escolha da cor (paleta fixa). */
function EscolherCor({ valor, aoMudar, rotulo }: { valor: string; aoMudar: (c: string) => void; rotulo: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={rotulo}>
      {CORES_ETIQUETA.map((c) => (
        <button key={c.valor} type="button" role="radio" aria-checked={valor === c.valor} aria-label={c.rotulo} title={c.rotulo}
          onClick={() => aoMudar(c.valor)}
          className={cn('flex h-9 w-9 items-center justify-center rounded-full text-xs font-extrabold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
            c.classe, valor === c.valor ? 'ring-2 ring-primary ring-offset-2 ring-offset-background' : 'hover:scale-105')}>
          {valor === c.valor ? <Check className="h-4 w-4" aria-hidden /> : 'Aa'}
        </button>
      ))}
    </div>
  );
}

interface Rascunho { id: string | null; nome: string; cor: string }

function FormEtiqueta({ inicial, todas, aoSalvar, aoCancelar, salvando, textoBotao }: {
  inicial: Rascunho; todas: Etiqueta[]; aoSalvar: (r: Rascunho) => void; aoCancelar?: () => void; salvando: boolean; textoBotao: string;
}) {
  const [r, setR] = useState(inicial);
  const [tocado, setTocado] = useState(false);
  const erro = erroNomeEtiqueta(r.nome, todas, r.id);
  const idCampo = `etiqueta-nome-${r.id ?? 'nova'}`;
  const salvar = () => { setTocado(true); if (!erro) aoSalvar({ ...r, nome: limparNomeEtiqueta(r.nome) }); };
  return (
    <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); salvar(); }}>
      <div className="space-y-1">
        <label htmlFor={idCampo} className="text-[13px] font-bold">Nome</label>
        <Input id={idCampo} value={r.nome} maxLength={MAX_NOME_ETIQUETA + 6} placeholder="Ex.: Investidor, FGTS, Retornar sexta"
          onChange={(e) => setR((v) => ({ ...v, nome: e.target.value }))} onBlur={() => setTocado(true)} className="h-11 text-base sm:text-sm"
          aria-invalid={tocado && !!erro} aria-describedby={tocado && erro ? `${idCampo}-erro` : undefined} autoFocus={!!inicial.id} />
        {tocado && erro && <p id={`${idCampo}-erro`} className="text-xs font-bold text-mm-rosa-texto">{erro}</p>}
      </div>
      <div className="space-y-1">
        <p className="text-[13px] font-bold" id={`${idCampo}-cor`}>Cor</p>
        <EscolherCor valor={r.cor} aoMudar={(cor) => setR((v) => ({ ...v, cor }))} rotulo="Cor da etiqueta" />
      </div>
      <div className="flex items-center justify-between gap-2 pt-1">
        <SeloEtiqueta etiqueta={{ id: 'previa', nome: limparNomeEtiqueta(r.nome) || 'Prévia', cor: r.cor }} />
        <div className="flex gap-2">
          {aoCancelar && <Button type="button" variant="ghost" size="sm" className="h-10" onClick={aoCancelar}>Cancelar</Button>}
          <Button type="submit" variant={r.id ? 'contorno' : 'acao'} size="sm" className="h-10" disabled={salvando}>
            {salvando && <Loader2 className="h-4 w-4 animate-spin" />} {textoBotao}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** Janela "Etiquetas da equipe": criar, renomear, trocar a cor e excluir (até 12). */
export function GerenciarEtiquetasDialog({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const { data: etiquetas = [], isLoading } = useEtiquetas(aberto);
  const salvar = useSalvarEtiqueta();
  const excluir = useExcluirEtiqueta();
  const [editando, setEditando] = useState<string | null>(null);
  const [excluindo, setExcluindo] = useState<Etiqueta | null>(null);
  const [novaChave, setNovaChave] = useState(0);
  const cheio = etiquetas.length >= LIMITE_ETIQUETAS;

  const fechar = () => { setEditando(null); setExcluindo(null); aoFechar(); };

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && fechar()}>
      <DialogContent className="tema-memude max-h-[90dvh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Etiquetas da equipe</DialogTitle>
          <DialogDescription>
            Valem para toda a equipe, em todas as conversas. Os corretores parceiros não veem. Até {LIMITE_ETIQUETAS} etiquetas.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          {isLoading ? (
            <><Skeleton className="h-12 w-full rounded-2xl" /><Skeleton className="h-12 w-full rounded-2xl" /></>
          ) : etiquetas.length === 0 ? (
            <p className="rounded-2xl bg-muted p-3 text-sm text-muted-foreground">Nenhuma etiqueta ainda. Crie a primeira abaixo.</p>
          ) : (
            <ul className="divide-y divide-mm-borda-suave rounded-2xl border border-mm-borda-suave" aria-label="Etiquetas">
              {etiquetas.map((e) => (
                <li key={e.id} className="p-2.5">
                  {editando === e.id ? (
                    <FormEtiqueta inicial={{ id: e.id, nome: e.nome, cor: e.cor }} todas={etiquetas} salvando={salvar.isPending} textoBotao="Salvar"
                      aoCancelar={() => setEditando(null)}
                      aoSalvar={(r) => salvar.mutate({ id: r.id, nome: r.nome, cor: r.cor }, { onSuccess: () => setEditando(null) })} />
                  ) : excluindo?.id === e.id ? (
                    <div className="space-y-2" role="alert">
                      <p className="text-sm">
                        Excluir <span className="font-bold">{e.nome}</span>?{' '}
                        {e.conversas > 0 ? `Ela sai de ${e.conversas} ${e.conversas === 1 ? 'conversa' : 'conversas'}.` : 'Nenhuma conversa usa esta etiqueta.'}
                      </p>
                      <div className="flex justify-end gap-2">
                        <Button variant="ghost" size="sm" className="h-10" onClick={() => setExcluindo(null)} autoFocus>Cancelar</Button>
                        <Button variant="contorno" size="sm" className="h-10 border-mm-rosa-texto text-mm-rosa-texto" disabled={excluir.isPending}
                          onClick={() => excluir.mutate(e.id, { onSuccess: () => setExcluindo(null) })}>
                          {excluir.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Excluir
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <SeloEtiqueta etiqueta={e} />
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                        {e.conversas} {e.conversas === 1 ? 'conversa' : 'conversas'}
                      </span>
                      <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 rounded-full" aria-label={`Editar a etiqueta ${e.nome}`}
                        onClick={() => { setExcluindo(null); setEditando(e.id); }}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-10 w-10 shrink-0 rounded-full" aria-label={`Excluir a etiqueta ${e.nome}`}
                        onClick={() => { setEditando(null); setExcluindo(e); }}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-mm-borda-suave p-3">
          <p className="mb-2 flex items-center gap-1.5 text-[15px] font-extrabold"><Plus className="h-4 w-4 text-primary" aria-hidden /> Nova etiqueta</p>
          {cheio ? (
            <p className="text-sm text-muted-foreground">A equipe já tem {LIMITE_ETIQUETAS} etiquetas. Exclua ou renomeie uma para criar outra.</p>
          ) : (
            <FormEtiqueta key={novaChave} inicial={{ id: null, nome: '', cor: 'lilas' }} todas={etiquetas} salvando={salvar.isPending && !editando}
              textoBotao="Criar etiqueta" aoSalvar={(r) => salvar.mutate({ nome: r.nome, cor: r.cor }, { onSuccess: () => setNovaChave((n) => n + 1) })} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Filtro da lista por etiqueta (botão em pílula ao lado dos filtros). */
export function FiltroEtiqueta({ valor, aoMudar, aoGerenciar }: { valor: string | null; aoMudar: (id: string | null) => void; aoGerenciar: () => void }) {
  const { data: etiquetas = [] } = useEtiquetas();
  const atual = etiquetas.find((e) => e.id === valor) ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={atual ? `Filtrando pela etiqueta ${atual.nome}. Trocar etiqueta` : 'Filtrar por etiqueta'}
          className={cn('flex max-w-[10rem] shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            atual ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-primary')}>
          <Tag className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">{atual ? atual.nome : 'Etiqueta'}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="tema-memude w-60 rounded-2xl">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Mostrar conversas com a etiqueta</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={valor ?? ''} onValueChange={(v) => aoMudar(v || null)}>
          <DropdownMenuRadioItem value="" className="h-10">Todas as conversas</DropdownMenuRadioItem>
          {etiquetas.map((e) => (
            <DropdownMenuRadioItem key={e.id} value={e.id} className="h-10">
              <SeloEtiqueta etiqueta={e} />
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="h-10 gap-2" onSelect={aoGerenciar}><Settings2 className="h-4 w-4" aria-hidden /> Gerenciar etiquetas</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Etiquetas da conversa na ficha do cliente (só equipe): selos com X e o menu para pôr outras. */
export function EtiquetasDaConversa({ conversaId, aoGerenciar }: { conversaId: string; aoGerenciar?: () => void }) {
  const { data: marcas, isLoading } = useMarcasConversa(conversaId);
  const { data: todas = [] } = useEtiquetas();
  const etiquetar = useEtiquetarConversa();
  const atuais = marcas?.etiquetas ?? [];
  const tem = new Set(atuais.map((e) => e.id));
  const alternar = (e: EtiquetaResumo, aplicar: boolean) => etiquetar.mutate({ id: conversaId, etiqueta: e, aplicar });

  return (
    <section className="space-y-2" aria-label="Etiquetas da conversa">
      <h3 className="flex items-center gap-1.5 text-[15px] text-foreground">
        <Tag className="h-4 w-4 text-primary" aria-hidden /> Etiquetas
        <span className="ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-9 gap-1 rounded-full px-3 text-xs font-bold text-primary">
                <Plus className="h-3.5 w-3.5" aria-hidden /> Etiquetar
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="tema-memude w-60 rounded-2xl">
              {todas.length === 0 && <DropdownMenuItem disabled className="text-xs">Nenhuma etiqueta criada</DropdownMenuItem>}
              {todas.map((e) => (
                <DropdownMenuCheckboxItem key={e.id} className="h-10" checked={tem.has(e.id)}
                  onSelect={(ev) => ev.preventDefault()} onCheckedChange={(v) => alternar(e, !!v)}>
                  <SeloEtiqueta etiqueta={e} />
                </DropdownMenuCheckboxItem>
              ))}
              {aoGerenciar && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="h-10 gap-2" onSelect={aoGerenciar}><Settings2 className="h-4 w-4" aria-hidden /> Gerenciar etiquetas</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </h3>
      {isLoading ? <Skeleton className="h-6 w-1/2 rounded-full" /> : atuais.length ? (
        <div className="flex flex-wrap gap-1.5">
          {atuais.map((e) => <SeloEtiqueta key={e.id} etiqueta={e} aoRemover={() => alternar(e, false)} />)}
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">Sem etiquetas. Use etiquetas para separar clientes (ex.: Investidor, FGTS).</p>
      )}
    </section>
  );
}

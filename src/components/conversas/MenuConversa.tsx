import type { ComponentType, ReactNode } from 'react';
import { Mail, MailOpen, MoreVertical, Pin, PinOff, Settings2, Tag } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent,
  ContextMenuSubTrigger, ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent,
  DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useEtiquetarConversa, useEtiquetas, useFixarConversa, useMarcarNaoLida } from '@/hooks/conversas/dados';
import type { EtiquetaResumo } from '@/lib/conversas/etiquetas';
import { SeloEtiqueta } from './Etiquetas';

/** O que o menu precisa saber da conversa (vem da linha da lista ou das marcas da conversa aberta). */
export interface EstadoMenuConversa {
  id: string;
  naoLida: boolean;
  fixada: boolean;
  arquivada: boolean;
  etiquetas: EtiquetaResumo[];
}

export interface AcoesMenuConversa {
  /** Chamado antes de marcar como não lida (ex.: fechar a conversa aberta para ela continuar não lida). */
  aoMarcarNaoLida?: (id: string) => void;
  aoGerenciarEtiquetas?: () => void;
}

// Mesmos itens no menu "⋮" (DropdownMenu) e no clique direito / toque longo (ContextMenu)
type ItemProps = { className?: string; disabled?: boolean; onSelect?: (e: Event) => void; children?: ReactNode };
type CheckProps = ItemProps & { checked?: boolean | 'indeterminate'; onCheckedChange?: (v: boolean) => void };
interface Kit {
  Item: ComponentType<ItemProps>;
  Check: ComponentType<CheckProps>;
  Separador: ComponentType;
  Sub: ComponentType<{ children?: ReactNode }>;
  SubGatilho: ComponentType<{ className?: string; children?: ReactNode }>;
  SubConteudo: ComponentType<{ className?: string; children?: ReactNode }>;
}
const KIT_MENU: Kit = {
  Item: DropdownMenuItem, Check: DropdownMenuCheckboxItem, Separador: DropdownMenuSeparator,
  Sub: DropdownMenuSub, SubGatilho: DropdownMenuSubTrigger, SubConteudo: DropdownMenuSubContent,
};
const KIT_CONTEXTO: Kit = {
  Item: ContextMenuItem, Check: ContextMenuCheckboxItem, Separador: ContextMenuSeparator,
  Sub: ContextMenuSub, SubGatilho: ContextMenuSubTrigger, SubConteudo: ContextMenuSubContent,
};

const ITEM = 'h-10 gap-2.5 rounded-xl text-sm';

/** Itens do menu (montados só com o menu aberto: as etiquetas são buscadas aí). */
function ItensMenuConversa({ k, c, aoMarcarNaoLida, aoGerenciarEtiquetas }: { k: Kit; c: EstadoMenuConversa } & AcoesMenuConversa) {
  const { data: todas = [], isLoading } = useEtiquetas();
  const marcar = useMarcarNaoLida();
  const fixar = useFixarConversa();
  const etiquetar = useEtiquetarConversa();
  const tem = new Set(c.etiquetas.map((e) => e.id));

  return (
    <>
      {c.naoLida ? (
        <k.Item className={ITEM} onSelect={() => marcar.mutate({ id: c.id, naoLida: false })}>
          <MailOpen className="h-4 w-4" aria-hidden /> Marcar como lida
        </k.Item>
      ) : (
        <k.Item className={ITEM} onSelect={() => { aoMarcarNaoLida?.(c.id); marcar.mutate({ id: c.id, naoLida: true }); }}>
          <Mail className="h-4 w-4" aria-hidden /> Marcar como não lida
        </k.Item>
      )}
      {!c.arquivada && (
        <k.Item className={ITEM} disabled={fixar.isPending} onSelect={() => fixar.mutate({ id: c.id, fixar: !c.fixada })}>
          {c.fixada ? <PinOff className="h-4 w-4" aria-hidden /> : <Pin className="h-4 w-4" aria-hidden />}
          {c.fixada ? 'Desafixar' : 'Fixar no topo'}
        </k.Item>
      )}
      <k.Separador />
      <k.Sub>
        <k.SubGatilho className={cn(ITEM, 'px-2')}>
          <Tag className="h-4 w-4" aria-hidden /> Etiquetas
          {c.etiquetas.length > 0 && <span className="ml-auto mr-1 text-xs font-bold text-muted-foreground tabular-nums">{c.etiquetas.length}</span>}
        </k.SubGatilho>
        <k.SubConteudo className="tema-memude max-h-80 w-60 overflow-y-auto rounded-2xl">
          {isLoading && <k.Item className={ITEM} disabled>Carregando…</k.Item>}
          {!isLoading && todas.length === 0 && <k.Item className={ITEM} disabled>Nenhuma etiqueta criada</k.Item>}
          {todas.map((e) => (
            // Fica aberto para marcar várias de uma vez
            <k.Check key={e.id} className="h-10 rounded-xl" checked={tem.has(e.id)} onSelect={(ev) => ev.preventDefault()}
              onCheckedChange={(v) => etiquetar.mutate({ id: c.id, etiqueta: e, aplicar: !!v })}>
              <SeloEtiqueta etiqueta={e} />
            </k.Check>
          ))}
          {aoGerenciarEtiquetas && (
            <>
              <k.Separador />
              <k.Item className={ITEM} onSelect={aoGerenciarEtiquetas}><Settings2 className="h-4 w-4" aria-hidden /> Gerenciar etiquetas</k.Item>
            </>
          )}
        </k.SubConteudo>
      </k.Sub>
    </>
  );
}

/** Botão "⋮" com as ações da conversa (cabeçalho do chat e linha da lista no computador). */
export function MenuConversa({ c, rotulo, className, ...acoes }: { c: EstadoMenuConversa; rotulo: string; className?: string } & AcoesMenuConversa) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={cn('shrink-0 rounded-full', className)} aria-label={rotulo}>
          <MoreVertical className="h-5 w-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="tema-memude w-60 rounded-2xl">
        <ItensMenuConversa k={KIT_MENU} c={c} {...acoes} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Clique direito (computador) ou toque longo (celular) na linha da conversa abre as mesmas ações. */
export function MenuContextoConversa({ c, children, ...acoes }: { c: EstadoMenuConversa; children: ReactNode } & AcoesMenuConversa) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="tema-memude w-60 rounded-2xl">
        <ItensMenuConversa k={KIT_CONTEXTO} c={c} {...acoes} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

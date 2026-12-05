import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Peças do app do corretor, no mesmo padrão do app MeMude Corretor.
 *
 * Escala de texto (só estes 5 tamanhos no app): 26 título da tela · 18 título de seção e de gaveta ·
 * 15 texto · 13 apoio · 11 selos. Cantos: 16 nos cartões (rounded-2xl), 22 nas gavetas, botões em pílula.
 * Sombra: só `sombra-flutuante` (o que flutua sobre a tela). Rosa: só a ação principal da tela.
 */

/** Trilho lilás para TROCAR DE VISÃO (Hoje | Próximos dias). Para filtrar uma lista, use `Chip`. */
export function Segmentado<T extends string>({ opcoes, valor, aoMudar, rotulo, className }: {
  opcoes: { valor: T; rotulo: string; contador?: number }[]; valor: T; aoMudar: (v: T) => void; rotulo: string; className?: string;
}) {
  return (
    <div role="tablist" aria-label={rotulo} className={cn('flex rounded-2xl bg-mm-lilas p-1', className)}>
      {opcoes.map((o) => {
        const ativo = o.valor === valor;
        return (
          <button key={o.valor} type="button" role="tab" aria-selected={ativo} onClick={() => aoMudar(o.valor)}
            className={cn('flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[15px] transition',
              ativo ? 'sombra-flutuante bg-card font-extrabold text-primary' : 'font-semibold text-muted-foreground hover:text-primary')}>
            {o.rotulo}
            {!!o.contador && (
              <span className="rounded-full bg-mm-lilas px-1.5 text-[11px] font-extrabold tabular-nums text-primary">{o.contador}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Filtro leve de lista (Todos · Esperando · …): pílula clara, 44 px de altura para o dedo. */
export function Chip({ ativo, aoTocar, children, contador }: { ativo: boolean; aoTocar: () => void; children: ReactNode; contador?: number }) {
  return (
    <button type="button" role="tab" aria-selected={ativo} onClick={aoTocar}
      className={cn('inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-[13px] font-bold transition active:scale-95',
        ativo ? 'border-primary bg-mm-lilas text-primary' : 'border-mm-borda-suave bg-card text-muted-foreground')}>
      {children}
      {!!contador && <span className="tabular-nums opacity-80">{contador}</span>}
    </button>
  );
}

/** Linha de chips com rolagem lateral (sem barra). */
export function Chips({ rotulo, children, className }: { rotulo: string; children: ReactNode; className?: string }) {
  return (
    <div role="tablist" aria-label={rotulo} className={cn('-mx-5 flex gap-2 overflow-x-auto px-5 [scrollbar-width:none]', className)}>
      {children}
    </div>
  );
}

/** Número em destaque com legenda ("3 · para fazer hoje"). Em alerta, só o número muda de cor. */
export function CartaoNumero({ valor, rotulo, alerta, aoTocar }: { valor: ReactNode; rotulo: string; alerta?: boolean; aoTocar?: () => void }) {
  const Comp = aoTocar ? 'button' : 'div';
  return (
    <Comp type={aoTocar ? 'button' : undefined} onClick={aoTocar}
      className={cn('min-w-0 rounded-2xl border border-mm-borda-suave bg-card p-3 text-left transition', aoTocar && 'active:scale-[0.98]')}>
      <span className={cn('preco block text-[26px] leading-none', alerta ? 'text-mm-rosa-texto' : 'text-primary')}>{valor}</span>
      <span className="mt-1.5 block text-[13px] leading-tight text-muted-foreground">{rotulo}</span>
    </Comp>
  );
}

/** Título de seção das telas do app (Início, Agenda, Perfil): 18/800, com extra e ação à direita. */
export function Secao({ titulo, extra, acao, children, className, recuo = false }: {
  titulo: string; extra?: ReactNode; acao?: { rotulo: string; aoTocar: () => void }; children: ReactNode; className?: string;
  /** Na tela Início o conteúdo vai de ponta a ponta: o título ganha o recuo lateral. */
  recuo?: boolean;
}) {
  return (
    <section className={cn('space-y-2.5', className)}>
      <div className={cn('flex items-baseline gap-2', recuo && 'px-5')}>
        <h2 className="text-[18px] font-extrabold leading-tight tracking-[-0.01em]">{titulo}</h2>
        {extra && <span className="text-[13px] text-muted-foreground">{extra}</span>}
        {acao && (
          <button type="button" onClick={acao.aoTocar} className="-my-3 ml-auto flex h-11 items-center px-1 text-[13px] font-bold text-primary">{acao.rotulo}</button>
        )}
      </div>
      {children}
    </section>
  );
}

/** Cartão com título (e algo à direita, como "por urgência" ou "Editar"). */
export function Bloco({ titulo, extra, children, className, semPadding }: {
  titulo?: ReactNode; extra?: ReactNode; children: ReactNode; className?: string; semPadding?: boolean;
}) {
  return (
    <section className={cn('rounded-2xl border border-mm-borda-suave bg-card', !semPadding && 'p-4', className)}>
      {titulo && (
        <div className={cn('mb-2 flex items-center justify-between gap-3', semPadding && 'px-4 pt-4')}>
          <h2 className="text-[15px] font-extrabold leading-tight">{titulo}</h2>
          {extra && <span className="shrink-0 text-[13px] text-muted-foreground">{extra}</span>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Topo de tela interna: voltar + título (Imóveis, Comissões…). */
export function TopoVoltar({ titulo, subtitulo, voltarPara, direita }: { titulo: string; subtitulo?: ReactNode; voltarPara?: string; direita?: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  // Volta de verdade (o botão voltar do celular continua coerente); sem tela anterior, vai para o destino padrão
  const voltar = () => (location.key === 'default' ? navigate(voltarPara ?? '/app', { replace: true }) : navigate(-1));
  return (
    <header className="flex items-center gap-2 bg-background px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
      <button type="button" onClick={voltar} aria-label="Voltar"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground transition active:scale-95">
        <ArrowLeft className="h-5 w-5" />
      </button>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[18px] leading-tight">{titulo}</h1>
        {subtitulo && <p className="truncate text-[13px] text-muted-foreground">{subtitulo}</p>}
      </div>
      {direita}
    </header>
  );
}

/** Faixa de erro com "Tentar de novo" (botão em contorno: o rosa fica para a ação principal da tela). */
export function FalhaCarregar({ aoTentar, texto = 'Não foi possível carregar. Confira a internet.' }: { aoTentar: () => void; texto?: string }) {
  return (
    <div role="alert" className="flex items-center gap-3 rounded-2xl border border-mm-borda-rosa bg-mm-rosa-palido p-3 text-[13px] font-semibold text-mm-rosa-texto">
      <span className="flex-1">{texto}</span>
      <button type="button" onClick={aoTentar}
        className="h-11 shrink-0 rounded-full border-[1.5px] border-primary bg-card px-4 font-bold text-primary">Tentar de novo</button>
    </div>
  );
}

/** Estado vazio com ícone em círculo lilás. */
export function Vazio({ icone: Icone, titulo, texto, acao }: { icone: LucideIcon; titulo: string; texto?: string; acao?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-8 py-12 text-center">
      <span className="mb-3 rounded-full bg-mm-lilas p-4"><Icone className="h-7 w-7 text-primary" aria-hidden /></span>
      <p className="text-[18px] font-extrabold tracking-[-0.02em]">{titulo}</p>
      {texto && <p className="mt-1 max-w-xs text-[15px] text-muted-foreground">{texto}</p>}
      {acao && <div className="mt-4">{acao}</div>}
    </div>
  );
}

/** "12 min", "3 h", "2 d" (tempo de espera curto). */
export function tempoCurto(min: number) {
  return min < 60 ? `${min} min` : min < 24 * 60 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / (24 * 60))} d`;
}

/** Círculo de concluir com o sinal sempre visível e área de toque de 44 px. */
export function BotaoConcluir({ rotulo, ocupado, aoTocar }: { rotulo: string; ocupado?: boolean; aoTocar: () => void }) {
  return (
    <button type="button" onClick={aoTocar} disabled={ocupado} aria-label={`Concluir ${rotulo}`}
      className="group flex h-11 w-11 shrink-0 items-center justify-center rounded-full">
      <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-mm-campo text-mm-campo transition group-hover:border-primary group-hover:text-primary group-active:bg-primary group-active:text-primary-foreground">
        <Check className="h-4 w-4" strokeWidth={3} aria-hidden />
      </span>
    </button>
  );
}

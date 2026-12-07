import { useEffect, useState } from 'react';
import { AlertTriangle, Check, CheckCheck, Clock, Flame, Snowflake, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { haQuanto, minutosEsperando, nivelEspera } from '@/lib/conversas/formato';
import { ETAPA, rotuloEtapaCorretor, type Etapa } from '@/lib/conversas/tipos';
import { ehFotoPrivada, fotoClienteGuardada } from '@/lib/conversas/midia';

/** Iniciais do nome (até 2 letras); sem nome, nada (aparece o ícone de pessoa). */
const iniciais = (nome: string | null | undefined) =>
  (nome ?? '').trim().split(/\s+/).filter((p) => /\p{L}/u.test(p[0] ?? '')).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

export function AvatarContato({ nome, foto, tamanho = 'md', className }: {
  nome: string | null | undefined; chave?: string | null; foto?: string | null; tamanho?: 'sm' | 'md' | 'lg' | 'xl'; className?: string;
}) {
  const t = { sm: 'h-8 w-8 text-[11px]', md: 'h-11 w-11 text-[13px]', lg: 'h-12 w-12 text-[15px]', xl: 'h-20 w-20 text-[26px]' }[tamanho];
  const [falhou, setFalhou] = useState<string | null>(null);
  // Foto do cliente fica no armazenamento privado: o caminho vira um link temporário
  const [aberta, setAberta] = useState<{ de: string; src: string } | null>(null);
  useEffect(() => {
    if (!ehFotoPrivada(foto)) return;
    let vivo = true;
    fotoClienteGuardada(foto).then((src) => { if (vivo) setAberta({ de: foto, src }); }).catch(() => { if (vivo) setFalhou(foto); });
    return () => { vivo = false; };
  }, [foto]);
  const src = ehFotoPrivada(foto) ? (aberta?.de === foto ? aberta.src : null) : foto;
  const usarFoto = !!src && falhou !== foto;
  const letras = iniciais(nome);
  // Foto real (WhatsApp do cliente ou a que o corretor enviou); sem foto, as iniciais sobre lilás (nada de adivinhar o rosto)
  return (
    <span aria-hidden className={cn('inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-mm-lilas font-extrabold text-primary', t, className)}>
      {usarFoto
        ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFalhou(foto ?? null)} className="h-full w-full object-cover" />
        : letras || <PessoaNeutra />}
    </span>
  );
}

function PessoaNeutra() {
  return (
    <svg viewBox="0 0 24 24" className="h-1/2 w-1/2" fill="currentColor" aria-hidden>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5z" />
    </svg>
  );
}

/** Selo discreto "IA" no lugar do ícone de brilho: diz de onde veio o conteúdo, sem enfeite. */
export function RotuloIA({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex h-4 shrink-0 items-center rounded-full border border-primary/30 px-1.5 text-[11px] font-extrabold leading-none text-primary', className)}
      title="Gerado pela inteligência artificial da MeMude">IA</span>
  );
}

/** Etapa do cliente. `corretor` usa os nomes do app do corretor (ex.: Bolsão → Sem interesse). */
export function EtapaBadge({ etapa, className, corretor }: { etapa: string; className?: string; corretor?: boolean }) {
  const e = ETAPA[etapa as Etapa] ?? ETAPA.novo;
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-extrabold', e.cor, className)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', e.ponto)} aria-hidden />
      {corretor ? rotuloEtapaCorretor(etapa) : e.rotulo}
    </span>
  );
}

export function Temperatura({ valor, comRotulo = false }: { valor: string | null | undefined; comRotulo?: boolean }) {
  if (!valor) return null;
  const Icone = valor === 'quente' ? Flame : valor === 'morno' ? Sun : Snowflake;
  const cor = valor === 'quente' ? 'text-mm-rosa-texto' : valor === 'morno' ? 'text-mm-alerta' : 'text-primary';
  const rotulo = valor === 'quente' ? 'Quente' : valor === 'morno' ? 'Morno' : 'Frio';
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs font-bold', cor)} title={`Cliente ${rotulo.toLowerCase()} (IA)`}>
      <Icone className="h-3.5 w-3.5" aria-hidden />
      {comRotulo ? rotulo : <span className="sr-only">{rotulo}</span>}
    </span>
  );
}

/** Há quanto tempo o cliente espera resposta (5 / 15 min). O atraso aparece só na cor do texto. */
export function Espera({ desde, agora, compacto = false }: { desde: string | null | undefined; agora: number; compacto?: boolean }) {
  const min = minutosEsperando(desde, agora);
  const nivel = nivelEspera(min);
  if (nivel == null) return null;
  const cor = { ok: 'text-mm-sucesso', atencao: 'text-mm-alerta', atrasado: 'text-mm-rosa-texto' }[nivel];
  const Icone = nivel === 'atrasado' ? AlertTriangle : Clock;
  return (
    <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-extrabold tabular-nums', cor)}
      title={`Cliente esperando resposta ${haQuanto(desde, agora)}`}>
      <Icone className="h-3 w-3" aria-hidden />
      {compacto ? `${min! < 60 ? `${min} min` : `${Math.floor(min! / 60)} h`}` : `Esperando ${haQuanto(desde, agora).replace('há ', '')}`}
    </span>
  );
}

/** Tiques de entrega estilo WhatsApp. "Lida" em roxo (exceção consciente ao azul do WhatsApp), legível no claro e no escuro. */
export function Tiques({ status, className }: { status: string; className?: string }) {
  if (status === 'pendente') return <Clock className={cn('h-3.5 w-3.5 opacity-70', className)} aria-label="Enviando" />;
  if (status === 'erro') return <AlertTriangle className={cn('h-3.5 w-3.5 text-mm-rosa-texto', className)} aria-label="Não enviada" />;
  if (status === 'enviada') return <Check className={cn('h-3.5 w-3.5 opacity-70', className)} aria-label="Enviada" />;
  if (status === 'entregue') return <CheckCheck className={cn('h-3.5 w-3.5 opacity-70', className)} aria-label="Entregue" />;
  if (status === 'lida') return <CheckCheck className={cn('h-4 w-4 text-primary', className)} strokeWidth={2.5} aria-label="Lida" />;
  return null;
}

/** `marcada`: "Marcar como não lida" sem mensagem nova mostra só o ponto (como no WhatsApp). */
export function ContadorNaoLidas({ n, className, marcada }: { n: number; className?: string; marcada?: boolean }) {
  if (!n && marcada) {
    return (
      <span className={cn('inline-flex h-5 w-5 items-center justify-center', className)} title="Marcada como não lida">
        <span className="h-3 w-3 rounded-full bg-primary" aria-hidden /><span className="sr-only">Marcada como não lida</span>
      </span>
    );
  }
  if (!n) return null;
  return (
    <span className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-extrabold text-primary-foreground tabular-nums', className)}
      aria-label={`${n} mensagens não lidas`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

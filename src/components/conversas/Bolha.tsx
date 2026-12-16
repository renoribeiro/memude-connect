import { memo, useMemo, useRef, useState } from 'react';
import {
  Download, FileText, Loader2, MapPin, Pause, Play, Reply, RotateCcw, StickyNote, User,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { duracao, horaCurta, semAssinatura, tamanhoArquivo, trechos } from '@/lib/conversas/formato';
import { dividirTelefones } from '@/lib/conversas/telefonesNoTexto';
import type { MensagemLocal } from '@/lib/conversas/tipos';
import { useMidiaUrl } from '@/hooks/conversas/dados';
import { Tiques } from './pecas';
import { useAbrirTelefone, type AbrirTelefone } from './telefoneClicavel';

/** Texto simples; para a equipe, os telefones viram botão que abre a conversa daquele número. */
function TextoComTelefones({ valor, abrir }: { valor: string; abrir: AbrirTelefone | null }) {
  const pedacos = useMemo(() => (abrir ? dividirTelefones(valor) : null), [valor, abrir]);
  if (!pedacos) return <span>{valor}</span>;
  return (
    <>
      {pedacos.map((p, i) => (p.tipo === 'texto' ? <span key={i}>{p.valor}</span> : (
        <button key={i} type="button" onClick={() => abrir!(p.telefone, p.nome)}
          aria-label={`Abrir conversa com ${p.valor}${p.nome ? ` (${p.nome})` : ''}`} title="Abrir a conversa deste número"
          className="inline rounded-sm font-semibold text-primary underline decoration-1 underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
          {p.valor}
        </button>
      )))}
    </>
  );
}

function TextoFormatado({ texto, className }: { texto: string; className?: string }) {
  const abrirTelefone = useAbrirTelefone();
  return (
    <p className={cn('whitespace-pre-wrap break-words [overflow-wrap:anywhere]', className)}>
      {trechos(texto).map((t, i) => {
        if (t.tipo === 'link') {
          return <a key={i} href={t.valor} target="_blank" rel="noopener noreferrer nofollow" className="underline decoration-1 underline-offset-2 hover:opacity-80">{t.valor}</a>;
        }
        if (t.tipo === 'negrito') return <strong key={i} className="font-semibold">{t.valor}</strong>;
        if (t.tipo === 'italico') return <em key={i}>{t.valor}</em>;
        if (t.tipo === 'riscado') return <s key={i}>{t.valor}</s>;
        if (t.tipo === 'codigo') return <code key={i} className="rounded-md bg-black/5 px-1 font-mono text-[0.85em] dark:bg-white/10">{t.valor}</code>;
        return <TextoComTelefones key={i} valor={t.valor} abrir={abrirTelefone} />;
      })}
    </p>
  );
}

function PlayerAudio({ src, segundos, transcricao, minha }: { src?: string; segundos?: number | null; transcricao?: string | null; minha: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [tocando, setTocando] = useState(false);
  const [pos, setPos] = useState(0);
  const [total, setTotal] = useState(segundos ?? 0);
  const [veloc, setVeloc] = useState(1);
  const alternar = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) a.play(); else a.pause();
  };
  const trocarVelocidade = () => {
    const v = veloc === 1 ? 1.5 : veloc === 1.5 ? 2 : 1;
    setVeloc(v);
    if (ref.current) ref.current.playbackRate = v;
  };
  const pct = total ? Math.min(100, (pos / total) * 100) : 0;
  return (
    <div className="w-64 max-w-full">
      <div className="flex items-center gap-2.5">
        <button type="button" onClick={alternar} disabled={!src} aria-label={tocando ? 'Pausar áudio' : 'Ouvir áudio'}
          className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition active:scale-95 disabled:opacity-50',
            'bg-primary text-primary-foreground')}>
          {!src ? <Loader2 className="h-4 w-4 animate-spin" /> : tocando ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
        </button>
        <div className="min-w-0 flex-1">
          <input type="range" min={0} max={total || 1} step={0.1} value={pos} aria-label="Posição do áudio"
            onChange={(e) => { const v = Number(e.target.value); setPos(v); if (ref.current) ref.current.currentTime = v; }}
            className={cn('h-1 w-full cursor-pointer appearance-none rounded-full', 'accent-primary')}
            style={{ background: `linear-gradient(to right, currentColor ${pct}%, rgb(148 163 184 / 0.4) ${pct}%)` }} />
          <div className="mt-1 flex justify-between text-[11px] tabular-nums opacity-75">
            <span>{duracao(tocando || pos ? pos : total)}</span>
            <button type="button" onClick={trocarVelocidade} className="rounded px-1 font-semibold hover:bg-black/5" aria-label="Velocidade">{veloc}×</button>
          </div>
        </div>
      </div>
      {src && (
        <audio ref={ref} src={src} preload="metadata"
          onPlay={() => setTocando(true)} onPause={() => setTocando(false)} onEnded={() => { setTocando(false); setPos(0); }}
          onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
          onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setTotal(e.currentTarget.duration); }} />
      )}
      {transcricao && (
        <p className={cn('mt-2 border-t pt-1.5 text-[13px] italic leading-snug', 'border-border')}>
          “{transcricao}”
        </p>
      )}
    </div>
  );
}

function Midia({ m, minha }: { m: MensagemLocal; minha: boolean }) {
  const { data: url, isError, isFetching, refetch } = useMidiaUrl(m.local ? null : m.midia_path, m.tipo === 'imagem' || m.tipo === 'figurinha' || m.tipo === 'audio');
  const src = m.previaUrl ?? url;
  const [ampliada, setAmpliada] = useState(false);
  if (!m.midia_path && !m.previaUrl) {
    return <p className="text-sm opacity-75">{m.erro ?? (m.tipo === 'audio' ? 'Baixando áudio…' : 'Baixando mídia…')}</p>;
  }
  // Link da mídia falhou: mostra o aviso com "Tentar de novo" (em vez de ficar carregando para sempre)
  if (!src && isError) {
    return (
      <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
        <span className="opacity-75">Mídia indisponível</span>
        <span aria-hidden className="opacity-50">·</span>
        <button type="button" onClick={() => refetch()} disabled={isFetching}
          className="inline-flex items-center gap-1 rounded-md px-1 font-semibold text-primary underline-offset-2 hover:underline disabled:opacity-60">
          {isFetching ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <RotateCcw className="h-3 w-3" aria-hidden />} Tentar de novo
        </button>
      </p>
    );
  }
  if (m.tipo === 'audio') return <PlayerAudio src={src} segundos={m.duracao_s} transcricao={m.transcricao} minha={minha} />;
  if (m.tipo === 'imagem' || m.tipo === 'figurinha') {
    return (
      <>
        <button type="button" onClick={() => src && setAmpliada(true)} className="block overflow-hidden rounded-lg" aria-label="Ampliar foto">
          {src
            ? <img src={src} alt={m.texto ?? 'Foto'} loading="lazy" className={cn('max-h-80 w-auto max-w-full object-cover', m.tipo === 'figurinha' && 'max-h-32 bg-transparent')} />
            : <div className="flex h-48 w-60 items-center justify-center bg-black/5"><Loader2 className="h-5 w-5 animate-spin opacity-60" /></div>}
        </button>
        <Dialog open={ampliada} onOpenChange={setAmpliada}>
          <DialogContent className="max-w-[95vw] border-0 bg-transparent p-0 shadow-none sm:max-w-4xl">
            <DialogTitle className="sr-only">Foto</DialogTitle>
            {src && <img src={src} alt={m.texto ?? 'Foto'} className="max-h-[85vh] w-full rounded-lg object-contain" />}
          </DialogContent>
        </Dialog>
      </>
    );
  }
  if (m.tipo === 'video') {
    return src
      ? <video src={src} controls preload="metadata" playsInline className="max-h-80 w-full max-w-xs rounded-lg bg-black" />
      : <div className="flex h-40 w-60 items-center justify-center rounded-lg bg-black/10"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  }
  // documento
  return (
    <a href={src} target="_blank" rel="noopener noreferrer" download={m.midia_nome ?? undefined}
      className={cn('flex w-64 max-w-full items-center gap-3 rounded-lg p-2.5 transition', minha ? 'bg-card/70 hover:bg-card' : 'bg-muted hover:bg-muted-dark/40')}>
      <FileText className="h-8 w-8 shrink-0 opacity-80" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{m.midia_nome ?? 'Documento'}</span>
        <span className="text-xs opacity-70">{[m.midia_mime?.split('/')[1]?.toUpperCase(), tamanhoArquivo(m.midia_bytes)].filter(Boolean).join(' · ')}</span>
      </span>
      <Download className="h-4 w-4 shrink-0 opacity-70" aria-hidden />
    </a>
  );
}

interface Props {
  m: MensagemLocal;
  citada?: MensagemLocal | null;
  mostrarAutor?: boolean;
  aoResponder?: (m: MensagemLocal) => void;
  aoReenviar?: (m: MensagemLocal) => void;
  reenviando?: boolean;
}

/** Uma mensagem da conversa: cliente à esquerda, equipe à direita (lilás com texto escuro), nota interna em amarelo no centro. */
export const Bolha = memo(function Bolha({ m, citada, mostrarAutor, aoResponder, aoReenviar, reenviando }: Props) {
  if (m.tipo === 'sistema') {
    return <div className="my-2 text-center"><span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">{m.texto}</span></div>;
  }
  if (m.direcao === 'nota') {
    return (
      <div className="mx-auto my-2 max-w-[85%] rounded-[14px] border border-mm-alerta/20 bg-mm-alerta-fundo px-3 py-2 text-sm text-foreground">
        <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-mm-alerta">
          <StickyNote className="h-3 w-3" aria-hidden /> Nota interna · {m.autor_nome ?? 'Equipe'} · {horaCurta(m.criado_em)}
        </div>
        <TextoFormatado texto={m.texto ?? ''} />
      </div>
    );
  }
  const minha = m.direcao === 'saida';
  const texto = minha ? semAssinatura(m.texto) : m.texto;
  if (m.tipo === 'reacao') {
    return (
      <div className={cn('my-0.5 flex', minha ? 'justify-end' : 'justify-start')}>
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{minha ? (m.autor_nome?.split(' ')[0] ?? 'Equipe') : 'Cliente'} reagiu {m.texto}</span>
      </div>
    );
  }
  const temMidia = ['imagem', 'video', 'audio', 'documento', 'figurinha'].includes(m.tipo);
  return (
    <div className={cn('group my-0.5 flex items-end gap-1', minha ? 'justify-end' : 'justify-start')}>
      {minha && aoResponder && m.wa_id && (
        <button type="button" onClick={() => aoResponder(m)} aria-label="Responder esta mensagem"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted focus-visible:opacity-100 [@media(pointer:fine)]:opacity-0 [@media(pointer:fine)]:group-hover:opacity-100">
          <Reply className="h-4 w-4" />
        </button>
      )}
      <div className={cn(
        'relative max-w-[82%] rounded-[18px] px-3 py-1.5 text-[15px] leading-snug sm:max-w-[68%]',
        minha ? 'rounded-br-md bg-mm-lilas text-foreground' : 'rounded-bl-md border border-mm-borda-suave bg-card text-card-foreground',
        m.status === 'erro' && 'ring-2 ring-mm-rosa',
        m.local && m.status === 'pendente' && 'opacity-80',
      )}>
        {mostrarAutor && minha && (
          <p className="mb-0.5 text-[11px] font-semibold opacity-80">{m.origem === 'celular' ? 'Pelo celular do número' : m.autor_nome}</p>
        )}
        {citada && (
          <div className={cn('mb-1.5 rounded-lg border-l-4 px-2 py-1 text-xs', minha ? 'border-primary bg-card/70' : 'border-primary bg-muted')}>
            <p className="font-semibold">{citada.direcao === 'entrada' ? 'Cliente' : (citada.autor_nome?.split(' ')[0] ?? 'Equipe')}</p>
            <p className="line-clamp-2 opacity-80">{semAssinatura(citada.texto) || (citada.tipo === 'audio' ? 'Áudio' : 'Anexo')}</p>
          </div>
        )}
        {m.tipo === 'localizacao' && <MapPin className="mb-1 h-4 w-4" aria-hidden />}
        {m.tipo === 'contato' && <User className="mb-1 h-4 w-4" aria-hidden />}
        {temMidia && <div className={cn(texto && 'mb-1')}><Midia m={m} minha={minha} /></div>}
        {texto && <TextoFormatado texto={texto} />}
        <div className={cn('mt-0.5 flex items-center justify-end gap-1 text-[11px] tabular-nums', 'text-muted-foreground')}>
          <span>{horaCurta(m.criado_em)}</span>
          {minha && <Tiques status={m.status} />}
        </div>
        {m.status === 'erro' && (
          <div className="mt-1 flex items-center gap-2 border-t border-mm-borda-rosa pt-1 text-[13px] text-mm-rosa-texto">
            <span className="flex-1">{m.erro ?? 'Não enviada'}</span>
            {aoReenviar && (m.status === 'erro') && (
              <Button variant="contorno" className="h-11 shrink-0 px-3 text-[13px]" disabled={reenviando} onClick={() => aoReenviar(m)}>
                {reenviando ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />} Tentar de novo
              </Button>
            )}
          </div>
        )}
      </div>
      {!minha && aoResponder && m.wa_id && (
        <button type="button" onClick={() => aoResponder(m)} aria-label="Responder esta mensagem"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-muted focus-visible:opacity-100 [@media(pointer:fine)]:opacity-0 [@media(pointer:fine)]:group-hover:opacity-100">
          <Reply className="h-4 w-4" />
        </button>
      )}
    </div>
  );
});

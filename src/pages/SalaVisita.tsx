import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import type { DailyCall } from '@daily-co/daily-js';
import { CalendarClock, CheckCircle2, LifeBuoy, Loader2, Mic, Video, XCircle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Marca } from '@/components/app/Marca';
import { FotoEmpreendimento } from '@/components/app/Chamado';

type Situacao = 'cedo' | 'aberta' | 'encerrada' | 'cancelada';
type Info = {
  papel: 'cliente' | 'corretor' | 'equipe'; situacao: Situacao; inicio: string; abre_em: string;
  cliente: string; corretor: string; empreendimento: string | null; imagem: string | null;
};
type Entrada = Info & { url: string; convite: string; gravar?: boolean };

const FUSO = 'America/Fortaleza';
const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: FUSO, weekday: 'long', day: '2-digit', month: 'long' });

// Cores da marca na sala de vídeo
const TEMA = {
  colors: {
    accent: '#E92662', accentText: '#FFFFFF', background: '#1C1440', backgroundAccent: '#2C1F6B',
    baseText: '#FFFFFF', border: '#3D2F7A', mainAreaBg: '#140E30', mainAreaBgAccent: '#2C1F6B',
    mainAreaText: '#FFFFFF', supportiveText: '#CFC8EE',
  },
};

async function chamar<T>(token: string, acao: 'info' | 'entrar' | 'gravar' | 'ajuda', extra: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('sala-visita', { body: { token, acao, ...extra } });
  if (error) {
    const corpo = await (error as { context?: Response }).context?.json?.().catch(() => null);
    throw new Error(corpo?.erro ?? 'Não foi possível abrir a sala agora. Tente de novo em instantes.');
  }
  return data as T;
}

/** Sala MeMude: página pública do link pessoal da visita online (cliente ou corretor). Sem login. */
export default function SalaVisita() {
  const { token = '' } = useParams();
  const [info, setInfo] = useState<Info | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [entrando, setEntrando] = useState(false);
  const [naChamada, setNaChamada] = useState(false);
  const [saiu, setSaiu] = useState(false);
  // Aceite da gravação (só o cliente vê). Sem aceite a chamada acontece normalmente e nada é gravado.
  const [aceite, setAceite] = useState(false);
  // "Preciso de ajuda" (só corretor, durante a chamada): avisa o closer, que entra na sala pelo link da equipe
  const [ajuda, setAjuda] = useState<'idle' | 'enviando' | 'avisado' | 'erro'>('idle');
  const pedirAjuda = async () => {
    setAjuda('enviando');
    try {
      await chamar(token, 'ajuda');
      setAjuda('avisado');
    } catch {
      setAjuda('erro');
    }
    setTimeout(() => setAjuda('idle'), 20_000);
  };
  const area = useRef<HTMLDivElement>(null);
  const chamada = useRef<DailyCall | null>(null);

  const carregar = useCallback(async () => {
    try {
      setInfo(await chamar<Info>(token, 'info'));
      setErro(null);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, [token]);

  useEffect(() => { void carregar(); }, [carregar]);

  // Antes de abrir, confere de novo a cada 30 s (o botão aparece sozinho na hora certa)
  useEffect(() => {
    if (info?.situacao !== 'cedo') return;
    const t = setInterval(() => void carregar(), 30_000);
    return () => clearInterval(t);
  }, [info?.situacao, carregar]);

  useEffect(() => () => { void chamada.current?.destroy(); }, []);

  const entrar = async () => {
    setEntrando(true);
    setErro(null);
    try {
      const e = await chamar<Entrada>(token, 'entrar', { aceite });
      const { default: Daily } = await import('@daily-co/daily-js');
      // O espaço da chamada já existe na página (escondido); sem ele a Daily abriria uma janelinha flutuante
      if (!area.current) throw new Error('Não foi possível preparar a sala. Recarregue a página e tente de novo.');
      setNaChamada(true);
      const frame = Daily.createFrame(area.current, {
        iframeStyle: { width: '100%', height: '100%', border: '0' },
        showLeaveButton: true,
        showFullscreenButton: true,
        theme: TEMA,
      });
      chamada.current = frame;
      // Com o aceite do cliente, a gravação do áudio e a transcrição começam assim que ele entra
      if (e.gravar) frame.on('joined-meeting', () => { void chamar(token, 'gravar').catch(() => null); });
      frame.on('left-meeting', () => {
        void frame.destroy();
        chamada.current = null;
        setNaChamada(false);
        setSaiu(true);
      });
      await frame.join({ url: e.url, token: e.convite });
    } catch (e) {
      void chamada.current?.destroy();
      chamada.current = null;
      setNaChamada(false);
      setErro((e as Error).message || 'Não foi possível entrar na sala.');
    } finally {
      setEntrando(false);
    }
  };

  const corretor = info?.papel === 'corretor';
  const equipe = info?.papel === 'equipe';

  // Vindo do app do corretor (?entrar=1): entra sozinho quando a sala está aberta, sem pedir um segundo toque
  const [params] = useSearchParams();
  const autoEntrou = useRef(false);
  useEffect(() => {
    if (autoEntrou.current || params.get('entrar') !== '1' || info?.papel !== 'corretor' || info.situacao !== 'aberta') return;
    autoEntrou.current = true;
    void entrar();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- uma vez só, quando a sala abre
  }, [info?.papel, info?.situacao, params]);
  return (
    <>
    <div ref={area} className={naChamada ? 'fixed inset-0 z-50 bg-[#140E30]' : 'hidden'} aria-label="Sala de vídeo da visita" />
    {naChamada && corretor && (
      <button type="button" onClick={pedirAjuda} disabled={ajuda === 'enviando' || ajuda === 'avisado'}
        className="fixed left-1/2 top-3 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-full bg-[#E92662] px-4 py-2 text-sm font-extrabold text-white shadow-lg disabled:opacity-90">
        {ajuda === 'enviando' ? <Loader2 className="h-4 w-4 animate-spin" /> : <LifeBuoy className="h-4 w-4" aria-hidden />}
        {ajuda === 'avisado' ? 'Equipe avisada: alguém vai entrar' : ajuda === 'erro' ? 'Não foi possível avisar. Tente de novo' : 'Preciso de ajuda'}
      </button>
    )}
    <main style={{ colorScheme: 'light' }} className="min-h-dvh bg-gradient-to-b from-[#422F91] to-[#2C1F6B] px-4 py-6 text-white">
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <div className="self-center rounded-full bg-white px-4 py-2"><Marca rotulo="Sala online" /></div>

        <section className="rounded-3xl bg-white p-5 text-[#1E1640] shadow-xl" aria-live="polite">
          {!info && !erro && (
            <p className="flex items-center justify-center gap-2 py-10 text-[#5B5675]"><Loader2 className="h-5 w-5 animate-spin" /> Abrindo a sala…</p>
          )}

          {!info && erro && (
            <div className="py-6 text-center">
              <XCircle className="mx-auto h-10 w-10 text-rose-600" aria-hidden />
              <h1 className="mt-3 text-lg font-extrabold">Não encontramos esta sala</h1>
              <p className="mt-1 text-sm text-[#5B5675]">{erro} Confira se o link está completo ou fale com a MeMude pelo WhatsApp.</p>
            </div>
          )}

          {info && saiu && (
            <div className="py-6 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden />
              <h1 className="mt-3 text-lg font-extrabold">Chamada encerrada</h1>
              <p className="mt-1 text-sm text-[#5B5675]">
                {corretor ? 'Agora conte no app como foi a visita: a equipe da MeMude recebe na hora.' : equipe ? 'Você saiu da sala.' : `Obrigado, ${info.cliente}! A MeMude segue com você pelo WhatsApp.`}
              </p>
              <div className="mt-5 flex flex-col gap-2">
                {corretor && <a href="/app" className="rounded-2xl bg-[#E92662] px-5 py-3 text-center font-bold text-white">Contar como foi a visita</a>}
                {info.situacao === 'aberta' && (
                  <button type="button" onClick={() => { setSaiu(false); void entrar(); }} className="rounded-2xl border border-[#D9D3EE] px-5 py-3 font-bold">Voltar para a sala</button>
                )}
              </div>
            </div>
          )}

          {info && !saiu && (
            <>
              <div className="flex items-center gap-3">
                <FotoEmpreendimento url={info.imagem} nome={info.empreendimento} className="h-16 w-16 shrink-0 rounded-2xl" />
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wide text-[#422F91]">Visita online</p>
                  <h1 className="truncate text-lg font-extrabold">{info.empreendimento ?? 'Empreendimento'}</h1>
                  <p className="text-sm text-[#5B5675]">
                    {corretor ? <>Cliente: <strong>{info.cliente}</strong></>
                      : equipe ? <>Você entra como <strong>equipe MeMude</strong> · corretor {info.corretor}, cliente {info.cliente}</>
                        : <>Com o corretor <strong>{info.corretor}</strong></>}
                  </p>
                </div>
              </div>
              <p className="mt-4 flex items-center gap-2 rounded-2xl bg-[#EEEAF8] px-4 py-3 text-sm text-[#422F91]">
                <CalendarClock className="h-4 w-4 shrink-0" aria-hidden />
                <span className="first-letter:uppercase">{dia(info.inicio)}, às <strong>{hora(info.inicio)}</strong></span>
              </p>

              {info.situacao === 'aberta' && (
                <>
                  {info.papel === 'cliente' && (
                    <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-2xl border border-[#D9D3EE] p-3 text-sm">
                      <input type="checkbox" checked={aceite} onChange={(ev) => setAceite(ev.target.checked)}
                        className="mt-0.5 h-5 w-5 shrink-0 accent-[#E92662]" />
                      <span>
                        Concordo que o <strong>áudio</strong> desta chamada seja gravado e transcrito para registro do meu atendimento.
                        O vídeo não é gravado e o áudio é apagado em até 90 dias.{' '}
                        <a href="https://www.memude.com.br/politica-de-privacidade/" target="_blank" rel="noreferrer noopener" className="font-semibold text-[#422F91] underline">Saiba mais</a>
                        <span className="mt-1 block text-xs text-[#5B5675]">Opcional: sem marcar, a visita acontece normalmente e nada é gravado.</span>
                      </span>
                    </label>
                  )}
                  <button type="button" onClick={entrar} disabled={entrando}
                    className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#E92662] px-5 py-4 text-lg font-extrabold text-white shadow-lg disabled:opacity-70">
                    {entrando ? <Loader2 className="h-5 w-5 animate-spin" /> : <Video className="h-5 w-5" aria-hidden />} Entrar na sala
                  </button>
                  <p className="mt-3 flex items-start gap-2 text-xs text-[#5B5675]">
                    <Mic className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                    Não precisa instalar nada. Quando o navegador pedir, permita a câmera e o microfone.
                  </p>
                </>
              )}
              {info.situacao === 'cedo' && (
                <p className="mt-5 rounded-2xl border border-[#D9D3EE] px-4 py-3 text-center text-sm">
                  A sala abre às <strong>{hora(info.abre_em)}</strong>, 15 minutos antes da visita. Pode deixar esta página aberta: o botão aparece sozinho.
                </p>
              )}
              {info.situacao === 'encerrada' && (
                <p className="mt-5 rounded-2xl border border-[#D9D3EE] px-4 py-3 text-center text-sm">O horário desta visita já passou. Fale com a MeMude pelo WhatsApp para remarcar.</p>
              )}
              {info.situacao === 'cancelada' && (
                <p className="mt-5 rounded-2xl border border-[#D9D3EE] px-4 py-3 text-center text-sm">Esta visita foi cancelada ou remarcada. Fale com a MeMude pelo WhatsApp.</p>
              )}
              {erro && <p className="mt-3 text-center text-sm text-rose-700" role="alert">{erro}</p>}
            </>
          )}
        </section>

        <p className="text-center text-xs text-white/70">
          A videochamada acontece num ambiente seguro da MeMude. O link é pessoal: não compartilhe.
        </p>
      </div>
    </main>
    </>
  );
}

import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Marca } from '@/components/app/Marca';
import { cn } from '@/lib/utils';

type Info = { corretor: string; empreendimento: string | null; cliente: string; data: string; online: boolean; respondida: boolean; nota: number | null };

const ROTULO = ['Muito ruim', 'Ruim', 'Regular', 'Bom', 'Muito bom', 'Excelente'];

/** Avaliação do atendimento (nota de 0 a 5), pelo link que o cliente recebe no WhatsApp depois da visita. Sem login. */
export default function AvaliarVisita() {
  const { token = '' } = useParams();
  const [info, setInfo] = useState<Info | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [nota, setNota] = useState<number | null>(null);
  const [comentario, setComentario] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [enviada, setEnviada] = useState(false);

  useEffect(() => {
    void supabase.rpc('avaliacao_info', { p_token: token }).then(({ data, error }) => {
      if (error || !data) { setErro('Não encontramos esta avaliação. Confira se o link está completo.'); return; }
      const i = data as Info;
      setInfo(i);
      if (i.respondida) { setEnviada(true); setNota(i.nota); }
    });
  }, [token]);

  const enviar = async () => {
    if (nota === null) return;
    setEnviando(true);
    const { error } = await supabase.rpc('avaliacao_responder', { p_token: token, p_nota: nota, p_comentario: comentario.trim() || undefined });
    setEnviando(false);
    if (error) { setErro(error.message); return; }
    setEnviada(true);
  };

  return (
    <main style={{ colorScheme: 'light' }} className="min-h-dvh bg-gradient-to-b from-[#422F91] to-[#2C1F6B] px-4 py-6 text-white">
      <div className="mx-auto flex max-w-md flex-col gap-5">
        <div className="self-center rounded-full bg-white px-4 py-2"><Marca rotulo="Avaliação" /></div>
        <section className="rounded-3xl bg-white p-5 text-[#1E1640] shadow-xl" aria-live="polite">
          {!info && !erro && <p className="flex items-center justify-center gap-2 py-10 text-[#5B5675]"><Loader2 className="h-5 w-5 animate-spin" /> Carregando…</p>}
          {!info && erro && (
            <div className="py-6 text-center">
              <XCircle className="mx-auto h-10 w-10 text-rose-600" aria-hidden />
              <p className="mt-3 text-sm text-[#5B5675]">{erro}</p>
            </div>
          )}
          {info && enviada && (
            <div className="py-6 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden />
              <h1 className="mt-3 text-lg font-extrabold">Obrigado{info.cliente ? `, ${info.cliente}` : ''}!</h1>
              <p className="mt-1 text-sm text-[#5B5675]">Sua nota ajuda a MeMude a cuidar cada vez melhor do seu atendimento.</p>
            </div>
          )}
          {info && !enviada && (
            <>
              <h1 className="text-lg font-extrabold leading-snug">Como foi o atendimento de {info.corretor}?</h1>
              <p className="mt-1 text-sm text-[#5B5675]">
                Visita {info.online ? 'online ' : ''}{info.empreendimento ? `ao ${info.empreendimento} ` : ''}em {new Date(`${info.data}T12:00:00`).toLocaleDateString('pt-BR')}.
                Dê uma nota de 0 (muito ruim) a 5 (excelente).
              </p>
              <div className="mt-5 grid grid-cols-6 gap-2" role="radiogroup" aria-label="Nota de 0 a 5">
                {[0, 1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={nota === n} aria-label={`${n} – ${ROTULO[n]}`} onClick={() => setNota(n)}
                    className={cn('aspect-square rounded-2xl border text-xl font-extrabold transition',
                      nota === n ? 'border-[#E92662] bg-[#E92662] text-white' : 'border-[#D9D3EE] bg-white text-[#422F91] active:scale-95')}>
                    {n}
                  </button>
                ))}
              </div>
              <p className="mt-2 h-5 text-center text-sm font-semibold text-[#422F91]">{nota !== null ? ROTULO[nota] : ''}</p>
              <label className="mt-3 block text-sm font-semibold" htmlFor="av-comentario">Quer contar mais? (opcional)</label>
              <textarea id="av-comentario" rows={3} maxLength={1000} value={comentario} onChange={(e) => setComentario(e.target.value)}
                className="mt-1 w-full rounded-2xl border border-[#D9D3EE] bg-white p-3 text-sm text-[#1E1640] outline-none focus:border-[#422F91]"
                placeholder="O que foi bom ou o que podemos melhorar" />
              <button type="button" onClick={enviar} disabled={nota === null || enviando}
                className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-[#E92662] px-5 py-4 text-lg font-extrabold text-white shadow-lg disabled:opacity-50">
                {enviando && <Loader2 className="h-5 w-5 animate-spin" />} Enviar avaliação
              </button>
              {erro && <p className="mt-3 text-center text-sm text-rose-700" role="alert">{erro}</p>}
            </>
          )}
        </section>
      </div>
    </main>
  );
}

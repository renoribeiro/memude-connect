import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Video } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';

const ABRE_ANTES_MIN = 15;
const FECHA_DEPOIS_MIN = 180;

/** Botão "Entrar na sala" da visita online: libera 15 min antes do horário e leva à Sala MeMude com o link do corretor. */
export function BotaoSala({ visitaId, data, hora, className }: { visitaId: string; data: string; hora: string; className?: string }) {
  const navigate = useNavigate();
  const [agora, setAgora] = useState(Date.now());
  const [abrindo, setAbrindo] = useState(false);
  useEffect(() => { const t = setInterval(() => setAgora(Date.now()), 30_000); return () => clearInterval(t); }, []);

  const inicio = new Date(`${data}T${String(hora).slice(0, 5)}:00-03:00`).getTime();
  const abre = inicio - ABRE_ANTES_MIN * 60_000;
  const liberada = agora >= abre && agora <= inicio + FECHA_DEPOIS_MIN * 60_000;
  const abreAs = new Date(abre).toLocaleTimeString('pt-BR', { timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit' });

  const entrar = async () => {
    setAbrindo(true);
    const { data: links, error } = await supabase.rpc('visita_sala_links', { p_visita: visitaId });
    setAbrindo(false);
    const link = (links as { corretor?: string } | null)?.corretor;
    if (error || !link) { toast.error(error?.message ?? 'Não foi possível abrir a sala.'); return; }
    navigate(new URL(link).pathname);
  };

  if (agora > inicio + FECHA_DEPOIS_MIN * 60_000) return null;
  return (
    <button type="button" onClick={entrar} disabled={!liberada || abrindo}
      className={cn('flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-sm font-extrabold transition',
        liberada ? 'bg-mm-acao text-white active:scale-[0.99]' : 'bg-mm-lilas text-primary', className)}>
      {abrindo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" aria-hidden />}
      {liberada ? 'Entrar na sala online' : `Visita online · sala abre às ${abreAs}`}
    </button>
  );
}

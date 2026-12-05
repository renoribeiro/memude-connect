import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Video } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { supabase } from '@/integrations/supabase/client';
import { useAgora } from '@/hooks/conversas/useAgora';
import { FUSO, instanteFortaleza, MINUTO, SALA_ABRE_ANTES_MIN as ABRE_ANTES_MIN, SALA_FECHA_DEPOIS_MIN as FECHA_DEPOIS_MIN } from '@/lib/conversas/agenda';

/**
 * Botão "Entrar na sala" da visita online: libera 15 min antes do horário e leva à Sala MeMude já entrando
 * (o `?entrar=1` faz a sala entrar sozinha, sem pedir um segundo toque ao corretor).
 */
export function BotaoSala({ visitaId, data, hora, className }: { visitaId: string; data: string; hora: string; className?: string }) {
  const navigate = useNavigate();
  const agora = useAgora(30_000);
  const [abrindo, setAbrindo] = useState(false);

  const inicio = instanteFortaleza(data, hora);
  const abre = inicio - ABRE_ANTES_MIN * MINUTO;
  const liberada = agora >= abre && agora <= inicio + FECHA_DEPOIS_MIN * MINUTO;
  const abreAs = new Date(abre).toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });

  const entrar = async () => {
    setAbrindo(true);
    const { data: links, error } = await supabase.rpc('visita_sala_links', { p_visita: visitaId });
    setAbrindo(false);
    const link = (links as { corretor?: string } | null)?.corretor;
    if (error || !link) {
      toast.error('Não foi possível abrir a sala agora.', { description: 'Confira a internet e tente de novo. Se continuar, peça ajuda à equipe no Perfil.' });
      return;
    }
    navigate(`${new URL(link).pathname}?entrar=1`);
  };

  if (agora > inicio + FECHA_DEPOIS_MIN * MINUTO) return null;
  return (
    <button type="button" onClick={entrar} disabled={!liberada || abrindo}
      className={cn('flex h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-[15px] font-bold transition',
        liberada ? 'bg-primary text-primary-foreground active:scale-[0.99]' : 'bg-mm-lilas text-primary', className)}>
      {abrindo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" aria-hidden />}
      {liberada ? 'Entrar na sala online' : `Sala online abre às ${abreAs}`}
    </button>
  );
}

import { BellOff, BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePush } from '@/hooks/conversas/usePush';

/** Faixa do Início sobre as notificações deste aparelho: instalar, ativar ou desbloquear (quando a pessoa negou). */
export function AvisoNotificacoes() {
  const push = usePush();

  if (push.estado === 'negado') {
    return (
      <div role="status" className="mx-5 flex gap-3 rounded-2xl border border-mm-borda-rosa bg-mm-rosa-palido p-3">
        <BellOff className="mt-0.5 h-5 w-5 shrink-0 text-mm-rosa-texto" aria-hidden />
        <div className="min-w-0 flex-1 text-[13px] leading-snug">
          <p className="text-[15px] font-bold">As notificações estão bloqueadas: o chamado de cliente novo não toca no seu celular.</p>
          <p className="mt-1.5"><span className="font-bold">Android:</span> toque no cadeado ao lado do endereço (ou segure o ícone do app → Informações do app) → Notificações → Permitir.</p>
          <p className="mt-1"><span className="font-bold">iPhone:</span> Ajustes → Notificações → MeMude → Permitir Notificações.</p>
          <p className="mt-1 text-muted-foreground">Depois, feche e abra o app.</p>
        </div>
      </div>
    );
  }

  if (push.estado !== 'inativo' && push.estado !== 'instalar') return null;
  return (
    <div className="mx-5 rounded-2xl border border-mm-borda-suave bg-card p-3">
      <div className="flex items-center gap-3">
        <BellRing className="h-5 w-5 shrink-0 text-primary" aria-hidden />
        <p className="flex-1 text-[13px] font-semibold leading-snug">
          {push.estado === 'instalar' ? 'Instale o app (Compartilhar → Adicionar à Tela de Início) para o chamado tocar no seu celular.' : 'Ative as notificações para o chamado tocar no seu celular.'}
        </p>
        {push.estado === 'inativo' && <Button variant="contorno" className="h-11 px-4" onClick={push.ativar} disabled={push.ocupado}>{push.ocupado ? 'Ativando…' : 'Ativar'}</Button>}
      </div>
      {push.erro && <p role="alert" className="mt-2 text-[13px] font-semibold text-mm-rosa-texto">{push.erro}</p>}
    </div>
  );
}

import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, MapPin, Video } from 'lucide-react';
import { useConvites } from '@/hooks/conversas/useConvites';
import type { MinhaVisita } from '@/hooks/conversas/app';
import { diaCurto, diaRotulo, hojeISO } from '@/lib/conversas/agenda';
import { DetalheVisita, empreendimentoDa, nomeClienteDa, STATUS_VISITA_CORRETOR } from './DetalheVisita';

/** Visitas do corretor; agrupa por dia quando pedido. Tocar abre a gaveta "Visita" (ou o convite, se ainda não aceitou). */
export function ListaVisitas({ visitas, porDia }: { visitas: MinhaVisita[]; porDia?: boolean }) {
  const navigate = useNavigate();
  const { data: convites = [] } = useConvites(false); // mesmos dados do app (cache), sem outro canal
  const [aberta, setAberta] = useState<MinhaVisita | null>(null);

  const cartao = (v: MinhaVisita) => {
    // Convite ainda sem resposta: abre a tela Cliente novo (mesmo com prazo esgotado) em vez da gaveta
    const convite = v.status === 'aguardando_corretor' ? convites.find((x) => x.visita_id === v.id) : undefined;
    const pendente = v.status === 'aguardando_corretor';
    const nome = nomeClienteDa(v);
    const abrir = () => {
      if (pendente) { if (convite) navigate({ search: `?convite=${convite.convite_id}` }); return; }
      setAberta(v);
    };
    return (
      <button key={v.id} type="button" disabled={pendente && !convite} onClick={abrir}
        aria-label={pendente ? `Responder convite de ${nome}` : `Ver a visita com ${nome}`}
        className="flex w-full items-center gap-3 rounded-2xl border border-mm-borda-suave bg-card p-3 text-left transition enabled:active:scale-[0.99]">
        <span className="flex w-14 shrink-0 flex-col items-center rounded-xl bg-mm-lilas py-2 text-primary">
          <span className="text-[15px] font-extrabold leading-none tabular-nums">{String(v.horario_visita).slice(0, 5)}</span>
          {!porDia && v.data_visita !== hojeISO() && <span className="mt-1 text-[11px] font-bold uppercase">{diaCurto(v.data_visita)}</span>}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-bold">{nome}</span>
          <span className="block truncate text-[13px] text-muted-foreground">
            {empreendimentoDa(v)?.nome ?? 'Empreendimento'}
            {v.online ? <><Video className="mx-1 inline h-3 w-3" aria-hidden />online</>
              : (v.local_nome || v.meeting_neighborhood) && <><MapPin className="mx-1 inline h-3 w-3" aria-hidden />{v.local_nome ?? v.meeting_neighborhood}</>}
          </span>
          <span className={pendente ? 'mt-0.5 block text-[13px] font-semibold text-primary' : 'mt-0.5 block text-[13px] text-muted-foreground'}>
            {pendente
              ? (convite ? 'Falta você aceitar: toque para responder' : 'Aceite pendente: o prazo do convite passou e a equipe vai confirmar com você')
              : STATUS_VISITA_CORRETOR[v.status] ?? v.status}
          </span>
        </span>
        {(!pendente || convite) && <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />}
      </button>
    );
  };

  const gaveta = <DetalheVisita visita={aberta} aoFechar={() => setAberta(null)} />;
  if (!porDia) return <div className="space-y-2">{visitas.map(cartao)}{gaveta}</div>;
  const dias = [...new Set(visitas.map((v) => v.data_visita))];
  return (
    <div className="space-y-4">
      {dias.map((d) => (
        <div key={d} className="space-y-2">
          <p className="text-[11px] font-extrabold uppercase tracking-wider text-muted-foreground">{diaRotulo(d)}</p>
          {visitas.filter((v) => v.data_visita === d).map(cartao)}
        </div>
      ))}
      {gaveta}
    </div>
  );
}

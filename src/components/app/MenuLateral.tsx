import { NavLink } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { Building2, HelpCircle, Wallet } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { AvatarContato } from '@/components/conversas/pecas';
import { Marca } from './Marca';

export interface ItemMenu { to: string; rotulo: string; icone: LucideIcon; fim?: boolean }

const EXTRAS: ItemMenu[] = [
  { to: '/app/imoveis', rotulo: 'Imóveis', icone: Building2 },
  { to: '/app/comissoes', rotulo: 'Minhas comissões', icone: Wallet },
];

function Item({ item, contador }: { item: ItemMenu; contador?: number }) {
  return (
    <NavLink to={item.to} end={item.fim}
      className={({ isActive }) => cn('flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] transition',
        isActive ? 'bg-mm-lilas font-bold text-primary' : 'font-semibold text-muted-foreground hover:bg-muted hover:text-foreground')}>
      {({ isActive }) => (
        <>
          <item.icone className="h-5 w-5 shrink-0" strokeWidth={isActive ? 2.1 : 1.8} aria-hidden />
          <span className="min-w-0 flex-1 truncate">{item.rotulo}</span>
          {!!contador && (
            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-extrabold text-primary-foreground"
              aria-label={`${contador} não lidas`}>{contador}</span>
          )}
        </>
      )}
    </NavLink>
  );
}

/** Menu lateral do app no computador: as mesmas abas do celular, mais Imóveis e Comissões, e o pedido de ajuda sempre à mão. */
export function MenuLateral({ abas, naoLidas, aoPedirAjuda }: { abas: ItemMenu[]; naoLidas: number; aoPedirAjuda: () => void }) {
  const { profile, user } = useAuth();
  const nome = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || 'Corretor';
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-mm-borda-suave bg-card" aria-label="Menu do app">
      <div className="px-5 pb-5 pt-6"><Marca rotulo="Corretor" /></div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3" aria-label="Navegação do app">
        {abas.map((a) => <Item key={a.to} item={a} contador={a.to === '/app/conversas' ? naoLidas : undefined} />)}
        <div className="my-3 h-px bg-mm-borda-suave" aria-hidden />
        {EXTRAS.map((a) => <Item key={a.to} item={a} />)}
      </nav>
      <div className="space-y-2 border-t border-mm-borda-suave p-3">
        <button type="button" onClick={aoPedirAjuda}
          className="flex w-full items-center justify-center gap-2 h-11 rounded-full bg-mm-roxo px-3 text-[15px] font-bold text-white transition hover:opacity-95 active:scale-[0.99]">
          <HelpCircle className="h-5 w-5" aria-hidden /> Pedir ajuda à equipe
        </button>
        <NavLink to="/app/perfil" className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-muted">
          <AvatarContato nome={nome} chave={user?.id} foto={profile?.avatar_url} tamanho="sm" />
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-bold">{nome}</span>
            <span className="block text-[13px] text-muted-foreground">Corretor parceiro</span>
          </span>
        </NavLink>
      </div>
    </aside>
  );
}

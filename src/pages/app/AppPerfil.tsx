import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, Bell, BellOff, Building2, CalendarSync, ChevronRight, Download, LifeBuoy, LogOut, Share, ShieldCheck, Wallet, Zap } from 'lucide-react';
import { useTheme } from 'next-themes';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Drawer, DrawerContent, DrawerTitle } from '@/components/ui/drawer';
import { Topo } from '@/components/app/Topo';
import { Marca } from '@/components/app/Marca';
import { Bloco, CartaoNumero, Secao, Segmentado } from '@/components/app/ui';
import { TrocarFoto } from '@/components/app/TrocarFoto';
import { GavetaAgenda } from '@/components/app/GavetaAgenda';
import { EditarPerfil } from '@/components/app/EditarPerfil';
import { PedirAjuda } from '@/components/app/PedirAjuda';
import { RespostasRapidasPainel } from '@/components/conversas/RespostasRapidasPainel';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useDesempenho } from '@/hooks/conversas/dados';
import { usePush } from '@/hooks/conversas/usePush';
import { useInstalarApp } from '@/hooks/conversas/useInstalarApp';
import { telefoneLegivel } from '@/lib/conversas/formato';

type Tema = 'light' | 'dark' | 'system';

/** Meu perfil: dados, desempenho, ajuda, notificações, instalação e preferências. */
export default function AppPerfil() {
  const { profile, user, signOut } = useAuth();
  const { theme, setTheme } = useTheme();
  const push = usePush();
  const app = useInstalarApp();
  const { data: desempenho = [] } = useDesempenho(30);
  const eu = desempenho.find((d) => d.user_id === user?.id);
  const { data: corretor } = useQuery({
    queryKey: ['conversas', 'meu-cadastro', profile?.id],
    enabled: !!profile?.id,
    queryFn: async () => {
      const { data } = await supabase.from('corretores').select('creci, whatsapp, email, cidade, estado, nota_media')
        .eq('profile_id', profile!.id).is('deleted_at', null).maybeSingle();
      return data;
    },
  });
  const [respostas, setRespostas] = useState(false);
  const [agenda, setAgenda] = useState(false);
  const [editando, setEditando] = useState(false);
  const [ajuda, setAjuda] = useState(false);
  const nome = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || 'Corretor';
  const tema: Tema = theme === 'dark' || theme === 'light' ? theme : 'system';

  const dados = [
    { r: 'WhatsApp', v: corretor?.whatsapp ? telefoneLegivel(corretor.whatsapp) : profile?.phone ? telefoneLegivel(profile.phone) : null },
    { r: 'E-mail', v: corretor?.email ?? user?.email ?? null },
    { r: 'Cidade', v: [corretor?.cidade, corretor?.estado].filter(Boolean).join(' · ') || null },
    { r: 'CRECI', v: corretor?.creci ?? null },
  ];
  const linha = 'flex min-h-[56px] w-full items-center gap-3 px-4 py-3 text-left';

  return (
    <>
      <Topo titulo="Meu perfil" />
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 pb-6 pt-1">
        <Bloco>
          <div className="flex items-center gap-4">
            <TrocarFoto nome={nome} />
            <div className="min-w-0">
              <p className="truncate text-[18px] font-extrabold tracking-[-0.01em]">{nome}</p>
              <p className="truncate text-[15px] text-muted-foreground">Corretor parceiro · MeMude</p>
              {!profile?.avatar_url && <p className="text-[13px] font-semibold text-primary">Toque na foto para colocar a sua</p>}
              {corretor?.creci && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-full bg-mm-sucesso-fundo px-2 py-0.5 text-[11px] font-extrabold text-mm-sucesso">
                  <ShieldCheck className="h-3 w-3" aria-hidden /> CRECI {corretor.creci}
                </span>
              )}
            </div>
          </div>
        </Bloco>

        <Link to="/app/comissoes" className="flex items-center gap-3 rounded-2xl bg-mm-roxo p-4 text-white transition active:scale-[0.99]">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/15"><Wallet className="h-5 w-5" aria-hidden /></span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-extrabold">Minhas comissões</span>
            <span className="block text-[13px] text-white/80">Vendas, valores e andamento do pagamento</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0" aria-hidden />
        </Link>

        <section className="divide-y divide-mm-borda-suave rounded-2xl border border-mm-borda-suave bg-card">
          <button type="button" onClick={() => setAjuda(true)} className={linha}>
            <LifeBuoy className="h-5 w-5 text-primary" aria-hidden />
            <span className="flex-1"><span className="block text-[15px] font-bold">Pedir ajuda à equipe</span><span className="text-[13px] text-muted-foreground">Fechamento, documentação ou qualquer dúvida</span></span>
            <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden />
          </button>
          <Link to="/app/imoveis" className={linha}>
            <Building2 className="h-5 w-5 text-primary" aria-hidden />
            <span className="flex-1"><span className="block text-[15px] font-bold">Imóveis da MeMude</span><span className="text-[13px] text-muted-foreground">Catálogo para mandar aos clientes</span></span>
            <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden />
          </Link>
          <a href="/manual-do-corretor.pdf" target="_blank" rel="noopener noreferrer" className={linha}>
            <BookOpen className="h-5 w-5 text-primary" aria-hidden />
            <span className="flex-1"><span className="block text-[15px] font-bold">Manual do corretor</span><span className="text-[13px] text-muted-foreground">Como usar o app, passo a passo (PDF)</span></span>
            <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden />
          </a>
        </section>

        <Secao titulo="Meu desempenho" extra="últimos 30 dias">
          <div className="grid grid-cols-2 gap-2">
            <CartaoNumero valor={eu?.conversas_ativas ?? 0} rotulo="clientes ativos" />
            <CartaoNumero valor={eu?.tempo_medio_resposta_min == null ? '—' : `${String(eu.tempo_medio_resposta_min).replace('.', ',')} min`} rotulo="resposta média" />
            <CartaoNumero valor={eu?.respondidas_15min_pct == null ? '—' : `${Math.round(eu.respondidas_15min_pct)}%`} rotulo="respondidas em até 15 min"
              alerta={eu?.respondidas_15min_pct != null && eu.respondidas_15min_pct < 70} />
            <CartaoNumero valor={eu?.visitas_realizadas ?? 0} rotulo="visitas realizadas" />
          </div>
          <p className="text-[13px] text-muted-foreground">Responder em até 15 minutos (das 8h às 20h) deixa o cliente mais perto de fechar com você.</p>
        </Secao>

        <Secao titulo="Meus dados" acao={{ rotulo: 'Editar', aoTocar: () => setEditando(true) }}>
          <Bloco semPadding>
            <dl className="divide-y divide-mm-borda-suave">
              {dados.map((d) => (
                <div key={d.r} className="flex items-center justify-between gap-4 px-4 py-3 text-[15px]">
                  <dt className="text-muted-foreground">{d.r}</dt>
                  <dd className="min-w-0 truncate text-right font-bold">{d.v ?? '—'}</dd>
                </div>
              ))}
            </dl>
          </Bloco>
        </Secao>

        <Secao titulo="Aparelho e preferências">
          <section className="divide-y divide-mm-borda-suave rounded-2xl border border-mm-borda-suave bg-card">
            <div className={linha}>
              {push.estado === 'ativo' ? <Bell className="h-5 w-5 text-primary" aria-hidden /> : <BellOff className="h-5 w-5 text-muted-foreground" aria-hidden />}
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-bold">Notificações</p>
                <p className="text-[13px] text-muted-foreground">
                  {push.estado === 'ativo' ? 'Ativas neste aparelho: cliente novo e mensagens'
                    : push.estado === 'negado' ? 'Bloqueadas: libere nas configurações do celular'
                      : push.estado === 'instalar' ? 'No iPhone, instale o app para ativar'
                        : push.estado === 'indisponivel' ? 'Este navegador não suporta notificações' : 'Desligadas neste aparelho'}
                </p>
              </div>
              <Switch checked={push.estado === 'ativo'} disabled={push.ocupado || ['negado', 'instalar', 'indisponivel', 'carregando'].includes(push.estado)}
                onCheckedChange={(c) => (c ? push.ativar() : push.desativar())} aria-label="Notificações" />
            </div>
            {!app.instalado && (
              <div className={linha}>
                <Download className="h-5 w-5 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold">Instalar o app</p>
                  <p className="text-[13px] text-muted-foreground">
                    {app.ios ? <>Toque em <Share className="inline h-3 w-3" aria-label="Compartilhar" /> Compartilhar → “Adicionar à Tela de Início”</> : 'Abre em tela cheia, direto do ícone'}
                  </p>
                </div>
                {app.podePedir && <Button variant="contorno" className="h-11 px-4" onClick={app.instalar}>Instalar</Button>}
              </div>
            )}
            <button type="button" onClick={() => setAgenda(true)} className={linha}>
              <CalendarSync className="h-5 w-5 text-muted-foreground" aria-hidden />
              <span className="flex-1"><span className="block text-[15px] font-bold">Sincronizar agenda</span><span className="text-[13px] text-muted-foreground">Google Agenda, iPhone ou Outlook</span></span>
              <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden />
            </button>
            <button type="button" onClick={() => setRespostas(true)} className={linha}>
              <Zap className="h-5 w-5 text-muted-foreground" aria-hidden />
              <span className="flex-1"><span className="block text-[15px] font-bold">Respostas rápidas</span><span className="text-[13px] text-muted-foreground">Mensagens prontas para o chat</span></span>
              <ChevronRight className="h-5 w-5 text-muted-foreground" aria-hidden />
            </button>
            <div className="space-y-2 px-4 py-3">
              <p className="text-[15px] font-bold">Aparência</p>
              <Segmentado<Tema> rotulo="Aparência do app" valor={tema} aoMudar={setTheme} opcoes={[
                { valor: 'light', rotulo: 'Claro' }, { valor: 'dark', rotulo: 'Escuro' }, { valor: 'system', rotulo: 'Automático' },
              ]} />
            </div>
          </section>
        </Secao>

        <Button variant="outline" className="h-12 w-full text-mm-rosa-texto" onClick={signOut}><LogOut className="h-4 w-4" /> Sair</Button>
        <div className="flex justify-center pb-2"><Marca rotulo="Corretor" /></div>
      </div>
      <EditarPerfil aberto={editando} aoFechar={() => setEditando(false)} whatsappAtual={corretor?.whatsapp ?? null} />
      <PedirAjuda aberto={ajuda} aoFechar={() => setAjuda(false)} />
      <GavetaAgenda aberto={agenda} aoFechar={() => setAgenda(false)} />
      <Drawer open={respostas} onOpenChange={setRespostas}>
        <DrawerContent className="tema-memude max-h-[88dvh] bg-card">
          <DrawerTitle className="sr-only">Respostas rápidas</DrawerTitle>
          <div className="overflow-y-auto"><RespostasRapidasPainel /></div>
        </DrawerContent>
      </Drawer>
    </>
  );
}

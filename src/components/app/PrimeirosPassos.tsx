import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Camera, Check, Download, Smartphone, type LucideIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { useAuth } from '@/hooks/useAuth';
import { usePush } from '@/hooks/conversas/usePush';
import { useInstalarApp } from '@/hooks/conversas/useInstalarApp';
import { daquiDiasISO } from '@/lib/conversas/agenda';
import type { Convite } from '@/lib/conversas/tipos';
import { CartaoChamado } from './Chamado';
import { Secao } from './ui';

const CHAVE_VIU_CHAMADO = 'memude:app:viu-como-chega-chamado';
const jaViu = () => { try { return localStorage.getItem(CHAVE_VIU_CHAMADO) === '1'; } catch { return false; } };

type Passo = { id: string; icone: LucideIcon; titulo: string; texto: string; acao?: { rotulo: string; aoTocar: () => void; ocupado?: boolean } };

/**
 * Primeiros passos do corretor novo (no lugar dos blocos vazios do Início): instalar o app, ativar as notificações,
 * colocar a foto e ver como chega um chamado. Cada item some quando já está feito; com tudo feito, some a lista.
 */
export function PrimeirosPassos() {
  const navigate = useNavigate();
  const { profile } = useAuth();
  const push = usePush();
  const app = useInstalarApp();
  const [viu, setViu] = useState(jaViu);
  const [explicando, setExplicando] = useState(false);

  const passos: Passo[] = [];
  if (!app.instalado) {
    passos.push({
      id: 'instalar', icone: Download, titulo: 'Instale o app no celular',
      texto: app.ios ? 'No Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início".'
        : app.podePedir ? 'Ele abre em tela cheia, direto do ícone, como um app comum.'
          : 'No menu do navegador (⋮), toque em "Instalar app" ou "Adicionar à tela inicial".',
      acao: app.podePedir ? { rotulo: 'Instalar', aoTocar: app.instalar } : undefined,
    });
  }
  if (push.estado === 'inativo' || push.estado === 'negado' || push.estado === 'instalar') {
    passos.push({
      id: 'notificacoes', icone: Bell, titulo: 'Ative as notificações',
      texto: push.estado === 'instalar' ? 'No iPhone, instale o app primeiro. Depois volte aqui para ativar.'
        : push.estado === 'negado' ? 'Estão bloqueadas. Libere nas configurações do celular (Notificações → MeMude) e abra o app de novo.'
          : 'É assim que o celular toca quando chega um cliente novo para você.',
      acao: push.estado === 'inativo' ? { rotulo: push.ocupado ? 'Ativando…' : 'Ativar', aoTocar: push.ativar, ocupado: push.ocupado } : undefined,
    });
  }
  if (!profile?.avatar_url) {
    passos.push({
      id: 'foto', icone: Camera, titulo: 'Coloque sua foto',
      texto: 'O cliente e a equipe veem quem vai atender. Use uma foto do rosto, de frente.',
      acao: { rotulo: 'Colocar foto', aoTocar: () => navigate('/app/perfil') },
    });
  }
  if (!viu) {
    passos.push({
      id: 'chamado', icone: Smartphone, titulo: 'Veja como chega um chamado',
      texto: 'Um minuto para saber o que fazer quando o celular tocar.',
      acao: { rotulo: 'Ver', aoTocar: () => setExplicando(true) },
    });
  }

  const fecharExplicacao = () => {
    try { localStorage.setItem(CHAVE_VIU_CHAMADO, '1'); } catch { /* aparelho sem armazenamento: mostra de novo depois */ }
    setViu(true);
    setExplicando(false);
  };

  const total = 4;
  return (
    <>
      {passos.length > 0 && (
        <Secao titulo="Primeiros passos" extra={`${total - passos.length} de ${total} feitos`} recuo>
          <ul className="mx-5 divide-y divide-mm-borda-suave rounded-2xl border border-mm-borda-suave bg-card">
            {passos.map((p) => (
              <li key={p.id} className="flex items-start gap-3 p-4">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-mm-lilas text-primary"><p.icone className="h-5 w-5" aria-hidden /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-bold">{p.titulo}</p>
                  <p className="text-[13px] text-muted-foreground">{p.texto}</p>
                  {p.id === 'notificacoes' && push.erro && <p role="alert" className="mt-1 text-[13px] font-semibold text-mm-rosa-texto">{push.erro}</p>}
                </div>
                {p.acao && (
                  <Button variant="contorno" className="h-11 shrink-0 px-4" disabled={p.acao.ocupado} onClick={p.acao.aoTocar}>{p.acao.rotulo}</Button>
                )}
              </li>
            ))}
          </ul>
        </Secao>
      )}
      <ComoChegaChamado aberto={explicando} aoFechar={fecharExplicacao} />
    </>
  );
}

/** Explicação curta com um chamado de exemplo (nada vai para o servidor). */
export function ComoChegaChamado({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const [exemplo] = useState<Convite>(() => ({
    convite_id: 'exemplo', visita_id: 'exemplo', lead_nome: 'Mariana Souza', empreendimento: 'Residencial Exemplo',
    bairro: 'Meireles', local_nome: 'Stand de vendas', data_visita: daquiDiasISO(1), horario_visita: '10:00',
    enviado_em: new Date(Date.now() - 60_000).toISOString(), prazo_em: new Date(Date.now() + 9 * 60_000).toISOString(),
    imagem: null, renda: null, perfil: null, fonte: null,
  }) as unknown as Convite);
  const passos = [
    'O celular toca e aparece "Novo cliente para você": quem é, qual empreendimento, o dia e o tempo para aceitar.',
    'Toque em Aceitar. A conversa com o cliente abre e a visita entra na sua Agenda.',
    'Não pode ir? Toque em Não aceitar e diga o motivo: a equipe da MeMude chama outro corretor.',
    'Depois da visita, o app pede para você contar como foi. Leva um minuto.',
  ];
  return (
    <Drawer open={aberto} onOpenChange={(o) => !o && aoFechar()}>
      <DrawerContent className="tema-memude max-h-[92dvh] bg-card">
        <div className="overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
          <DrawerTitle className="text-[18px] font-extrabold">Como chega um cliente novo</DrawerTitle>
          <DrawerDescription className="mt-1 text-[15px]">É assim que o chamado aparece no Início (este é só um exemplo).</DrawerDescription>
          <div className="pointer-events-none mt-4" aria-hidden><CartaoChamado convite={exemplo} aoAbrir={() => undefined} /></div>
          <ol className="mt-4 space-y-3">
            {passos.map((t, i) => (
              <li key={t} className="flex gap-3 text-[15px]">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-mm-lilas text-[13px] font-extrabold text-primary">{i + 1}</span>
                <span className="pt-0.5">{t}</span>
              </li>
            ))}
          </ol>
          <Button variant="acao" className="mt-5 h-12 w-full text-[15px]" onClick={aoFechar}><Check className="h-4 w-4" /> Entendi</Button>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

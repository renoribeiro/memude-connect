import { useEffect, useState } from 'react';
import { Loader2, MessageSquarePlus, Phone, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { chaveTelefone, telefoneCanonico, telefoneExibicao, telefoneValido } from '@/lib/comercial/telefone';
import { telefoneLegivel } from '@/lib/conversas/formato';
import { useIniciarConversa } from '@/hooks/conversas/dados';
import { useIniciarPorTelefone } from '@/hooks/conversas/recepcao';
import { AvatarContato } from './pecas';

export interface NovaConversaInicial { telefone: string; nome: string | null }

/** Número digitado (ou clicado numa mensagem) que dá para usar direto, sem lead no CRM. */
function telefoneDaBusca(busca: string): string | null {
  const d = busca.replace(/\D/g, '');
  if (d.length < 10 || /[a-z]/i.test(busca) || !telefoneValido(busca)) return null;
  const c = telefoneCanonico(busca);
  // Internacional segue com "+" até o servidor (só dígitos seria lido como número brasileiro)
  return c && !((c.length === 12 || c.length === 13) && c.startsWith('55')) ? `+${c}` : c;
}

/** Começa (ou reabre) a conversa com um lead do CRM, ou direto com um número, pelo número da MeMude. */
export function NovaConversaDialog({ aberto, aoFechar, aoAbrir, inicial }: {
  aberto: boolean; aoFechar: () => void; aoAbrir: (id: string) => void;
  /** Número clicado numa mensagem (e o nome da linha, quando é uma lista de contatos). */
  inicial?: NovaConversaInicial | null;
}) {
  const [busca, setBusca] = useState('');
  const [nome, setNome] = useState('');
  const [leads, setLeads] = useState<{ id: string; nome: string; telefone: string | null; status_atendimento: string | null }[]>([]);
  const [buscando, setBuscando] = useState(false);
  const iniciar = useIniciarConversa();
  const iniciarTelefone = useIniciarPorTelefone();

  useEffect(() => {
    if (aberto && inicial) {
      setBusca(telefoneExibicao(inicial.telefone) || inicial.telefone);
      setNome(inicial.nome ?? '');
    }
    if (!aberto) setNome('');
  }, [aberto, inicial]);

  useEffect(() => {
    if (!aberto) { setBusca(''); setLeads([]); setBuscando(false); return; }
    const t = busca.trim();
    // Resposta de uma busca antiga que chega depois da nova é ignorada
    let vivo = true;
    const timer = setTimeout(async () => {
      setBuscando(true);
      const digitos = t.replace(/\D/g, '');
      let q = supabase.from('leads').select('id, nome, telefone, status_atendimento').is('deleted_at', null).not('telefone', 'is', null)
        .order('created_at', { ascending: false }).limit(12);
      const chave = telefoneDaBusca(t) ? chaveTelefone(t) : null;
      if (chave) q = q.eq('telefone_chave', chave);
      else if (digitos.length >= 4) q = q.ilike('telefone', `%${digitos}%`);
      else if (t.length >= 2) q = q.ilike('nome', `%${t.replace(/[%_]/g, '')}%`);
      const { data } = await q;
      if (!vivo) return;
      setLeads(data ?? []);
      setBuscando(false);
    }, 250);
    return () => { vivo = false; clearTimeout(timer); };
  }, [busca, aberto]);

  const abrir = (leadId: string) => iniciar.mutate({ lead: leadId }, {
    onSuccess: (id) => { aoFechar(); aoAbrir(String(id)); },
  });
  const numero = telefoneDaBusca(busca);
  const ocupado = iniciar.isPending || iniciarTelefone.isPending;
  const abrirNumero = () => numero && iniciarTelefone.mutate({ telefone: numero, nome }, {
    onSuccess: (id) => { aoFechar(); aoAbrir(String(id)); },
  });

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && aoFechar()}>
      <DialogContent className="tema-memude max-w-md">
        <DialogHeader>
          <DialogTitle>Nova conversa</DialogTitle>
          <DialogDescription>Escolha o lead ou digite o número. Se ele já conversa com a MeMude, a conversa existente abre.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome ou telefone do lead" className="h-12 pl-9" aria-label="Buscar lead ou número" />
          {buscando && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />}
        </div>
        {numero && !leads.length && !buscando && (
          <div className="space-y-2 rounded-2xl border border-mm-borda-suave bg-mm-lilas/50 p-3">
            <p className="flex items-center gap-2 text-sm font-bold">
              <Phone className="h-4 w-4 text-primary" aria-hidden /> {telefoneExibicao(numero)}
              <span className="font-normal text-muted-foreground">· ainda não é lead</span>
            </p>
            <Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome do contato (opcional)" className="h-11" aria-label="Nome do contato" maxLength={80} />
            <Button variant="acao" className="h-11 w-full" disabled={ocupado} onClick={abrirNumero}>
              {iniciarTelefone.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquarePlus className="h-4 w-4" />} Começar conversa com este número
            </Button>
            <p className="text-xs text-muted-foreground">O lead entra no CRM sozinho quando o cliente responder.</p>
          </div>
        )}
        <div className="max-h-80 space-y-0.5 overflow-y-auto">
          {leads.map((l) => (
            <button key={l.id} type="button" disabled={ocupado} onClick={() => abrir(l.id)}
              className="flex w-full items-center gap-3 rounded-2xl px-2 py-2 text-left transition hover:bg-mm-lilas disabled:opacity-60">
              <AvatarContato nome={l.nome} chave={l.id} tamanho="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold">{l.nome}</span>
                <span className="block text-xs text-muted-foreground">{telefoneLegivel(l.telefone)}{l.status_atendimento ? ` · ${l.status_atendimento}` : ''}</span>
              </span>
              {iniciar.isPending && iniciar.variables?.lead === l.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquarePlus className="h-4 w-4 text-mm-acao" />}
            </button>
          ))}
          {!buscando && !leads.length && !numero && <p className="py-6 text-center text-sm text-muted-foreground">Nenhum lead encontrado.</p>}
        </div>
        <p className="text-xs text-muted-foreground">Para proteger o número, cada número inicia no máximo 40 conversas novas por dia.</p>
      </DialogContent>
    </Dialog>
  );
}

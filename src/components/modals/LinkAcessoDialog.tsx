import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Loader2, MessageCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { chamarFuncao } from '@/lib/erroAmigavel';
import { telefoneCanonico } from '@/lib/comercial/telefone';

/**
 * Link de acesso: o admin gera o link de criar senha de uma pessoa e manda pelo WhatsApp.
 * Não passa pelo e-mail (sem o limite de envios por hora). O link vale por 1 hora, funciona uma vez
 * e gerar outro anula o anterior.
 */
export interface PessoaLink { user_id: string; first_name: string; last_name: string; email: string; phone?: string }

function mensagem(primeiro: string, email: string, link: string) {
  return [
    `Olá, ${primeiro}! Este é o seu acesso ao App MeMude Corretor.`,
    '',
    '1) Toque no link abaixo e crie a sua senha: pelo menos 12 caracteres, com letra maiúscula, letra minúscula e número:',
    link,
    '',
    `2) Depois, entre em core.memudecore.com.br com o e-mail ${email} e a senha nova.`,
    '3) Instale o app na tela inicial do celular e ative as notificações: é assim que você fica sabendo de cliente novo.',
    '',
    'O link vale por 1 hora e só funciona uma vez. Se expirar, me avise que eu mando outro.',
  ].join('\n');
}

export function LinkAcessoDialog({ pessoa, aoFechar }: { pessoa: PessoaLink | null; aoFechar: () => void }) {
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; email: string; em: number } | null>(null);
  const [copiado, setCopiado] = useState<'link' | 'msg' | null>(null);

  const gerar = async (p: PessoaLink) => {
    setGerando(true); setErro(null); setLink(null);
    try {
      const r = await chamarFuncao<{ link: string; email: string }>('manage-user', { action: 'link_acesso', user_id: p.user_id });
      setLink({ url: r.link, email: r.email, em: Date.now() });
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível gerar o link.');
    } finally {
      setGerando(false);
    }
  };

  // Gera ao abrir para a pessoa escolhida; fechar descarta o link da tela
  useEffect(() => {
    setCopiado(null);
    if (pessoa) void gerar(pessoa); else { setLink(null); setErro(null); }
  }, [pessoa?.user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const primeiro = pessoa?.first_name?.split(' ')[0] || 'tudo bem';
  const texto = link && pessoa ? mensagem(primeiro, link.email, link.url) : '';
  const fone = telefoneCanonico(pessoa?.phone);
  const validoAte = link ? new Date(link.em + 60 * 60_000).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';

  const copiar = async (qual: 'link' | 'msg') => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(qual === 'link' ? link.url : texto);
      setCopiado(qual);
    } catch {
      setErro('Não consegui copiar. Selecione o texto e copie.');
    }
  };

  return (
    <Dialog open={!!pessoa} onOpenChange={(v) => !v && aoFechar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><KeyRound className="h-5 w-5 text-primary" /> Link de acesso</DialogTitle>
          <DialogDescription>
            {pessoa ? <>Para <strong className="text-foreground">{pessoa.first_name} {pessoa.last_name}</strong> criar a senha e entrar. Mande só para a própria pessoa: o link entra na conta dela.</> : null}
          </DialogDescription>
        </DialogHeader>

        {gerando && <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Gerando o link…</div>}
        {erro && <p role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">{erro}</p>}

        {link && !gerando && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">Vale até <strong className="text-foreground">{validoAte}</strong> e funciona uma vez. Gerar outro anula este.</p>
            <Textarea readOnly rows={9} value={texto} className="text-sm" aria-label="Mensagem pronta para enviar" onFocus={(e) => e.currentTarget.select()} />
            <div className="grid gap-2 sm:grid-cols-2">
              <Button onClick={() => copiar('msg')}>{copiado === 'msg' ? <Check /> : <Copy />} {copiado === 'msg' ? 'Mensagem copiada' : 'Copiar mensagem'}</Button>
              <Button variant="outline" asChild>
                <a href={`https://wa.me/${fone ?? ''}?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer noopener">
                  <MessageCircle /> {fone ? 'Abrir no WhatsApp dele' : 'Abrir no WhatsApp'}
                </a>
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button variant="ghost" size="sm" onClick={() => copiar('link')}>{copiado === 'link' ? <Check /> : <Copy />} {copiado === 'link' ? 'Link copiado' : 'Copiar só o link'}</Button>
              <Button variant="ghost" size="sm" onClick={() => pessoa && gerar(pessoa)}><RefreshCw /> Gerar outro</Button>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={aoFechar}>Fechar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

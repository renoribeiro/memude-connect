import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2 } from 'lucide-react';
import type { EmailOtpType } from '@supabase/supabase-js';
import Logo from '@/components/ui/logo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { supabase } from '@/integrations/supabase/client';

/**
 * Destino dos links dos e-mails de login que não pedem senha: confirmar cadastro, entrar por link e trocar e-mail.
 * O código só é usado quando a pessoa toca em "Continuar". Assim, antivírus de e-mail e prévias do WhatsApp, que
 * abrem o link sozinhos, não gastam o link de uso único. (Nova senha e convite usam /reset-password.)
 */
const TIPOS: Record<string, { tipo: EmailOtpType; titulo: string; texto: string; feito: string }> = {
  email: { tipo: 'email', titulo: 'Entrar no MeMude', texto: 'Toque em Continuar para entrar.', feito: 'Pronto! Entrando…' },
  signup: { tipo: 'email', titulo: 'Confirmar seu e-mail', texto: 'Toque em Continuar para confirmar o seu e-mail.', feito: 'E-mail confirmado! Entrando…' },
  magiclink: { tipo: 'email', titulo: 'Entrar no MeMude', texto: 'Toque em Continuar para entrar.', feito: 'Pronto! Entrando…' },
  email_change: { tipo: 'email_change', titulo: 'Confirmar o novo e-mail', texto: 'Toque em Continuar para confirmar a troca de e-mail.', feito: 'E-mail trocado!' },
};

export default function ConfirmarEmailPage() {
  const navigate = useNavigate();
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const tokenHash = params.get('token_hash');
  const config = TIPOS[params.get('type') ?? ''];
  const [estado, setEstado] = useState<'esperando' | 'confirmando' | 'feito' | 'erro'>('esperando');

  const confirmar = async () => {
    if (!tokenHash || !config) return;
    setEstado('confirmando');
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: config.tipo });
    if (error) { setEstado('erro'); return; }
    setEstado('feito');
    window.setTimeout(() => navigate('/', { replace: true }), 1200);
  };

  const valido = !!tokenHash && !!config;
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-background px-5 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center"><Logo size="md" showText={false} /></div>
        <Card className="rounded-[22px] border-mm-borda-suave shadow-none">
          <CardHeader>
            <CardTitle className="text-[26px] font-extrabold tracking-[-0.02em]">{config?.titulo ?? 'Link do MeMude'}</CardTitle>
            <CardDescription>
              {!valido || estado === 'erro'
                ? 'Este link é inválido, já foi usado ou expirou. Peça um novo para a equipe da MeMude.'
                : estado === 'feito' ? config.feito : config.texto}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {estado === 'feito' ? (
              <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> {config.feito}</p>
            ) : !valido || estado === 'erro' ? (
              <Button className="w-full" onClick={() => navigate('/auth')}>Ir para o login</Button>
            ) : (
              <Button variant="acao" className="h-[54px] w-full text-base" disabled={estado === 'confirmando'} onClick={confirmar}>
                {estado === 'confirmando' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Continuar
              </Button>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

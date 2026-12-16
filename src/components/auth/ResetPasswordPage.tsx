import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import Logo from '@/components/ui/logo';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';

const MIN_PASSWORD_LENGTH = 12;
// Mesma regra do servidor (Supabase): letra minúscula, letra maiúscula e número
const REGRA_SENHA = 'pelo menos 12 caracteres, com letra maiúscula, letra minúscula e número';
const senhaForte = (s: string) => s.length >= MIN_PASSWORD_LENGTH && /[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s);

export default function ResetPasswordPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [sessionReady, setSessionReady] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // Link de acesso do Connect: traz o código no endereço e só é usado ao salvar a senha.
  // Assim a prévia do WhatsApp (que abre o link sozinha) não gasta o link de uso único.
  const [tokenHash] = useState(() => new URLSearchParams(window.location.search).get('token_hash'));
  // Convite (usuário novo) ou nova senha: os dois terminam com a pessoa criando a senha aqui
  const [tipoLink] = useState<'invite' | 'recovery'>(() => (new URLSearchParams(window.location.search).get('type') === 'invite' ? 'invite' : 'recovery'));

  useEffect(() => {
    if (tokenHash) {
      setSessionReady(true);
      setCheckingSession(false);
      return;
    }
    let active = true;
    const finishCheck = async () => {
      const { data } = await supabase.auth.getSession();
      if (active) {
        setSessionReady(Boolean(data.session));
        setCheckingSession(false);
      }
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        if (!active) return;
        if (event === 'PASSWORD_RECOVERY' || session) {
          setSessionReady(true);
          setCheckingSession(false);
        }
      },
    );
    void finishCheck();

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [tokenHash]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!senhaForte(password)) {
      toast({
        title: 'Senha fraca',
        description: `Use ${REGRA_SENHA}.`,
        variant: 'destructive',
      });
      return;
    }
    if (password !== confirmation) {
      toast({
        title: 'As senhas não coincidem',
        variant: 'destructive',
      });
      return;
    }

    setSaving(true);
    try {
      // O código do link vale uma vez: se a senha for recusada depois de usá-lo, a nova tentativa
      // aproveita a mesma sessão (marcada nesta aba) em vez de pedir o código de novo.
      const marca = tokenHash ? `memude:link-usado:${tokenHash}` : '';
      if (tokenHash && !sessionStorage.getItem(marca)) {
        const { error: otpError } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: tipoLink });
        if (otpError) throw new Error('Este link já foi usado ou expirou. Peça um link novo para a equipe da MeMude.');
        sessionStorage.setItem(marca, '1');
      }
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        throw new Error(/at least one character|weak|should contain/i.test(error.message)
          ? `Senha fraca. Use ${REGRA_SENHA}.`
          : /same/i.test(error.message) ? 'A senha nova precisa ser diferente da anterior.' : error.message);
      }
      if (marca) sessionStorage.removeItem(marca);

      await supabase.auth.signOut();
      toast({
        title: 'Senha atualizada',
        description: 'Entre novamente usando sua nova senha.',
      });
      navigate('/auth', { replace: true });
    } catch (error) {
      toast({
        title: 'Não foi possível atualizar a senha',
        description: error instanceof Error
          ? error.message
          : 'Solicite um novo link de recuperação.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-background px-5 py-8">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center">
          <Logo size="md" showText={false} />
        </div>
        <Card className="rounded-[22px] border-mm-borda-suave shadow-none">
          <CardHeader>
            <CardTitle className="text-[26px] font-extrabold tracking-[-0.02em]">{tipoLink === 'invite' ? 'Criar sua senha' : 'Redefinir senha'}</CardTitle>
            <CardDescription>
              Crie uma senha com {REGRA_SENHA}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {checkingSession ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Validando o link...
              </div>
            ) : !sessionReady ? (
              <div className="space-y-4">
                <p className="text-sm text-muted-foreground">
                  Este link é inválido ou expirou. Solicite uma nova recuperação de senha.
                </p>
                <Button className="w-full" onClick={() => navigate('/auth')}>
                  Voltar ao login
                </Button>
              </div>
            ) : (
              <form className="space-y-4" onSubmit={handleSubmit}>
                <div className="space-y-2">
                  <Label htmlFor="new-password">Nova senha</Label>
                  <div className="relative">
                    <Input
                      id="new-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      minLength={MIN_PASSWORD_LENGTH}
                      maxLength={100}
                      autoComplete="new-password"
                      className="pr-10"
                      required
                    />
                    <button
                      type="button"
                      className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
                      onClick={() => setShowPassword((visible) => !visible)}
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                    >
                      {showPassword
                        ? <EyeOff className="h-4 w-4" />
                        : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="confirm-password">Confirmar nova senha</Label>
                  <Input
                    id="confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    minLength={MIN_PASSWORD_LENGTH}
                    maxLength={100}
                    autoComplete="new-password"
                    required
                  />
                </div>
                <Button className="w-full" type="submit" disabled={saving}>
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Atualizar senha
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}

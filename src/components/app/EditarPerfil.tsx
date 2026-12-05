import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { mensagemErro } from '@/lib/conversas/servidor';
import { TrocarFoto } from './TrocarFoto';

/**
 * Editar meus dados sem sair do app: nome (perfil), WhatsApp (cadastro do corretor) e foto.
 * O corretor só altera os próprios dados de contato; status, roleta e avaliação ficam com a equipe (gatilho no banco).
 */
export function EditarPerfil({ aberto, aoFechar, whatsappAtual }: { aberto: boolean; aoFechar: () => void; whatsappAtual: string | null }) {
  const { profile, definirNome } = useAuth();
  const qc = useQueryClient();
  const [nome, setNome] = useState('');
  const [sobrenome, setSobrenome] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  useEffect(() => {
    if (!aberto) return;
    setNome(profile?.first_name ?? '');
    setSobrenome(profile?.last_name ?? '');
    setWhatsapp(whatsappAtual ?? '');
  }, [aberto, profile?.first_name, profile?.last_name, whatsappAtual]);

  const digitos = whatsapp.replace(/\D/g, '');
  const valido = nome.trim().length >= 2 && (digitos.length === 0 || (digitos.length >= 10 && digitos.length <= 13));

  const salvar = useMutation({
    mutationFn: async () => {
      if (!profile?.id) throw new Error('Perfil não encontrado. Saia e entre de novo.');
      const campos = { first_name: nome.trim(), last_name: sobrenome.trim() };
      const { error } = await supabase.from('profiles').update(campos).eq('id', profile.id);
      if (error) throw error;
      if (digitos && digitos !== (whatsappAtual ?? '').replace(/\D/g, '')) {
        const { error: e2 } = await supabase.from('corretores').update({ whatsapp: digitos })
          .eq('profile_id', profile.id).is('deleted_at', null);
        if (e2) throw e2;
      }
      return campos;
    },
    onSuccess: (campos) => {
      definirNome(campos);
      qc.invalidateQueries({ queryKey: ['conversas', 'meu-cadastro'] });
      toast.success('Dados salvos');
      aoFechar();
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });

  const nomeCompleto = [nome, sobrenome].filter(Boolean).join(' ') || 'Corretor';
  return (
    <Drawer open={aberto} onOpenChange={(o) => !o && aoFechar()}>
      <DrawerContent className="tema-memude max-h-[92dvh] bg-card">
        <div className="overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2">
          <DrawerTitle className="text-[18px] font-extrabold">Editar meus dados</DrawerTitle>
          <DrawerDescription className="mt-1 text-[15px]">A equipe da MeMude vê estes dados. O cliente não vê o seu telefone.</DrawerDescription>

          <div className="mt-4 flex items-center gap-4">
            <TrocarFoto nome={nomeCompleto} />
            <p className="text-[13px] text-muted-foreground">Toque na foto para trocar. Use uma foto do rosto, de frente.</p>
          </div>

          <label htmlFor="perfil-nome" className="mt-4 block text-[13px] font-bold">Nome</label>
          <Input id="perfil-nome" value={nome} onChange={(e) => setNome(e.target.value)} maxLength={60} autoComplete="given-name" className="mt-1.5 h-12 text-base" />
          <label htmlFor="perfil-sobrenome" className="mt-3 block text-[13px] font-bold">Sobrenome</label>
          <Input id="perfil-sobrenome" value={sobrenome} onChange={(e) => setSobrenome(e.target.value)} maxLength={80} autoComplete="family-name" className="mt-1.5 h-12 text-base" />
          <label htmlFor="perfil-whatsapp" className="mt-3 block text-[13px] font-bold">Seu WhatsApp</label>
          <Input id="perfil-whatsapp" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} inputMode="tel" autoComplete="tel"
            placeholder="(85) 99999-9999" className="mt-1.5 h-12 text-base" />
          {!valido && digitos.length > 0 && <p className="mt-1 text-[13px] text-mm-rosa-texto">Confira o número com DDD.</p>}

          <Button variant="acao" className="mt-5 h-12 w-full text-[15px]" disabled={!valido || salvar.isPending} onClick={() => salvar.mutate()}>
            {salvar.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Salvar
          </Button>
        </div>
      </DrawerContent>
    </Drawer>
  );
}

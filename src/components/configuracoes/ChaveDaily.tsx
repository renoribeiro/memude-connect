import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, KeyRound, Loader2, Video } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';

type Status = { configurada: boolean; atualizada_em?: string };

/** Chave da Daily (sala de vídeo): vai direto para o cofre do banco e nunca é mostrada de volta. Só admin. */
export function ChaveDaily() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [chave, setChave] = useState('');

  const { data: status, isLoading } = useQuery({
    queryKey: ['chave-daily-status'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('chave_daily_status');
      if (error) throw error;
      return data as Status;
    },
  });

  const salvar = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('salvar_chave_daily', { p_chave: chave });
      if (error) throw error;
    },
    onSuccess: () => {
      setChave('');
      qc.invalidateQueries({ queryKey: ['chave-daily-status'] });
      toast({ title: 'Chave da Daily salva', description: 'Guardada no cofre do banco. Ela não aparece mais na tela.' });
    },
    onError: (e: Error) => toast({ title: 'Não foi possível salvar', description: e.message, variant: 'destructive' }),
  });

  const atualizadaEm = status?.atualizada_em
    ? new Date(status.atualizada_em).toLocaleString('pt-BR', { timeZone: 'America/Fortaleza', dateStyle: 'short', timeStyle: 'short' })
    : null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Video className="h-5 w-5" /> Videochamada (Daily)</CardTitle>
        <CardDescription>Chave de acesso da sala de vídeo da MeMude. Fica guardada criptografada e só o servidor consegue usar.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="flex items-center gap-2 text-sm">
          {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : status?.configurada
            ? <><CheckCircle className="h-4 w-4 text-emerald-600" /> Chave configurada{atualizadaEm ? ` (salva em ${atualizadaEm})` : ''}.</>
            : <><KeyRound className="h-4 w-4 text-amber-600" /> Nenhuma chave salva ainda.</>}
        </p>
        <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); if (chave.trim()) salvar.mutate(); }}>
          <div className="flex-1 space-y-2">
            <Label htmlFor="chave-daily">{status?.configurada ? 'Trocar a chave' : 'API key da Daily'}</Label>
            <Input id="chave-daily" type="password" autoComplete="off" spellCheck={false}
              placeholder="Cole aqui a chave (Daily › Developers › API key)"
              value={chave} onChange={(e) => setChave(e.target.value)} />
          </div>
          <Button type="submit" disabled={!chave.trim() || salvar.isPending}>
            {salvar.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} Salvar chave
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

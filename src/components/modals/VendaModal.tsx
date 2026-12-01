import { useState, useEffect, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/hooks/use-toast';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CalendarIcon, Loader2, DollarSign, TrendingDown, ArrowRight, Paperclip, AlertTriangle } from 'lucide-react';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { formatCurrency } from '@/utils/formatters';
import {
    comprovanteFileName,
    createComprovanteSignedUrls,
    normalizeComprovantePath,
} from '@/lib/comprovantes';
import type { Database } from '@/integrations/supabase/types';
import type { CrmLead } from '@/hooks/useCrmPipeline';
import BonusVenda from '@/components/vendas/BonusVenda';
import { bonusDoBanco, bonusParaBanco, validarBonus, type BonusBanco, type BonusForm } from '@/lib/vendas/bonus';

type VendaStatus = NonNullable<Database['public']['Tables']['vendas']['Row']['status']>;

interface VendaModalProps {
    isOpen: boolean;
    onClose: () => void;
    vendaId: string | null;
    crmLead?: CrmLead;
}



const VendaModal = ({ isOpen, onClose, vendaId, crmLead }: VendaModalProps) => {
    const { profile } = useAuth();
    const { toast } = useToast();
    const queryClient = useQueryClient();
    const isEditing = !!vendaId;

    // Form state
    const [leadId, setLeadId] = useState('');
    const [empreendimentoId, setEmpreendimentoId] = useState('');
    const [corretorId, setCorretorId] = useState('');
    const [vendaDireta, setVendaDireta] = useState(false);
    const [valorImovel, setValorImovel] = useState('');
    const [comissaoPercentual, setComissaoPercentual] = useState('6');
    const [impostoPercentual, setImpostoPercentual] = useState('20');
    // Divisão padrão da MeMude: 50% corretor / 50% MeMude (o corretor vê esse valor no app)
    const [percentualCorretor, setPercentualCorretor] = useState('50');
    const [confirmarForaPadrao, setConfirmarForaPadrao] = useState<string[] | null>(null);
    const [status, setStatus] = useState<VendaStatus>('pendente');
    const [dataVenda, setDataVenda] = useState<Date>(new Date());
    const [dataPagamento, setDataPagamento] = useState<Date | undefined>();
    const [observacoes, setObservacoes] = useState('');
    const [torre, setTorre] = useState('');
    const [unidade, setUnidade] = useState('');
    const [bonus, setBonus] = useState<BonusForm[]>([]);
    const [comprovantes, setComprovantes] = useState<string[]>([]);
    const [comprovanteUrls, setComprovanteUrls] = useState<Record<string, string>>({});
    const [isUploading, setIsUploading] = useState(false);
    const originalComprovantesRef = useRef<string[]>([]);
    const sessionUploadsRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        if (isOpen && crmLead && !vendaId) {
            setLeadId(crmLead.lead_id);
            setEmpreendimentoId(crmLead.empreendimento_id ?? crmLead.leads?.empreendimento_id ?? '');
            setCorretorId(crmLead.leads?.corretor_designado_id ?? '');
            setValorImovel(crmLead.valor_estimado == null ? '' : String(crmLead.valor_estimado));
        }
    }, [isOpen, crmLead, vendaId]);

    // Fetch system settings for defaults
    const { data: settings } = useQuery({
        queryKey: ['system-settings-financeiro'],
        queryFn: async ({ signal }) => {
            const { data } = await supabase
                .from('system_settings')
                .select('key, value')
                .in('key', ['tax_rate_percentage', 'default_commission_percentage']);
            return data || [];
        },
    });

    // Fetch leads
    const { data: leads = [] } = useQuery({
        queryKey: ['leads-for-venda'],
        queryFn: async ({ signal }) => {
            const { data } = await supabase
                .from('leads')
                .select('id, nome, telefone, empreendimento_id, corretor_designado_id')
                .order('nome');
            return data || [];
        },
    });

    // Fetch empreendimentos
    const { data: empreendimentos = [] } = useQuery({
        queryKey: ['empreendimentos-for-venda'],
        queryFn: async () => {
            const { data } = await supabase
                .from('empreendimentos')
                .select('id, nome, valor_min, valor_max')
                .eq('ativo', true)
                .order('nome');
            return data || [];
        },
    });

    // Fetch corretores
    const { data: corretores = [] } = useQuery({
        queryKey: ['corretores-for-venda'],
        queryFn: async () => {
            const { data, error } = await supabase
                .from('corretores')
                .select(`
                    id,
                    profiles (
                        first_name,
                        last_name
                    )
                `)
                .eq('status', 'ativo');
            
            if (error) throw error;
            
            return (data || []).map((cor: any) => ({
                id: cor.id,
                nome: `${cor.profiles?.first_name || ''} ${cor.profiles?.last_name || ''}`.trim() || 'Corretor sem nome'
            }));
        },
    });

    // Fetch existing venda for editing
    const { data: vendaData } = useQuery({
        queryKey: ['venda-detail', vendaId],
        queryFn: async ({ signal }) => {
            if (!vendaId) return null;
            const { data, error } = await supabase
                .from('vendas')
                .select('id, lead_id, corretor_id, empreendimento_id, data_venda, valor_imovel, comissao_percentual, imposto_percentual, percentual_corretor, is_venda_direta, status, observacoes, data_pagamento, comprovantes, torre, unidade, historica, corretor_externo')
                .eq('id', vendaId)
                .abortSignal(signal)
                .single();
            if (error) throw error;
            return data;
        },
        enabled: !!vendaId,
    });

    // Bônus já lançados na venda
    const { data: bonusSalvos } = useQuery({
        queryKey: ['venda-bonus', vendaId],
        queryFn: async ({ signal }) => {
            const { data, error } = await supabase
                .from('venda_bonus')
                .select('id, descricao, valor, imposto_percentual, percentual_corretor, status, data_pagamento')
                .eq('venda_id', vendaId)
                .order('created_at')
                .abortSignal(signal);
            if (error) throw error;
            return (data ?? []) as BonusBanco[];
        },
        enabled: !!vendaId,
    });

    useEffect(() => {
        if (bonusSalvos) setBonus(bonusSalvos.map(bonusDoBanco));
    }, [bonusSalvos]);

    // Set defaults from settings
    useEffect(() => {
        if (settings && !vendaId) {
            const taxRate = settings.find(s => s.key === 'tax_rate_percentage');
            const commRate = settings.find(s => s.key === 'default_commission_percentage');
            if (taxRate) setImpostoPercentual(taxRate.value);
            if (commRate) setComissaoPercentual(commRate.value);
        }
    }, [settings, vendaId]);

    // Fill form when editing
    useEffect(() => {
        if (vendaData) {
            setLeadId(vendaData.lead_id || '');
            setEmpreendimentoId(vendaData.empreendimento_id || '');
            setCorretorId(vendaData.corretor_id || '');
            setVendaDireta(vendaData.is_venda_direta || false);
            setValorImovel(String(vendaData.valor_imovel || ''));
            setComissaoPercentual(String(vendaData.comissao_percentual || '6'));
            setImpostoPercentual(String(vendaData.imposto_percentual || '20'));
            setPercentualCorretor(String(vendaData.percentual_corretor ?? 50));
            setStatus(vendaData.status || 'pendente');
            setDataVenda(vendaData.data_venda ? new Date(vendaData.data_venda + 'T12:00:00') : new Date());
            setDataPagamento(vendaData.data_pagamento ? new Date(vendaData.data_pagamento + 'T12:00:00') : undefined);
            setObservacoes(vendaData.observacoes || '');
            setTorre(vendaData.torre || '');
            setUnidade(vendaData.unidade || '');
            const originalComprovantes = (vendaData.comprovantes || [])
                .map(normalizeComprovantePath)
                .filter((path): path is string => Boolean(path));
            originalComprovantesRef.current = originalComprovantes;
            sessionUploadsRef.current.clear();
            setComprovantes(originalComprovantes);
        }
    }, [vendaData]);

    useEffect(() => {
        let active = true;
        if (!isOpen || comprovantes.length === 0) {
            setComprovanteUrls({});
            return () => {
                active = false;
            };
        }

        void createComprovanteSignedUrls(
            comprovantes.map((path) => ({ vendaId, path })),
        ).then((urls) => {
            if (active) setComprovanteUrls(urls);
        }).catch(() => {
            if (active) setComprovanteUrls({});
        });

        return () => {
            active = false;
        };
    }, [comprovantes, isOpen, vendaId]);

    // Reset form on close
    useEffect(() => {
        if (!isOpen) {
            setLeadId('');
            setEmpreendimentoId('');
            setCorretorId('');
            setVendaDireta(false);
            setValorImovel('');
            setComissaoPercentual('6');
            setImpostoPercentual('20');
            setPercentualCorretor('50');
            setConfirmarForaPadrao(null);
            setStatus('pendente');
            setDataVenda(new Date());
            setDataPagamento(undefined);
            setObservacoes('');
            setTorre('');
            setUnidade('');
            setBonus([]);
            setComprovantes([]);
            setComprovanteUrls({});
            originalComprovantesRef.current = [];
            sessionUploadsRef.current.clear();
        }
    }, [isOpen]);

    // Auto-fill empreendimento and corretor from lead
    useEffect(() => {
        if (leadId && !isEditing && !crmLead) {
            const lead = leads.find(l => l.id === leadId);
            if (lead) {
                if (lead.empreendimento_id) setEmpreendimentoId(lead.empreendimento_id);
                if (lead.corretor_designado_id) setCorretorId(lead.corretor_designado_id);
            }
        }
    }, [leadId, leads, isEditing, crmLead]);

    // Real-time calculations
    const calculations = useMemo(() => {
        const valor = parseFloat(valorImovel) || 0;
        const comissao = parseFloat(comissaoPercentual) || 0;
        const imposto = parseFloat(impostoPercentual) || 0;
        const lida = parseFloat(percentualCorretor);
        const parte = Math.min(100, Math.max(0, Number.isFinite(lida) ? lida : 50));

        const comissaoBruta = valor * comissao / 100;
        const valorImposto = comissaoBruta * imposto / 100;
        const comissaoLiquida = comissaoBruta - valorImposto;
        const valorCorretor = vendaDireta ? 0 : comissaoLiquida * parte / 100;
        const valorMemude = vendaDireta ? comissaoLiquida : comissaoLiquida * (100 - parte) / 100;

        return { comissaoBruta, valorImposto, comissaoLiquida, valorCorretor, valorMemude, parte };
    }, [valorImovel, comissaoPercentual, impostoPercentual, percentualCorretor, vendaDireta]);

    // Grava os bônus depois da venda: apaga os removidos, atualiza os que mudaram e cria os novos
    const salvarBonus = async (idVenda: string | null) => {
        if (!idVenda) return;
        const manter = new Set(bonus.filter(b => b.id).map(b => b.id as string));
        const removidos = (bonusSalvos ?? []).map(b => b.id).filter(id => !manter.has(id));
        if (removidos.length) {
            const { error } = await supabase.from('venda_bonus').delete().in('id', removidos);
            if (error) throw error;
        }
        const existentes = bonus.filter(b => b.id).map(b => bonusParaBanco(b, idVenda));
        const novos = bonus.filter(b => !b.id).map(b => bonusParaBanco(b, idVenda));
        if (existentes.length) {
            const { error } = await supabase.from('venda_bonus').upsert(existentes as never);
            if (error) throw error;
        }
        if (novos.length) {
            const { error } = await supabase.from('venda_bonus').insert(novos);
            if (error) throw error;
        }
    };

    // Save mutation
    const saveMutation = useMutation({
        mutationFn: async () => {
            const payload = {
                lead_id: leadId,
                empreendimento_id: empreendimentoId,
                corretor_id: vendaDireta ? null : (corretorId || null),
                valor_imovel: parseFloat(valorImovel),
                comissao_percentual: parseFloat(comissaoPercentual),
                imposto_percentual: parseFloat(impostoPercentual),
                percentual_corretor: vendaDireta ? 50 : calculations.parte,
                is_venda_direta: vendaDireta,
                status,
                data_venda: format(dataVenda, 'yyyy-MM-dd'),
                data_pagamento: dataPagamento ? format(dataPagamento, 'yyyy-MM-dd') : null,
                observacoes: observacoes || null,
                torre: torre.trim() || null,
                unidade: unidade.trim() || null,
                created_by: profile?.id,
                comprovantes,
            };

            let idSalvo: string | null = vendaId;
            if (crmLead && !isEditing) {
                const { data, error } = await supabase.rpc('complete_crm_sale', {
                    p_crm_lead_id: crmLead.id, p_sale: payload,
                });
                if (error) throw error;
                await salvarBonus(data);
                return;
            }
            if (isEditing) {
                const { error } = await supabase
                    .from('vendas')
                    .update(payload)
                    .eq('id', vendaId);
                if (error) throw error;
            } else {
                const { data, error } = await supabase
                    .from('vendas')
                    .insert(payload)
                    .select('id')
                    .single();
                if (error) throw error;
                idSalvo = data.id;
            }
            await salvarBonus(idSalvo);

            // Sync lead owner for RLS visibility if not a direct sale and broker is selected
            if (!vendaDireta && corretorId && leadId) {
                const { error: leadUpdateError } = await supabase
                    .from('leads')
                    .update({ corretor_designado_id: corretorId })
                    .eq('id', leadId);
                if (leadUpdateError) {
                    console.error('Error syncing lead broker:', leadUpdateError);
                }
            }
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['vendas'] });
            const removedOriginals = originalComprovantesRef.current.filter(
                path => !comprovantes.includes(path),
            );
            const discardedUploads = [...sessionUploadsRef.current].filter(
                path => !comprovantes.includes(path),
            );
            const pathsToDelete = [...new Set([...removedOriginals, ...discardedUploads])];
            if (pathsToDelete.length > 0) {
                void supabase.storage.from('comprovantes').remove(pathsToDelete).then(({ error }) => {
                    if (error) console.error('Falha ao limpar comprovantes removidos:', error.message);
                });
            }
            originalComprovantesRef.current = [...comprovantes];
            sessionUploadsRef.current.clear();
            queryClient.invalidateQueries({ queryKey: ['crm-leads'] });
            queryClient.invalidateQueries({ queryKey: ['venda-detail'] });
            queryClient.invalidateQueries({ queryKey: ['venda-bonus'] });
            toast({
                title: isEditing ? 'Venda atualizada' : 'Venda registrada',
                description: isEditing ? 'Os dados da venda foram atualizados.' : 'A venda foi registrada com sucesso.',
            });
            onClose();
        },
        onError: (error: Error) => {
            toast({
                title: 'Erro ao salvar venda',
                description: error.message,
                variant: 'destructive',
            });
        },
    });

    const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = event.target.files;
        if (!files || files.length === 0) return;

        const file = files[0];
        if (file.size > 10 * 1024 * 1024) {
            toast({
                title: 'Arquivo muito grande',
                description: 'O tamanho máximo do comprovante é de 10MB.',
                variant: 'destructive',
            });
            return;
        }

        const allowedTypes = ['application/pdf', 'image/png', 'image/jpeg'];
        if (!allowedTypes.includes(file.type)) {
            toast({
                title: 'Formato não suportado',
                description: 'Selecione um arquivo PDF ou imagem (PNG, JPG).',
                variant: 'destructive',
            });
            return;
        }

        try {
            setIsUploading(true);
            const extensionByMime: Record<string, string> = {
                'application/pdf': 'pdf',
                'image/png': 'png',
                'image/jpeg': 'jpg',
            };
            const ownerFolder = profile?.user_id || 'admin';
            const filePath = `${ownerFolder}/${crypto.randomUUID()}.${extensionByMime[file.type]}`;

            const { data, error } = await supabase.storage
                .from('comprovantes')
                .upload(filePath, file, {
                    cacheControl: '3600',
                    contentType: file.type,
                    upsert: false,
                });

            if (error) throw error;
            sessionUploadsRef.current.add(data.path);
            setComprovantes(prev => [...prev, data.path]);
            toast({
                title: 'Upload concluído',
                description: 'O comprovante foi anexado com sucesso.',
            });
        } catch (error: any) {
            toast({
                title: 'Erro no upload',
                description: error.message || 'Não foi possível enviar o arquivo.',
                variant: 'destructive',
            });
        } finally {
            setIsUploading(false);
        }
    };

    const handleRemoveFile = (urlToRemove: string) => {
        setComprovantes(prev => prev.filter(url => url !== urlToRemove));
    };

    const handleClose = () => {
        if (saveMutation.isPending) return;
        if (isUploading) {
            toast({
                title: 'Aguarde o envio do comprovante',
                description: 'O formulário poderá ser fechado assim que o upload terminar.',
            });
            return;
        }
        const abandonedUploads = [...sessionUploadsRef.current];
        sessionUploadsRef.current.clear();
        if (abandonedUploads.length > 0) {
            void supabase.storage.from('comprovantes').remove(abandonedUploads).then(({ error }) => {
                if (error) console.error('Falha ao limpar upload cancelado:', error.message);
            });
        }
        onClose();
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        const valor = Number(valorImovel);
        const comissao = Number(comissaoPercentual);
        const imposto = Number(impostoPercentual);
        if (!leadId || !empreendimentoId || !Number.isFinite(valor) || valor <= 0) {
            toast({ title: 'Preencha os campos obrigatórios', variant: 'destructive' });
            return;
        }

        if (
            !Number.isFinite(comissao) || !Number.isFinite(imposto)
            || comissao < 0 || comissao > 100 || imposto < 0 || imposto > 100
        ) {
            toast({ title: 'Porcentagens devem estar entre 0 e 100', variant: 'destructive' });
            return;
        }

        const erroBonus = validarBonus(bonus);
        if (erroBonus) {
            toast({ title: 'Confira o bônus', description: erroBonus, variant: 'destructive' });
            return;
        }

        // Fora do padrão: pergunta antes de gravar (o corretor vê o valor no app)
        const parte = Number(percentualCorretor);
        if (!vendaDireta && (percentualCorretor.trim() === '' || !Number.isFinite(parte) || parte < 0 || parte > 100)) {
            toast({ title: 'A parte do corretor deve estar entre 0 e 100%', variant: 'destructive' });
            return;
        }
        const avisos: string[] = [];
        if (!vendaDireta && parte !== 50) {
            avisos.push(`Divisão: corretor ${parte}% e MeMude ${100 - parte}% (o padrão é 50% / 50%).`);
        }
        const padraoComissao = Number(settings?.find(s => s.key === 'default_commission_percentage')?.value ?? 6);
        const padraoImposto = Number(settings?.find(s => s.key === 'tax_rate_percentage')?.value ?? 20);
        if (comissao !== padraoComissao) avisos.push(`Comissão da venda: ${comissao}% (o padrão é ${padraoComissao}%).`);
        if (imposto !== padraoImposto) avisos.push(`Imposto: ${imposto}% (o padrão é ${padraoImposto}%).`);
        // Na edição, só pergunta de novo se algum desses números mudou
        const mudou = !isEditing || !vendaData
            || Number(vendaData.percentual_corretor ?? 50) !== (vendaDireta ? 50 : parte)
            || Number(vendaData.comissao_percentual) !== comissao
            || Number(vendaData.imposto_percentual) !== imposto;
        if (avisos.length && mudou) { setConfirmarForaPadrao(avisos); return; }

        saveMutation.mutate();
    };

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !open && !saveMutation.isPending && handleClose()}>
            <DialogContent className="sale-modal max-w-2xl max-h-[90vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <DollarSign className="h-5 w-5 text-primary" />
                        {isEditing ? 'Editar Venda' : crmLead ? 'Confirmar venda do lead' : 'Nova Venda'}
                    </DialogTitle>
                </DialogHeader>

                {crmLead && !isEditing && <p className="text-sm text-muted-foreground">Ao salvar, a venda será registrada e o cartão irá para a coluna de vendas concluídas. O status abaixo se refere ao pagamento da comissão.</p>}
                {vendaData?.historica && (
                    <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                        <strong>Venda histórica</strong> (cadastrada a partir da planilha). Ela não é enviada ao MeMude Financeiro, porque os recebimentos já estão lançados lá.
                        {vendaData.corretor_externo && <> Corretor: <strong>{vendaData.corretor_externo}</strong> (sem cadastro no sistema).</>}
                    </p>
                )}
                <form onSubmit={handleSubmit} className="space-y-6">
                    {/* Lead & Empreendimento */}
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="lead">Cliente *</Label>
                            <Select value={leadId} onValueChange={value => { if (value) setLeadId(value); }} disabled={!!crmLead}>
                                <SelectTrigger id="lead">
                                    <SelectValue placeholder="Selecione o cliente" />
                                </SelectTrigger>
                                <SelectContent>
                                    {crmLead?.leads && !leads.some(l => l.id === crmLead.lead_id) && (
                                        <SelectItem value={crmLead.lead_id}>{crmLead.leads.nome}</SelectItem>
                                    )}
                                    {leads.map(lead => (
                                        <SelectItem key={lead.id} value={lead.id}>
                                            {lead.nome} - {lead.telefone}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="empreendimento">Empreendimento *</Label>
                            <Select value={empreendimentoId} onValueChange={value => { if (value) setEmpreendimentoId(value); }}>
                                <SelectTrigger id="empreendimento">
                                    <SelectValue placeholder="Selecione o empreendimento" />
                                </SelectTrigger>
                                <SelectContent>
                                    {empreendimentos.map(emp => (
                                        <SelectItem key={emp.id} value={emp.id}>
                                            {emp.nome}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>

                    {/* Torre & Unidade */}
                    <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-2">
                            <Label htmlFor="torre">Torre / Bloco</Label>
                            <Input
                                id="torre"
                                placeholder="Ex.: Torre 2"
                                maxLength={40}
                                value={torre}
                                onChange={(e) => setTorre(e.target.value)}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="unidade">Unidade</Label>
                            <Input
                                id="unidade"
                                placeholder="Ex.: Apto 1707"
                                maxLength={40}
                                value={unidade}
                                onChange={(e) => setUnidade(e.target.value)}
                            />
                        </div>
                    </div>

                    {/* Corretor & Venda Direta */}
                    <div className="grid grid-cols-2 gap-4 items-end">
                        <div className="space-y-2">
                            <Label htmlFor="corretor">Corretor</Label>
                            <Select
                                value={corretorId}
                                onValueChange={value => { if (value) setCorretorId(value); }}
                                disabled={vendaDireta}
                            >
                                <SelectTrigger id="corretor">
                                    <SelectValue placeholder="Selecione o corretor" />
                                </SelectTrigger>
                                <SelectContent>
                                    {corretores.map(cor => (
                                        <SelectItem key={cor.id} value={cor.id}>
                                            {cor.nome}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="flex items-center gap-3 pb-1">
                            <Switch
                                checked={vendaDireta}
                                onCheckedChange={(checked) => {
                                    setVendaDireta(checked);
                                    if (checked) setCorretorId('');
                                }}
                            />
                            <Label>Venda Direta</Label>
                            {vendaDireta && (
                                <Badge variant="secondary" className="text-xs">100% MeMude</Badge>
                            )}
                        </div>
                    </div>

                    <Separator />

                    {/* Valores */}
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                        <div className="space-y-2">
                            <Label htmlFor="valor">Valor do Imóvel (R$) *</Label>
                            <Input
                                type="number"
                                step="0.01"
                                placeholder="500000.00"
                                id="valor" value={valorImovel}
                                onChange={(e) => setValorImovel(e.target.value)}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="comissao">Comissão (%)</Label>
                            <Input
                                type="number"
                                step="0.1"
                                id="comissao" value={comissaoPercentual}
                                onChange={(e) => setComissaoPercentual(e.target.value)}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="imposto">Imposto (%)</Label>
                            <Input
                                type="number"
                                step="0.1"
                                id="imposto" value={impostoPercentual}
                                onChange={(e) => setImpostoPercentual(e.target.value)}
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="parte-corretor">Parte do corretor (%)</Label>
                            <Input
                                type="number"
                                step="1"
                                min={0}
                                max={100}
                                id="parte-corretor"
                                value={vendaDireta ? '0' : percentualCorretor}
                                disabled={vendaDireta}
                                aria-describedby="parte-corretor-ajuda"
                                className={!vendaDireta && Number(percentualCorretor) !== 50 ? 'border-amber-500 focus-visible:ring-amber-500' : undefined}
                                onChange={(e) => setPercentualCorretor(e.target.value)}
                            />
                            <p id="parte-corretor-ajuda" className={!vendaDireta && Number(percentualCorretor) !== 50 ? 'flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400' : 'text-xs text-muted-foreground'}>
                                {!vendaDireta && Number(percentualCorretor) !== 50 ? <><AlertTriangle className="h-3 w-3" /> Fora do padrão (50%)</> : 'Padrão: 50%'}
                            </p>
                        </div>
                    </div>

                    {/* Calculation Preview */}
                    {parseFloat(valorImovel) > 0 && (
                        <div className="rounded-lg border bg-muted/60 text-foreground p-4 space-y-3">
                            <h4 className="text-sm font-semibold text-foreground flex items-center gap-2">
                                <TrendingDown className="h-4 w-4" />
                                Cálculo Automático
                            </h4>
                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Comissão Bruta:</span>
                                    <span className="font-mono font-medium">{formatCurrency(calculations.comissaoBruta)}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Imposto:</span>
                                    <span className="font-mono font-medium text-red-600 dark:text-red-400">
                                        - {formatCurrency(calculations.valorImposto)}
                                    </span>
                                </div>
                                <div className="flex justify-between col-span-2 pt-2 border-t">
                                    <span className="text-foreground font-medium">Comissão Líquida:</span>
                                    <span className="font-mono font-bold text-lg">{formatCurrency(calculations.comissaoLiquida)}</span>
                                </div>
                            </div>
                            <Separator />
                            <div className="grid grid-cols-2 gap-3 text-sm">
                                <div className="flex justify-between items-center">
                                    <span className="text-muted-foreground flex items-center gap-1">
                                        <ArrowRight className="h-3 w-3" /> Corretor ({vendaDireta ? 0 : calculations.parte}%):
                                    </span>
                                    <span className="font-mono font-semibold text-blue-700 dark:text-blue-300">
                                        {formatCurrency(calculations.valorCorretor)}
                                    </span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-muted-foreground flex items-center gap-1">
                                        <ArrowRight className="h-3 w-3" /> MeMude ({vendaDireta ? 100 : 100 - calculations.parte}%):
                                    </span>
                                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                                        {formatCurrency(calculations.valorMemude)}
                                    </span>
                                </div>
                            </div>
                        </div>
                    )}

                    <BonusVenda
                        lista={bonus}
                        onChange={setBonus}
                        impostoPadrao={impostoPercentual}
                        parteCorretorPadrao={vendaDireta ? '0' : String(calculations.parte)}
                        semCorretor={vendaDireta}
                    />

                    <Separator />

                    {/* Datas & Status */}
                    <div className="grid grid-cols-3 gap-4">
                        <div className="space-y-2">
                            <Label>Data da Venda</Label>
                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button variant="outline" className="w-full justify-start text-left font-normal">
                                        <CalendarIcon className="mr-2 h-4 w-4" />
                                        {format(dataVenda, 'dd/MM/yyyy', { locale: ptBR })}
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0">
                                    <Calendar
                                        mode="single"
                                        selected={dataVenda}
                                        onSelect={(date) => date && setDataVenda(date)}
                                        locale={ptBR}
                                    />
                                </PopoverContent>
                            </Popover>
                        </div>
                        <div className="space-y-2">
                            <Label>Data de Pagamento</Label>
                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button variant="outline" className="w-full justify-start text-left font-normal">
                                        <CalendarIcon className="mr-2 h-4 w-4" />
                                        {dataPagamento
                                            ? format(dataPagamento, 'dd/MM/yyyy', { locale: ptBR })
                                            : 'Selecionar data'}
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0">
                                    <Calendar
                                        mode="single"
                                        selected={dataPagamento}
                                        onSelect={setDataPagamento}
                                        locale={ptBR}
                                    />
                                </PopoverContent>
                            </Popover>
                        </div>
                        <div className="space-y-2">
                            <Label>Status</Label>
                            <Select value={status} onValueChange={(value: VendaStatus) => setStatus(value)}>
                                <SelectTrigger>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="pendente">Pendente</SelectItem>
                                    <SelectItem value="aprovada">Aprovada</SelectItem>
                                    <SelectItem value="paga">Paga</SelectItem>
                                    {(!crmLead || isEditing) && <SelectItem value="cancelada">Cancelada</SelectItem>}
                                </SelectContent>
                            </Select>
                        </div>
                    </div>

                    {/* Observações */}
                    <div className="space-y-2">
                        <Label htmlFor="observacoes">Observações</Label>
                        <Textarea
                            placeholder="Observações adicionais sobre a venda..."
                            value={observacoes}
                            onChange={(e) => setObservacoes(e.target.value)}
                            rows={3}
                        />
                    </div>

                    {/* Actions */}
                    <div className="flex flex-col sm:flex-row sm:justify-between sm:items-end gap-4 pt-4 border-t">
                        <div className="flex flex-col items-start gap-2 max-w-full sm:max-w-[65%] w-full">
                            <Label className="text-xs text-muted-foreground font-medium">Comprovantes de Pagamento</Label>
                            
                            {comprovantes.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto mb-1 w-full">
                                    {comprovantes.map((path, idx) => {
                                        const fileName = comprovanteFileName(path, `Comprovante ${idx + 1}`);
                                        const displayName = fileName.length > 25 
                                            ? fileName.substring(0, 22) + '...'
                                            : fileName;
                                        const signedUrl = comprovanteUrls[path];
                                        return (
                                            <Badge key={path} variant="secondary" className="flex items-center gap-1 text-xs py-0.5 px-2 bg-muted hover:bg-muted">
                                                {signedUrl ? (
                                                    <a
                                                        href={signedUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="underline hover:text-primary truncate max-w-[150px]"
                                                        title={fileName}
                                                    >
                                                        {displayName}
                                                    </a>
                                                ) : (
                                                    <span className="truncate max-w-[150px]" title={fileName}>
                                                        {displayName}
                                                    </span>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => handleRemoveFile(path)}
                                                    className="text-muted-foreground hover:text-destructive ml-1 text-sm font-bold leading-none focus:outline-none"
                                                    aria-label={`Remover ${fileName}`}
                                                >
                                                    &times;
                                                </button>
                                            </Badge>
                                        );
                                    })}
                                </div>
                            )}

                            <div className="relative">
                                <input
                                    type="file"
                                    id="comprovante-upload"
                                    className="hidden"
                                    onChange={handleFileUpload}
                                    accept=".pdf,image/png,image/jpeg,image/jpg"
                                    disabled={isUploading}
                                />
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-xs px-2.5 flex items-center gap-1.5"
                                    disabled={isUploading}
                                    onClick={() => document.getElementById('comprovante-upload')?.click()}
                                >
                                    {isUploading ? (
                                        <>
                                            <Loader2 className="h-3 w-3 animate-spin" />
                                            Enviando...
                                        </>
                                    ) : (
                                        <>
                                            <Paperclip className="h-3 w-3" />
                                            Anexar Comprovante
                                        </>
                                    )}
                                </Button>
                            </div>
                        </div>

                        <div className="flex gap-2 self-end">
                            <Button type="button" variant="outline" onClick={handleClose} size="sm" disabled={isUploading}>
                                Cancelar
                            </Button>
                            <Button type="submit" disabled={saveMutation.isPending || isUploading} className="shadow-glow" size="sm">
                                {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                {isEditing ? 'Salvar Alterações' : 'Registrar Venda'}
                            </Button>
                        </div>
                    </div>
                </form>
            </DialogContent>
            <AlertDialog open={!!confirmarForaPadrao} onOpenChange={(o) => !o && setConfirmarForaPadrao(null)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle className="flex items-center gap-2">
                            <AlertTriangle className="h-5 w-5 text-amber-600" /> Venda fora do padrão. Está certo?
                        </AlertDialogTitle>
                        <AlertDialogDescription asChild>
                            <div className="space-y-3 text-sm">
                                <ul className="list-disc space-y-1 pl-5 text-foreground">
                                    {(confirmarForaPadrao ?? []).map((a) => <li key={a}>{a}</li>)}
                                </ul>
                                {!vendaDireta && (
                                    <p>
                                        O corretor vai ver no app: <strong className="text-foreground">{formatCurrency(calculations.valorCorretor)}</strong> ({calculations.parte}% da comissão líquida).
                                        Se foi combinado assim, anote o motivo em Observações.
                                    </p>
                                )}
                            </div>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Revisar</AlertDialogCancel>
                        <AlertDialogAction onClick={() => { setConfirmarForaPadrao(null); saveMutation.mutate(); }}>
                            Está certo, salvar
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </Dialog>
    );
};

export default VendaModal;

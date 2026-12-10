export const FONTES = ['Google', 'Meta', 'Cadastro', 'Follow', 'Indicação', 'Landing Page', 'Outros'] as const;
export type Fonte = (typeof FONTES)[number];

export const STATUS_ATENDIMENTO = [
  'NOVO', 'EM CONVERSA', 'INTERESSADO', 'VISITA AGENDADA', 'INVESTIDOR', 'CORRETOR', 'SEM RENDA', 'NÃO INTERESSADO',
] as const;
export type StatusAtendimento = (typeof STATUS_ATENDIMENTO)[number];

export const COR_STATUS_ATENDIMENTO: Record<string, string> = {
  // Tons da identidade, um visual por status (roxo claro, roxo cheio, contorno roxo, alerta, sucesso, neutros e rosa)
  'NOVO': 'bg-violet-100 text-violet-700 ring-violet-600/20',
  'EM CONVERSA': 'bg-violet-700 text-white ring-violet-700',
  'INTERESSADO': 'bg-amber-100 text-amber-800 ring-amber-600/25',
  'VISITA AGENDADA': 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  'INVESTIDOR': 'bg-white text-violet-700 ring-violet-400',
  'CORRETOR': 'bg-white text-slate-600 ring-slate-300',
  'SEM RENDA': 'bg-slate-200 text-slate-800 ring-slate-500/30',
  'NÃO INTERESSADO': 'bg-rose-50 text-rose-700 ring-rose-600/20',
};

export const STATUS_VISITA = [
  'aguardando_corretor', 'agendada', 'confirmada', 'realizada', 'no_show', 'reagendada', 'cancelada',
] as const;
export type StatusVisita = (typeof STATUS_VISITA)[number];

export const ROTULO_STATUS_VISITA: Record<string, string> = {
  aguardando_corretor: 'Aguardando corretor',
  agendada: 'Agendada',
  confirmada: 'Confirmada',
  realizada: 'Realizada',
  no_show: 'No-show',
  reagendada: 'Reagendada',
  cancelada: 'Cancelada',
};

// Cores por status (badge, ponto e bloco do calendário). Contraste AA sobre fundo branco.
export const COR_STATUS_VISITA: Record<string, { badge: string; ponto: string; bloco: string }> = {
  aguardando_corretor: { badge: 'bg-amber-50 text-amber-800 ring-amber-600/25', ponto: 'bg-amber-500', bloco: 'bg-amber-50 border-amber-400 text-amber-900' },
  agendada: { badge: 'bg-violet-100 text-violet-700 ring-violet-600/20', ponto: 'bg-violet-500', bloco: 'bg-violet-50 border-violet-500 text-violet-900' },
  confirmada: { badge: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', ponto: 'bg-emerald-500', bloco: 'bg-emerald-50 border-emerald-500 text-emerald-900' },
  realizada: { badge: 'bg-violet-700 text-white ring-violet-700', ponto: 'bg-violet-900', bloco: 'bg-violet-100 border-violet-800 text-violet-950' },
  no_show: { badge: 'bg-rose-50 text-rose-700 ring-rose-600/20', ponto: 'bg-rose-500', bloco: 'bg-rose-50 border-rose-500 text-rose-900' },
  reagendada: { badge: 'bg-white text-violet-700 ring-violet-400', ponto: 'bg-violet-300', bloco: 'bg-white border-violet-300 text-violet-700 line-through decoration-violet-400/60' },
  cancelada: { badge: 'bg-slate-100 text-slate-600 ring-slate-500/20', ponto: 'bg-slate-400', bloco: 'bg-slate-50 border-slate-300 text-slate-500 line-through' },
};

export const STATUS_VISITA_ATIVOS: string[] = ['aguardando_corretor', 'agendada', 'confirmada'];

/** Tarefas mais comuns (um clique preenche o "O que fazer" no Agendar tarefa e a atividade pós-visita). */
export const ATIVIDADES_SUGERIDAS = ['Ligar para o cliente', 'Enviar simulação', 'Enviar proposta', 'Mandar mensagem no WhatsApp', 'Agendar nova visita', 'Cobrar documentação'];

export const ROTULO_TAREFA: Record<string, string> = {
  aceite_corretor: 'Aceite do corretor',
  confirmacao_d2: 'Confirmação D-2',
  confirmacao_d1: 'Confirmação D-1',
  confirmacao_d0: 'Confirmação D0',
  registrar_resultado: 'Registrar resultado',
  retorno: 'Feedback da visita',
  proximo_passo: 'Próximo passo',
  remarcar_no_show: 'Remarcar no-show',
  escalada: 'Escalada pelo closer',
  manual: 'Lembrete',
  atividade: 'Atividade',
};

export const TIPOS_LOCAL = ['Stand de vendas', 'Decorado', 'Plantão no empreendimento', 'Escritório da construtora'] as const;

/** Visita por videochamada na Sala MeMude. O banco marca visitas.online pela mesma regra. */
export const LOCAL_ONLINE = 'Online (videochamada)';
export const ENDERECO_ONLINE = 'Sala online MeMude (link enviado ao cliente)';
export const BAIRRO_ONLINE = 'Online';
export const ehLocalOnline = (texto: string | null | undefined) => /(online|videochamada|v[ií]deo ?chamada)/i.test(texto ?? '');

export const MOTIVOS_CANCELAMENTO = [
  'Cliente desmarcou',
  'Cliente desistiu da compra',
  'Cliente comprou outro imóvel',
  'Sem renda / crédito reprovado',
  'Mudança de planos',
  'Não responde mais',
] as const;

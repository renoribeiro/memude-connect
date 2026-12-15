// Avisos automáticos do grupo (mesmo chip e mesmo grupo do resumo diário):
// · parados (9h): negociações há N dias na mesma etapa do CRM (Visita Realizada, Documentação, Doc Aprovada) sem nova nota;
// · remarcar (10h): visitas que precisam de nova data;
// · meta (segunda a sexta 16:50): visitas do mês x meta e x os 3 meses anteriores no mesmo ponto do mês.
// Os dados vêm de funções do banco (aviso_leads_parados, aviso_remarcar, aviso_meta_visitas); aqui só se monta o texto.

export type Aviso = 'parados' | 'remarcar' | 'meta';
export const AVISOS: Aviso[] = ['parados', 'remarcar', 'meta'];

export interface Parado {
  crm_lead_id: string; etapa: string; cliente: string; dias: number; parado_desde: string; ultima_nota: string | null;
  data_visita: string | null; empreendimento: string | null; corretor: string | null; responsavel: string | null; avisos_anteriores: number;
}
export interface Remarcar {
  cliente: string; data_visita: string | null; status: string | null; empreendimento: string | null; tentativas: number;
  com: string | null; vence_em: string; origem: 'tarefa' | 'crm';
}
export interface Meta {
  mes: string; hoje: string; meta: number; ritmo: number; dias_uteis: number; dias_uteis_passados: number; dias_uteis_restantes: number;
  visitas: number; realizadas: number; nao_compareceram: number; a_realizar: number;
  agenda_restante: number; media_restante: number | null;
  historico?: { mes: string; realizadas_ponto: number; visitas_ponto: number; realizadas_mes: number }[];
  origens?: { origem: string; atual: number; media: number }[];
}

const CABECALHO = '🤖 _Mensagem automática do MeMude Connect_';
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** dd/mm de uma data AAAA-MM-DD (ou de um instante ISO, no fuso de Fortaleza). */
export function ddmm(v: string | null | undefined): string {
  if (!v) return '';
  const dia = v.length > 10
    ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date(v))
    : v.slice(0, 10);
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
}
const diaSemana = (iso: string) => DIAS_SEMANA[new Date(`${iso.slice(0, 10)}T12:00:00Z`).getUTCDay()];
const num = (n: number, casas = 1) => n.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas });
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function textoParados(itens: Parado[], dias: number): string | null {
  if (!itens.length) return null;
  const um = itens.length === 1;
  const linhas = itens.map((p, i) => {
    const visita = p.data_visita
      ? `Visita realizada em ${ddmm(p.data_visita)}${p.empreendimento ? ` · ${p.empreendimento}` : ''}`
      : 'Sem visita realizada registrada';
    const pessoas = [p.corretor ? `corretor ${p.corretor}` : '', p.responsavel ? `responsável ${p.responsavel}` : ''].filter(Boolean).join(' · ');
    const reincidente = p.avisos_anteriores > 0 ? ` _(${p.avisos_anteriores + 1}º aviso)_` : '';
    return [
      `${i + 1}. *${p.cliente.trim() || 'Cliente'}* — em _${p.etapa}_ há ${plural(p.dias, 'dia', 'dias')}${reincidente}`,
      `   ${visita}${pessoas ? ` · ${pessoas}` : ''}`,
      `   ${p.ultima_nota ? `Última nota em ${ddmm(p.ultima_nota)}` : 'Nenhuma nota registrada'}`,
    ].join('\n');
  });
  return [
    CABECALHO,
    '',
    '⚠️ *Acompanhamento de negociações*',
    '',
    um
      ? `O atendimento abaixo está há ${dias} dias ou mais na mesma etapa do CRM, sem nova anotação:`
      : `Os atendimentos abaixo estão há ${dias} dias ou mais na mesma etapa do CRM, sem nova anotação:`,
    '',
    linhas.join('\n\n'),
    '',
    um
      ? 'Solicitamos ao responsável que registre no card do CRM uma nota com o andamento da tratativa ou atualize a etapa do cliente.'
      : 'Solicitamos aos responsáveis que registrem no card do CRM uma nota com o andamento da tratativa ou atualizem a etapa de cada cliente.',
  ].join('\n');
}

function situacaoRemarcar(r: Remarcar): string {
  const ultima = r.data_visita ? `${diaSemana(r.data_visita)}, ${ddmm(r.data_visita)}` : '';
  if (r.origem === 'tarefa') {
    if (r.status === 'no_show') return `não compareceu à visita de ${ultima}`;
    if (r.status === 'cancelada') return `visita de ${ultima} cancelada`;
    return ultima ? `visita de ${ultima} a remarcar` : 'visita a remarcar';
  }
  const desde = `em Reagendando no CRM desde ${ddmm(r.vence_em)}`;
  return r.data_visita ? `${desde} · última visita em ${ddmm(r.data_visita)}` : desde;
}

export function textoRemarcar(itens: Remarcar[]): string | null {
  if (!itens.length) return null;
  const linhas = itens.map((r, i) => {
    const partes = [situacaoRemarcar(r), r.empreendimento ?? '', r.com ? `com ${r.com}` : ''].filter(Boolean);
    const tentativas = r.tentativas > 0 ? ` _(${plural(r.tentativas, 'tentativa', 'tentativas')})_` : '';
    return `${i + 1}. *${r.cliente.trim() || 'Cliente'}* — ${partes.join(' · ')}${tentativas}`;
  });
  return [
    CABECALHO,
    '',
    '🔁 *Visitas a remarcar*',
    '',
    itens.length === 1 ? 'Bom dia! O cliente abaixo aguarda uma nova data de visita:' : `Bom dia! ${itens.length} clientes aguardam uma nova data de visita:`,
    '',
    ...linhas,
    '',
    'Ao combinar a nova data, agende pelo Connect para atualizar a agenda e o CRM.',
  ].join('\n');
}

export function textoMeta(m: Meta): string {
  const mes = MESES[Number(m.mes.slice(5, 7)) - 1];
  const hist = m.historico ?? [];
  const media = hist.length ? hist.reduce((a, h) => a + h.realizadas_ponto, 0) / hist.length : 0;
  const variacao = media ? Math.round(((m.realizadas - media) / media) * 100) : 0;
  const faltam = Math.max(0, m.meta - m.realizadas);
  const porDia = m.dias_uteis_restantes ? faltam / m.dias_uteis_restantes : faltam;
  const abrev = (iso: string) => { const n = MESES[Number(iso.slice(5, 7)) - 1]; return n.charAt(0).toUpperCase() + n.slice(1, 3); };
  const comparacao = !media ? null
    : variacao <= -5 ? `🔻 ${mes.charAt(0).toUpperCase() + mes.slice(1)} está *${-variacao}% abaixo* da média (${num(media)}).`
      : variacao >= 5 ? `🟢 ${mes.charAt(0).toUpperCase() + mes.slice(1)} está *${variacao}% acima* da média (${num(media)}).`
        : `➖ ${mes.charAt(0).toUpperCase() + mes.slice(1)} está na média (${num(media)}).`;
  // O que mais mudou: a origem com a maior diferença e a agenda até o fim do mês
  const mudou: string[] = [];
  const origem = (m.origens ?? []).filter((o) => Math.abs(o.atual - o.media) >= 2).sort((a, b) => Math.abs(b.atual - b.media) - Math.abs(a.atual - a.media))[0];
  if (origem) mudou.push(`${origem.origem} trouxe ${origem.atual} ${origem.atual === 1 ? 'visita' : 'visitas'} (média ${num(origem.media)})`);
  if (m.media_restante != null && m.media_restante - m.agenda_restante >= 3) {
    mudou.push(`agenda até o fim do mês com ${m.agenda_restante} (média ${num(m.media_restante)} nesse período)`);
  }
  return [
    CABECALHO,
    '',
    `📈 *Visitas de ${mes} · até ${ddmm(m.hoje)}*`,
    `*${m.realizadas} realizadas* de ${m.meta} (meta) · ${m.agenda_restante} ${m.agenda_restante === 1 ? 'agendada' : 'agendadas'} até o fim do mês`,
    ...(hist.length ? [
      '',
      `📊 *Mesmo ponto dos meses anteriores (${m.dias_uteis_passados} dias úteis):*`,
      ...hist.map((h) => `• ${abrev(h.mes)}: ${h.realizadas_ponto} · fechou com ${h.realizadas_mes}`),
      ...(comparacao ? [comparacao] : []),
    ] : []),
    ...(mudou.length ? ['', `🔎 *O que mudou:* ${mudou.join(' · ')}.`] : []),
    ...(m.realizadas < m.meta && m.dias_uteis_restantes
      ? [`➡️ Para bater a meta: ${num(porDia)} realizadas por dia útil (${m.dias_uteis_restantes} dias úteis restantes).`]
      : m.realizadas >= m.meta ? ['✅ Meta do mês atingida. Parabéns à equipe!'] : []),
  ].join('\n');
}

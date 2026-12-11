// Avisos automáticos do grupo (mesmo chip e mesmo grupo do resumo diário):
// · parados (9h): negociações há N dias na mesma etapa do CRM (Visita Realizada, Documentação, Doc Aprovada) sem nova nota;
// · remarcar (10h): visitas que precisam de nova data;
// · meta (segunda 11h): visitas do mês x meta.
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
  const esperado = m.dias_uteis ? (m.meta * m.dias_uteis_passados) / m.dias_uteis : 0;
  const diferenca = m.realizadas - esperado;
  const faltam = Math.max(0, m.meta - m.realizadas);
  const porDia = m.dias_uteis_restantes ? faltam / m.dias_uteis_restantes : faltam;
  const situacao = m.realizadas >= m.meta
    ? `✅ Meta do mês atingida (${m.realizadas} de ${m.meta}).`
    : diferenca >= 0
      ? `✅ ${num(diferenca)} acima do ritmo esperado · faltam ${faltam} para a meta.`
      : `🔻 ${num(-diferenca)} abaixo do ritmo esperado · faltam ${faltam} para a meta.`;
  return [
    CABECALHO,
    '',
    `📈 *Visitas de ${mes} · parcial de ${ddmm(m.hoje)}*`,
    '',
    `• Visitas no mês: *${m.visitas}*`,
    `   – Realizadas: *${m.realizadas}*`,
    `   – Não compareceram: ${m.nao_compareceram}`,
    `   – Agendadas a realizar: ${m.a_realizar}`,
    '',
    `• Meta do mês: *${m.meta} visitas realizadas* (referência de ${num(m.ritmo)} por dia útil)`,
    `• Ritmo esperado até ontem: ${num(esperado)} realizadas (${m.dias_uteis_passados} de ${m.dias_uteis} dias úteis)`,
    `• ${situacao}`,
    ...(m.realizadas < m.meta && m.dias_uteis_restantes
      ? [`• Para atingir a meta: ${num(porDia)} realizadas por dia útil nos ${m.dias_uteis_restantes} dias úteis restantes.`]
      : []),
    '',
    m.realizadas >= m.meta || diferenca >= 0
      ? 'Parabéns à equipe pelo resultado. Vamos manter o ritmo.'
      : 'Contamos com o empenho de todos para retomarmos o ritmo da meta.',
    '',
    '_Dias úteis: segunda a sexta (feriados não descontados)._',
  ].join('\n');
}

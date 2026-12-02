// Página pública da Sala MeMude (/sala/<código>): mostra a visita e entrega o convite para entrar na videochamada.
// Quem tem o link é quem entra: o código é pessoal (cliente ou corretor) e só abre na janela da visita
// (15 min antes até 3 h depois do início). A sala na Daily é criada na primeira entrada.
import { clienteServico, ErroHttp, json, lerJson, preflight, responderErro } from '../_shared/fase1-http.ts';
import { chaveDaily, convite, criarSala, daily } from '../_shared/daily.ts';

const ABRE_ANTES_MIN = 15;
const FECHA_DEPOIS_MIN = 180;

type Dados = {
  visita_id: string; papel: 'cliente' | 'corretor'; status: string; excluida: boolean; online: boolean; inicio: string;
  cliente: string; corretor: string; empreendimento: string | null; imagem: string | null; sala_nome: string | null; sala_url: string | null;
};

function situacao(d: Dados, agora = Date.now()) {
  const inicio = new Date(d.inicio).getTime();
  const abre = inicio - ABRE_ANTES_MIN * 60_000;
  const fecha = inicio + FECHA_DEPOIS_MIN * 60_000;
  let s: 'cedo' | 'aberta' | 'encerrada' | 'cancelada' = 'aberta';
  if (d.excluida || !d.online || ['cancelada', 'reagendada'].includes(d.status)) s = 'cancelada';
  else if (agora < abre) s = 'cedo';
  else if (agora > fecha) s = 'encerrada';
  return { situacao: s, abre, fecha };
}

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  try {
    if (req.method !== 'POST') throw new ErroHttp(405, 'Método não permitido');
    const { token, acao } = await lerJson<{ token?: string; acao?: string }>(req, 2048);
    if (!token || !/^[a-f0-9]{36}$/.test(token)) throw new ErroHttp(404, 'Link da sala inválido.');
    const servico = clienteServico();
    const { data, error } = await servico.rpc('sala_por_token', { p_token: token });
    if (error) throw error;
    if (!data) throw new ErroHttp(404, 'Link da sala inválido.');
    const d = data as Dados;
    const s = situacao(d);
    const publico = {
      papel: d.papel, situacao: s.situacao, inicio: d.inicio, abre_em: new Date(s.abre).toISOString(),
      cliente: d.cliente, corretor: d.corretor, empreendimento: d.empreendimento, imagem: d.imagem,
    };
    if (acao !== 'entrar') return json(req, publico);

    if (s.situacao === 'cedo') throw new ErroHttp(409, 'A sala ainda não abriu. Ela abre 15 minutos antes do horário marcado.');
    if (s.situacao === 'encerrada') throw new ErroHttp(409, 'O horário desta visita já passou. Fale com a MeMude para remarcar.');
    if (s.situacao === 'cancelada') throw new ErroHttp(409, 'Esta visita foi cancelada ou remarcada. Fale com a MeMude.');

    const chave = await chaveDaily(servico);
    const nbf = Math.floor(s.abre / 1000);
    const exp = Math.floor(s.fecha / 1000);
    let nome = d.sala_nome;
    let url = d.sala_url;
    if (!nome) {
      nome = `mm-${d.visita_id}`;
      try {
        const sala = await criarSala(chave, nome, nbf, exp);
        url = sala.url;
      } catch {
        // Duas pessoas entrando ao mesmo tempo: a sala já existe
        const sala = await daily<{ url: string }>(chave, `/rooms/${nome}`);
        url = sala.url;
      }
      const { error: e2 } = await servico.rpc('sala_registrar_criacao', { p_visita: d.visita_id, p_nome: nome, p_url: url });
      if (e2) throw e2;
    } else {
      // A visita pode ter sido remarcada: a janela da sala acompanha o horário atual
      await daily(chave, `/rooms/${nome}`, { method: 'POST', body: { properties: { nbf, exp } } });
    }

    const tokenSala = await convite(chave, nome, {
      nome: d.papel === 'corretor' ? `${d.corretor} · MeMude` : d.cliente,
      id: d.papel,
      dono: d.papel === 'corretor',
      expiraEm: exp,
    });
    return json(req, { ...publico, url, convite: tokenSala });
  } catch (erro) {
    return responderErro(req, erro);
  }
});

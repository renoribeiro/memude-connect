// Página pública da Sala MeMude (/sala/<código>): mostra a visita e entrega o convite para entrar na videochamada.
// Quem tem o link é quem entra: o código é pessoal (cliente ou corretor) e só abre na janela da visita
// (15 min antes até 3 h depois do início). A sala na Daily é criada na primeira entrada.
// Gravação: só com o aceite do cliente (marcado na página). Depois que ele entra, a página pede "gravar":
// grava só o áudio e transcreve em português.
// Ajuda: o corretor toca em "Preciso de ajuda" e o closer recebe aviso urgente com o link da equipe (papel "equipe").
// Ninguém é "dono" da sala: o corretor não consegue parar a gravação que o cliente aceitou.
import { clienteServico, ErroHttp, json, lerJson, preflight, responderErro } from '../_shared/fase1-http.ts';
import { chaveDaily, convite, criarSala, daily, iniciarGravacao, iniciarTranscricao, PROPRIEDADES_GRAVACAO } from '../_shared/daily.ts';

const ABRE_ANTES_MIN = 15;
const FECHA_DEPOIS_MIN = 180;

type Dados = {
  visita_id: string; papel: 'cliente' | 'corretor' | 'equipe'; status: string; excluida: boolean; online: boolean; inicio: string;
  cliente: string; corretor: string; empreendimento: string | null; imagem: string | null;
  sala_nome: string | null; sala_url: string | null; sala_id: string | null; aceite_gravacao_em: string | null;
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
    const { token, acao, aceite } = await lerJson<{ token?: string; acao?: string; aceite?: boolean }>(req, 2048);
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
    if (acao !== 'entrar' && acao !== 'gravar' && acao !== 'ajuda') return json(req, publico);

    if (s.situacao === 'cedo') throw new ErroHttp(409, 'A sala ainda não abriu. Ela abre 15 minutos antes do horário marcado.');
    if (s.situacao === 'encerrada') throw new ErroHttp(409, 'O horário desta visita já passou. Fale com a MeMude para remarcar.');
    if (s.situacao === 'cancelada') throw new ErroHttp(409, 'Esta visita foi cancelada ou remarcada. Fale com a MeMude.');
    if (acao === 'ajuda') {
      if (d.papel !== 'corretor') throw new ErroHttp(403, 'Só o corretor pode pedir ajuda pela sala.');
      const { data: avisado, error: e } = await servico.rpc('sala_pedir_ajuda', { p_visita: d.visita_id });
      if (e) throw e;
      return json(req, { avisado: !!avisado });
    }

    const chave = await chaveDaily(servico);

    if (acao === 'gravar') {
      // Só o link do cliente, e só com o aceite dele registrado
      if (d.papel !== 'cliente' || !d.aceite_gravacao_em || !d.sala_nome) return json(req, { gravando: false });
      const [g, t] = await Promise.allSettled([iniciarGravacao(chave, d.sala_nome), iniciarTranscricao(chave, d.sala_nome)]);
      // Se já estava gravando (o cliente entrou de novo), a Daily recusa o segundo início: a gravação segue a mesma
      const gravando = g.status === 'fulfilled' || t.status === 'fulfilled';
      if (gravando) {
        const { error: e } = await servico.rpc('sala_atualizar', { p_visita: d.visita_id, p_campos: { gravando: true } });
        if (e) throw e;
      }
      return json(req, { gravando });
    }

    if (d.papel === 'cliente' && aceite === true) {
      const { error: e } = await servico.rpc('sala_atualizar', { p_visita: d.visita_id, p_campos: { aceite: true } });
      if (e) throw e;
    }

    const nbf = Math.floor(s.abre / 1000);
    const exp = Math.floor(s.fecha / 1000);
    let nome = d.sala_nome;
    let url = d.sala_url;
    if (!nome) {
      nome = `mm-${d.visita_id}`;
      let sala: { id: string; url: string };
      try {
        sala = await criarSala(chave, nome, nbf, exp);
      } catch {
        // Duas pessoas entrando ao mesmo tempo: a sala já existe
        sala = await daily<{ id: string; url: string }>(chave, `/rooms/${nome}`);
      }
      url = sala.url;
      const { error: e2 } = await servico.rpc('sala_registrar_criacao', { p_visita: d.visita_id, p_nome: nome, p_url: url });
      if (e2) throw e2;
      await servico.rpc('sala_atualizar', { p_visita: d.visita_id, p_campos: { sala_id: sala.id } });
    } else {
      // A visita pode ter sido remarcada: a janela da sala acompanha o horário atual (e a gravação fica permitida)
      const sala = await daily<{ id: string }>(chave, `/rooms/${nome}`, {
        method: 'POST', body: { properties: { nbf, exp, ...PROPRIEDADES_GRAVACAO } },
      });
      if (!d.sala_id && sala.id) await servico.rpc('sala_atualizar', { p_visita: d.visita_id, p_campos: { sala_id: sala.id } });
    }

    const tokenSala = await convite(chave, nome, {
      nome: d.papel === 'corretor' ? `${d.corretor} · MeMude` : d.papel === 'equipe' ? 'Equipe MeMude' : d.cliente,
      id: d.papel,
      dono: false,
      expiraEm: exp,
    });
    return json(req, { ...publico, url, convite: tokenSala, gravar: d.papel === 'cliente' && (aceite === true || !!d.aceite_gravacao_em) });
  } catch (erro) {
    return responderErro(req, erro);
  }
});

// Ouvir a gravação de uma visita online (só equipe comercial): devolve um link temporário da Daily.
// O áudio só existe quando o cliente aceitou a gravação, e é apagado 90 dias depois da chamada.
import { autorizar, ErroHttp, json, lerJson, preflight, responderErro } from '../_shared/fase1-http.ts';
import { chaveDaily, linkGravacao } from '../_shared/daily.ts';

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  try {
    if (req.method !== 'POST') throw new ErroHttp(405, 'Método não permitido');
    const { servico } = await autorizar(req, 'comercial');
    const { visita_id } = await lerJson<{ visita_id?: string }>(req, 1024);
    if (!visita_id || !/^[0-9a-f-]{36}$/.test(visita_id)) throw new ErroHttp(400, 'Visita inválida');
    const { data: gravacao, error } = await servico.rpc('sala_gravacao_da_visita', { p_visita: visita_id });
    if (error) throw error;
    if (!gravacao) throw new ErroHttp(404, 'Esta visita não tem gravação (ou ela já foi apagada após 90 dias).');
    return json(req, { link: await linkGravacao(await chaveDaily(servico), gravacao as string) });
  } catch (erro) {
    return responderErro(req, erro);
  }
});

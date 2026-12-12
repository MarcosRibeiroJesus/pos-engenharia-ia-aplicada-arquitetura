// Rotas de projetos (RF-101, RF-102, RF-103, RNF-103), delegadas pelo servidor depois do gate de token.
// `dirBase` do projeto novo vem só da configuração local, nunca do corpo (campo recusado). Visibilidade
// do remoto é privada por padrão (T041). Ativar muda o projeto ativo e o estado local; nunca cria
// `.harness/` (quem cria é `POST /api/harness/inicializar`, com confirmação). Erros estruturados viram
// 4xx; o que não for erro do domínio vira 500 genérico, sem vazar mensagem.
import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { ErroProjeto, criarProjetoNovo, listarProjetos, validarNomeProjeto } from './projetos.js';
import { rota } from './tabela-rotas.js';

const LIMITE_CORPO = 64 * 1024;
const OWNER_RE = /^[A-Za-z0-9-]{1,39}$/;
const STATUS = { validacao: 400, campo_desconhecido: 400, json_invalido: 400, ja_existe: 409, nao_encontrada: 404, remoto_falhou: 502 };

const erro = (mensagem, codigo) => new ErroProjeto(mensagem, codigo);

function traduzir(e) {
  if (e instanceof ErroProjeto) {
    return { status: STATUS[e.codigo] ?? 422, corpo: { erro: e.message, codigo: e.codigo, retentavel: Boolean(e.retentavel) } };
  }
  return { status: 500, corpo: { erro: 'erro interno', codigo: 'interno', retentavel: false } };
}

function lerTexto(req) {
  return new Promise((ok, falha) => {
    const partes = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > LIMITE_CORPO) { falha(erro('corpo muito grande', 'validacao')); req.destroy(); return; }
      partes.push(c);
    });
    req.on('end', () => ok(Buffer.concat(partes).toString('utf8')));
    req.on('error', falha);
  });
}

async function lerCorpo(req, permitidos) {
  const texto = await lerTexto(req);
  let corpo = {};
  if (texto.trim() !== '') {
    try { corpo = JSON.parse(texto); } catch { throw erro('JSON inválido', 'json_invalido'); }
  }
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) throw erro('o corpo precisa ser um objeto JSON', 'validacao');
  for (const k of Object.keys(corpo)) {
    if (!permitidos.includes(k)) throw erro(`campo não aceito: ${k}`, 'campo_desconhecido');
  }
  return corpo;
}

/** Rotas deste módulo (T081): o servidor só despacha o que está aqui. */
export const ROTAS = Object.freeze([
  rota('GET', '/api/projetos'),
  rota('GET', '/api/projetos/buscar'),
  rota('POST', '/api/projetos/ativar-local'),
  rota('POST', '/api/projetos/ativar-github'),
  rota('POST', '/api/projetos/novo'),
]);

/**
 * @param {{ workspaces: object, estadoLocal: object, dirBase: string, obterToken?: () => string,
 *   listarApi?: Function, listarGh?: Function, execFileFn?: Function, inicializar?: Function, temHarnessFn?: Function }} o
 */
export function criarRotasProjetos({ workspaces, estadoLocal, dirBase, obterToken = () => '', listarApi, listarGh, execFileFn, inicializar, temHarnessFn } = {}) {
  if (!workspaces || !estadoLocal) throw new TypeError('criarRotasProjetos exige `workspaces` e `estadoLocal`');

  const juntar = async () => listarProjetos({
    ...(listarApi ? { listarApi } : {}),
    ...(listarGh ? { listarGh } : {}),
    ...(temHarnessFn ? { temHarnessFn } : {}),
    locais: workspaces.listar().repositorios,
  });

  const ativarId = async (id) => { await estadoLocal.ativar(id); return id; };

  return async function tratar({ req, res, rota, metodo, enviarJson, url }) {
    const f = (fn) => fn().catch((e) => { const t = traduzir(e); enviarJson(res, t.status, t.corpo); return true; });

    if (metodo === 'GET' && (rota === '/api/projetos' || rota === '/api/projetos/buscar')) {
      return f(async () => {
        const { projetos, erros } = await juntar();
        const q = rota.endsWith('/buscar') ? String(url?.searchParams.get('q') ?? '').trim().toLowerCase() : '';
        const filtrados = q ? projetos.filter((p) => p.id.toLowerCase().includes(q)) : projetos;
        enviarJson(res, 200, { projetos: filtrados, erros, ativoId: estadoLocal.ativoId() });
        return true;
      });
    }

    if (metodo === 'POST' && rota === '/api/projetos/ativar-local') {
      return f(async () => {
        const c = await lerCorpo(req, ['caminho', 'nome']);
        if (typeof c.caminho !== 'string' || !isAbsolute(c.caminho)) throw erro('caminho deve ser absoluto', 'validacao');
        if (!existsSync(c.caminho) || !statSync(c.caminho).isDirectory()) throw erro('caminho inexistente ou não é pasta', 'validacao');
        if (c.nome !== undefined) validarNomeProjeto(c.nome);
        const ws = workspaces.incluirPastaLocal({ caminho: c.caminho, nome: c.nome ?? '', inicializarSdd: false });
        const ativoId = await ativarId(ws.ativoId);
        enviarJson(res, 200, { ativoId, workspaces: ws });
        return true;
      });
    }

    if (metodo === 'POST' && rota === '/api/projetos/ativar-github') {
      return f(async () => {
        const c = await lerCorpo(req, ['owner', 'repo', 'privado']);
        if (typeof c.owner !== 'string' || !OWNER_RE.test(c.owner)) throw erro('owner inválido', 'validacao');
        validarNomeProjeto(c.repo);
        const id = `${c.owner}/${c.repo}`;
        await workspaces.incluirRepositorios([{ owner: c.owner, repo: c.repo, privado: c.privado !== false }], { token: obterToken(), inicializarSdd: false });
        const ws = workspaces.ativar(id);
        const ativoId = await ativarId(id);
        enviarJson(res, 200, { ativoId, workspaces: ws });
        return true;
      });
    }

    if (metodo === 'POST' && rota === '/api/projetos/novo') {
      return f(async () => {
        const c = await lerCorpo(req, ['nome', 'github']);
        validarNomeProjeto(c.nome);
        if (c.github !== undefined && (c.github === null || typeof c.github !== 'object' || Array.isArray(c.github))) throw erro('github deve ser objeto', 'validacao');
        for (const k of Object.keys(c.github ?? {})) if (!['criar', 'visibilidade'].includes(k)) throw erro(`campo não aceito: github.${k}`, 'campo_desconhecido');
        let wsId = null;
        const { projeto, erroRemoto } = await criarProjetoNovo({
          nome: c.nome,
          dirBase,
          github: c.github ?? {},
          ...(execFileFn ? { execFileFn } : {}),
          ...(inicializar ? { inicializar } : {}),
          registrar: async (p) => { wsId = workspaces.incluirPastaLocal({ caminho: p.caminho, nome: p.id, inicializarSdd: false }).ativoId; },
        });
        const ativoId = await ativarId(wsId ?? projeto.id);
        enviarJson(res, 201, { projeto: { ...projeto, id: ativoId }, ativoId, ...(erroRemoto ? { erroRemoto } : {}) });
        return true;
      });
    }

    return false;
  };
}


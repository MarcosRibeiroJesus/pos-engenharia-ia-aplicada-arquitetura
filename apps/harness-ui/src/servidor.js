import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { listarPerfis } from './perfis.js';
import { lerEstadoHarness, montarPromptPassagem } from './harness.js';
import { ConectorGitHub } from './github-auth.js';
import { GerenciadorWorkspaces } from './workspaces.js';
import { GerenciadorAgentes } from './agentes.js';
import { criarRotasHarness, ROTAS as ROTAS_HARNESS } from './rotas-harness.js';
import { criarRotasProjetos, ROTAS as ROTAS_PROJETOS } from './rotas-projetos.js';
import { criarRotasSessao, ROTAS as ROTAS_SESSAO } from './rotas-sessao.js';
import { criarRotasExecucao, ROTAS as ROTAS_EXECUCAO } from './rotas-execucao.js';
import { rota as declarar, METODOS_LEITURA } from './tabela-rotas.js';
import { transmitirParaSocket } from './eventos.js';
import { criarEstadoLocal } from './estado-projeto.js';

const requireLocal = createRequire(import.meta.url);
const DIR_APP = dirname(fileURLToPath(new URL('../package.json', import.meta.url)));

function resolverModuloSeguro(specifier, fallbackRelativo) {
  try {
    return requireLocal.resolve(specifier);
  } catch {
    return join(DIR_APP, ...fallbackRelativo);
  }
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src 'self' ws://127.0.0.1:* ws://localhost:*",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');

const ARQUIVOS_ESTATICOS = {
  '/': { caminho: join(DIR_APP, 'public', 'index.html'), tipo: 'text/html; charset=utf-8' },
  '/index.html': { caminho: join(DIR_APP, 'public', 'index.html'), tipo: 'text/html; charset=utf-8' },
  '/styles.css': { caminho: join(DIR_APP, 'public', 'styles.css'), tipo: 'text/css; charset=utf-8' },
  '/app.js': { caminho: join(DIR_APP, 'public', 'app.js'), tipo: 'application/javascript; charset=utf-8' },
  '/vendor/xterm.js': { caminho: resolverModuloSeguro('@xterm/xterm/lib/xterm.js', ['node_modules', '@xterm', 'xterm', 'lib', 'xterm.js']), tipo: 'application/javascript; charset=utf-8' },
  '/vendor/xterm.css': { caminho: resolverModuloSeguro('@xterm/xterm/css/xterm.css', ['node_modules', '@xterm', 'xterm', 'css', 'xterm.css']), tipo: 'text/css; charset=utf-8' },
  '/vendor/addon-fit.js': { caminho: resolverModuloSeguro('@xterm/addon-fit/lib/addon-fit.js', ['node_modules', '@xterm', 'addon-fit', 'lib', 'addon-fit.js']), tipo: 'application/javascript; charset=utf-8' },
};

const IDENTIFICADOR_RE = /^[a-zA-Z0-9._-]{1,80}$/;

// Rotas tratadas aqui mesmo (T081). Junto com o `ROTAS` de cada rotas-*.js forma a tabela que o
// despacho consulta: rota fora da tabela é 404, então a varredura de autenticação vê tudo o que roda.
const ROTAS_SERVIDOR = Object.freeze([
  declarar('GET', '/healthz'),
  ...Object.keys(ARQUIVOS_ESTATICOS).map((caminho) => declarar('GET', caminho)),
  ...['/api/bootstrap', '/api/github/status', '/api/github/repos', '/api/workspaces', '/api/terminais', '/api/prompt', '/api/agentes']
    .map((caminho) => declarar('GET', caminho)),
  ...['/api/github/conectar-gh', '/api/github/token', '/api/github/device/iniciar', '/api/github/device/confirmar',
    '/api/workspaces/incluir', '/api/workspaces/local', '/api/workspaces/ativar', '/api/workspaces/bootstrap',
    '/api/agentes/selecao', '/api/agentes/conexao', '/api/agentes/login', '/api/terminais'].map((caminho) => declarar('POST', caminho)),
  declarar('DELETE', '/api/github/auth'),
  declarar('DELETE', '/api/workspaces/dono/repo', /^\/api\/workspaces\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
  declarar('DELETE', '/api/agentes/conexao/codex', /^\/api\/agentes\/conexao\/[a-z0-9-]{2,40}$/),
  declarar('PATCH', '/api/terminais/aba-1', /^\/api\/terminais\/[a-zA-Z0-9_-]+$/),
  declarar('DELETE', '/api/terminais/aba-1', /^\/api\/terminais\/[a-zA-Z0-9_-]+$/),
]);

/** Tabela única de rotas HTTP (T081, RNF-103): o roteador e a varredura de autenticação usam esta lista. */
export const TABELA_ROTAS = Object.freeze([...ROTAS_SERVIDOR, ...ROTAS_HARNESS, ...ROTAS_EXECUCAO, ...ROTAS_SESSAO, ...ROTAS_PROJETOS]);

/** Upgrades WebSocket aceitos; todos exigem Host, Origin e token na query (`autenticarUpgrade`). */
export const ROTAS_WS = Object.freeze([
  Object.freeze({ exemplo: '/ws/eventos', padrao: /^\/ws\/eventos$/ }),
  Object.freeze({ exemplo: '/ws/terminais/aba-1', padrao: /^\/ws\/terminais\/([a-zA-Z0-9_-]+)$/ }),
]);

/** A rota (método e caminho) está na tabela? HEAD vale como GET. */
export function rotaDeclarada(metodo, caminho) {
  const m = metodo === 'HEAD' ? 'GET' : metodo;
  return TABELA_ROTAS.some((r) => r.metodo === m && r.padrao.test(caminho));
}

function compararToken(recebido, esperado) {
  if (!recebido || !esperado) return false;
  const a = Buffer.from(String(recebido), 'utf8');
  const b = Buffer.from(String(esperado), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function lerCorpoJson(req, limiteBytes = 64 * 1024) {
  return new Promise((ok, erro) => {
    const pedacos = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > limiteBytes) {
        erro(new Error('corpo muito grande'));
        req.destroy();
        return;
      }
      pedacos.push(chunk);
    });
    req.on('end', () => {
      if (pedacos.length === 0) return ok({});
      try {
        ok(JSON.parse(Buffer.concat(pedacos).toString('utf8')));
      } catch {
        erro(new Error('JSON inválido'));
      }
    });
    req.on('error', erro);
  });
}

export function criarServidor({
  gerenciador,
  raiz,
  host = '127.0.0.1',
  porta = 4318,
  hostsPermitidos = [],
  painelIaUrl = 'http://localhost:4317',
  token = randomBytes(24).toString('hex'),
  listarPerfisFn = listarPerfis,
  conectorGithub = null,
  workspaces = null,
  agentes = null,
  projetos = {},
  sessao = {},
  integracao = {},
  execucao = {},
  limiteBufferEventos,
}) {
  const gh = conectorGithub || new ConectorGitHub();
  const ag = agentes || new GerenciadorAgentes();
  const wsRepos = workspaces || new GerenciadorWorkspaces();
  const autoGhHabilitado = Boolean(conectorGithub);
  const hosts = new Set(['127.0.0.1', 'localhost', '[::1]', ...hostsPermitidos]);
  let portaEfetiva = porta;

  const obterRaizAtiva = () => {
    const estadoWs = wsRepos.listar();
    if (estadoWs.ativo?.caminhoLocal && existsSync(estadoWs.ativo.caminhoLocal)) {
      gerenciador.definirRaizPadrao?.(estadoWs.ativo.caminhoLocal);
      return estadoWs.ativo.caminhoLocal;
    }
    return raiz;
  };

  // `integracao`: git, gh e remoto do passo pós-conclusão (T074), injetáveis; nunca vêm da requisição.
  const rotasHarness = criarRotasHarness({ obterRaiz: obterRaizAtiva, integracao });
  // `dirBase` dos projetos novos vem da configuração local, nunca do corpo da requisição (RNF-103).
  const estadoLocal = projetos.estadoLocal || criarEstadoLocal({ homeDir: wsRepos.homeDir });
  // O motor do chat é injetável (testes usam o gravado); sem ele, cada raiz ativa ganha o motor do CLI.
  const rotasSessao = criarRotasSessao({
    obterRaiz: obterRaizAtiva,
    estadoLocal,
    ...(sessao.motor ? { motor: sessao.motor } : {}),
    ...(sessao.criarMotor ? { criarMotor: sessao.criarMotor } : {}),
  });
  // Agentes e execução (T068): adaptadores, git, motor e barramento injetáveis; o mesmo `integracao` serve ao aposConcluir.
  const rotasExecucao = criarRotasExecucao({ obterRaiz: obterRaizAtiva, estadoLocal, harnessHome: wsRepos.homeDir, integracao, execucao });
  const rotasProjetos = criarRotasProjetos({
    workspaces: wsRepos,
    estadoLocal,
    dirBase: projetos.dirBase || join(wsRepos.homeDir, 'novos'),
    obterToken: () => gh.obterTokenInterno(),
    listarApi: projetos.listarApi || (async () => (gh.obterTokenInterno() ? gh.listarRepositorios() : [])),
    ...(projetos.listarGh ? { listarGh: projetos.listarGh } : {}),
    ...(projetos.execFileFn ? { execFileFn: projetos.execFileFn } : {}),
    ...(projetos.inicializar ? { inicializar: projetos.inicializar } : {}),
  });

  const hostValido = (cabecalho) => {
    if (!cabecalho) return false;
    const semPorta = cabecalho.startsWith('[')
      ? cabecalho.slice(0, cabecalho.indexOf(']') + 1)
      : cabecalho.split(':')[0];
    return hosts.has(semPorta.toLowerCase());
  };

  const originValido = (origin) => {
    if (!origin) return true;
    try {
      const u = new URL(origin);
      if (u.protocol !== 'http:') return false;
      const p = u.port ? Number(u.port) : 80;
      return hosts.has(u.hostname.toLowerCase()) && p === portaEfetiva;
    } catch {
      return false;
    }
  };

  const cabecalhosSeguros = (extras = {}) => ({
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    ...extras,
  });

  const enviarJson = (res, status, dados) => {
    const corpo = JSON.stringify(dados)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.writeHead(status, cabecalhosSeguros({ 'Content-Type': 'application/json; charset=utf-8' }));
    res.end(corpo);
  };

  const servidor = http.createServer(async (req, res) => {
    if (!hostValido(req.headers.host)) {
      return enviarJson(res, 403, { erro: 'Host não permitido' });
    }
    if (!originValido(req.headers.origin)) {
      return enviarJson(res, 403, { erro: 'Origin não permitido' });
    }

    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const rota = url.pathname;
    const metodo = req.method || 'GET';

    // Rotas de mutação exigem token efêmero. Negação por padrão: todo método que não é de leitura
    // (POST, PATCH, PUT, DELETE, OPTIONS...) passa por aqui, declarado na tabela ou não (T081).
    if (!METODOS_LEITURA.includes(metodo)) {
      if (!compararToken(req.headers['x-harness-token'], token)) {
        return enviarJson(res, 401, { erro: 'Token de sessão ausente ou inválido' });
      }
    }
    // Só a tabela é despachada: handler sem declaração não é alcançável.
    if (!rotaDeclarada(metodo, rota)) {
      return enviarJson(res, 404, { erro: 'rota não encontrada' });
    }

    if (metodo === 'GET' && rota === '/healthz') {
      return enviarJson(res, 200, { ok: true, abas: gerenciador.listar().length });
    }

    if (metodo === 'GET' && Object.hasOwn(ARQUIVOS_ESTATICOS, rota)) {
      const item = ARQUIVOS_ESTATICOS[rota];
      if (!existsSync(item.caminho)) {
        return enviarJson(res, 404, { erro: 'ativo estático não encontrado' });
      }
      res.writeHead(200, cabecalhosSeguros({ 'Content-Type': item.tipo }));
      res.end(readFileSync(item.caminho));
      return;
    }

    if (metodo === 'GET' && rota === '/api/bootstrap') {
      const raizAtual = obterRaizAtiva();
      const githubStatus = await gh.obterStatus({ tentarGhAutomatico: autoGhHabilitado });
      return enviarJson(res, 200, {
        token,
        painelIaUrl,
        perfis: listarPerfisFn(),
        harness: lerEstadoHarness(raizAtual),
        terminais: gerenciador.listar(),
        github: githubStatus,
        workspaces: wsRepos.listar(),
        agentes: ag.estadoPublico(),
      });
    }

    if (metodo === 'GET' && rota === '/api/github/status') {
      const tentar = url.searchParams.get('auto') === '1';
      return enviarJson(res, 200, { status: await gh.obterStatus({ tentarGhAutomatico: tentar }) });
    }

    if (metodo === 'GET' && rota === '/api/github/repos') {
      try {
        const busca = url.searchParams.get('q') || '';
        const incluidos = new Set(wsRepos.listar().repositorios.map((r) => r.id));
        const lista = await gh.listarRepositorios({ busca });
        return enviarJson(res, 200, {
          repositorios: lista.map((r) => ({ ...r, jaIncluido: incluidos.has(r.id) })),
        });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'GET' && rota === '/api/workspaces') {
      const workspacesAtual = wsRepos.listar();
      return enviarJson(res, 200, {
        workspaces: workspacesAtual,
        harness: lerEstadoHarness(obterRaizAtiva()),
      });
    }

    if (metodo === 'GET' && rota === '/api/terminais') {
      return enviarJson(res, 200, { terminais: gerenciador.listar() });
    }

    if (metodo === 'GET' && rota === '/api/prompt') {
      const agente = url.searchParams.get('agente') || 'claude-code';
      const tarefa = url.searchParams.get('tarefa') || 'codigo';
      const projeto = url.searchParams.get('projeto') || '';
      if (!IDENTIFICADOR_RE.test(agente) || !IDENTIFICADOR_RE.test(tarefa) || (projeto && !IDENTIFICADOR_RE.test(projeto))) {
        return enviarJson(res, 400, { erro: 'parâmetros inválidos' });
      }
      return enviarJson(res, 200, { prompt: montarPromptPassagem({ agente, tarefa, projeto }) });
    }

    if ((rota === '/api/harness' || rota.startsWith('/api/harness/') || rota.startsWith('/api/tarefas/')) && await rotasHarness({ req, res, rota, metodo, enviarJson })) return;

    if ((rota === '/api/execucao' || rota.startsWith('/api/execucao/') || /^\/api\/tarefas\/[^/]+\/(delegar|iniciar|parar|redirecionar|concluir)$/.test(rota)) && await rotasExecucao({ req, res, rota, metodo, enviarJson })) return;

    if ((rota === '/api/sessao' || rota.startsWith('/api/sessao/')) && await rotasSessao({ req, res, rota, metodo, enviarJson })) return;

    if ((rota === '/api/projetos' || rota.startsWith('/api/projetos/')) && await rotasProjetos({ req, res, rota, metodo, enviarJson, url })) return;

    if (metodo === 'POST' && rota === '/api/github/conectar-gh') {
      try {
        const status = await gh.conectarViaGhCli();
        return enviarJson(res, 200, { status });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/github/token') {
      try {
        const body = await lerCorpoJson(req);
        const status = await gh.salvarToken(body.token);
        return enviarJson(res, 200, { status });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/github/device/iniciar') {
      try {
        const body = await lerCorpoJson(req);
        const dados = await gh.iniciarDeviceFlow({ clientId: body.clientId });
        return enviarJson(res, 200, dados);
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/github/device/confirmar') {
      try {
        const body = await lerCorpoJson(req);
        const resultado = await gh.confirmarDeviceFlow({ clientId: body.clientId, deviceCode: body.deviceCode });
        return enviarJson(res, 200, resultado);
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'DELETE' && rota === '/api/github/auth') {
      return enviarJson(res, 200, { status: gh.desconectar() });
    }

    if (metodo === 'POST' && rota === '/api/workspaces/incluir') {
      try {
        const body = await lerCorpoJson(req);
        const resultado = await wsRepos.incluirRepositorios(body.repositorios, {
          token: gh.obterTokenInterno(),
          inicializarSdd: Boolean(body.inicializarSdd),
        });
        return enviarJson(res, 201, {
          workspaces: resultado,
          harness: lerEstadoHarness(obterRaizAtiva()),
        });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/workspaces/local') {
      try {
        const body = await lerCorpoJson(req);
        const resultado = wsRepos.incluirPastaLocal({
          caminho: body.caminho,
          nome: body.nome,
          inicializarSdd: Boolean(body.inicializarSdd),
        });
        return enviarJson(res, 201, {
          workspaces: resultado,
          harness: lerEstadoHarness(obterRaizAtiva()),
        });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/workspaces/ativar') {
      try {
        const body = await lerCorpoJson(req);
        const resultado = wsRepos.ativar(body.id);
        return enviarJson(res, 200, {
          workspaces: resultado,
          harness: lerEstadoHarness(obterRaizAtiva()),
        });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/workspaces/bootstrap') {
      try {
        const body = await lerCorpoJson(req);
        const resultado = wsRepos.bootstrap(body.id);
        return enviarJson(res, 200, {
          workspaces: resultado,
          harness: lerEstadoHarness(obterRaizAtiva()),
        });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    const matchWsDel = rota.match(/^\/api\/workspaces\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/);
    if (matchWsDel && metodo === 'DELETE') {
      const ok = wsRepos.remover(decodeURIComponent(matchWsDel[1]));
      if (!ok) return enviarJson(res, 404, { erro: 'repositório não encontrado' });
      return enviarJson(res, 200, {
        ok: true,
        workspaces: wsRepos.listar(),
        harness: lerEstadoHarness(obterRaizAtiva()),
      });
    }

    if (metodo === 'GET' && rota === '/api/agentes') {
      return enviarJson(res, 200, { agentes: ag.estadoPublico() });
    }

    if (metodo === 'POST' && rota === '/api/agentes/selecao') {
      try {
        const body = await lerCorpoJson(req);
        return enviarJson(res, 200, { agentes: ag.definirSelecao(body.ids) });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/agentes/conexao') {
      try {
        const body = await lerCorpoJson(req);
        return enviarJson(res, 200, { agentes: ag.conectar(body) });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/agentes/login') {
      try {
        const body = await lerCorpoJson(req);
        const exec = ag.execucaoLogin(body.agente, body.metodo);
        const terminal = gerenciador.criar({
          perfilId: body.agente,
          titulo: `Login · ${body.agente}`,
          execucao: exec,
        });
        return enviarJson(res, 201, { terminal });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    const matchConexao = rota.match(/^\/api\/agentes\/conexao\/([a-z0-9-]{2,40})$/);
    if (matchConexao && metodo === 'DELETE') {
      try {
        return enviarJson(res, 200, { agentes: ag.desconectar(matchConexao[1]) });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (metodo === 'POST' && rota === '/api/terminais') {
      try {
        const body = await lerCorpoJson(req);
        const terminal = gerenciador.criar({
          perfilId: body.perfilId,
          titulo: body.titulo,
          cwd: body.cwd,
          cols: body.cols,
          rows: body.rows,
          projeto: body.projeto,
          promptInicial: body.promptInicial,
        });
        return enviarJson(res, 201, { terminal });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    const matchId = rota.match(/^\/api\/terminais\/([a-zA-Z0-9_-]+)$/);
    if (matchId && metodo === 'PATCH') {
      try {
        const body = await lerCorpoJson(req);
        const atualizado = gerenciador.renomear(matchId[1], body.titulo);
        if (!atualizado) return enviarJson(res, 404, { erro: 'aba não encontrada' });
        return enviarJson(res, 200, { terminal: atualizado });
      } catch (e) {
        return enviarJson(res, 400, { erro: e.message });
      }
    }

    if (matchId && metodo === 'DELETE') {
      const ok = gerenciador.fechar(matchId[1]);
      if (!ok) return enviarJson(res, 404, { erro: 'aba não encontrada' });
      return enviarJson(res, 200, { ok: true });
    }

    return enviarJson(res, 404, { erro: 'rota não encontrada' });
  });

  // WebSocket por aba
  const wss = new WebSocketServer({ noServer: true });
  const clientesPorAba = new Map();

  const registrarCliente = (id, ws) => {
    if (!clientesPorAba.has(id)) clientesPorAba.set(id, new Set());
    clientesPorAba.get(id).add(ws);
  };

  const removerCliente = (id, ws) => {
    const conjunto = clientesPorAba.get(id);
    if (!conjunto) return;
    conjunto.delete(ws);
    if (conjunto.size === 0) clientesPorAba.delete(id);
  };

  const broadcast = (id, payload) => {
    const conjunto = clientesPorAba.get(id);
    if (!conjunto) return;
    const msg = JSON.stringify(payload);
    for (const ws of conjunto) {
      if (ws.readyState === 1) ws.send(msg);
    }
  };

  const onSaida = ({ id, dados }) => broadcast(id, { tipo: 'saida', dados });
  const onStatus = (terminal) => broadcast(terminal.id, { tipo: 'status', terminal });
  const onRemovido = ({ id }) => {
    broadcast(id, { tipo: 'removido', id });
    const conjunto = clientesPorAba.get(id);
    if (conjunto) {
      for (const ws of conjunto) ws.close(1000, 'aba fechada');
      clientesPorAba.delete(id);
    }
  };

  gerenciador.on('saida', onSaida);
  gerenciador.on('status', onStatus);
  gerenciador.on('removido', onRemovido);

  const wssEventos = new WebSocketServer({ noServer: true });

  /** Autenticação comum dos upgrades: Host, Origin e token na query. Devolve a URL ou null (já respondeu). */
  function autenticarUpgrade(req, socket, rotaEsperada) {
    if (!hostValido(req.headers.host) || !originValido(req.headers.origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return null;
    }
    const url = new URL(req.url || '/', `http://${req.headers.host}`);
    const match = url.pathname.match(rotaEsperada);
    if (!match || !compararToken(url.searchParams.get('token'), token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return null;
    }
    return match;
  }

  servidor.on('upgrade', (req, socket, head) => {
    if (/^\/ws\/eventos(\?|$)/.test(req.url || '')) {
      if (!autenticarUpgrade(req, socket, ROTAS_WS[0].padrao)) return;
      wssEventos.handleUpgrade(req, socket, head, (ws) => {
        transmitirParaSocket(rotasExecucao.eventos, ws, { limiteBuffer: limiteBufferEventos });
      });
      return;
    }
    const match = autenticarUpgrade(req, socket, ROTAS_WS[1].padrao);
    if (!match) return;

    const id = match[1];
    const terminal = gerenciador.obter(id);
    if (!terminal) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      registrarCliente(id, ws);
      ws.send(JSON.stringify({
        tipo: 'init',
        terminal: gerenciador.obter(id),
        buffer: gerenciador.lerBuffer(id) || '',
      }));

      ws.on('message', (raw) => {
        let msg;
        try { msg = JSON.parse(raw.toString('utf8')); } catch { return; }
        if (msg.tipo === 'entrada' && typeof msg.dados === 'string') {
          try { gerenciador.escrever(id, msg.dados); } catch { /* aba encerrada */ }
        } else if (msg.tipo === 'resize') {
          gerenciador.redimensionar(id, msg.cols, msg.rows);
        }
      });

      ws.on('close', () => removerCliente(id, ws));
    });
  });

  return {
    token,
    eventos: rotasExecucao.eventos, // barramento interno: o WebSocket de eventos (T080) assina aqui
    iniciar() {
      rotasExecucao.prepararAtivo();
      return new Promise((ok, erro) => {
        servidor.once('error', erro);
        servidor.listen(porta, host, () => {
          servidor.off('error', erro);
          const addr = servidor.address();
          portaEfetiva = typeof addr === 'object' && addr ? addr.port : porta;
          ok({ host, porta: portaEfetiva, url: `http://${host}:${portaEfetiva}`, token });
        });
      });
    },
    parar() {
      gerenciador.off('saida', onSaida);
      gerenciador.off('status', onStatus);
      gerenciador.off('removido', onRemovido);
      for (const conjunto of clientesPorAba.values()) {
        for (const ws of conjunto) ws.close(1001, 'servidor encerrado');
      }
      clientesPorAba.clear();
      rotasExecucao.parar();
      for (const ws of wssEventos.clients) ws.close(1001, 'servidor encerrado');
      gerenciador.fecharTodos();
      return new Promise((ok) => {
        wssEventos.close(() => wss.close(() => servidor.close(() => ok())));
      });
    },
  };
}

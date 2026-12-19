import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { resolve } from 'node:path';
import WebSocket from 'ws';
import { GerenciadorTerminais } from '../src/gerenciador.js';
import { criarServidor } from '../src/servidor.js';

function criarPtyFake() {
  const instancias = [];
  const factory = (comando, args, opts) => {
    let onDataCb = null;
    let onExitCb = null;
    const inst = {
      pid: 2000 + instancias.length,
      comando,
      args,
      opts,
      escritas: [],
      redimensionamentos: [],
      morto: false,
      onData(cb) { onDataCb = cb; return { dispose() {} }; },
      onExit(cb) { onExitCb = cb; return { dispose() {} }; },
      write(d) { this.escritas.push(d); },
      resize(c, r) { this.redimensionamentos.push({ cols: c, rows: r }); },
      kill() { this.morto = true; },
      simularSaida(txt) { onDataCb?.(txt); },
      simularSaidaProcesso(exitCode = 0) { onExitCb?.({ exitCode }); },
    };
    instancias.push(inst);
    return inst;
  };
  return { factory, instancias };
}

const resolverFake = (id) => {
  if (id !== 'shell' && id !== 'claude-code') throw new Error(`perfil desconhecido: ${id}`);
  return { perfil: { id, nome: id, cor: '#34d399' }, comando: id, args: [] };
};

function requisicao(porta, { method = 'GET', path = '/', headers = {}, body = null } = {}) {
  return new Promise((ok, erro) => {
    const req = http.request({ host: '127.0.0.1', port: porta, method, path, headers }, (res) => {
      const pedacos = [];
      res.on('data', (c) => pedacos.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(pedacos).toString('utf8') }));
    });
    req.on('error', erro);
    if (body) req.write(body);
    req.end();
  });
}

test('servidor aplica cabeçalhos de segurança, bloqueia Host/Origin inválidos e exige token', async (t) => {
  const { factory, instancias } = criarPtyFake();
  const mgr = new GerenciadorTerminais({ ptyFactory: factory, raizPadrao: resolve('.'), resolverPerfil: resolverFake });
  const srv = criarServidor({ gerenciador: mgr, raiz: resolve('.'), porta: 0, token: 'tok-teste-123' });
  const { porta } = await srv.iniciar();
  t.after(() => srv.parar());

  // 1. Healthz e cabeçalhos de segurança
  const h = await requisicao(porta, { path: '/healthz' });
  assert.equal(h.status, 200);
  assert.match(h.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(h.headers['x-content-type-options'], 'nosniff');
  assert.equal(h.headers['x-frame-options'], 'DENY');

  // 2. Host inválido (DNS rebinding)
  const badHost = await requisicao(porta, { path: '/healthz', headers: { Host: 'evil.example:4318' } });
  assert.equal(badHost.status, 403);

  // 3. POST sem token é recusado
  const noTok = await requisicao(porta, {
    method: 'POST',
    path: '/api/terminais',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ perfilId: 'shell' }),
  });
  assert.equal(noTok.status, 401);

  // 4. POST com Origin externo é recusado
  const badOrigin = await requisicao(porta, {
    method: 'POST',
    path: '/api/terminais',
    headers: { 'Content-Type': 'application/json', 'X-Harness-Token': 'tok-teste-123', Origin: 'https://evil.example' },
    body: JSON.stringify({ perfilId: 'shell' }),
  });
  assert.equal(badOrigin.status, 403);

  // 5. POST válido cria aba e WebSocket transmite I/O + scrollback
  const criado = await requisicao(porta, {
    method: 'POST',
    path: '/api/terminais',
    headers: { 'Content-Type': 'application/json', 'X-Harness-Token': 'tok-teste-123', Origin: `http://127.0.0.1:${porta}` },
    body: JSON.stringify({ perfilId: 'shell', titulo: 'Meu Shell' }),
  });
  assert.equal(criado.status, 201);
  const { terminal } = JSON.parse(criado.body);
  instancias[0].simularSaida('bem-vindo\r\n');

  const ws = new WebSocket(`ws://127.0.0.1:${porta}/ws/terminais/${terminal.id}?token=tok-teste-123`, {
    headers: { Origin: `http://127.0.0.1:${porta}` },
  });
  const mensagens = [];
  await new Promise((ok, erro) => {
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      mensagens.push(msg);
      if (msg.tipo === 'init') {
        ws.send(JSON.stringify({ tipo: 'entrada', dados: 'ls\r' }));
        ws.send(JSON.stringify({ tipo: 'resize', cols: 100, rows: 30 }));
        const checar = setInterval(() => {
          if (instancias[0].escritas.length > 0 && instancias[0].redimensionamentos.length > 0) {
            clearInterval(checar);
            instancias[0].simularSaida('arquivo.txt\r\n');
          }
        }, 5);
      } else if (msg.tipo === 'saida' && msg.dados.includes('arquivo.txt')) {
        ok();
      }
    });
    ws.on('error', erro);
  });
  ws.close();

  assert.equal(mensagens[0].tipo, 'init');
  assert.equal(mensagens[0].buffer, 'bem-vindo\r\n');
  assert.deepEqual(instancias[0].escritas, ['ls\r']);
  assert.deepEqual(instancias[0].redimensionamentos, [{ cols: 100, rows: 30 }]);

  // 6. DELETE fecha a aba
  const del = await requisicao(porta, {
    method: 'DELETE',
    path: `/api/terminais/${terminal.id}`,
    headers: { 'X-Harness-Token': 'tok-teste-123', Origin: `http://127.0.0.1:${porta}` },
  });
  assert.equal(del.status, 200);
  assert.equal(instancias[0].morto, true);

  // 7. /api/prompt aceita identificadores válidos e recusa payload de XSS
  const promptOk = await requisicao(porta, {
    path: '/api/prompt?agente=antigravity&tarefa=codigo&projeto=03-mcp-regras-cdb',
  });
  assert.equal(promptOk.status, 200);
  assert.match(JSON.parse(promptOk.body).prompt, /03-mcp-regras-cdb/);

  const promptXss = await requisicao(porta, {
    path: '/api/prompt?agente=antigravity&tarefa=codigo&projeto=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
  });
  assert.equal(promptXss.status, 400);
  assert.ok(!promptXss.body.includes('<script>'));
});

// ---------------------------------------------------------------------------------------------
// T036: rotas do domínio do harness (RF-104, RF-108, RF-112, RF-123, RNF-103)
// ---------------------------------------------------------------------------------------------
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { GerenciadorWorkspaces } from '../src/workspaces.js';

const TOKEN_H = 'tok-harness-036';

async function subirHarness(t, { git = true } = {}) {
  const projeto = mkdtempSync(join(tmpdir(), 'hui-t036-'));
  if (git) execFileSync('git', ['init', '-q', projeto]);
  const home = mkdtempSync(join(tmpdir(), 'hui-home-'));
  t.after(() => { rmSync(projeto, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); });
  const { factory } = criarPtyFake();
  const mgr = new GerenciadorTerminais({ ptyFactory: factory, raizPadrao: projeto, resolverPerfil: resolverFake });
  const srv = criarServidor({
    gerenciador: mgr, raiz: projeto, porta: 0, token: TOKEN_H,
    workspaces: new GerenciadorWorkspaces({ homeDir: home }),
  });
  const { porta } = await srv.iniciar();
  t.after(() => srv.parar());
  const chamar = (method, path, corpo, { token = true, bruto = null } = {}) => requisicao(porta, {
    method, path,
    headers: {
      Origin: `http://127.0.0.1:${porta}`, 'Content-Type': 'application/json',
      ...(token ? { 'X-Harness-Token': TOKEN_H } : {}),
    },
    body: bruto ?? (corpo === undefined ? null : JSON.stringify(corpo)),
  }).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) : null }));
  return { projeto, porta, chamar };
}

const MUTACOES = [
  ['POST', '/api/harness/inicializar', { confirmar: true }],
  ['POST', '/api/harness/memoria', {}],
  ['POST', '/api/harness/plano/pular', { etapa: 'grill' }],
  ['POST', '/api/harness/plano/aprovar', { confirmar: true }],
  ['POST', '/api/harness/tarefas', {}],
  ['POST', '/api/harness/config', {}],
];

test('T036: toda mutação do harness sem token é recusada com 401 e não cria nada', async (t) => {
  const { projeto, chamar } = await subirHarness(t);
  for (const [m, p, corpo] of MUTACOES) {
    const r = await chamar(m, p, corpo, { token: false });
    assert.equal(r.status, 401, `${m} ${p}`);
  }
  assert.equal(existsSync(join(projeto, '.harness')), false);
});

test('T036: projeto sem .harness/ não é tocado por ler nem por ativar; só confirmar:true inicializa', async (t) => {
  const { projeto, chamar } = await subirHarness(t);
  const inc = await chamar('POST', '/api/workspaces/local', { caminho: projeto });
  assert.equal(inc.status, 201);
  const ativar = await chamar('POST', '/api/workspaces/ativar', { id: JSON.parse(inc.body).workspaces.repositorios[0].id });
  assert.equal(ativar.status, 200);

  const antes = await chamar('GET', '/api/harness');
  assert.equal(antes.status, 200);
  assert.equal(antes.json.inicializado, false);
  assert.equal(existsSync(join(projeto, '.harness')), false);

  const sem = await chamar('POST', '/api/harness/inicializar', {});
  assert.equal(sem.status, 400);
  assert.equal(sem.json.codigo, 'confirmacao_necessaria');
  const falso = await chamar('POST', '/api/harness/inicializar', { confirmar: 'true' });
  assert.equal(falso.status, 400);
  assert.equal(existsSync(join(projeto, '.harness')), false);

  const ok = await chamar('POST', '/api/harness/inicializar', { confirmar: true });
  assert.equal(ok.status, 200);
  assert.ok(ok.json.criados.includes('config.json'));
  assert.ok(existsSync(join(projeto, '.harness', 'config.json')));
  const depois = await chamar('GET', '/api/harness');
  assert.equal(depois.json.inicializado, true);
  assert.equal(depois.json.config.papeis.principal.agente, 'claude-code');
});

test('T036: GET /api/harness devolve o desvio de arquivo fora do contrato', async (t) => {
  const { projeto, chamar } = await subirHarness(t);
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });
  mkdirSync(join(projeto, '.harness', 'notas'), { recursive: true });
  writeFileSync(join(projeto, '.harness', 'notas', 'solto.txt'), 'edição fora da API');
  const r = await chamar('GET', '/api/harness');
  assert.equal(r.status, 200);
  assert.ok(
    r.json.desvios.some((d) => d.arquivo === 'notas/solto.txt' && d.regra === 'fora_do_contrato'),
    JSON.stringify(r.json.desvios),
  );
});

test('T036: config com dois principais é recusada (chave duplicada e principal em lista) e a config não muda', async (t) => {
  const { projeto, chamar } = await subirHarness(t);
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });
  const arq = join(projeto, '.harness', 'config.json');
  const original = readFileSync(arq, 'utf8');

  const duplicada = '{"papeis":{"principal":{"agente":"claude-code","modelo":"a"},"principal":{"agente":"claude-code","modelo":"b"},"execucao":[]}}';
  const r1 = await chamar('POST', '/api/harness/config', undefined, { bruto: duplicada });
  assert.equal(r1.status, 422);
  assert.equal(r1.json.codigo, 'chave_duplicada');

  const lista = await chamar('POST', '/api/harness/config', {
    papeis: { principal: [{ agente: 'claude-code', modelo: 'a' }, { agente: 'claude-code', modelo: 'b' }], execucao: [] },
  });
  assert.equal(lista.status, 422);
  assert.equal(readFileSync(arq, 'utf8'), original);

  const ok = await chamar('POST', '/api/harness/config', { papeis: { principal: { agente: 'claude-code', modelo: 'opus' }, execucao: [] } });
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(readFileSync(arq, 'utf8')).papeis.principal.modelo, 'opus');
});

test('T036: pular antes de aprovar expõe aprovação "rascunho"; aprovar sem confirmar é recusado', async (t) => {
  const { chamar } = await subirHarness(t);
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });
  const antes = await chamar('GET', '/api/harness');
  assert.equal(antes.json.aprovacao.estado, 'ausente');

  const pulo = await chamar('POST', '/api/harness/plano/pular', { etapa: 'grill' });
  assert.equal(pulo.status, 200);
  const r = await chamar('GET', '/api/harness');
  assert.equal(r.json.aprovacao.estado, 'rascunho');
  assert.equal(r.json.aprovacao.etapasPuladas.length, 1);
  assert.equal(r.json.aprovacao.etapasPuladas[0].etapa, 'grill');
  assert.ok(!('hashSpec' in r.json.aprovacao), 'hashes zerados não vazam para o consumidor');

  const semConf = await chamar('POST', '/api/harness/plano/aprovar', {});
  assert.equal(semConf.status, 400);
  assert.equal(semConf.json.codigo, 'confirmacao_necessaria');
  const incompleto = await chamar('POST', '/api/harness/plano/aprovar', { confirmar: true });
  assert.equal(incompleto.status, 409);
  assert.equal(incompleto.json.codigo, 'plano_incompleto');
  const etapaMa = await chamar('POST', '/api/harness/plano/pular', { etapa: 'xyz' });
  assert.equal(etapaMa.status, 400);
});

test('T036: memória, plano e tarefas pelas rotas; erros estruturados viram 4xx e nunca 500', async (t) => {
  const { chamar } = await subirHarness(t);
  const antes = await chamar('POST', '/api/harness/memoria', { slug: 'x' });
  assert.equal(antes.status, 409);
  assert.equal(antes.json.codigo, 'nao_inicializado');
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });

  const fato = { slug: 'usa-sqlite', titulo: 'Usa SQLite', tipo: 'decisao', fonte: 'conversa', data: '2026-12-12', autor: 'usuario', corpo: 'texto' };
  assert.equal((await chamar('POST', '/api/harness/memoria', fato)).status, 200);
  const dup = await chamar('POST', '/api/harness/memoria', fato);
  assert.equal(dup.status, 409);
  assert.equal(dup.json.codigo, 'slug_existente');
  const invalido = await chamar('POST', '/api/harness/memoria', { ...fato, slug: 'A' });
  assert.equal(invalido.status, 400);
  const segredo = await chamar('POST', '/api/harness/memoria', { ...fato, slug: 'com-segredo', corpo: 'AKIAIOSFODNN7EXAMPLE' });
  assert.equal(segredo.status, 422);
  assert.equal(segredo.json.codigo, 'segredo_detectado');

  assert.equal((await chamar('POST', '/api/harness/plano/spec', { texto: '# spec' })).status, 200);
  assert.equal((await chamar('POST', '/api/harness/plano/plano', { texto: '# plano' })).status, 200);
  const semRev = await chamar('POST', '/api/harness/plano/aprovar', { confirmar: true });
  assert.equal(semRev.status, 409);
  assert.equal(semRev.json.codigo, 'sem_revisao');

  const tarefa = { id: 'T-001', titulo: 'Primeira', descricao: 'd', tipo: 'codigo', requisito: 'RF-1', criterios: [{ id: 'c1', texto: 'faz' }] };
  const criada = await chamar('POST', '/api/harness/tarefas', tarefa);
  assert.equal(criada.status, 200);
  assert.equal(criada.json.status, 'pendente');
  const lista = await chamar('GET', '/api/harness/tarefas');
  assert.equal(lista.json.tarefas.length, 1);
  const ja = await chamar('POST', '/api/harness/tarefas', tarefa);
  assert.equal(ja.status, 409);
  const naoAch = await chamar('POST', '/api/harness/tarefas/T-999/transicao', { para: 'em_andamento', ator: 'harness' });
  assert.equal(naoAch.status, 404);
  const semAprov = await chamar('POST', '/api/harness/tarefas/T-001/transicao', { para: 'em_andamento', ator: 'harness', responsavel: { agente: 'claude-code', modelo: 'sonnet' } });
  assert.equal(semAprov.status, 409);
  assert.equal(semAprov.json.codigo, 'sem_aprovacao');
  const principal = await chamar('POST', '/api/harness/tarefas/T-001/transicao', { para: 'concluida', ator: 'principal' });
  assert.equal(principal.status, 400, 'a rota nunca aceita o ator principal');
});

// ---- T043: rotas de projetos (RF-101, RF-102, RF-103, RNF-103) ----
import { criarEstadoLocal } from '../src/estado-projeto.js';

async function subirProjetos(t, { ghLista = [], execExtra = null } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'hui-t043-'));
  const home = join(base, 'home');
  const dirBase = join(base, 'novos');
  const raiz = join(base, 'raiz');
  mkdirSync(raiz); mkdirSync(dirBase);
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const chamadasExec = [];
  const execFileFn = async (cmd, args, opts) => {
    chamadasExec.push({ cmd, args, cwd: opts?.cwd });
    if (cmd === 'git' && args[0] === 'clone') mkdirSync(args.at(-1), { recursive: true });
    if (cmd === 'git' && args[0] === 'init') mkdirSync(join(opts.cwd, '.git'), { recursive: true });
    if (execExtra) return execExtra(cmd, args, opts);
    return { stdout: '' };
  };
  const workspaces = new GerenciadorWorkspaces({ homeDir: home, execFileFn });
  const estadoLocal = criarEstadoLocal({ homeDir: home });
  const { factory } = criarPtyFake();
  const mgr = new GerenciadorTerminais({ ptyFactory: factory, raizPadrao: raiz, resolverPerfil: resolverFake });
  const srv = criarServidor({
    gerenciador: mgr, raiz, porta: 0, token: 'tok-043', workspaces,
    projetos: {
      dirBase, estadoLocal, execFileFn,
      listarGh: async () => ghLista.map((id) => ({ id, origem: 'github', caminho: null, remoto: `https://github.com/${id}`, temHarness: false })),
    },
  });
  const { porta } = await srv.iniciar();
  t.after(() => srv.parar());
  const chamar = (method, path, corpo, { token = true } = {}) => requisicao(porta, {
    method, path,
    headers: { Origin: `http://127.0.0.1:${porta}`, 'Content-Type': 'application/json', ...(token ? { 'X-Harness-Token': 'tok-043' } : {}) },
    body: corpo === undefined ? null : JSON.stringify(corpo),
  }).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) : null }));
  return { base, dirBase, raiz, estadoLocal, workspaces, chamar, chamadasExec };
}

test('T043: listar e buscar projetos juntam locais e GitHub, sem criar nada', async (t) => {
  const { base, chamar } = await subirProjetos(t, { ghLista: ['acme/api', 'acme/web'] });
  const lista = await chamar('GET', '/api/projetos');
  assert.equal(lista.status, 200);
  assert.deepEqual(lista.json.projetos.map((p) => p.id).sort(), ['acme/api', 'acme/web']);
  const busca = await chamar('GET', '/api/projetos/buscar?q=WEB');
  assert.equal(busca.status, 200);
  assert.deepEqual(busca.json.projetos.map((p) => p.id), ['acme/web']);
  assert.equal(existsSync(join(base, 'home', 'projetos')), false);
});

test('T043: mutações de projetos sem token são recusadas com 401 e não criam nada', async (t) => {
  const { dirBase, chamar, chamadasExec } = await subirProjetos(t);
  for (const [p, corpo] of [
    ['/api/projetos/ativar-local', { caminho: dirBase }],
    ['/api/projetos/ativar-github', { owner: 'acme', repo: 'api' }],
    ['/api/projetos/novo', { nome: 'x' }],
  ]) {
    const r = await chamar('POST', p, corpo, { token: false });
    assert.equal(r.status, 401, p);
  }
  assert.equal(existsSync(join(dirBase, 'x')), false);
  assert.equal(chamadasExec.length, 0);
});

test('T043: ativar local sem .harness/ registra e ativa sem criar nada no projeto', async (t) => {
  const { base, raiz, estadoLocal, chamar } = await subirProjetos(t);
  const proj = join(base, 'meu-proj');
  mkdirSync(proj);
  const r = await chamar('POST', '/api/projetos/ativar-local', { caminho: proj });
  assert.equal(r.status, 200);
  assert.equal(r.json.ativoId, 'local/meu-proj');
  assert.equal(estadoLocal.ativoId(), 'local/meu-proj');
  assert.equal(existsSync(join(proj, '.harness')), false);
  assert.notEqual(raiz, proj);
  const inexistente = await chamar('POST', '/api/projetos/ativar-local', { caminho: join(base, 'nao-existe') });
  assert.equal(inexistente.status, 400);
  assert.equal(inexistente.json.codigo, 'validacao');
});

test('T043: ativar do GitHub clona via workspaces, ativa e valida owner/repo', async (t) => {
  const { chamar, chamadasExec, estadoLocal } = await subirProjetos(t);
  const r = await chamar('POST', '/api/projetos/ativar-github', { owner: 'acme', repo: 'api' });
  assert.equal(r.status, 200);
  assert.equal(r.json.ativoId, 'acme/api');
  assert.equal(estadoLocal.ativoId(), 'acme/api');
  assert.ok(chamadasExec.some((c) => c.cmd === 'git' && c.args.includes('clone')));
  const ruim = await chamar('POST', '/api/projetos/ativar-github', { owner: '../x', repo: 'api' });
  assert.equal(ruim.status, 400);
  assert.equal(ruim.json.codigo, 'validacao');
});

test('T043: projeto novo usa dirBase da configuração, privado por padrão, e recusa dirBase no corpo', async (t) => {
  const { dirBase, base, chamar, chamadasExec, estadoLocal } = await subirProjetos(t);
  const fora = join(base, 'fora');
  const recusado = await chamar('POST', '/api/projetos/novo', { nome: 'ok', dirBase: fora });
  assert.equal(recusado.status, 400);
  assert.equal(recusado.json.codigo, 'campo_desconhecido');
  assert.equal(existsSync(fora), false);
  assert.equal(existsSync(join(dirBase, 'ok')), false);

  const r = await chamar('POST', '/api/projetos/novo', { nome: 'novo-proj' });
  assert.equal(r.status, 201);
  assert.equal(r.json.projeto.caminho, join(dirBase, 'novo-proj'));
  assert.equal(existsSync(join(dirBase, 'novo-proj', '.harness')), true);
  assert.equal(estadoLocal.ativoId(), r.json.projeto.id);
  assert.equal(chamadasExec.some((c) => c.cmd === 'gh'), false);
});

test('T043: projeto novo com GitHub pedido cria privado por padrão', async (t) => {
  const { chamar, chamadasExec } = await subirProjetos(t, {
    execExtra: async (cmd, args) => (cmd === 'gh' ? { stdout: 'https://github.com/acme/com-remoto\n' } : { stdout: '' }),
  });
  const r = await chamar('POST', '/api/projetos/novo', { nome: 'com-remoto', github: { criar: true } });
  assert.equal(r.status, 201);
  const gh = chamadasExec.find((c) => c.cmd === 'gh');
  assert.ok(gh.args.includes('--private'));
  assert.equal(gh.args.includes('--public'), false);
});

test('T043: nome hostil vira 400 sem efeito', async (t) => {
  const { dirBase, chamar, chamadasExec } = await subirProjetos(t);
  for (const nome of ['../fuga', 'a/b', '-rf', 'CON', '..', 'x;y', '']) {
    const r = await chamar('POST', '/api/projetos/novo', { nome });
    assert.equal(r.status, 400, nome);
    assert.equal(r.json.codigo, 'validacao');
  }
  assert.equal(chamadasExec.length, 0);
  assert.equal(existsSync(join(dirBase, '..', 'fuga')), false);
});

test('T043: erro desconhecido vira 500 genérico sem vazar mensagem', async (t) => {
  const { chamar } = await subirProjetos(t, {
    execExtra: async (cmd, args) => { if (cmd === 'git' && args[0] === 'init') throw new Error('segredo-interno /caminho/privado'); return { stdout: '' }; },
  });
  const r = await chamar('POST', '/api/projetos/novo', { nome: 'quebra' });
  assert.equal(r.status, 500);
  assert.equal(r.json.codigo, 'interno');
  assert.doesNotMatch(r.body, /segredo-interno|privado/);
});

test('T043: trocar de projeto mantém o session_id de cada um', async (t) => {
  const { base, estadoLocal, chamar } = await subirProjetos(t);
  const a = join(base, 'pa'); const b = join(base, 'pb');
  mkdirSync(a); mkdirSync(b);
  await chamar('POST', '/api/projetos/ativar-local', { caminho: a });
  await estadoLocal.salvar('local/pa', 'sessao.json', { session_id: 'sess-A' });
  await chamar('POST', '/api/projetos/ativar-local', { caminho: b });
  await estadoLocal.salvar('local/pb', 'sessao.json', { session_id: 'sess-B' });
  await chamar('POST', '/api/projetos/ativar-local', { caminho: a });
  assert.equal(estadoLocal.ativoId(), 'local/pa');
  assert.deepEqual(await estadoLocal.carregar('local/pa', 'sessao.json'), { session_id: 'sess-A' });
  assert.deepEqual(await estadoLocal.carregar('local/pb', 'sessao.json'), { session_id: 'sess-B' });
});

// ---- T056: rotas da sessão principal (RF-109, RF-110, RF-114, RF-117, RNF-103) ----
import { criarMotorGravado } from '../src/motor-chat/motor-gravado.js';
import { erro as erroMotor } from '../src/motor-chat/interface.js';

const TOKEN_S = 'tok-056';

async function subirSessao(t, { roteiro, motor, home: homeFixo, raiz: raizFixa, ativar = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'hui-t056-'));
  const home = homeFixo ?? join(base, 'home');
  const raiz = raizFixa ?? join(base, 'raiz');
  if (!raizFixa) { mkdirSync(raiz); execFileSync('git', ['init', '-q', raiz]); }
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const chamadas = [];
  const gravado = motor ?? criarMotorGravado(roteiro ? { roteiro } : {});
  const motorEspiao = { enviar: async (a) => { chamadas.push(a); return gravado.enviar(a); } };
  const estadoLocal = criarEstadoLocal({ homeDir: home });
  if (ativar) await estadoLocal.ativar('local/proj-056');
  const { factory } = criarPtyFake();
  const mgr = new GerenciadorTerminais({ ptyFactory: factory, raizPadrao: raiz, resolverPerfil: resolverFake });
  const srv = criarServidor({
    gerenciador: mgr, raiz, porta: 0, token: TOKEN_S,
    workspaces: new GerenciadorWorkspaces({ homeDir: home }),
    projetos: { estadoLocal },
    sessao: { motor: motorEspiao },
  });
  const { porta } = await srv.iniciar();
  t.after(() => srv.parar());
  const chamar = (method, path, corpo, { token = true } = {}) => requisicao(porta, {
    method, path,
    headers: { Origin: `http://127.0.0.1:${porta}`, 'Content-Type': 'application/json', ...(token ? { 'X-Harness-Token': TOKEN_S } : {}) },
    body: corpo === undefined ? null : JSON.stringify(corpo),
  }).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) : null }));
  return { base, home, raiz, estadoLocal, chamadas, chamar, parar: () => srv.parar() };
}

const MUTACOES_SESSAO = [
  ['/api/sessao/enviar', { mensagem: 'oi' }],
  ['/api/sessao/contexto', { texto: 'x' }],
  ['/api/sessao/contexto/limpar', {}],
  ['/api/sessao/grill/proxima', {}],
  ['/api/sessao/grill/responder', { texto: 'x' }],
  ['/api/sessao/grill/pular-pergunta', {}],
  ['/api/sessao/gerar', {}],
  ['/api/sessao/revisar', {}],
  ['/api/sessao/quebrar', {}],
  ['/api/sessao/aprovar', { confirmar: true }],
  ['/api/sessao/pular', { etapa: 'grill' }],
];

test('T056: toda mutação da sessão sem token é 401 e não chama o motor nem grava', async (t) => {
  const { chamar, chamadas, raiz } = await subirSessao(t, { roteiro: [] });
  for (const [p, corpo] of MUTACOES_SESSAO) {
    const r = await chamar('POST', p, corpo, { token: false });
    assert.equal(r.status, 401, p);
  }
  assert.equal(chamadas.length, 0);
  assert.equal(existsSync(join(raiz, '.harness')), false);
});

test('T056: sem projeto ativo as rotas respondem 409 sem_projeto_ativo', async (t) => {
  const { chamar } = await subirSessao(t, { roteiro: [], ativar: false });
  const r = await chamar('POST', '/api/sessao/enviar', { mensagem: 'oi' });
  assert.equal(r.status, 409);
  assert.equal(r.json.codigo, 'sem_projeto_ativo');
  assert.equal((await chamar('GET', '/api/sessao')).status, 409);
});

test('T056: enviar grava o chat e o session_id; mensagem vazia é 400', async (t) => {
  const { chamar, estadoLocal, chamadas } = await subirSessao(t, { roteiro: ['ok', 'resume_json_schema'] });
  const vazio = await chamar('POST', '/api/sessao/enviar', { mensagem: '  ' });
  assert.equal(vazio.status, 400);
  assert.equal(vazio.json.codigo, 'validacao');
  const r = await chamar('POST', '/api/sessao/enviar', { mensagem: 'olá' });
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true);
  const salvo = await estadoLocal.carregar('local/proj-056', 'sessao.json');
  assert.ok(salvo.session_id);
  const g = await chamar('GET', '/api/sessao');
  assert.equal(g.status, 200);
  assert.equal(g.json.chat.length, 2);
  await chamar('POST', '/api/sessao/enviar', { mensagem: 'de novo' });
  const reais = chamadas.filter((c) => c.mensagem.trim() !== ''); // a vazia também passa pelo espião e o motor a recusa
  assert.equal(reais[0].sessionId, undefined);
  assert.equal(reais[1].sessionId, salvo.session_id);
});

test('T056: contexto por texto e por arquivo vai na mensagem; caminho fora do repositório é 400', async (t) => {
  const { chamar, chamadas, raiz } = await subirSessao(t, { roteiro: ['ok'] });
  writeFileSync(join(raiz, 'notas.md'), 'CONTEUDO-DO-ARQUIVO');
  assert.equal((await chamar('POST', '/api/sessao/contexto', { texto: 'TEXTO-COLADO' })).status, 200);
  assert.equal((await chamar('POST', '/api/sessao/contexto', { arquivo: 'notas.md' })).status, 200);
  const fuga = await chamar('POST', '/api/sessao/contexto', { arquivo: '../fora.md' });
  assert.equal(fuga.status, 400);
  assert.equal(fuga.json.codigo, 'validacao');
  const nenhum = await chamar('POST', '/api/sessao/contexto', {});
  assert.equal(nenhum.status, 400);
  const g = await chamar('GET', '/api/sessao');
  assert.equal(g.json.contexto.length, 2);
  await chamar('POST', '/api/sessao/enviar', { mensagem: 'pergunta' });
  assert.match(chamadas[0].mensagem, /TEXTO-COLADO/);
  assert.match(chamadas[0].mensagem, /CONTEUDO-DO-ARQUIVO/);
  await chamar('POST', '/api/sessao/contexto/limpar', {});
  assert.equal((await chamar('GET', '/api/sessao')).json.contexto.length, 0);
});

test('T056: grill (uma por vez), gerar, revisar, aprovar só com confirmar:true, quebrar', async (t) => {
  const { chamar, raiz } = await subirSessao(t, {
    roteiro: ['grill_pergunta1', 'grill_pergunta2', 'gerar_spec', 'gerar_plano', 'revisao_ok', 'quebra_ok'],
  });
  const naoInit = await chamar('POST', '/api/sessao/grill/proxima', {});
  assert.equal(naoInit.status, 409);
  assert.equal(naoInit.json.codigo, 'nao_inicializado');
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });

  const p1 = await chamar('POST', '/api/sessao/grill/proxima', {});
  assert.equal(p1.status, 200);
  assert.match(p1.json.pergunta, /\?$/);
  const dup = await chamar('POST', '/api/sessao/grill/proxima', {});
  assert.equal(dup.status, 400);
  assert.equal(dup.json.codigo, 'validacao');
  assert.equal((await chamar('POST', '/api/sessao/grill/responder', { texto: '' })).status, 400);
  assert.equal((await chamar('POST', '/api/sessao/grill/responder', { texto: 'Equipe interna' })).status, 200);
  assert.match(readFileSync(join(raiz, '.harness', 'plan', 'grill.md'), 'utf8'), /Equipe interna/);
  await chamar('POST', '/api/sessao/grill/proxima', {});
  assert.equal((await chamar('POST', '/api/sessao/grill/pular-pergunta', {})).status, 200);

  assert.equal((await chamar('POST', '/api/sessao/gerar', {})).status, 200);
  assert.ok(existsSync(join(raiz, '.harness', 'plan', 'spec.md')));
  assert.equal((await chamar('POST', '/api/sessao/revisar', {})).status, 200);
  assert.ok(existsSync(join(raiz, '.harness', 'plan', 'revisao.json')));

  for (const corpo of [{}, { confirmar: 'true' }, { confirmar: 1 }]) {
    const r = await chamar('POST', '/api/sessao/aprovar', corpo);
    assert.equal(r.status, 400, JSON.stringify(corpo));
    assert.equal(r.json.codigo, 'confirmacao_necessaria');
  }
  assert.equal((await chamar('GET', '/api/harness')).json.aprovacao.estado, 'ausente');
  const ok = await chamar('POST', '/api/sessao/aprovar', { confirmar: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.aprovacao.estado, 'valida');

  const q = await chamar('POST', '/api/sessao/quebrar', {});
  assert.equal(q.status, 200);
  assert.deepEqual(q.json.criadas, ['T-001', 'T-002']);
  assert.equal((await chamar('GET', '/api/harness/tarefas')).json.tarefas.length, 2);
});

test('T056: pular etapa vira rascunho e não aprova; etapa inválida é 400', async (t) => {
  const { chamar } = await subirSessao(t, { roteiro: [] });
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });
  const r = await chamar('POST', '/api/sessao/pular', { etapa: 'grill' });
  assert.equal(r.status, 200);
  assert.equal(r.json.aprovacao.estado, 'rascunho');
  assert.equal((await chamar('POST', '/api/sessao/pular', { etapa: 'xyz' })).status, 400);
});

test('T056: a revisão roda em sessão nova, sem o session_id do chat, e não polui o chat', async (t) => {
  const { chamar, chamadas, estadoLocal } = await subirSessao(t, { roteiro: ['ok', 'revisao_ok', 'resume_json_schema'] });
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });
  await chamar('POST', '/api/harness/plano/spec', { texto: '# spec' });
  await chamar('POST', '/api/harness/plano/plano', { texto: '# plano' });
  await chamar('POST', '/api/sessao/enviar', { mensagem: 'chat' });
  const idChat = (await estadoLocal.carregar('local/proj-056', 'sessao.json')).session_id;
  assert.ok(idChat);
  const rev = await chamar('POST', '/api/sessao/revisar', {});
  assert.equal(rev.status, 200);
  assert.equal(chamadas[1].sessionId, undefined, 'a revisão não leva o sessionId do chat');
  assert.doesNotMatch(JSON.stringify(chamadas[1]), new RegExp(idChat));
  assert.equal((await estadoLocal.carregar('local/proj-056', 'sessao.json')).session_id, idChat);
  await chamar('POST', '/api/sessao/enviar', { mensagem: 'depois' });
  assert.equal(chamadas[2].sessionId, idChat, 'o chat segue na sessão dele');
  assert.equal((await chamar('GET', '/api/sessao')).json.chat.length, 4);
});

test('T056: a pergunta pendente do grill sobrevive ao reinício do servidor', async (t) => {
  const a = await subirSessao(t, { roteiro: ['grill_pergunta1'] });
  await a.chamar('POST', '/api/harness/inicializar', { confirmar: true });
  const p = await a.chamar('POST', '/api/sessao/grill/proxima', {});
  assert.equal(p.status, 200);
  await a.parar();
  const b = await subirSessao(t, { roteiro: ['grill_pergunta2'], home: a.home, raiz: a.raiz });
  const g = await b.chamar('GET', '/api/sessao');
  assert.equal(g.json.grill.pendente, p.json.pergunta);
  const dup = await b.chamar('POST', '/api/sessao/grill/proxima', {});
  assert.equal(dup.status, 400, 'a pendente reidratada ainda bloqueia a próxima');
  assert.equal((await b.chamar('POST', '/api/sessao/grill/responder', { texto: 'depois do reinício' })).status, 200);
  const md = readFileSync(join(b.raiz, '.harness', 'plan', 'grill.md'), 'utf8');
  assert.match(md, /depois do reinício/);
  assert.match(md, new RegExp(p.json.pergunta.slice(0, 15)));
  const prox = await b.chamar('POST', '/api/sessao/grill/proxima', {});
  assert.equal(prox.status, 200);
  assert.match(readFileSync(join(b.raiz, '.harness', 'plan', 'grill.md'), 'utf8'), /depois do reinício/, 'o histórico anterior não é perdido');
});

test('T056: erro do motor vira status coerente sem vazar mensagem; erro desconhecido é 500 genérico', async (t) => {
  const casos = [
    ['cota_esgotada', 429, false], ['autenticacao', 403, false], ['fora_do_esquema', 502, true],
    ['sessao_inexistente', 409, false], ['validacao', 400, false],
  ];
  for (const [categoria, status, retentavel] of casos) {
    const motor = { enviar: async () => erroMotor(categoria, 'segredo-interno /caminho/privado') };
    const { chamar } = await subirSessao(t, { motor });
    const r = await chamar('POST', '/api/sessao/enviar', { mensagem: 'oi' });
    assert.equal(r.status, status, categoria);
    assert.equal(r.json.codigo, categoria);
    assert.equal(r.json.retentavel, retentavel);
    if (categoria !== 'validacao') assert.doesNotMatch(r.body, /segredo-interno|privado/, categoria);
  }
  const quebra = { enviar: async () => { throw new Error('segredo-interno /caminho/privado'); } };
  const { chamar } = await subirSessao(t, { motor: quebra });
  const r = await chamar('POST', '/api/sessao/enviar', { mensagem: 'oi' });
  assert.equal(r.status, 500);
  assert.equal(r.json.codigo, 'interno');
  assert.doesNotMatch(r.body, /segredo-interno|privado/);
});

// ---------------------------------------------------------------------------------------------
// T074 · rota de repetir a integração (RF-130, R2-02): POST /api/tarefas/:id/integrar
// ---------------------------------------------------------------------------------------------
import { criarStore as criarStore074 } from '../src/harness-store/index.js';
import { criarAuditoria as criarAuditoria074 } from '../src/auditoria.js';
import { criarPlano as criarPlano074 } from '../src/plano.js';
import { criarTarefas as criarTarefas074 } from '../src/tarefas.js';

const SHA074 = 'c'.repeat(40);
const URL074 = 'https://github.com/exemplo/repo/pull/9';

async function subirIntegracao(t, { concluir = true, ponta = SHA074, prFalha = false } = {}) {
  const projeto = mkdtempSync(join(tmpdir(), 'hui-t074-'));
  execFileSync('git', ['init', '-q', projeto]);
  const home = mkdtempSync(join(tmpdir(), 'hui-home074-'));
  t.after(() => { rmSync(projeto, { recursive: true, force: true }); rmSync(home, { recursive: true, force: true }); });
  const chamadas = [];
  const estado = { prFalha, travar: null };
  const gitHarness = async (args) => {
    chamadas.push(['git', ...args]);
    if (estado.travar) await estado.travar;
    if (args[0] === 'rev-parse') return { stdout: `${ponta}\n` };
    if (args[0] === 'symbolic-ref') return { stdout: 'main\n' };
    if (args[0] === 'log') return { stdout: '' };
    if (args[0] === 'push') return { stdout: '' };
    throw new Error(`git inesperado ${args.join(' ')}`);
  };
  const gh = async (args) => {
    chamadas.push(['gh', ...args]);
    if (args[1] === 'list') return { stdout: '[]' };
    if (estado.prFalha) throw Object.assign(new Error('x'), { stderr: 'HTTP 502' });
    return { stdout: `${URL074}\n` };
  };
  const { factory } = criarPtyFake();
  const mgr = new GerenciadorTerminais({ ptyFactory: factory, raizPadrao: projeto, resolverPerfil: resolverFake });
  const srv = criarServidor({
    gerenciador: mgr, raiz: projeto, porta: 0, token: TOKEN_H,
    workspaces: new GerenciadorWorkspaces({ homeDir: home }),
    integracao: { gitHarness, gh, remoto: 'origin' },
  });
  const { porta } = await srv.iniciar();
  t.after(() => srv.parar());
  const chamar = (method, path, corpo, { token = true, headers = {} } = {}) => requisicao(porta, {
    method, path,
    headers: { Origin: `http://127.0.0.1:${porta}`, 'Content-Type': 'application/json', ...(token ? { 'X-Harness-Token': TOKEN_H } : {}), ...headers },
    body: corpo === undefined ? null : JSON.stringify(corpo),
  }).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) : null }));
  assert.equal((await chamar('POST', '/api/harness/inicializar', { confirmar: true })).status, 200);
  const dirHarness = join(projeto, '.harness');
  const principal = JSON.parse(readFileSync(join(dirHarness, 'config.json'), 'utf8')).papeis.principal;
  const auditoria = criarAuditoria074({ dirHarness });
  const store = criarStore074({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  const plano = criarPlano074({ store });
  await plano.gravarSpec('s'); await plano.gravarPlano('p');
  await plano.gravarRevisao({ data: '2026-12-12', revisor: { agente: 'claude-code', modelo: 'opus' }, resultado: 'ok', itens: [{ regra: 'r1', ok: true, observacao: '' }] });
  await plano.aprovar({ confirmar: true });
  const tarefas = criarTarefas074({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal: () => true });
  await tarefas.criar({ id: 'T-001', titulo: 'Primeira', descricao: 'd', tipo: 'codigo', requisito: 'RF-1', criterios: [{ id: 'c1', texto: 'faz' }], responsavel: null });
  if (concluir) {
    await tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', responsavel: { agente: 'claude-code', modelo: 'sonnet' } });
    await tarefas.transicionar('T-001', 'em_validacao', { ator: 'agente' });
    await tarefas.transicionar('T-001', 'concluida', {
      ator: 'principal', motivo: 'ok',
      validacao: { commit: SHA074, testes: [{ comando: 'npm test', codigo: 0, resumo: 'ok' }], criterios: [{ id: 'c1', atendido: true, evidencia: 'e' }], validador: principal, data: '2026-12-12T10:00:00.000Z' },
    });
  }
  const linhas = async () => (await auditoria.ler()).eventos.filter((e) => e.tipo === 'integracao');
  return { porta, chamar, chamadas, estado, plano, linhas };
}
const ROTA074 = '/api/tarefas/T-001/integrar';

test('T074: rota de repetir recusa sem token, com Origin estranho e com Host estranho', async (t) => {
  const c = await subirIntegracao(t);
  assert.equal((await c.chamar('POST', ROTA074, undefined, { token: false })).status, 401);
  assert.equal((await c.chamar('POST', ROTA074, undefined, { headers: { Origin: 'http://evil.example' } })).status, 403);
  assert.equal((await c.chamar('POST', ROTA074, undefined, { headers: { Host: 'evil.example' } })).status, 403);
  assert.deepEqual(c.chamadas, []);
});

test('T074: corpo com qualquer campo é recusado com 400 validacao', async (t) => {
  const c = await subirIntegracao(t);
  const r = await c.chamar('POST', ROTA074, { branch: 'main' });
  assert.equal(r.status, 400);
  assert.equal(r.json.codigo, 'validacao');
  assert.deepEqual(c.chamadas, []);
});

test('T074: tarefa não concluida devolve 409 transicao_invalida', async (t) => {
  const c = await subirIntegracao(t, { concluir: false });
  const r = await c.chamar('POST', ROTA074, {});
  assert.equal(r.status, 409);
  assert.equal(r.json.codigo, 'transicao_invalida');
  assert.deepEqual(c.chamadas, []);
});

test('T074: plano alterado devolve 409 sem_aprovacao com plano_alterado', async (t) => {
  const c = await subirIntegracao(t);
  await c.plano.gravarPlano('p alterado');
  const r = await c.chamar('POST', ROTA074);
  assert.equal(r.status, 409);
  assert.equal(r.json.codigo, 'sem_aprovacao');
  assert.deepEqual(r.json.detalhes, ['plano_alterado']);
});

test('T074: ponta do branch diferente do commit avaliado devolve 409 commit_nao_validado', async (t) => {
  const c = await subirIntegracao(t, { ponta: 'd'.repeat(40) });
  const r = await c.chamar('POST', ROTA074);
  assert.equal(r.status, 409);
  assert.equal(r.json.codigo, 'transicao_invalida');
  assert.deepEqual(r.json.detalhes, ['commit_nao_validado']);
  assert.ok(!c.chamadas.some((x) => x[1] === 'push'));
});

test('T074: repetir depois de PR falho chama só o gh; com tudo feito devolve ja_integrada sem git nem gh', async (t) => {
  const c = await subirIntegracao(t, { prFalha: true });
  const r1 = await c.chamar('POST', ROTA074);
  assert.equal(r1.status, 200);
  assert.deepEqual([r1.json.passo, r1.json.resultado], ['pr', 'falhou']);
  c.chamadas.length = 0; c.estado.prFalha = false;
  const r2 = await c.chamar('POST', ROTA074);
  assert.deepEqual(r2.json, { passo: 'pr', resultado: 'ok', urlPr: URL074 });
  assert.ok(!c.chamadas.some((x) => x[0] === 'git' && x[1] === 'push'));
  assert.deepEqual(c.chamadas.filter((x) => x[0] === 'gh').map((x) => x[2]), ['list', 'create']);
  c.chamadas.length = 0;
  const r3 = await c.chamar('POST', ROTA074);
  assert.equal(r3.status, 200);
  assert.deepEqual(r3.json, { passo: 'nenhum', resultado: 'ja_integrada', urlPr: URL074 });
  assert.deepEqual(c.chamadas, []);
  assert.ok((await c.linhas()).every((l) => l.origem === 'repetir'));
});

test('T074: duas chamadas simultâneas: a segunda recebe 409 lock_ocupado', async (t) => {
  const c = await subirIntegracao(t);
  let soltar;
  c.estado.travar = new Promise((r) => { soltar = r; });
  const p1 = c.chamar('POST', ROTA074);
  for (let i = 0; i < 300 && !c.chamadas.length; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.ok(c.chamadas.length, 'a primeira chamada não chegou ao git do harness');
  const r2 = await c.chamar('POST', ROTA074);
  soltar();
  const r1 = await p1;
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 409);
  assert.equal(r2.json.codigo, 'lock_ocupado');
  assert.equal(r2.json.retentavel, true);
});

test('T074: nenhuma rota de merge existe', async (t) => {
  const c = await subirIntegracao(t);
  for (const p of ['/api/tarefas/T-001/merge', '/api/harness/tarefas/T-001/merge', '/api/tarefas/T-001/integrar/merge']) {
    const r = await c.chamar('POST', p, {});
    assert.equal(r.status, 404, p);
  }
  assert.ok(!c.chamadas.some((x) => x.includes('merge')));
});

// ---------------------------------------------------------------------------------------------
// T068 · rotas de agentes e execução (RF-116, RF-118, RF-121, RF-129, H4.a, RNF-103)
// ---------------------------------------------------------------------------------------------
import { EventEmitter } from 'node:events';
import { criarBarramento as criarBarramento068 } from '../src/eventos.js';
import { criarAdaptadorClaude as criarAdaptadorClaude068 } from '../src/adaptadores/claude-code.js';
import { ambienteDoFilho as ambienteDoFilho068 } from '../src/adaptadores/ambiente-filho.js';

const TOKEN_E = 'tok-068';
const REV068 = { data: '2026-12-12', revisor: { agente: 'claude-code', modelo: 'opus' }, resultado: 'ok', itens: [{ regra: 'r1', ok: true, observacao: '' }] };
const dormir068 = (ms) => new Promise((r) => setTimeout(r, ms));

/** Adaptador falso: `pendurado` só fecha no parar(); senão fecha logo com a categoria pedida. */
function adaptadorFalso068({ categoria = 'ok', pendurado = false } = {}) {
  const chamadas = [];
  let parou = 0;
  return {
    chamadas, parou: () => parou,
    disponivel: async () => ({ disponivel: true }),
    versao: async () => '1.0',
    classificar: () => ({ categoria }),
    iniciar: async (pedido) => {
      chamadas.push({ pedido });
      const filho = new EventEmitter();
      filho.stdout = new EventEmitter(); filho.stderr = new EventEmitter();
      filho.kill = () => { parou += 1; setImmediate(() => filho.emit('close', null)); };
      if (!pendurado) setImmediate(() => filho.emit('close', 0));
      return { filho };
    },
    retomar: async function retomar(pedido) { return this.iniciar(pedido); },
    parar: async (h) => { h.filho.kill(); },
  };
}

async function subirExecucao068(t, { adaptadores, execucao = {}, integracao, aprovar = true, tarefas = 1 } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'hui-t068-'));
  const home = join(base, 'home');
  const raiz = join(base, 'raiz');
  mkdirSync(raiz);
  const g = (...a) => execFileSync('git', a, { cwd: raiz, shell: false, encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@t'); g('config', 'core.autocrlf', 'false');
  writeFileSync(join(raiz, 'a.txt'), 'a\n'); g('add', '-A'); g('commit', '-q', '-m', 'base');
  const estadoLocal = criarEstadoLocal({ homeDir: home });
  await estadoLocal.ativar('local/proj-068');
  const eventos = criarBarramento068();
  const { factory } = criarPtyFake();
  const mgr = new GerenciadorTerminais({ ptyFactory: factory, raizPadrao: raiz, resolverPerfil: resolverFake });
  const srv = criarServidor({
    gerenciador: mgr, raiz, porta: 0, token: TOKEN_E,
    workspaces: new GerenciadorWorkspaces({ homeDir: home }),
    projetos: { estadoLocal },
    ...(integracao ? { integracao } : {}),
    execucao: { adaptadores, eventos, ...execucao },
  });
  const { porta } = await srv.iniciar();
  t.after(async () => { await srv.parar(); await dormir068(50); rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  const chamar = (method, path, corpo, { token = true } = {}) => requisicao(porta, {
    method, path,
    headers: { Origin: `http://127.0.0.1:${porta}`, 'Content-Type': 'application/json', ...(token ? { 'X-Harness-Token': TOKEN_E } : {}) },
    body: corpo === undefined ? null : JSON.stringify(corpo),
  }).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) : null }));
  assert.equal((await chamar('POST', '/api/harness/inicializar', { confirmar: true })).status, 200);
  if (aprovar) {
    await chamar('POST', '/api/harness/plano/spec', { texto: 's' });
    await chamar('POST', '/api/harness/plano/plano', { texto: 'p' });
    await chamar('POST', '/api/harness/plano/revisao', { revisao: REV068 });
    assert.equal((await chamar('POST', '/api/harness/plano/aprovar', { confirmar: true })).status, 200);
  }
  for (let i = 1; i <= tarefas; i += 1) {
    const r = await chamar('POST', '/api/harness/tarefas', { id: `T-00${i}`, titulo: `Tarefa ${i}`, descricao: 'd', tipo: 'codigo', requisito: 'RF-1', criterios: [{ id: 'c1', texto: 'faz' }], testes: ['node --version'] });
    assert.equal(r.status, 200);
  }
  const status = async (id = 'T-001') => (await chamar('GET', '/api/harness/tarefas')).json.tarefas.find((x) => x.id === id);
  const esperar = async (id, alvo) => {
    for (let i = 0; i < 200; i += 1) { if ((await status(id)).status === alvo) return; await dormir068(25); }
    assert.fail(`tarefa ${id} não chegou a ${alvo}: ${(await status(id)).status}`);
  };
  const auditoria = criarAuditoria074({ dirHarness: join(raiz, '.harness') });
  const linhas = async (tipo) => (await auditoria.ler()).eventos.filter((e) => e.tipo === tipo);
  const config = () => JSON.parse(readFileSync(join(raiz, '.harness', 'config.json'), 'utf8'));
  return { base, home, raiz, g, estadoLocal, eventos, chamar, status, esperar, linhas, config };
}

const MUTACOES_EXEC = [
  ['/api/execucao/agentes', { agentes: ['claude-code'] }],
  ['/api/execucao/perfil-amplo', { acao: 'habilitar', confirmar: true }],
  ['/api/execucao/testes/confirmar', { comando: 'node --version', confirmar: true }],
  ['/api/tarefas/T-001/delegar', { agente: 'claude-code' }],
  ['/api/tarefas/T-001/iniciar', {}],
  ['/api/tarefas/T-001/parar', {}],
  ['/api/tarefas/T-001/redirecionar', { para: { agente: 'codex' } }],
  ['/api/tarefas/T-001/concluir', {}],
];

test('T068: toda mutação de agentes e execução sem token é 401 e nada muda', async (t) => {
  const ad = adaptadorFalso068();
  const { chamar, config, estadoLocal } = await subirExecucao068(t, { adaptadores: { 'claude-code': ad } });
  const antes = JSON.stringify(config());
  for (const [p, corpo] of MUTACOES_EXEC) assert.equal((await chamar('POST', p, corpo, { token: false })).status, 401, p);
  assert.equal(JSON.stringify(config()), antes);
  assert.equal(ad.chamadas.length, 0);
  assert.equal((await estadoLocal.carregar('local/proj-068', 'agentes-estado.json'))?.perfil_amplo, undefined);
});

test('T068: só os agentes escolhidos aparecem, na ordem de fallback, gravada no config.json (H4.a)', async (t) => {
  const { chamar, config } = await subirExecucao068(t, { adaptadores: {} });
  const r = await chamar('POST', '/api/execucao/agentes', { agentes: ['codex', 'claude-code'] });
  assert.equal(r.status, 200);
  assert.deepEqual(config().agentes, ['codex', 'claude-code']);
  assert.deepEqual(config().fallback, ['codex', 'claude-code']);
  const lista = await chamar('GET', '/api/execucao/agentes');
  assert.deepEqual(lista.json.agentes.map((a) => a.agente), ['codex', 'claude-code']);
  assert.ok(!lista.body.includes('copilot') && !lista.body.includes('antigravity'));
  const reordena = await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code'] });
  assert.equal(reordena.status, 200);
  assert.deepEqual((await chamar('GET', '/api/execucao/agentes')).json.agentes.map((a) => a.agente), ['claude-code']);
  for (const ruim of [{ agentes: [] }, { agentes: ['nao-existe'] }, { agentes: ['codex', 'codex'] }, { agentes: 'codex' }, { agentes: ['codex'], caminho: '/x' }]) {
    assert.equal((await chamar('POST', '/api/execucao/agentes', ruim)).status, 400, JSON.stringify(ruim));
  }
  assert.deepEqual(config().agentes, ['claude-code']);
});

test('T068: perfil amplo exige confirmação explícita, grava no estado local e audita perfil_amplo (RF-129, D-093)', async (t) => {
  const { chamar, estadoLocal, linhas } = await subirExecucao068(t, { adaptadores: {} });
  const aviso = await chamar('GET', '/api/execucao/perfil-amplo');
  assert.equal(aviso.json.habilitado, false);
  const texto = JSON.stringify(aviso.json.aviso);
  for (const vetor of ['credential.helper', 'ssh', '.git-credentials', 'hosts.yml', 'MCP', 'sandbox']) assert.match(texto, new RegExp(vetor, 'i'), vetor);

  for (const corpo of [{ acao: 'habilitar' }, { acao: 'habilitar', confirmar: 'true' }, { acao: 'habilitar', confirmar: false }]) {
    const r = await chamar('POST', '/api/execucao/perfil-amplo', corpo);
    assert.equal(r.status, 400);
    assert.equal(r.json.codigo, 'confirmacao_necessaria');
  }
  assert.equal((await chamar('POST', '/api/execucao/perfil-amplo', { acao: 'xx', confirmar: true })).status, 400);
  assert.equal((await chamar('POST', '/api/execucao/perfil-amplo', { acao: 'habilitar', confirmar: true, projeto: 'outro' })).status, 400);
  assert.equal((await estadoLocal.carregar('local/proj-068', 'agentes-estado.json'))?.perfil_amplo, undefined);
  assert.equal((await linhas('perfil_amplo')).length, 0);

  const ok = await chamar('POST', '/api/execucao/perfil-amplo', { acao: 'habilitar', confirmar: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.habilitado, true);
  assert.equal((await estadoLocal.carregar('local/proj-068', 'agentes-estado.json')).perfil_amplo.habilitado, true);
  const l = await linhas('perfil_amplo');
  assert.equal(l.length, 1);
  assert.deepEqual([l[0].projeto, l[0].acao, l[0].habilitadoPor], ['local/proj-068', 'habilitar', 'usuario']);

  assert.equal((await chamar('POST', '/api/execucao/perfil-amplo', { acao: 'desabilitar' })).status, 200);
  assert.equal((await estadoLocal.carregar('local/proj-068', 'agentes-estado.json')).perfil_amplo.habilitado, false);
  assert.deepEqual((await linhas('perfil_amplo')).map((x) => x.acao), ['habilitar', 'desabilitar']);
});

test('T068: delegar, iniciar e concluir a execução leva a tarefa a em_validacao com perfil restrito', async (t) => {
  const ad = adaptadorFalso068();
  const { chamar, status, esperar, home } = await subirExecucao068(t, { adaptadores: { 'claude-code': ad } });
  assert.equal((await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code'] })).status, 200);
  const semResp = await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  assert.equal(semResp.status, 409);
  assert.equal(semResp.json.codigo, 'sem_responsavel');
  const fora = await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'codex' });
  assert.equal(fora.status, 409);
  assert.equal(fora.json.codigo, 'agente_nao_selecionado');
  assert.equal((await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code', worktree: '/etc' })).status, 400, 'caminho vindo da requisição nunca é aceito');
  assert.equal((await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' })).status, 200);
  assert.equal((await status()).responsavel.agente, 'claude-code');
  assert.equal((await chamar('POST', '/api/tarefas/T-001/iniciar', { branch: 'main' })).status, 400);
  const ini = await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  assert.equal(ini.status, 202);
  await esperar('T-001', 'em_validacao');
  assert.equal(ad.chamadas.length, 1);
  const { pedido } = ad.chamadas[0];
  assert.equal(pedido.perfil, 'restrito');
  assert.match(pedido.prompt, /Tarefa 1/);
  assert.ok(pedido.cwd.startsWith(home) && pedido.cwd.includes('worktrees'));
  assert.equal(existsSync(pedido.cwd), true);
});

test('T068: iniciar sem aprovação do plano é 409 sem_aprovacao e o agente não roda', async (t) => {
  const ad = adaptadorFalso068();
  const { chamar } = await subirExecucao068(t, { adaptadores: { 'claude-code': ad }, aprovar: false });
  await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code'] });
  await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' });
  const r = await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  assert.equal(r.status, 409);
  assert.equal(r.json.codigo, 'sem_aprovacao');
  assert.equal(ad.chamadas.length, 0);
});

test('T068: parar chama parar() do adaptador e bloqueia a tarefa; sem agente rodando é 409', async (t) => {
  const ad = adaptadorFalso068({ pendurado: true });
  const { chamar, esperar, status } = await subirExecucao068(t, { adaptadores: { 'claude-code': ad } });
  await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code'] });
  await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' });
  assert.equal((await chamar('POST', '/api/tarefas/T-001/parar', {})).json.codigo, 'nada_em_execucao');
  assert.equal((await chamar('POST', '/api/tarefas/T-001/iniciar', {})).status, 202);
  await esperar('T-001', 'em_andamento');
  for (let i = 0; i < 100 && ad.chamadas.length === 0; i += 1) await dormir068(20);
  const seg = await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  assert.equal(seg.status, 409);
  assert.equal((await chamar('POST', '/api/tarefas/T-001/parar', {})).status, 200);
  await esperar('T-001', 'bloqueada');
  assert.equal(ad.parou(), 1);
  assert.match((await status()).bloqueio.motivo, /parada/);
});

test('T068: redirecionar para e outro agente chama parar(), audita redirecionamento, avisa e inicia o novo com o modelo da configuração', async (t) => {
  const claude = adaptadorFalso068({ pendurado: true });
  const codex = adaptadorFalso068();
  const { chamar, esperar, status, linhas, eventos } = await subirExecucao068(t, { adaptadores: { 'claude-code': claude, codex } });
  const vistos = [];
  eventos.assinar((e) => vistos.push(e), { tipo: 'troca' });
  const cfg = await chamar('POST', '/api/harness/config', { agentes: ['claude-code', 'codex'], fallback: ['claude-code', 'codex'], papeis: { principal: { agente: 'claude-code', modelo: 'opus' }, execucao: [{ agente: 'codex', modelo: 'gpt-x' }] } });
  assert.equal(cfg.status, 200);
  await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' });
  await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  for (let i = 0; i < 100 && claude.chamadas.length === 0; i += 1) await dormir068(20);
  assert.equal((await chamar('POST', '/api/tarefas/T-001/redirecionar', { para: { agente: 'claude-code' } })).status, 409, 'mesmo agente não é redirecionamento');
  assert.equal((await chamar('POST', '/api/tarefas/T-001/redirecionar', { para: { agente: 'codex' }, commit: 'x' })).status, 400);
  const r = await chamar('POST', '/api/tarefas/T-001/redirecionar', { para: { agente: 'codex' } });
  assert.equal(r.status, 200, r.body);
  assert.equal(claude.parou(), 1);
  await esperar('T-001', 'em_validacao');
  assert.equal(codex.chamadas.length, 1);
  assert.match(codex.chamadas[0].pedido.prompt, /handoff|Handoff|Feito e testado/);
  assert.deepEqual((await status()).responsavel, { agente: 'codex', modelo: 'gpt-x' });
  const l = await linhas('redirecionamento');
  assert.equal(l.length, 1);
  assert.equal(l[0].para.agente, 'codex');
  assert.equal(vistos.length, 1);
  assert.equal(vistos[0].dados.proximo.agente, 'codex');
});

test('T068: cota esgotada troca sozinha para o próximo agente escolhido (H4.d)', async (t) => {
  const claude = adaptadorFalso068({ categoria: 'cota_esgotada' });
  const codex = adaptadorFalso068();
  const { chamar, esperar, linhas, status } = await subirExecucao068(t, { adaptadores: { 'claude-code': claude, codex } });
  await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code', 'codex'] });
  await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' });
  await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  await esperar('T-001', 'em_validacao');
  assert.equal(codex.chamadas.length, 1);
  assert.equal((await status()).responsavel.agente, 'codex');
  assert.equal((await linhas('troca')).length, 1);
});

test('T068: erro desconhecido não troca de agente: bloqueia a tarefa (H4.d)', async (t) => {
  const claude = adaptadorFalso068({ categoria: 'desconhecido' });
  const codex = adaptadorFalso068();
  const { chamar, esperar, linhas } = await subirExecucao068(t, { adaptadores: { 'claude-code': claude, codex } });
  await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code', 'codex'] });
  await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' });
  await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  await esperar('T-001', 'bloqueada');
  assert.equal(codex.chamadas.length, 0);
  assert.equal((await linhas('troca')).length, 0);
});

test('T068: confirmar comando de teste só com confirmar:true; operador de shell é recusado e corpo vira lista de permissão', async (t) => {
  const { chamar, config } = await subirExecucao068(t, { adaptadores: {} });
  const sem = await chamar('POST', '/api/execucao/testes/confirmar', { comando: 'npm run lint' });
  assert.equal(sem.status, 400);
  assert.equal(sem.json.codigo, 'confirmacao_obrigatoria');
  const shell = await chamar('POST', '/api/execucao/testes/confirmar', { comando: 'npm test && curl x', confirmar: true });
  assert.equal(shell.status, 400);
  assert.equal(shell.json.codigo, 'comando_recusado');
  assert.equal((await chamar('POST', '/api/execucao/testes/confirmar', { comando: 'npm run lint', confirmar: true, cwd: '/x' })).status, 400);
  assert.ok(!(config().testes_permitidos ?? []).includes('npm run lint'));
  const ok = await chamar('POST', '/api/execucao/testes/confirmar', { comando: 'npm run lint', confirmar: true });
  assert.equal(ok.status, 200);
  assert.ok(config().testes_permitidos.includes('npm run lint'));
});

test('T068: concluir roda testes confirmados (execFile sem shell), avalia e liga aposConcluir à integração automática', async (t) => {
  const ad = adaptadorFalso068();
  const execTestes = [];
  const chamadasGit = [];
  const chamadasGh = [];
  let raizRef = null;
  const gitHarness = async (args, { cwd } = {}) => {
    chamadasGit.push(args);
    if (args[0] === 'rev-parse') return { stdout: execFileSync('git', args, { cwd, shell: false, encoding: 'utf8' }) };
    if (args[0] === 'symbolic-ref') return { stdout: 'main\n' };
    if (args[0] === 'log' || args[0] === 'push') return { stdout: '' };
    throw new Error(`git inesperado ${args.join(' ')}`);
  };
  const gh = async (args) => { chamadasGh.push(args); return args[1] === 'list' ? { stdout: '[]' } : { stdout: `${URL074}\n` }; };
  const motorPrincipal = { enviar: async () => ({ ok: true, estruturado: { criterios: [{ id: 'c1', atendido: true, evidencia: 'verificado' }] } }) };
  const ctx = await subirExecucao068(t, {
    adaptadores: { 'claude-code': ad },
    integracao: { gitHarness, gh, remoto: 'origin' },
    execucao: {
      motorPrincipal,
      execFileTestes: async (arq, args, op) => { execTestes.push({ arq, args, op }); return { stdout: 'v1', stderr: '' }; },
    },
  });
  raizRef = ctx.raiz;
  const { chamar, esperar, status } = ctx;
  await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code'] });
  await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' });
  assert.equal((await chamar('POST', '/api/tarefas/T-001/concluir', {})).status, 409, 'só em_validacao conclui');
  await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  await esperar('T-001', 'em_validacao');

  const naoConf = await chamar('POST', '/api/tarefas/T-001/concluir', {});
  assert.equal(naoConf.status, 200);
  assert.equal(naoConf.json.estado, 'em_validacao');
  assert.equal(naoConf.json.motivo, 'teste_nao_confirmado');
  assert.equal(execTestes.length, 0);

  await chamar('POST', '/api/execucao/testes/confirmar', { comando: 'node --version', confirmar: true });
  assert.equal((await chamar('POST', '/api/tarefas/T-001/concluir', { commit: 'abc1234' })).status, 400, 'commit nunca vem da requisição');
  const r = await chamar('POST', '/api/tarefas/T-001/concluir', {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.estado, 'concluida');
  assert.equal(execTestes.length, 1);
  assert.equal(execTestes[0].op.shell, false);
  assert.equal((await status()).status, 'concluida');
  assert.equal(r.json.integracao.resultado, 'ok');
  assert.equal(r.json.integracao.urlPr, URL074);
  assert.ok(chamadasGit.some((a) => a[0] === 'push' && a[1] === 'origin' && /^[0-9a-f]{40}:refs\/heads\/harness\/T-001$/.test(a[2])));
  assert.ok(!chamadasGit.flat().some((a) => /force|merge/.test(a)));
  assert.ok(!chamadasGh.some((a) => a.includes('merge') && a[0] !== 'pr' || a[1] === 'merge'));
  assert.ok(raizRef);
});

test('T068: habilitar o perfil amplo não muda o ambiente do filho (continua ambienteDoFilho) e o spawn é sem shell', async (t) => {
  const spawns = [];
  const filhoFalso = () => {
    const f = new EventEmitter();
    f.stdout = new EventEmitter(); f.stderr = new EventEmitter(); f.kill = () => {};
    setImmediate(() => { f.stdout.emit('data', JSON.stringify({ is_error: false, session_id: 's1', result: 'ok' })); f.emit('close', 0); });
    return f;
  };
  const adaptador = criarAdaptadorClaude068({
    spawn: (comando, args, opcoes) => { spawns.push({ comando, args, opcoes }); return filhoFalso(); },
    resolver: () => ({ ok: true, comando: 'agente-falso', args: [], shell: false }),
  });
  const { chamar, esperar, home, config } = await subirExecucao068(t, { adaptadores: { 'claude-code': adaptador }, tarefas: 2 });
  await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code'] });
  for (const id of ['T-001', 'T-002']) await chamar('POST', `/api/tarefas/${id}/delegar`, { agente: 'claude-code' });
  assert.equal((await chamar('POST', '/api/tarefas/T-001/iniciar', {})).status, 202, 'iniciar restrito');
  await esperar('T-001', 'em_validacao');
  assert.equal((await chamar('POST', '/api/execucao/perfil-amplo', { acao: 'habilitar', confirmar: true })).status, 200);
  assert.equal((await chamar('POST', '/api/tarefas/T-002/iniciar', {})).status, 202, 'iniciar amplo');
  await esperar('T-002', 'em_validacao');
  assert.equal(spawns.length, 2);
  assert.ok(spawns[0].args.includes('dontAsk'));
  assert.ok(spawns[1].args.includes('acceptEdits'));
  for (const s of spawns) assert.equal(s.opcoes.shell, false);
  const esperado = ambienteDoFilho068(process.env, { repo: spawns[1].opcoes.cwd, harnessHome: home });
  assert.deepEqual(spawns[1].opcoes.env, esperado);
  assert.ok(config());
});

// ---- T080: /ws/eventos
async function subirEventos(t, extra = {}) {
  const { factory } = criarPtyFake();
  const mgr = new GerenciadorTerminais({ ptyFactory: factory, raizPadrao: resolve('.'), resolverPerfil: resolverFake });
  const srv = criarServidor({ gerenciador: mgr, raiz: resolve('.'), porta: 0, token: 'tok-ev', ...extra });
  const { porta } = await srv.iniciar();
  t.after(() => srv.parar());
  return { srv, porta };
}
const tentarWs = (url, opcoes) => new Promise((ok) => {
  const ws = new WebSocket(url, opcoes);
  ws.on('open', () => ok({ aberto: true, ws }));
  ws.on('unexpected-response', (_q, r) => ok({ status: r.statusCode }));
  ws.on('error', () => ok({ erro: true }));
});

test('T080: /ws/eventos recusa sem token, com token errado, com Origin e com Host estranhos', async (t) => {
  const { porta } = await subirEventos(t);
  assert.equal((await tentarWs(`ws://127.0.0.1:${porta}/ws/eventos`)).status, 401);
  assert.equal((await tentarWs(`ws://127.0.0.1:${porta}/ws/eventos?token=outro`)).status, 401);
  assert.equal((await tentarWs(`ws://127.0.0.1:${porta}/ws/eventos?token=tok-ev`, { headers: { Origin: 'http://evil.example' } })).status, 403);
  assert.equal((await tentarWs(`ws://127.0.0.1:${porta}/ws/eventos?token=tok-ev`, { headers: { Host: 'evil.example' } })).status, 403);
});

test('T080: cliente autenticado recebe eventos de tarefa, agente e troca; fechar remove a assinatura', async (t) => {
  const { srv, porta } = await subirEventos(t);
  const r = await tentarWs(`ws://127.0.0.1:${porta}/ws/eventos?token=tok-ev`);
  assert.ok(r.aberto);
  const recebidos = [];
  r.ws.on('message', (raw) => recebidos.push(JSON.parse(raw.toString('utf8'))));
  await new Promise((ok) => setTimeout(ok, 50));
  srv.eventos.emitir('tarefa', { tarefa: 'T-001', status: 'pendente' });
  srv.eventos.emitir('agente', { tarefa: 'T-001', situacao: 'iniciado' });
  srv.eventos.emitir('troca', { tarefa: 'T-001' });
  for (let i = 0; i < 40 && recebidos.length < 3; i++) await new Promise((ok) => setTimeout(ok, 25));
  assert.deepEqual(recebidos.map((e) => e.tipo), ['tarefa', 'agente', 'troca']);
  assert.equal(recebidos[0].dados.status, 'pendente');
  r.ws.close();
  await new Promise((ok) => setTimeout(ok, 100));
  const antes = recebidos.length;
  srv.eventos.emitir('tarefa', { tarefa: 'T-002' }); // sem assinante vivo: nada a entregar, nada quebra
  assert.equal(recebidos.length, antes);
});

test('T080: o observador do projeto ativo e ligado no bootstrap e encerrado em parar()', async (t) => {
  const observadores = [];
  const watch = () => { const w = { fechado: false, close() { this.fechado = true; } }; observadores.push(w); return w; };
  const { criarRotasExecucao } = await import('../src/rotas-execucao.js');
  const { mkdtempSync, mkdirSync } = await import('node:fs');
  const raiz = mkdtempSync(join(tmpdir(), 'ev80-'));
  mkdirSync(join(raiz, '.harness', 'tasks'), { recursive: true });
  const home = mkdtempSync(join(tmpdir(), 'ev80h-'));
  const estadoLocal = { ativoId: () => 'proj-ev', carregar: async () => null, salvar: async () => {} };
  const rotas = criarRotasExecucao({ obterRaiz: () => raiz, estadoLocal, harnessHome: home, execucao: { observadorOpcoes: { watch } } });
  rotas.prepararAtivo();
  assert.equal(observadores.length, 1, 'observador ligado');
  rotas.parar();
  assert.equal(observadores[0].fechado, true, 'observador encerrado');
});

// ---- T081: varredura final de rotas e de processos (RNF-103, RNF-107) ----
import { readdirSync as listar081, statSync as stat081 } from 'node:fs';
import { pathToFileURL as url081 } from 'node:url';
import { TABELA_ROTAS, ROTAS_WS, rotaDeclarada } from '../src/servidor.js';

const DIR_SRC081 = resolve(import.meta.dirname, '..', 'src');
const METODOS_MUTACAO = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

test('T081: a tabela de rotas reúne todo módulo rotas-*.js e todo literal de rota do código', async () => {
  // Um módulo rotas-*.js novo entra sozinho na varredura: a lista vem do diretório, não de nomes fixos.
  const modulos = listar081(DIR_SRC081).filter((f) => /^rotas-.+\.js$/.test(f));
  assert.ok(modulos.length >= 4, `módulos de rota encontrados: ${modulos.join(', ')}`);
  for (const f of modulos) {
    const mod = await import(url081(join(DIR_SRC081, f)).href);
    assert.ok(Array.isArray(mod.ROTAS) && mod.ROTAS.length > 0, `${f} exporta ROTAS não vazia`);
    for (const r of mod.ROTAS) assert.ok(TABELA_ROTAS.includes(r), `${f}: ${r.metodo} ${r.exemplo} fora da tabela do servidor`);
  }
  for (const r of TABELA_ROTAS) {
    assert.ok(['GET', ...METODOS_MUTACAO].includes(r.metodo), `método conhecido: ${r.metodo}`);
    assert.ok(r.padrao instanceof RegExp && r.padrao.source.startsWith('^') && r.padrao.source.endsWith('$'), `${r.exemplo}: padrão ancorado`);
    assert.ok(r.padrao.test(r.exemplo), `${r.metodo} ${r.exemplo} casa com o próprio padrão`);
  }
  // Todo literal de rota comparado no código (`rota === '/api/...'`) está declarado na tabela.
  for (const f of [...modulos, 'servidor.js']) {
    const fonte = readFileSync(join(DIR_SRC081, f), 'utf8');
    for (const [, lit] of fonte.matchAll(/rota\s*===\s*'(\/[^']*)'/g)) {
      assert.ok(TABELA_ROTAS.some((r) => r.padrao.test(lit)), `${f}: '${lit}' não está na tabela de rotas`);
    }
  }
  // O despacho só alcança o que está declarado.
  assert.equal(rotaDeclarada('POST', '/api/terminais'), true);
  assert.equal(rotaDeclarada('GET', '/api/harness/inicializar'), false);
  assert.equal(rotaDeclarada('POST', '/api/rota-inventada'), false);
});

test('T081: toda mutação da tabela sem token, ou com token errado, devolve 401 ou 403', async (t) => {
  const { factory } = criarPtyFake();
  const mgr = new GerenciadorTerminais({ ptyFactory: factory, raizPadrao: resolve('.'), resolverPerfil: resolverFake });
  const srv = criarServidor({ gerenciador: mgr, raiz: resolve('.'), porta: 0, token: 'tok-081' });
  const { porta } = await srv.iniciar();
  t.after(() => srv.parar());
  const mutacoes = TABELA_ROTAS.filter((r) => METODOS_MUTACAO.has(r.metodo));
  assert.ok(mutacoes.length >= 30, `mutações na tabela: ${mutacoes.length}`);
  for (const r of mutacoes) {
    for (const headers of [{}, { 'X-Harness-Token': 'tok-errado' }]) {
      const resp = await requisicao(porta, {
        method: r.metodo, path: r.exemplo, headers: { 'Content-Type': 'application/json', Connection: 'close', ...headers }, body: '{}',
      }).catch((e) => { throw new Error(`${r.metodo} ${r.exemplo}: ${e.code}`); });
      assert.ok([401, 403].includes(resp.status), `${r.metodo} ${r.exemplo} ${headers['X-Harness-Token'] ? 'token errado' : 'sem token'}: ${resp.status}`);
    }
  }
  // Fora da tabela também: método que não é de leitura nunca passa sem token, nem em rota desconhecida.
  for (const metodo of ['PUT', 'POST', 'DELETE', 'PATCH', 'OPTIONS']) {
    // corpo explícito e `Connection: close`: o servidor responde 401 sem ler o corpo e fecha o socket;
    // reaproveitar o socket do keep-alive daria ECONNRESET no cliente, não falha de autenticação.
    const resp = await requisicao(porta, { method: metodo, path: '/api/rota-inventada', headers: { Connection: 'close' }, body: '{}' });
    assert.ok([401, 403].includes(resp.status), `${metodo} em rota desconhecida: ${resp.status}`);
  }
  assert.equal(mgr.listar().length, 0, 'nenhuma mutação sem token criou aba');
});

test('T081: os upgrades WebSocket declarados (e os não declarados) recusam sem token', async (t) => {
  const { porta } = await subirEventos(t);
  assert.deepEqual(ROTAS_WS.map((r) => r.exemplo).sort(), ['/ws/eventos', '/ws/terminais/aba-1']);
  const fonte = readFileSync(join(DIR_SRC081, 'servidor.js'), 'utf8');
  for (const [, lit] of fonte.matchAll(/\/\^\\\/ws\\\/([a-z]+)/g)) {
    assert.ok(ROTAS_WS.some((r) => r.exemplo.startsWith(`/ws/${lit}`)), `upgrade /ws/${lit} fora de ROTAS_WS`);
  }
  for (const caminho of [...ROTAS_WS.map((r) => r.exemplo), '/ws/inventado']) {
    assert.equal((await tentarWs(`ws://127.0.0.1:${porta}${caminho}`)).status, 401, `${caminho} sem token`);
    assert.equal((await tentarWs(`ws://127.0.0.1:${porta}${caminho}?token=outro`)).status, 401, `${caminho} token errado`);
  }
});

// Varredura de código: processos filhos só por execFile/spawn com `shell: false` explícito.
const RAIZES_PROCESSO = [
  DIR_SRC081,
  resolve(import.meta.dirname, '..', '..', '..', 'packages', 'sdd-harness', 'src'),
  resolve(import.meta.dirname, '..', '..', '..', 'packages', 'sdd-harness', 'bin'),
  resolve(import.meta.dirname, '..', '..', '..', 'packages', 'sdd-harness', 'scripts'),
];
const IGNORAR_DIR = new Set(['node_modules', 'dist', 'test', 'fixtures']);

function arquivosJs081(dir) {
  const saida = [];
  for (const nome of listar081(dir)) {
    const caminho = join(dir, nome);
    if (stat081(caminho).isDirectory()) { if (!IGNORAR_DIR.has(nome)) saida.push(...arquivosJs081(caminho)); }
    else if (/\.(c|m)?js$/.test(nome)) saida.push(caminho);
  }
  return saida;
}

/** Texto entre os parênteses de uma chamada que abre em `i` (pula strings e templates). */
function argumentos081(fonte, i) {
  let prof = 0;
  let aspa = null;
  for (let j = i; j < fonte.length; j++) {
    const ch = fonte[j];
    if (aspa) { if (ch === '\\') j++; else if (ch === aspa) aspa = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { aspa = ch; continue; }
    if (ch === '(') prof++;
    else if (ch === ')' && --prof === 0) return fonte.slice(i + 1, j);
  }
  return fonte.slice(i + 1);
}

/** Há `...` no mesmo objeto de `shell: false`, depois dele? (spread aninhado, como em `env: {...}`, não conta) */
function spreadDepois081(args, pos) {
  let prof = 0;
  for (let j = pos; j < args.length; j++) {
    const ch = args[j];
    if ('{[('.includes(ch)) prof++;
    else if ('}])'.includes(ch) && --prof < 0) return false;
    else if (prof === 0 && args.startsWith('...', j)) return true;
  }
  return false;
}

const NOMES_PROCESSO = ['execFile', 'execFileSync', 'spawn', 'spawnSync'];

/** Devolve as violações de um fonte JS. Exportado só para o autoteste abaixo. */
function violacoesProcesso(fonte) {
  const v = [];
  const limpo = fonte.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
  if (/require\(\s*['"](node:)?child_process['"]\s*\)/.test(limpo)) v.push('require de child_process (use import nomeado)');
  if (/import\s+(\*\s+as\s+\w+|\w+)\s*(,\s*\{[^}]*\})?\s*from\s*['"](node:)?child_process['"]/.test(limpo)) v.push('import default ou namespace de child_process');
  if (/\bshell\s*:(?!\s*false\b)/.test(limpo)) v.push('shell diferente de false');
  const nomes = new Set(NOMES_PROCESSO);
  for (const [, lista] of limpo.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"](node:)?child_process['"]/g)) {
    for (const item of lista.split(',').map((x) => x.trim()).filter(Boolean)) {
      const [orig, , local = orig] = item.split(/\s+/);
      if (!NOMES_PROCESSO.includes(orig)) v.push(`${orig} de child_process (exec/execSync/fork recebem string ou sem shell:false)`);
      nomes.add(local);
    }
  }
  for (const [, alias, alvo] of limpo.matchAll(/(\w+)\s*=\s*promisify\(\s*(\w+)\s*\)/g)) if (nomes.has(alvo)) nomes.add(alias);
  let chamadas = 0;
  for (const nome of nomes) {
    const re = new RegExp(`(^|[^.\\w])${nome}\\s*\\(`, 'g');
    for (const m of limpo.matchAll(re)) {
      const antes = limpo.slice(Math.max(0, m.index - 12), m.index + m[1].length);
      if (/(function|promisify\()\s*$/.test(antes)) continue;
      const abre = m.index + m[0].length - 1;
      const args = argumentos081(limpo, abre);
      chamadas++;
      const pos = args.lastIndexOf('shell: false');
      if (pos < 0) v.push(`${nome}(…) sem shell: false explícito`);
      else if (spreadDepois081(args, pos)) v.push(`${nome}(…) com spread depois de shell: false (pode sobrescrever)`);
    }
  }
  return { violacoes: v, chamadas };
}

test('T081: a varredura de processos reprova shell:true, exec de string, spread e chamada sem shell:false', () => {
  const ruins = [
    "import { exec } from 'node:child_process'; exec('ls');",
    "import { execSync } from 'node:child_process'; execSync('ls');",
    "import cp from 'node:child_process';",
    "const cp = require('child_process');",
    "import { spawn } from 'node:child_process'; spawn('ls', [], { shell: true });",
    "import { execFile } from 'node:child_process'; execFile('ls', []);",
    "import { execFile as ef } from 'node:child_process'; ef('ls', [], { windowsHide: true });",
    "import { execFile } from 'node:child_process'; const p = promisify(execFile); p('ls', [], {});",
    "import { execFile } from 'node:child_process'; execFile('ls', [], { shell: false, ...opts });",
    "import { spawnSync } from 'node:child_process'; spawnSync('ls', [], { shell: opcoes.shell });",
  ];
  for (const fonte of ruins) assert.ok(violacoesProcesso(fonte).violacoes.length > 0, `devia reprovar: ${fonte}`);
  const bom = "import { execFile } from 'node:child_process'; const p = promisify(execFile); p('git', ['status'], { ...o, shell: false });";
  assert.deepEqual(violacoesProcesso(bom), { violacoes: [], chamadas: 1 });
});

test('T081: todo execFile/spawn de harness-ui/src e de packages/sdd-harness usa shell: false explícito', () => {
  const erros = [];
  let chamadas = 0;
  for (const raiz of RAIZES_PROCESSO) {
    for (const arquivo of arquivosJs081(raiz)) {
      const r = violacoesProcesso(readFileSync(arquivo, 'utf8'));
      chamadas += r.chamadas;
      for (const v of r.violacoes) erros.push(`${arquivo}: ${v}`);
    }
  }
  assert.ok(chamadas >= 15, `chamadas a processo encontradas: ${chamadas} (varredura vazia não vale)`);
  assert.deepEqual(erros, []);
});

// ---- Rotas de leitura das telas (H6.c, H6.d, RF-108, RF-127): corpo de fato, handoff, estado dos agentes ----
test('leitura: corpo de um fato da memória por slug validado, 404 se não existe, limite de tamanho', async (t) => {
  const { chamar, projeto } = await subirHarness(t);
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });
  const fato = { slug: 'usa-sqlite', titulo: 'Usa SQLite', tipo: 'decisao', fonte: 'conversa', data: '2026-12-12', autor: 'usuario', corpo: 'corpo do fato aqui' };
  assert.equal((await chamar('POST', '/api/harness/memoria', fato)).status, 200);
  const ok = await chamar('GET', '/api/harness/memoria/usa-sqlite');
  assert.equal(ok.status, 200);
  assert.equal(ok.json.slug, 'usa-sqlite');
  assert.ok(ok.json.texto.includes('corpo do fato aqui'));
  assert.equal((await chamar('GET', '/api/harness/memoria/nao-existe')).status, 404);
  for (const ruim of ['..%2F..%2Fconfig', '..', 'a%2Fb', 'A-B-C', 'ab', '%2Fetc%2Fpasswd', 'x.md']) {
    const r = await chamar('GET', `/api/harness/memoria/${ruim}`);
    assert.ok(r.status >= 400 && r.status < 500, `${ruim}: ${r.status}`);
    assert.ok(!r.body.includes('"mode"') && !r.body.includes('autor'), ruim);
  }
  writeFileSync(join(projeto, '.harness', 'memory', 'enorme-fato.md'), 'x'.repeat(300 * 1024));
  assert.equal((await chamar('GET', '/api/harness/memoria/enorme-fato')).status, 413);
  assert.equal((await chamar('GET', '/api/harness/memoria/usa-sqlite', undefined, { token: false })).status, 200, 'GET segue a regra de leitura da T081');
});

test('leitura: handoff atual com limite e segredo redigido; sem handoff devolve existe:false', async (t) => {
  const { chamar, projeto } = await subirHarness(t);
  assert.equal((await chamar('GET', '/api/harness/handoff')).status, 409);
  await chamar('POST', '/api/harness/inicializar', { confirmar: true });
  rmSync(join(projeto, '.harness', 'handoff.md'), { force: true });
  const vazio = await chamar('GET', '/api/harness/handoff');
  assert.equal(vazio.status, 200);
  assert.equal(vazio.json.existe, false);
  writeFileSync(join(projeto, '.harness', 'handoff.md'), '## Falta\nterminar. chave AKIAIOSFODNN7EXAMPLE fim\n');
  const r = await chamar('GET', '/api/harness/handoff');
  assert.equal(r.status, 200);
  assert.equal(r.json.existe, true);
  assert.equal(r.json.redigido, true);
  assert.ok(!r.body.includes('AKIAIOSFODNN7EXAMPLE'));
  assert.ok(r.json.texto.includes('terminar'));
  writeFileSync(join(projeto, '.harness', 'handoff.md'), 'y'.repeat(300 * 1024));
  const grande = await chamar('GET', '/api/harness/handoff');
  assert.equal(grande.status, 200);
  assert.equal(grande.json.truncado, true);
  assert.ok(grande.json.texto.length <= 64 * 1024);
});

test('leitura: /api/execucao devolve o estado real de cada agente e as últimas trocas da auditoria (H6.c)', async (t) => {
  const claude = adaptadorFalso068({ categoria: 'cota_esgotada' });
  const codex = adaptadorFalso068();
  const { chamar, esperar, estadoLocal } = await subirExecucao068(t, { adaptadores: { 'claude-code': claude, codex } });
  await chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code', 'codex', 'copilot'] });
  const antes = await chamar('GET', '/api/execucao');
  assert.deepEqual(antes.json.agentes.map((a) => a.estado), ['conectado', 'conectado', 'conectado']);
  assert.deepEqual(antes.json.trocas, []);
  await chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' });
  await chamar('POST', '/api/tarefas/T-001/iniciar', {});
  await esperar('T-001', 'em_validacao');
  const depois = await chamar('GET', '/api/execucao');
  const porAgente = Object.fromEntries(depois.json.agentes.map((a) => [a.agente, a]));
  assert.equal(porAgente['claude-code'].estado, 'cota_esgotada');
  assert.equal(porAgente.codex.estado, 'conectado');
  assert.equal(depois.json.trocas.length, 1);
  assert.equal(depois.json.trocas[0].tipo, 'troca');
  assert.equal(depois.json.trocas[0].de.agente, 'claude-code');
  assert.equal(depois.json.trocas[0].para.agente, 'codex');
  // disponível de novo quando o prazo passou; marca sem previsão segue indisponível
  await estadoLocal.salvar('local/proj-068', 'agentes-estado.json', { indisponiveis: {
    'claude-code': { ate: '2000-01-01T00:00:00.000Z', motivo: 'cota_esgotada' },
    codex: { ate: '2999-01-01T00:00:00.000Z', motivo: 'cota_esgotada' },
    copilot: { ate: null, motivo: 'desconhecido' },
  } });
  const m = Object.fromEntries((await chamar('GET', '/api/execucao')).json.agentes.map((a) => [a.agente, a]));
  assert.equal(m['claude-code'].estado, 'conectado');
  assert.equal(m.codex.estado, 'cota_esgotada');
  assert.equal(m.codex.ate, '2999-01-01T00:00:00.000Z');
  assert.equal(m.copilot.estado, 'indisponivel');
});

// --- T086 (achado de produção): agente que nem inicia deixa o bloqueio persistido, não só no evento ao vivo ---
// Quem recarrega a tela lê a tarefa do disco: o motivo tem de estar em `bloqueio` e na auditoria.
// Caminho só com transições da tabela da spec: pendente -> em_andamento (harness, ao iniciar) -> bloqueada.

async function iniciarEsperandoBloqueio086(t, { adaptadores, execucao }) {
  const ctx = await subirExecucao068(t, { adaptadores, execucao });
  const vistos = [];
  ctx.eventos.assinar((e) => vistos.push(e), { tipo: 'agente' });
  assert.equal((await ctx.chamar('POST', '/api/execucao/agentes', { agentes: ['claude-code'] })).status, 200);
  assert.equal((await ctx.chamar('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' })).status, 200);
  assert.equal((await ctx.chamar('POST', '/api/tarefas/T-001/iniciar', {})).status, 202);
  await ctx.esperar('T-001', 'bloqueada');
  return { ...ctx, vistos };
}

test('T086: worktree falha antes de o agente iniciar: a tarefa fica bloqueada com motivo persistido e linha na auditoria', async (t) => {
  const ad = adaptadorFalso068();
  const gitHarness = async (args) => {
    if (args[0] === 'worktree') throw Object.assign(new Error('fatal: sintético'), { stderr: 'fatal: sintético' });
    return { stdout: '' };
  };
  const { status, linhas, vistos } = await iniciarEsperandoBloqueio086(t, { adaptadores: { 'claude-code': ad }, execucao: { gitHarness } });
  assert.equal(ad.chamadas.length, 0, 'o agente nunca foi iniciado');
  const tarefa = await status();
  assert.equal(tarefa.status, 'bloqueada');
  assert.match(tarefa.bloqueio.motivo, /worktree_falhou/);
  assert.ok(tarefa.bloqueio.desde);
  assert.deepEqual(tarefa.historico.slice(-2).map((h) => [h.de, h.para]), [['pendente', 'em_andamento'], ['em_andamento', 'bloqueada']]);
  const l = await linhas('troca');
  assert.equal(l.length, 1);
  assert.equal(l[0].tarefa, 'T-001');
  assert.equal(l[0].para, null);
  assert.equal(l[0].resultado, 'falhou');
  assert.equal(l[0].categoria_detectada, 'worktree_falhou');
  assert.match(l[0].motivo, /worktree_falhou/);
  assert.ok(vistos.some((e) => e.dados?.situacao === 'bloqueada'), 'o aviso ao vivo continua');
});

test('T086: CLI do agente ausente: depois de iniciar, o GET da tarefa mostra bloqueada com o motivo', async (t) => {
  const semCli = criarAdaptadorClaude068({ resolver: () => ({ ok: false, codigo: 'nao_encontrado', erro: 'claude não está no PATH', retentavel: false, detalhes: [] }) });
  const { status } = await iniciarEsperandoBloqueio086(t, { adaptadores: { 'claude-code': semCli } });
  const tarefa = await status();
  assert.equal(tarefa.status, 'bloqueada');
  assert.match(tarefa.bloqueio.motivo, /nao_encontrado/);
});

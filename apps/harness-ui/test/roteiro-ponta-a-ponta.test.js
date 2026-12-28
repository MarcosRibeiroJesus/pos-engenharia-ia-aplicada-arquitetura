// T086: roteiro ponta a ponta local (RNF-105, RF-127, Art. III). Percorre, só pelas rotas HTTP do servidor,
// projeto novo -> chat -> grill -> geração -> revisão -> aprovação -> quebra -> execução -> troca por cota ->
// validação -> concluída, com o push e o PR automáticos. Tudo offline: o motor do chat e o de avaliação são o
// gravado (fixtures de test/fixtures/motor-chat), os adaptadores são os de verdade com o `spawn` trocado por
// um que devolve a fixture de test/fixtures/cli (cota esgotada sintética no Claude Code, ok no Codex), o remoto
// é um repositório bare local e o `gh` é uma função falsa. Nenhum CLI de agente precisa estar instalado.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { GerenciadorTerminais } from '../src/gerenciador.js';
import { GerenciadorWorkspaces } from '../src/workspaces.js';
import { criarServidor } from '../src/servidor.js';
import { criarMotorGravado } from '../src/motor-chat/motor-gravado.js';
import { criarAdaptadorClaude } from '../src/adaptadores/claude-code.js';
import { criarAdaptadorCodex } from '../src/adaptadores/codex.js';
import { criarAuditoria } from '../src/auditoria.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const TOKEN = 'tok-086-roteiro';
const URL_PR = 'https://github.com/exemplo/roteiro/pull/1';
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

const fixtureCli = (nome) => JSON.parse(readFileSync(join(AQUI, 'fixtures', 'cli', `${nome}.json`), 'utf8'));
const gitEm = (cwd, ...args) => execFileSync('git', args, { cwd, shell: false, encoding: 'utf8', windowsHide: true });

/** `spawn` gravado: devolve stdout, stderr e código da fixture; opcionalmente o "agente" faz um commit no worktree. */
function spawnGravado(nomeFixture, { commitar = false, chamadas }) {
  const fx = fixtureCli(nomeFixture);
  return (comando, argv, opcoes) => {
    chamadas.push({ fixture: nomeFixture, cwd: opcoes.cwd, shell: opcoes.shell });
    if (commitar) {
      writeFileSync(join(opcoes.cwd, 'feito.txt'), 'trabalho do agente gravado\n');
      gitEm(opcoes.cwd, 'add', 'feito.txt');
      gitEm(opcoes.cwd, '-c', 'user.name=agente', '-c', 'user.email=agente@exemplo.test', 'commit', '-q', '-m', 'feat: trabalho do agente');
    }
    const filho = new EventEmitter();
    filho.stdout = new EventEmitter();
    filho.stderr = new EventEmitter();
    filho.kill = () => {};
    setImmediate(() => {
      if (fx.stdout) filho.stdout.emit('data', fx.stdout);
      if (fx.stderr) filho.stderr.emit('data', fx.stderr);
      filho.emit('close', fx.codigo);
    });
    return filho;
  };
}

function requisicao(porta, { method = 'GET', path = '/', headers = {}, body = null } = {}) {
  return new Promise((ok, erro) => {
    const req = http.request({ host: '127.0.0.1', port: porta, method, path, headers }, (res) => {
      const pedacos = [];
      res.on('data', (c) => pedacos.push(c));
      res.on('end', () => ok({ status: res.statusCode, body: Buffer.concat(pedacos).toString('utf8') }));
    });
    req.on('error', erro);
    if (body) req.write(body);
    req.end();
  });
}

test('T086: roteiro ponta a ponta com motor e adaptadores gravados, offline', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'hui-t086-'));
  const home = join(base, 'home');
  const placeholder = join(base, 'placeholder');
  const remotoBare = join(base, 'remoto.git');
  mkdirSync(placeholder, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', remotoBare], { shell: false, windowsHide: true });

  const chamadasClaude = [];
  const chamadasCodex = [];
  const chamadasGh = [];
  const resolver = () => ({ ok: true, comando: 'agente-gravado', args: [], shell: false });
  const adaptadores = {
    'claude-code': criarAdaptadorClaude({ spawn: spawnGravado('claude/cota_esgotada', { chamadas: chamadasClaude }), resolver }),
    codex: criarAdaptadorCodex({ spawn: spawnGravado('codex/ok', { commitar: true, chamadas: chamadasCodex }), resolver }),
  };
  const execTestes = [];
  const gh = async (args) => {
    chamadasGh.push(args);
    return args[1] === 'list' ? { stdout: '[]' } : { stdout: `${URL_PR}\n` };
  };

  const mgr = new GerenciadorTerminais({
    ptyFactory: () => { throw new Error('o roteiro não abre terminal'); },
    raizPadrao: placeholder,
  });
  const srv = criarServidor({
    gerenciador: mgr, raiz: placeholder, porta: 0, token: TOKEN,
    workspaces: new GerenciadorWorkspaces({ homeDir: home }),
    sessao: { motor: criarMotorGravado({ roteiro: ['ok', 'grill_pergunta1', 'grill_pergunta2', 'gerar_spec', 'gerar_plano', 'revisao_ok', 'quebra_node'] }) },
    integracao: { gh, remoto: 'origin' },
    execucao: {
      adaptadores,
      motorPrincipal: criarMotorGravado({ roteiro: ['avaliacao_ok'] }),
      execFileTestes: async (arq, args, op) => { execTestes.push({ arq, args, shell: op.shell }); return { stdout: 'ok', stderr: '' }; },
    },
  });
  const { porta } = await srv.iniciar();
  t.after(async () => {
    await srv.parar();
    await dormir(100);
    rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  });

  const chamar = (method, path, corpo) => requisicao(porta, {
    method, path,
    headers: { Origin: `http://127.0.0.1:${porta}`, 'Content-Type': 'application/json', ...(method === 'GET' ? {} : { 'X-Harness-Token': TOKEN }) },
    body: corpo === undefined ? null : JSON.stringify(corpo),
  }).then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) : null }));
  const ok = async (method, path, corpo, status = 200) => {
    const r = await chamar(method, path, corpo);
    assert.equal(r.status, status, `${method} ${path} -> ${r.status} ${r.body}`);
    return r.json;
  };
  const tarefa = async (id) => (await ok('GET', '/api/harness/tarefas')).tarefas.find((x) => x.id === id);
  const esperarStatus = async (id, alvo) => {
    for (let i = 0; i < 400; i += 1) { if ((await tarefa(id)).status === alvo) return; await dormir(25); }
    assert.fail(`tarefa ${id} não chegou a ${alvo}: ${(await tarefa(id)).status}`);
  };

  // 1) projeto novo (estado vazio antes, com `.harness/` depois)
  assert.deepEqual((await ok('GET', '/api/projetos')).projetos, []);
  assert.equal((await chamar('GET', '/api/sessao')).json.codigo, 'sem_projeto_ativo');
  const novo = await ok('POST', '/api/projetos/novo', { nome: 'roteiro-086' }, 201);
  assert.equal(novo.projeto.temHarness, true);
  const projeto = novo.projeto.caminho;
  assert.equal((await ok('GET', '/api/projetos')).ativoId, novo.ativoId);
  gitEm(projeto, 'remote', 'add', 'origin', remotoBare);
  gitEm(projeto, 'config', 'core.autocrlf', 'false');
  writeFileSync(join(projeto, 'LEIA.txt'), 'base\n');
  gitEm(projeto, 'add', '-A');
  gitEm(projeto, '-c', 'user.name=dono', '-c', 'user.email=dono@exemplo.test', 'commit', '-q', '-m', 'base');
  const ramaBase = gitEm(projeto, 'symbolic-ref', '--short', 'HEAD').trim();

  // 2) chat, grill (uma pergunta por vez), geração, revisão independente e aprovação só com confirmação
  assert.equal((await ok('POST', '/api/sessao/enviar', { mensagem: 'quero acompanhar tarefas' })).ok, true);
  const p1 = await ok('POST', '/api/sessao/grill/proxima', {});
  assert.match(p1.pergunta, /\?$/);
  await ok('POST', '/api/sessao/grill/responder', { texto: 'Equipe interna' });
  await ok('POST', '/api/sessao/grill/proxima', {});
  await ok('POST', '/api/sessao/grill/responder', { texto: 'Menos retrabalho' });
  await ok('POST', '/api/sessao/gerar', {});
  assert.equal((await ok('POST', '/api/sessao/revisar', {})).resultado, 'com_achados');
  assert.equal((await chamar('POST', '/api/sessao/aprovar', {})).status, 400);
  assert.equal((await ok('GET', '/api/harness')).aprovacao.estado, 'ausente');
  assert.equal((await ok('POST', '/api/sessao/aprovar', { confirmar: true })).aprovacao.estado, 'valida');

  // 3) quebra em tarefas
  assert.deepEqual((await ok('POST', '/api/sessao/quebrar', {})).criadas, ['T-001', 'T-002']);

  // 4) agentes escolhidos (ordem de fallback), delegação, teste confirmado e execução com troca por cota
  await ok('POST', '/api/execucao/agentes', { agentes: ['claude-code', 'codex'] });
  await ok('POST', '/api/execucao/testes/confirmar', { comando: 'node --version', confirmar: true });
  await ok('POST', '/api/tarefas/T-001/delegar', { agente: 'claude-code' });
  const eventosWs = [];
  const ws = await new Promise((resolver, rejeitar) => {
    const s = new WebSocket(`ws://127.0.0.1:${porta}/ws/eventos?token=${TOKEN}`, { headers: { Origin: `http://127.0.0.1:${porta}` } });
    s.on('open', () => resolver(s));
    s.on('error', rejeitar);
  });
  ws.on('message', (raw) => eventosWs.push(JSON.parse(raw.toString('utf8'))));
  await dormir(50);
  await ok('POST', '/api/tarefas/T-001/iniciar', {}, 202);
  await esperarStatus('T-001', 'em_validacao');
  for (let i = 0; i < 60 && !eventosWs.some((e) => e.tipo === 'troca'); i += 1) await dormir(25);
  ws.close();

  assert.equal(chamadasClaude.length, 1, 'o Claude Code roda uma vez e esgota a cota');
  assert.equal(chamadasCodex.length, 1, 'o Codex assume depois da troca');
  assert.ok([...chamadasClaude, ...chamadasCodex].every((c) => c.shell === false));
  assert.equal((await tarefa('T-001')).responsavel.agente, 'codex');
  const troca = eventosWs.find((e) => e.tipo === 'troca');
  assert.ok(troca, 'o evento de troca chega pelo /ws/eventos');
  assert.equal(troca.dados.proximo.agente, 'codex');
  const exec = await ok('GET', '/api/execucao');
  assert.equal(exec.agentes.find((a) => a.agente === 'claude-code').estado, 'cota_esgotada');
  assert.equal(exec.trocas.length, 1);
  assert.deepEqual([exec.trocas[0].de.agente, exec.trocas[0].para.agente, exec.trocas[0].motivo], ['claude-code', 'codex', 'cota_esgotada']);
  assert.equal((await ok('GET', '/api/harness/handoff')).existe, true);

  // 5) validação: testes confirmados + avaliação dos critérios, e o passo pós-conclusão (push e PR)
  const conc = await ok('POST', '/api/tarefas/T-001/concluir', {});
  assert.equal(conc.estado, 'concluida');
  assert.equal(execTestes.length, 1);
  assert.equal(execTestes[0].shell, false);
  assert.equal(conc.integracao.resultado, 'ok');
  assert.equal(conc.integracao.urlPr, URL_PR);

  // 6) estado final de `.harness/`, remoto e auditoria
  const final = await tarefa('T-001');
  assert.equal(final.status, 'concluida');
  assert.equal(final.integracao.push, 'ok');
  assert.equal(final.integracao.pr, 'ok');
  assert.equal(final.integracao.urlPr, URL_PR);
  assert.equal(final.validacao.testes[0].comando, 'node --version');
  assert.equal((await tarefa('T-002')).status, 'pendente');
  assert.ok(existsSync(join(projeto, '.harness', 'tasks', 'T-001.json')));
  const noRemoto = gitEm(remotoBare, 'for-each-ref', '--format=%(refname)', 'refs/heads').trim().split(/\r?\n/);
  assert.deepEqual(noRemoto, ['refs/heads/harness/T-001'], 'só o branch da tarefa foi publicado');
  assert.equal(gitEm(remotoBare, 'rev-parse', 'refs/heads/harness/T-001').trim(), gitEm(projeto, 'rev-parse', 'refs/heads/harness/T-001').trim(), 'o remoto tem exatamente a ponta avaliada');
  assert.ok(gitEm(projeto, 'rev-parse', 'refs/heads/harness/T-001').trim().startsWith(final.validacao.commit));
  const prCreate = chamadasGh.find((a) => a[0] === 'pr' && a[1] === 'create');
  assert.ok(prCreate, 'o gh falso recebeu o pr create');
  assert.equal(prCreate[prCreate.indexOf('--base') + 1], ramaBase);
  assert.ok(!chamadasGh.some((a) => a.includes('merge')), 'nenhum merge');

  const linhas = (await criarAuditoria({ dirHarness: join(projeto, '.harness'), dono: 'teste' }).ler()).eventos;
  const tipos = linhas.map((e) => e.tipo);
  assert.deepEqual([...new Set(tipos)].sort(), ['integracao', 'troca'], 'a auditoria do fluxo tem a troca por cota e os dois passos da integração');
  const trocaAud = linhas.find((e) => e.tipo === 'troca');
  assert.deepEqual([trocaAud.tarefa, trocaAud.de.agente, trocaAud.para.agente, trocaAud.motivo], ['T-001', 'claude-code', 'codex', 'cota_esgotada']);
  assert.deepEqual(linhas.filter((e) => e.tipo === 'integracao').map((e) => [e.passo, e.resultado]), [['push', 'ok'], ['pr', 'ok']]);
  const lixo = JSON.stringify(linhas);
  assert.doesNotMatch(lixo, /ghp_|AKIA|BEGIN [A-Z ]*PRIVATE KEY/);
});

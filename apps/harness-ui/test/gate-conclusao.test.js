// Gate de conclusão (ADR-0005, RF-124). Bloco T070: comandos de teste confirmados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarStore } from '../src/harness-store/index.js';
import { criarAuditoria } from '../src/auditoria.js';
import {
  tokenizarComando, criarTestesConfirmados, ambienteDoTeste, ErroComando,
} from '../src/testes-confirmados.js';

function configValida(extra = {}) {
  return {
    versao: 1,
    agentes: ['claude-code', 'codex'],
    fallback: ['codex', 'claude-code'],
    papeis: { principal: { agente: 'claude-code', modelo: 'opus' }, execucao: [{ agente: 'codex', modelo: 'gpt-5' }] },
    testes_padrao: ['npm test'],
    segredos: [{ nome: 'MEU_SEGREDO', onde: 'env:MEU_SEGREDO' }],
    ...extra,
  };
}

/** Resolve qualquer executável para ele mesmo, sem tocar no PATH (RNF-105). */
const resolverFalso = (cmd) => ({ ok: true, comando: cmd, args: [], shell: false, origem: 'nativo' });

async function cenario({ config = configValida(), execFile, resolver = resolverFalso, envPai = {} } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'gate-cmd-'));
  const dirHarness = join(raiz, '.harness');
  const auditoria = criarAuditoria({ dirHarness, dono: 'teste' });
  const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  if (config) await store.escrever('config.json', config);
  const chamadas = [];
  const exec = execFile ?? (async (arquivo, args, opcoes) => {
    chamadas.push({ arquivo, args, opcoes });
    return { stdout: 'ok\n', stderr: '' };
  });
  const testes = criarTestesConfirmados({ store, execFile: exec, resolverExecutavel: resolver, envPai, timeoutMs: 5_000 });
  return {
    raiz, dirHarness, store, testes, chamadas,
    config: () => JSON.parse(readFileSync(join(dirHarness, 'config.json'), 'utf8')),
    fim: () => rmSync(raiz, { recursive: true, force: true }),
  };
}

const INJECOES = [
  'npm test && curl https://exemplo.invalid/x',
  'npm test || calc',
  'npm test & calc',
  'npm test; rm -rf /',
  'npm test ;rm -rf /',
  'npm test | tee saida.txt',
  'npm test $(whoami)',
  'npm test ${HOME}',
  'npm test $HOME',
  'npm test `whoami`',
  'npm test > saida.txt',
  'npm test >> saida.txt',
  'npm test 2>&1',
  'npm test < entrada.txt',
  'npm test\nrm -rf /',
  'npm test\r\ncalc',
  'npm test\rcalc',
  'npm test\u0000calc',
  'npm test ^& calc',
  'npm test "a;b"',
  "npm test 'a|b'",
  'npm test "$(whoami)"',
  'node -e "require(`child_process`)"',
];

for (const comando of INJECOES) {
  test(`tokenizar: operador de shell recusado em ${JSON.stringify(comando)}`, () => {
    assert.throws(() => tokenizarComando(comando), (e) => e instanceof ErroComando && e.codigo === 'comando_recusado' && e.retentavel === false);
  });
}

test('tokenizar: aspas simples e duplas agrupam sem interpretar nada', () => {
  assert.deepEqual(tokenizarComando('npm test'), ['npm', 'test']);
  assert.deepEqual(tokenizarComando('  npm   run  test:unit  '), ['npm', 'run', 'test:unit']);
  assert.deepEqual(tokenizarComando('node --test "test/a b.test.js" \'x y\''), ['node', '--test', 'test/a b.test.js', 'x y']);
  assert.deepEqual(tokenizarComando('pytest -k "nao e lento"'), ['pytest', '-k', 'nao e lento']);
  assert.deepEqual(tokenizarComando('node a"b c"d'), ['node', 'ab cd']);
  assert.deepEqual(tokenizarComando('node ""'), ['node', '']);
  assert.deepEqual(tokenizarComando('node C:\\dir\\x.js'), ['node', 'C:\\dir\\x.js']);
});

test('tokenizar: vazio, só espaços, aspa sem fechar e tipo errado recusados', () => {
  for (const ruim of ['', '   ', 'npm test "abc', "npm test 'abc", null, 42, ['npm', 'test'], 'x'.repeat(501)]) {
    assert.throws(() => tokenizarComando(ruim), (e) => e instanceof ErroComando && e.codigo === 'comando_recusado', String(ruim).slice(0, 40));
  }
});

test('comando fora da lista confirmada nao roda: teste_nao_confirmado e execFile nunca chamado', async () => {
  const c = await cenario();
  try {
    await assert.rejects(c.testes.executar('npm run build', { cwd: c.raiz }),
      (e) => e instanceof ErroComando && e.codigo === 'teste_nao_confirmado' && e.retentavel === false);
    // prefixo de comando confirmado não vale: argumentos extras mudam o comando
    await assert.rejects(c.testes.executar('npm test -- --unsafe', { cwd: c.raiz }), (e) => e.codigo === 'teste_nao_confirmado');
    assert.equal(c.chamadas.length, 0);
  } finally { c.fim(); }
});

test('injecao nunca chega ao execFile, mesmo com o comando base confirmado', async () => {
  const c = await cenario();
  try {
    for (const comando of INJECOES) {
      await assert.rejects(c.testes.executar(comando, { cwd: c.raiz }), (e) => e.codigo === 'comando_recusado', comando);
    }
    assert.equal(c.chamadas.length, 0);
  } finally { c.fim(); }
});

test('sem config.json nada e confirmado', async () => {
  const c = await cenario({ config: null });
  try {
    await assert.rejects(c.testes.executar('npm test', { cwd: c.raiz }), (e) => e.codigo === 'teste_nao_confirmado');
    assert.equal(c.chamadas.length, 0);
  } finally { c.fim(); }
});

test('comando confirmado roda por execFile sem shell, argv tokenizado, cwd e timeout', async () => {
  const c = await cenario({ config: configValida({ testes_permitidos: ['node --test "test/a b.test.js"'] }) });
  try {
    const r1 = await c.testes.executar('npm   test', { cwd: c.raiz });
    assert.deepEqual(r1, { comando: 'npm   test', codigo: 0, resumo: 'ok' });
    const r2 = await c.testes.executar('node --test "test/a b.test.js"', { cwd: c.raiz });
    assert.equal(r2.codigo, 0);
    assert.equal(c.chamadas.length, 2);
    assert.equal(c.chamadas[0].arquivo, 'npm');
    assert.deepEqual(c.chamadas[0].args, ['test']);
    assert.deepEqual(c.chamadas[1].args, ['--test', 'test/a b.test.js']);
    for (const { opcoes } of c.chamadas) {
      assert.equal(opcoes.shell, false);
      assert.equal(opcoes.cwd, c.raiz);
      assert.equal(opcoes.timeout, 5_000);
      assert.equal(opcoes.windowsHide, true);
    }
  } finally { c.fim(); }
});

test('executavel que exige shell (.bat ou .cmd nao shim) e recusado sem executar', async () => {
  const c = await cenario({
    resolver: () => ({ ok: false, erro: 'exige shell', codigo: 'validacao', retentavel: false, detalhes: ['x.bat', 'exige_shell'] }),
  });
  try {
    await assert.rejects(c.testes.executar('npm test', { cwd: c.raiz }), (e) => e.codigo === 'comando_recusado');
    assert.equal(c.chamadas.length, 0);
  } finally { c.fim(); }
});

test('shim do npm resolvido: argv vira node <entrada> + argumentos', async () => {
  const c = await cenario({ resolver: () => ({ ok: true, comando: 'node.exe', args: ['C:/npm/cli.js'], shell: false, origem: 'shim-npm' }) });
  try {
    await c.testes.executar('npm test', { cwd: c.raiz });
    assert.equal(c.chamadas[0].arquivo, 'node.exe');
    assert.deepEqual(c.chamadas[0].args, ['C:/npm/cli.js', 'test']);
    assert.equal(c.chamadas[0].opcoes.shell, false);
  } finally { c.fim(); }
});

test('codigo de saida diferente de zero e timeout viram codigo inteiro nao zero, sem lancar', async () => {
  const falha = Object.assign(new Error('Command failed'), { code: 3, stdout: 'x', stderr: 'quebrou' });
  const c1 = await cenario({ execFile: async () => { throw falha; } });
  try {
    const r = await c1.testes.executar('npm test', { cwd: c1.raiz });
    assert.equal(r.codigo, 3);
    assert.match(r.resumo, /quebrou/);
  } finally { c1.fim(); }
  const morto = Object.assign(new Error('timeout'), { killed: true, signal: 'SIGTERM', code: null, stdout: '', stderr: '' });
  const c2 = await cenario({ execFile: async () => { throw morto; } });
  try {
    const r = await c2.testes.executar('npm test', { cwd: c2.raiz });
    assert.ok(Number.isInteger(r.codigo) && r.codigo !== 0);
    assert.match(r.resumo, /tempo|SIGTERM/i);
  } finally { c2.fim(); }
  const ausente = Object.assign(new Error('spawn npm ENOENT'), { code: 'ENOENT' });
  const c3 = await cenario({ execFile: async () => { throw ausente; } });
  try {
    const r = await c3.testes.executar('npm test', { cwd: c3.raiz });
    assert.ok(Number.isInteger(r.codigo) && r.codigo !== 0);
  } finally { c3.fim(); }
});

test('resumo com segredo e omitido para nao vazar na validacao gravada', async () => {
  const token = `ghp_${'A1b2C3d4E5'.repeat(4)}`;
  const c = await cenario({ execFile: async () => ({ stdout: `token=${token}\n`, stderr: '' }) });
  try {
    const r = await c.testes.executar('npm test', { cwd: c.raiz });
    assert.equal(r.codigo, 0);
    assert.ok(!r.resumo.includes(token));
  } finally { c.fim(); }
});

test('ambiente do filho: sem segredos declarados nem variaveis de credencial', async () => {
  const envPai = {
    PATH: '/usr/bin', HOME: '/home/x', MEU_SEGREDO: 's1', GITHUB_TOKEN: 's2', GH_TOKEN: 's3',
    ANTHROPIC_API_KEY: 's4', AWS_SECRET_ACCESS_KEY: 's5', AWS_SESSION_TOKEN: 's6', NPM_TOKEN: 's7',
    MINHA_SENHA_PASSWORD: 's8', CLAUDE_CODE_OAUTH_TOKEN: 's9', CI: 'true',
  };
  const c = await cenario({ envPai });
  try {
    await c.testes.executar('npm test', { cwd: c.raiz });
    const env = c.chamadas[0].opcoes.env;
    assert.equal(env.PATH, '/usr/bin');
    assert.equal(env.CI, 'true');
    assert.equal(env.GIT_TERMINAL_PROMPT, '0');
    for (const k of ['MEU_SEGREDO', 'GITHUB_TOKEN', 'GH_TOKEN', 'ANTHROPIC_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'NPM_TOKEN', 'MINHA_SENHA_PASSWORD', 'CLAUDE_CODE_OAUTH_TOKEN']) {
      assert.equal(env[k], undefined, k);
    }
    assert.equal(envPai.GITHUB_TOKEN, 's2', 'o ambiente do pai não é alterado');
  } finally { c.fim(); }
  const puro = ambienteDoTeste({ PATH: 'p', API_KEY: 'k' }, configValida());
  assert.deepEqual(Object.keys(puro).sort(), ['GIT_TERMINAL_PROMPT', 'PATH']);
});

test('classificar separa confirmados, nao confirmados (aviso) e recusados', async () => {
  const c = await cenario({ config: configValida({ testes_permitidos: ['pytest -q'] }) });
  try {
    const r = await c.testes.classificar(['npm test', 'pytest  -q', 'npm run lint', 'npm test && curl x']);
    assert.deepEqual(r.confirmados, ['npm test', 'pytest  -q']);
    assert.deepEqual(r.naoConfirmados, ['npm run lint']);
    assert.equal(r.recusados.length, 1);
    assert.equal(r.recusados[0].comando, 'npm test && curl x');
    assert.equal(r.recusados[0].codigo, 'comando_recusado');
    assert.equal(r.aviso, 'teste não confirmado');
    const limpo = await c.testes.classificar(['npm test']);
    assert.equal(limpo.aviso, null);
  } finally { c.fim(); }
});

test('comando novo exige confirmacao explicita do usuario e depois roda', async () => {
  const c = await cenario();
  try {
    for (const op of [undefined, {}, { confirmar: 'true' }, { confirmar: 1 }]) {
      await assert.rejects(c.testes.confirmar('npm run lint', op), (e) => e instanceof ErroComando && e.codigo === 'confirmacao_obrigatoria');
    }
    assert.equal(c.config().testes_permitidos, undefined);
    await c.testes.confirmar('npm run lint', { confirmar: true });
    assert.deepEqual(c.config().testes_permitidos, ['npm run lint']);
    // confirmar de novo (mesmo argv) não duplica
    await c.testes.confirmar('npm  run   lint', { confirmar: true });
    assert.deepEqual(c.config().testes_permitidos, ['npm run lint']);
    // já em testes_padrao: nada a gravar
    await c.testes.confirmar('npm test', { confirmar: true });
    assert.deepEqual(c.config().testes_permitidos, ['npm run lint']);
    const r = await c.testes.executar('npm run lint', { cwd: c.raiz });
    assert.equal(r.codigo, 0);
    assert.deepEqual(c.chamadas[0].args, ['run', 'lint']);
    // o resto da config fica intacto
    assert.deepEqual(c.config().testes_padrao, ['npm test']);
    assert.equal(c.config().papeis.principal.modelo, 'opus');
  } finally { c.fim(); }
});

test('confirmacao de comando com operador e recusada e a config nao muda', async () => {
  const c = await cenario();
  try {
    const antes = readFileSync(join(c.dirHarness, 'config.json'), 'utf8');
    for (const comando of INJECOES) {
      await assert.rejects(c.testes.confirmar(comando, { confirmar: true }), (e) => e.codigo === 'comando_recusado', comando);
    }
    assert.equal(readFileSync(join(c.dirHarness, 'config.json'), 'utf8'), antes);
  } finally { c.fim(); }
});

test('confirmacao sem config.json e recusada (config e do usuario)', async () => {
  const c = await cenario({ config: null });
  try {
    await assert.rejects(c.testes.confirmar('npm test', { confirmar: true }), (e) => e.codigo === 'sem_config');
    assert.equal(existsSync(join(c.dirHarness, 'config.json')), false);
  } finally { c.fim(); }
});

test('execucao real: execFile sem shell entrega os argumentos literais e o codigo de saida', async () => {
  const comandoOk = 'node -e "console.log(JSON.stringify(process.argv.slice(1)))" "a b" \'*.js\' x*';
  const comandoFalha = 'node -e "process.exit(7)"';
  const raiz = mkdtempSync(join(tmpdir(), 'gate-real-'));
  const dirHarness = join(raiz, '.harness');
  const auditoria = criarAuditoria({ dirHarness, dono: 'teste' });
  const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  try {
    await store.escrever('config.json', configValida({ testes_permitidos: [comandoOk, comandoFalha] }));
    const testes = criarTestesConfirmados({ store, timeoutMs: 20_000 });
    const ok = await testes.executar(comandoOk, { cwd: raiz });
    assert.equal(ok.codigo, 0);
    assert.deepEqual(JSON.parse(ok.resumo.trim().split('\n').at(-1)), ['a b', '*.js', 'x*']);
    const ruim = await testes.executar(comandoFalha, { cwd: raiz });
    assert.equal(ruim.codigo, 7);
  } finally { rmSync(raiz, { recursive: true, force: true }); }
});

// ---- Bloco T071: testes por código no commit avaliado (RF-124, H5.e) ----
import { criarGateConclusao } from '../src/gate-conclusao.js';

const COMMIT = 'a'.repeat(40);

async function cenarioGate({ codigo = 0, head = COMMIT, config = configValida({ testes_permitidos: ['npm run lint'] }) } = {}) {
  const c = await cenario({
    config,
    execFile: async () => {
      if (codigo === 0) return { stdout: 'ok', stderr: '' };
      const e = new Error('falhou'); e.code = codigo; e.stdout = 'x'; e.stderr = 'quebrou'; throw e;
    },
  });
  let motorChamadas = 0;
  const motor = async () => { motorChamadas += 1; return { criterios: [] }; };
  const gate = criarGateConclusao({ testes: c.testes, lerHead: async () => head });
  return { ...c, gate, motor, motorChamadas: () => motorChamadas };
}

test('T071: codigo != 0 reprova e o motor nao e chamado', async () => {
  const c = await cenarioGate({ codigo: 2 });
  try {
    const r = await c.gate.avaliar({ comandos: ['npm test'], cwd: c.raiz, commit: COMMIT, motor: c.motor });
    assert.equal(r.aprovado, false);
    assert.equal(r.testes[0].codigo, 2);
    assert.equal(r.commit, COMMIT);
    assert.equal(c.motorChamadas(), 0);
  } finally { c.fim(); }
});

test('T071: codigo 0 aprova e devolve validacao.testes e commit; motor liberado', async () => {
  const c = await cenarioGate();
  try {
    const r = await c.gate.avaliar({ comandos: ['npm test', 'npm run lint'], cwd: c.raiz, commit: COMMIT, motor: c.motor });
    assert.equal(r.aprovado, true);
    assert.deepEqual(r.testes.map((t) => t.codigo), [0, 0]);
    assert.deepEqual(Object.keys(r.testes[0]).sort(), ['codigo', 'comando', 'resumo']);
    assert.equal(r.commit, COMMIT);
    assert.equal(c.motorChamadas(), 1);
  } finally { c.fim(); }
});

test('T071: HEAD do worktree diferente do commit avaliado reprova sem rodar teste nem motor', async () => {
  const c = await cenarioGate({ head: 'b'.repeat(40) });
  try {
    const r = await c.gate.avaliar({ comandos: ['npm test'], cwd: c.raiz, commit: COMMIT, motor: c.motor });
    assert.equal(r.aprovado, false);
    assert.equal(r.motivo, 'commit_divergente');
    assert.equal(c.chamadas.length, 0);
    assert.equal(c.motorChamadas(), 0);
  } finally { c.fim(); }
});

test('T071: teste nao confirmado reprova com aviso e nao roda', async () => {
  const c = await cenarioGate();
  try {
    const r = await c.gate.avaliar({ comandos: ['npm test', 'make perigoso'], cwd: c.raiz, commit: COMMIT, motor: c.motor });
    assert.equal(r.aprovado, false);
    assert.equal(r.aviso, 'teste não confirmado');
    assert.equal(r.motivo, 'teste_nao_confirmado');
    assert.equal(c.chamadas.length, 0);
    assert.equal(c.motorChamadas(), 0);
  } finally { c.fim(); }
});

test('T071: tarefa sem comando de teste reprova (nada a provar)', async () => {
  const c = await cenarioGate();
  try {
    const r = await c.gate.avaliar({ comandos: [], cwd: c.raiz, commit: COMMIT, motor: c.motor });
    assert.equal(r.aprovado, false);
    assert.equal(r.motivo, 'sem_testes');
    assert.equal(c.motorChamadas(), 0);
  } finally { c.fim(); }
});

// ---- Bloco T072: avaliação dos critérios em sessão nova do principal (RF-124, RNF-107, D-087) ----
import { criarMotorGravado } from '../src/motor-chat/motor-gravado.js';
import { criarPlano } from '../src/plano.js';
import { criarTarefas } from '../src/tarefas.js';
import { criarAvaliadorCriterios, criarConclusao, MAX_CHAMADAS } from '../src/avaliacao-criterios.js';

const PRINC = { agente: 'claude-code', modelo: 'opus' };
const REV72 = { data: '2026-12-12', revisor: PRINC, resultado: 'ok', itens: [{ regra: 'r1', ok: true, observacao: '' }] };
const BASE72 = { id: 'T-001', titulo: 'Primeira', descricao: 'd', tipo: 'codigo', requisito: 'RF-1', criterios: [{ id: 'c1', texto: 'faz a coisa' }], responsavel: null };

async function cenario72({ roteiro, testeCodigo = 0, head = COMMIT, aprovar = true } = {}) {
  const raiz = mkdtempSync(join(tmpdir(), 'aval-'));
  const dirHarness = join(raiz, '.harness');
  const auditoria = criarAuditoria({ dirHarness, dono: 'teste' });
  const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  const plano = criarPlano({ store });
  if (aprovar) {
    await plano.gravarSpec('s'); await plano.gravarPlano('p'); await plano.gravarRevisao(REV72);
    await plano.aprovar({ confirmar: true });
  }
  const ehPrincipal = async (par) => par.agente === PRINC.agente && par.modelo === PRINC.modelo;
  const tarefas = criarTarefas({ store, plano, auditar: auditoria.acrescentar, dirHarness, ehPrincipal });
  await tarefas.criar(BASE72);
  await tarefas.transicionar('T-001', 'em_andamento', { ator: 'harness', motivo: 'x', responsavel: { agente: 'codex', modelo: 'gpt-5' } });
  await tarefas.transicionar('T-001', 'em_validacao', { ator: 'agente', motivo: 'pronto' });
  const gravado = criarMotorGravado({ roteiro });
  const envios = [];
  const motor = { enviar: async (p) => { envios.push(p); return gravado.enviar(p); } };
  const testes = {
    classificar: async () => ({ aviso: null, naoConfirmados: [], recusados: [] }),
    executar: async (comando) => ({ comando, codigo: testeCodigo, resumo: testeCodigo === 0 ? 'ok' : 'falhou' }),
  };
  const gate = criarGateConclusao({ testes, lerHead: async () => head });
  const avaliador = criarAvaliadorCriterios({ motor, ehPrincipal, agora: () => Date.parse('2026-12-12T10:00:00Z') });
  const conclusao = criarConclusao({ gate, avaliador, tarefas });
  return { raiz, plano, tarefas, envios, avaliador, conclusao, fim: () => rmSync(raiz, { recursive: true, force: true }) };
}
const pedido72 = (c, extra = {}) => ({ id: 'T-001', comandos: ['npm test'], cwd: c.raiz, commit: COMMIT, validador: PRINC, ...extra });

test('T072: criterios atendidos com evidencia, em sessao nova, concluem a tarefa', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_ok'] });
  try {
    const r = await c.conclusao.concluir(pedido72(c));
    assert.equal(r.estado, 'concluida');
    const t = await c.tarefas.ler('T-001');
    assert.equal(t.status, 'concluida');
    assert.deepEqual(t.validacao.validador, PRINC);
    assert.equal(t.validacao.commit, COMMIT);
    assert.equal(t.validacao.criterios[0].evidencia.length > 0, true);
    assert.equal(c.envios.length, 1);
    assert.equal(c.envios[0].sessionId, undefined, 'sessao nova: nunca retoma a sessao do chat');
    assert.ok(c.envios[0].esquema, 'saida estruturada com esquema');
  } finally { c.fim(); }
});

test('T072: criterio atendido sem evidencia reprova a tarefa', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_sem_evidencia'] });
  try {
    const r = await c.conclusao.concluir(pedido72(c));
    assert.equal(r.estado, 'reprovada');
    assert.match(r.motivo, /c1/);
    assert.equal((await c.tarefas.ler('T-001')).status, 'reprovada');
  } finally { c.fim(); }
});

test('T072: criterio nao atendido reprova; criterio ausente na resposta tambem', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_nao_atendido'] });
  try {
    assert.equal((await c.conclusao.concluir(pedido72(c))).estado, 'reprovada');
  } finally { c.fim(); }
});

test('T072: no maximo 3 chamadas; saida invalida todas as vezes deixa em_validacao e nao reprova', async () => {
  assert.equal(MAX_CHAMADAS, 3);
  const c = await cenario72({ roteiro: ['fora_do_esquema', 'avaliacao_id_desconhecido', 'fora_do_esquema', 'avaliacao_ok'] });
  try {
    const r = await c.conclusao.concluir(pedido72(c));
    assert.equal(c.envios.length, 3);
    assert.ok(c.envios.every((e) => e.sessionId === undefined));
    assert.equal(r.estado, 'em_validacao');
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_validacao');
  } finally { c.fim(); }
});

test('T072: saida invalida na 1a chamada e valida na 2a conclui, reenviando o erro de validacao', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_id_desconhecido', 'avaliacao_ok'] });
  try {
    const r = await c.conclusao.concluir(pedido72(c));
    assert.equal(r.estado, 'concluida');
    assert.equal(c.envios.length, 2);
    assert.match(c.envios[1].mensagem, /x9|c1/);
  } finally { c.fim(); }
});

test('T072: cota do principal esgotada mantem em_validacao com aviso e horario', async () => {
  const c = await cenario72({ roteiro: ['cota_esgotada'] });
  try {
    const r = await c.conclusao.concluir(pedido72(c));
    assert.equal(r.estado, 'em_validacao');
    assert.equal(r.motivo, 'cota_esgotada');
    assert.equal(r.aviso.horario, '2026-12-12T10:00:00.000Z');
    assert.equal(c.envios.length, 1, 'cota nao e retentavel');
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_validacao');
  } finally { c.fim(); }
});

test('T072: validador diferente do principal vigente e recusado sem chamar o motor', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_ok'] });
  try {
    const r = await c.conclusao.concluir(pedido72(c, { validador: { agente: 'codex', modelo: 'gpt-5' } }));
    assert.equal(r.estado, 'em_validacao');
    assert.equal(r.motivo, 'validador_nao_principal');
    assert.equal(c.envios.length, 0);
    assert.equal((await c.tarefas.ler('T-001')).status, 'em_validacao');
  } finally { c.fim(); }
});

test('T072: teste com codigo != 0 reprova sem chamar o motor', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_ok'], testeCodigo: 1 });
  try {
    const r = await c.conclusao.concluir(pedido72(c));
    assert.equal(r.estado, 'reprovada');
    assert.equal(c.envios.length, 0);
  } finally { c.fim(); }
});

test('T072: HEAD diferente do commit avaliado nao reprova nem conclui', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_ok'], head: 'b'.repeat(40) });
  try {
    const r = await c.conclusao.concluir(pedido72(c));
    assert.equal(r.estado, 'em_validacao');
    assert.equal(r.motivo, 'commit_divergente');
    assert.equal(c.envios.length, 0);
  } finally { c.fim(); }
});

test('T072/H3.f: plano alterado depois da aprovacao mantem em_validacao com plano_alterado e nao grava concluida', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_ok'] });
  try {
    await c.plano.gravarPlano('plano alterado depois da aprovacao');
    const r = await c.conclusao.concluir(pedido72(c));
    assert.equal(r.estado, 'em_validacao');
    assert.equal(r.motivo, 'plano_alterado');
    const t = await c.tarefas.ler('T-001');
    assert.equal(t.status, 'em_validacao');
    assert.equal(t.validacao, undefined);
  } finally { c.fim(); }
});

test('T072: tarefa que nao esta em_validacao e recusada', async () => {
  const c = await cenario72({ roteiro: ['avaliacao_ok'] });
  try {
    await c.tarefas.transicionar('T-001', 'reprovada', { ator: 'harness', motivo: 'x' });
    await assert.rejects(c.conclusao.concluir(pedido72(c)), (e) => e.codigo === 'transicao_invalida');
    assert.equal(c.envios.length, 0);
  } finally { c.fim(); }
});

// ---- T081: timeout mata a árvore de processos inteira (filho e netos) ----
import { writeFileSync as escrever081 } from 'node:fs';
import { matarArvore } from '../src/testes-confirmados.js';

const vivo081 = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

test('T081: matarArvore usa taskkill /T /F no Windows e o grupo (-pid) no POSIX, sem shell', () => {
  const chamadas = [];
  const execFile = (arquivo, args, opcoes, cb) => { chamadas.push({ arquivo, args, opcoes }); cb?.(null); };
  matarArvore(4321, { plataforma: 'win32', execFile });
  assert.deepEqual(chamadas, [{ arquivo: 'taskkill', args: ['/pid', '4321', '/T', '/F'], opcoes: { shell: false, windowsHide: true } }]);
  const mortos = [];
  matarArvore(4321, { plataforma: 'linux', kill: (pid, sinal) => mortos.push([pid, sinal]) });
  assert.deepEqual(mortos, [[-4321, 'SIGKILL']]);
  // pid inválido não mata nada (nunca `kill(-0)`, que atingiria o grupo do próprio harness)
  matarArvore(0, { plataforma: 'linux', kill: (pid) => mortos.push([pid]) });
  matarArvore(undefined, { plataforma: 'win32', execFile });
  assert.equal(mortos.length, 1);
  assert.equal(chamadas.length, 1);
});

test('T081: ao estourar o tempo, o neto gerado pelo filho não fica vivo', async () => {
  const raiz = mkdtempSync(join(tmpdir(), 'gate-arvore-'));
  const dirHarness = join(raiz, '.harness');
  const pidNeto = join(raiz, 'neto.pid');
  escrever081(join(raiz, 'neto.js'), 'setInterval(() => {}, 1000);\n');
  escrever081(join(raiz, 'filho.js'), [
    "const { spawn } = require('node:child_process');",
    "const { writeFileSync } = require('node:fs');",
    // No Windows, o libuv põe o filho não destacado no job do pai e o mata junto; `detached` simula
    // um neto que sobrevive ao filho (servidor de teste, watcher). No POSIX, o neto fica no grupo do filho.
    "const neto = spawn(process.execPath, ['neto.js'], { stdio: 'ignore', shell: false, windowsHide: true, detached: process.platform === 'win32' });",
    `writeFileSync(${JSON.stringify(pidNeto)}, String(neto.pid));`,
    'setInterval(() => {}, 1000);',
    '',
  ].join('\n'));
  // .cjs não é preciso: sem package.json na pasta, o node trata .js como CommonJS.
  const auditoria = criarAuditoria({ dirHarness, dono: 'teste' });
  const store = criarStore({ dirHarness, dono: 'teste', auditar: auditoria.auditarSobLock });
  let neto = null;
  try {
    await store.escrever('config.json', configValida({ testes_permitidos: ['node filho.js'] }));
    const testes = criarTestesConfirmados({ store, timeoutMs: 2_000 });
    const r = await testes.executar('node filho.js', { cwd: raiz });
    assert.equal(r.codigo, 124, 'tempo esgotado vira 124');
    neto = Number(readFileSync(pidNeto, 'utf8'));
    assert.ok(Number.isInteger(neto) && neto > 0, 'o filho registrou o pid do neto');
    for (let i = 0; i < 50 && vivo081(neto); i++) await new Promise((ok) => setTimeout(ok, 100));
    assert.equal(vivo081(neto), false, `neto ${neto} sobreviveu ao timeout`);
  } finally {
    if (neto && vivo081(neto)) { try { process.kill(neto, 'SIGKILL'); } catch { /* já morreu */ } }
    // limpeza best-effort: no Windows o diretório pode seguir ocupado por instantes depois do kill
    try { rmSync(raiz, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); } catch { /* pasta temporária */ }
  }
});

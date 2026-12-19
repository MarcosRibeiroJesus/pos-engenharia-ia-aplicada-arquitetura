// T035 · auditoria só de acréscimo (RNF-106, RF-108, ADR-0003, ADR-0006).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { criarAuditoria, ErroAuditoria, CAMINHO_AUDITORIA } from '../src/auditoria.js';
import { criarStore } from '../src/harness-store/index.js';
import { ErroSegredo } from '../src/harness-store/segredos.js';

const DATA = '2026-12-12T10:00:00.000Z';
const T0 = Date.parse(DATA);

function novoDir() {
  const raiz = mkdtempSync(join(tmpdir(), 'auditoria-'));
  const dirHarness = join(raiz, '.harness');
  mkdirSync(join(dirHarness, 'auditoria'), { recursive: true });
  return { raiz, dirHarness, arquivo: join(dirHarness, 'auditoria', 'trocas.jsonl') };
}

const troca = (passos, extra = {}) => ({
  id: 'troca-1', tipo: 'troca', data: DATA, tarefa: 'T-001',
  de: { agente: 'codex', modelo: 'gpt-5' }, para: { agente: 'copilot', modelo: 'gpt-5-mini' },
  motivo: 'cota_esgotada', categoria_detectada: 'cota', versao_cli: '1.0.0', passos_concluidos: passos, ...extra,
});
const edicao = (id, arquivo = 'tasks/T-001.json') => ({ id, tipo: 'edicao_fora_da_api', data: DATA, arquivo, detectadoPor: 'leitura' });
const linhasDe = (arquivo) => readFileSync(arquivo, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

/** git falso: devolve `conteudoHead` para `git show HEAD:...` e registra a chamada. */
function gitFalso(conteudoHead, chamadas = []) {
  return async (args, opcoes) => {
    chamadas.push({ args, opcoes });
    if (conteudoHead instanceof Error) throw conteudoHead;
    return { stdout: conteudoHead };
  };
}

const base = (d, extra = {}) => ({ dirHarness: d.dirHarness, dono: 'teste', agora: () => T0, git: gitFalso(''), ...extra });

describe('auditoria/trocas.jsonl só de acréscimo (RNF-106)', () => {
  test('acrescentar grava uma linha JSON por evento e preserva as anteriores byte a byte', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d));
      await aud.acrescentar(troca(['handoff']));
      const antes = readFileSync(d.arquivo, 'utf8');
      await aud.acrescentar(edicao('e-1'));
      const depois = readFileSync(d.arquivo, 'utf8');
      assert.ok(depois.startsWith(antes), 'linhas anteriores intactas');
      assert.equal(depois.split('\n').filter(Boolean).length, 2);
      assert.ok(depois.endsWith('\n'));
      assert.equal(CAMINHO_AUDITORIA, 'auditoria/trocas.jsonl');
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('completa id e data quando o evento não traz', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d, { gerarId: () => 'gerado-1' }));
      await aud.acrescentar({ tipo: 'edicao_fora_da_api', arquivo: 'config.json', detectadoPor: 'commit' });
      assert.deepEqual(linhasDe(d.arquivo), [{ id: 'gerado-1', tipo: 'edicao_fora_da_api', data: DATA, arquivo: 'config.json', detectadoPor: 'commit' }]);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('reescrever uma linha existente é recusado e o arquivo não muda', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d));
      await aud.acrescentar(edicao('e-1'));
      await aud.acrescentar(edicao('e-2'));
      const original = readFileSync(d.arquivo, 'utf8');
      const reescrito = original.replace('e-1', 'e-9');
      await assert.rejects(aud.gravarConteudo(reescrito), (e) => e instanceof ErroAuditoria && e.codigo === 'auditoria_so_acrescimo' && e.retentavel === false);
      assert.equal(readFileSync(d.arquivo, 'utf8'), original);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('apagar uma linha é recusado e o arquivo não muda', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d));
      await aud.acrescentar(edicao('e-1'));
      await aud.acrescentar(edicao('e-2'));
      const original = readFileSync(d.arquivo, 'utf8');
      const semUltima = `${original.split('\n')[0]}\n`;
      await assert.rejects(aud.gravarConteudo(semUltima), { codigo: 'auditoria_so_acrescimo' });
      await assert.rejects(aud.gravarConteudo(''), { codigo: 'auditoria_so_acrescimo' });
      assert.equal(readFileSync(d.arquivo, 'utf8'), original);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('gravarConteudo aceita só extensão do conteúdo atual, com as linhas novas validadas', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d));
      await aud.acrescentar(edicao('e-1'));
      const original = readFileSync(d.arquivo, 'utf8');
      await aud.gravarConteudo(`${original}${JSON.stringify(edicao('e-2'))}\n`);
      assert.deepEqual(linhasDe(d.arquivo).map((l) => l.id), ['e-1', 'e-2']);
      await assert.rejects(aud.gravarConteudo(`${readFileSync(d.arquivo, 'utf8')}{"id":"x","tipo":"apagar","data":"${DATA}"}\n`), { codigo: 'contrato' });
      await assert.rejects(aud.gravarConteudo(`${readFileSync(d.arquivo, 'utf8')}não é json\n`), { codigo: 'contrato' });
      assert.deepEqual(linhasDe(d.arquivo).map((l) => l.id), ['e-1', 'e-2']);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('evento fora do contrato é recusado sem gravar', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d));
      await assert.rejects(aud.acrescentar({ id: 'x', tipo: 'apagar', data: DATA }), (e) => e instanceof ErroAuditoria && e.codigo === 'contrato');
      await assert.rejects(aud.acrescentar('texto solto'), { codigo: 'contrato' });
      assert.deepEqual(readdirSync(join(d.dirHarness, 'auditoria')), []);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('evento com segredo é recusado pelo detector e nada é gravado', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d));
      const token = `ghp_${'A1b2C3d4E5'.repeat(4)}`;
      await assert.rejects(aud.acrescentar(troca(['handoff'], { motivo: `cota ${token}` })), (e) => e instanceof ErroSegredo && !e.message.includes(token));
      await assert.rejects(aud.gravarConteudo(`${JSON.stringify(edicao('e-1', `x/${token}`))}\n`), ErroSegredo);
      assert.deepEqual(readdirSync(join(d.dirHarness, 'auditoria')), []);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('link simbólico no caminho da auditoria é recusado', { skip: process.platform === 'win32' && 'symlink exige privilégio no Windows' }, async () => {
    const d = novoDir();
    const fora = mkdtempSync(join(tmpdir(), 'auditoria-fora-'));
    try {
      const { symlinkSync } = await import('node:fs');
      writeFileSync(join(fora, 'alvo.jsonl'), '');
      symlinkSync(join(fora, 'alvo.jsonl'), d.arquivo);
      const aud = criarAuditoria(base(d));
      await assert.rejects(aud.acrescentar(edicao('e-1')), { codigo: 'caminho_invalido' });
      assert.equal(readFileSync(join(fora, 'alvo.jsonl'), 'utf8'), '');
    } finally {
      rmSync(d.raiz, { recursive: true, force: true });
      rmSync(fora, { recursive: true, force: true });
    }
  });

  test('linha final sem quebra (queda no meio de escrita externa) não é emendada à nova', async () => {
    const d = novoDir();
    try {
      writeFileSync(d.arquivo, JSON.stringify(edicao('e-1')));
      const aud = criarAuditoria(base(d));
      await aud.acrescentar(edicao('e-2'));
      assert.deepEqual(linhasDe(d.arquivo).map((l) => l.id), ['e-1', 'e-2']);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('acréscimos concorrentes não perdem linha (sob o lock do store)', async () => {
    const d = novoDir();
    try {
      const auds = [0, 1, 2].map((i) => criarAuditoria(base(d, { dono: `proc-${i}`, agora: Date.now })));
      await Promise.all(Array.from({ length: 12 }, (_, i) => auds[i % 3].acrescentar(edicao(`e-${i}`))));
      const ids = linhasDe(d.arquivo).map((l) => l.id).sort();
      assert.deepEqual(ids, Array.from({ length: 12 }, (_, i) => `e-${i}`).sort());
      assert.ok(!readdirSync(d.dirHarness).includes('.lock'), 'lock liberado');
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });
});

describe('leitura reduzida por id (ADR-0003)', () => {
  test('linhas de progresso com o mesmo id reduzem à última; as anteriores permanecem no arquivo', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d));
      await aud.acrescentar(troca(['handoff']));
      await aud.acrescentar(edicao('e-1'));
      await aud.acrescentar(troca(['handoff', 'commit']));
      await aud.acrescentar(troca(['handoff', 'commit', 'marcar_indisponivel', 'iniciar_proximo', 'avisar'], { resultado: 'trocado' }));
      const { eventos, desvios } = await aud.ler();
      assert.deepEqual(desvios, []);
      assert.deepEqual(eventos.map((e) => e.id), ['troca-1', 'e-1']);
      assert.equal(eventos[0].resultado, 'trocado');
      assert.equal(eventos[0].passos_concluidos.length, 5);
      assert.equal(linhasDe(d.arquivo).length, 4);
      const brutas = await aud.lerLinhas();
      assert.equal(brutas.linhas.length, 4);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('arquivo ausente lê como vazio', async () => {
    const d = novoDir();
    try {
      assert.deepEqual(await criarAuditoria(base(d)).ler(), { eventos: [], desvios: [] });
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('linha inválida vira desvio com o número da linha e não entra na redução', async () => {
    const d = novoDir();
    try {
      writeFileSync(d.arquivo, `${JSON.stringify(edicao('e-1'))}\nlixo\n${JSON.stringify({ id: 'x', tipo: 'apagar', data: DATA })}\n`);
      const { eventos, desvios } = await criarAuditoria(base(d)).ler();
      assert.deepEqual(eventos.map((e) => e.id), ['e-1']);
      assert.deepEqual(desvios.map((x) => x.campo), ['linha 2', 'linha 3.tipo']);
      assert.ok(desvios.every((x) => x.arquivo === 'auditoria/trocas.jsonl'));
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });
});

describe('desvio frente ao HEAD (RNF-106, RF-108)', () => {
  test('arquivo com menos linhas que no HEAD vira desvio', async () => {
    const d = novoDir();
    try {
      const l1 = JSON.stringify(edicao('e-1'));
      const l2 = JSON.stringify(edicao('e-2'));
      writeFileSync(d.arquivo, `${l1}\n`);
      const chamadas = [];
      const aud = criarAuditoria(base(d, { git: gitFalso(`${l1}\n${l2}\n`, chamadas) }));
      const desvios = await aud.verificarHead();
      assert.deepEqual(desvios, [{ arquivo: 'auditoria/trocas.jsonl', campo: '', regra: 'linhas_removidas', detalhe: { head: 2, atual: 1 } }]);
      assert.deepEqual(chamadas[0].args, ['show', '--no-textconv', 'HEAD:./auditoria/trocas.jsonl']);
      assert.equal(chamadas[0].opcoes.cwd, d.dirHarness);
      const { desvios: naLeitura } = await aud.ler({ conferirHead: true });
      assert.deepEqual(naLeitura.map((x) => x.regra), ['linhas_removidas']);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('arquivo apagado com linhas no HEAD vira desvio', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d, { git: gitFalso(`${JSON.stringify(edicao('e-1'))}\n`) }));
      assert.deepEqual((await aud.verificarHead()).map((x) => x.regra), ['linhas_removidas']);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('mesma contagem de linhas mas linha do HEAD reescrita também vira desvio', async () => {
    const d = novoDir();
    try {
      writeFileSync(d.arquivo, `${JSON.stringify(edicao('e-9'))}\n`);
      const aud = criarAuditoria(base(d, { git: gitFalso(`${JSON.stringify(edicao('e-1'))}\n`) }));
      assert.deepEqual((await aud.verificarHead()).map((x) => [x.regra, x.campo]), [['linhas_alteradas', 'linha 1']]);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('arquivo que só cresceu desde o HEAD não tem desvio', async () => {
    const d = novoDir();
    try {
      const l1 = JSON.stringify(edicao('e-1'));
      writeFileSync(d.arquivo, `${l1}\n${JSON.stringify(edicao('e-2'))}\n`);
      const aud = criarAuditoria(base(d, { git: gitFalso(`${l1}\n`) }));
      assert.deepEqual(await aud.verificarHead(), []);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('arquivo ainda fora do HEAD (ou repositório sem commit) não é desvio', async () => {
    const d = novoDir();
    try {
      writeFileSync(d.arquivo, `${JSON.stringify(edicao('e-1'))}\n`);
      for (const msg of [
        "fatal: path '.harness/auditoria/trocas.jsonl' exists on disk, but not in 'HEAD'",
        "fatal: path '.harness/auditoria/trocas.jsonl' does not exist in 'HEAD'",
        "fatal: invalid object name 'HEAD'.",
      ]) {
        const erro = Object.assign(new Error('Command failed'), { code: 128, stderr: msg });
        assert.deepEqual(await criarAuditoria(base(d, { git: gitFalso(erro) })).verificarHead(), [], msg);
      }
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('falha inesperada do git não some em silêncio: vira desvio de verificação', async () => {
    const d = novoDir();
    try {
      const erro = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' });
      const desvios = await criarAuditoria(base(d, { git: gitFalso(erro) })).verificarHead();
      assert.deepEqual(desvios.map((x) => x.regra), ['head_indisponivel']);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('o git padrão roda por execFile, sem shell (contra repositório real)', async () => {
    const d = novoDir();
    try {
      const { execFileSync } = await import('node:child_process');
      const g = (...a) => execFileSync('git', a, { cwd: d.raiz, stdio: 'pipe' });
      g('init', '-q');
      g('config', 'user.email', 'teste@example.invalid');
      g('config', 'user.name', 'teste');
      g('config', 'commit.gpgsign', 'false');
      const aud = criarAuditoria({ dirHarness: d.dirHarness, dono: 'teste', agora: () => T0 });
      assert.deepEqual(await aud.verificarHead(), [], 'sem commit não há desvio');
      await aud.acrescentar(edicao('e-1'));
      await aud.acrescentar(edicao('e-2'));
      g('add', '.harness/auditoria/trocas.jsonl');
      g('commit', '-q', '--no-verify', '-m', 'auditoria');
      assert.deepEqual(await aud.verificarHead(), []);
      writeFileSync(d.arquivo, `${JSON.stringify(edicao('e-1'))}\n`);
      assert.deepEqual((await aud.verificarHead()).map((x) => x.regra), ['linhas_removidas']);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });
});

describe('integração com o harness-store e o lock (T022)', () => {
  test('auditarSobLock serve como `auditar` do criarStore: lock_tomado vai para trocas.jsonl sem deadlock', async () => {
    const d = novoDir();
    try {
      const PID_MORTO = 999_999;
      writeFileSync(join(d.dirHarness, '.lock'), JSON.stringify({ pid: PID_MORTO, dono: 'sessao-antiga', criadoEm: new Date(T0).toISOString() }));
      const agora = () => T0 + 121_000;
      const aud = criarAuditoria(base(d, { agora }));
      const store = criarStore({ dirHarness: d.dirHarness, dono: 'harness-ui', auditar: aud.auditarSobLock, agora, pidVivo: () => false });
      await store.escrever('memory/INDEX.md', '# Memória\n');
      const linhas = linhasDe(d.arquivo);
      assert.equal(linhas.length, 1);
      assert.equal(linhas[0].tipo, 'lock_tomado');
      assert.equal(linhas[0].anterior.pid, PID_MORTO);
      assert.ok(!readdirSync(d.dirHarness).includes('.lock'));
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('registrarEdicaoForaDaApi grava o evento edicao_fora_da_api (ADR-0006)', async () => {
    const d = novoDir();
    try {
      const aud = criarAuditoria(base(d, { gerarId: () => 'ed-1' }));
      await aud.registrarEdicaoForaDaApi({ arquivo: 'tasks/T-001.json', detectadoPor: 'commit' });
      assert.deepEqual(linhasDe(d.arquivo), [{ id: 'ed-1', tipo: 'edicao_fora_da_api', data: DATA, arquivo: 'tasks/T-001.json', detectadoPor: 'commit' }]);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });
});

describe('store recusa reescrita da auditoria (RNF-106, ressalva da T035)', () => {
  const criar = (d) => criarStore({ dirHarness: d.dirHarness, dono: 'harness-ui', auditar: async () => {} });

  test('store.escrever com linha removida é recusado e o arquivo fica intacto', async () => {
    const d = novoDir();
    try {
      const l1 = JSON.stringify(edicao('e-1'));
      const original = `${l1}\n${JSON.stringify(edicao('e-2'))}\n`;
      writeFileSync(d.arquivo, original);
      const store = criar(d);
      await assert.rejects(store.escrever(CAMINHO_AUDITORIA, `${l1}\n`), (e) => e.codigo === 'auditoria_so_acrescimo' && e.retentavel === false);
      await assert.rejects(store.escrever(CAMINHO_AUDITORIA, ''), { codigo: 'auditoria_so_acrescimo' });
      await assert.rejects(store.escrever(CAMINHO_AUDITORIA, Buffer.from(original.replace('e-1', 'e-9'))), { codigo: 'auditoria_so_acrescimo' });
      assert.equal(readFileSync(d.arquivo, 'utf8'), original);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('store.escrever com linha acrescentada é aceito', async () => {
    const d = novoDir();
    try {
      const original = `${JSON.stringify(edicao('e-1'))}\n`;
      writeFileSync(d.arquivo, original);
      const novo = `${original}${JSON.stringify(edicao('e-2'))}\n`;
      await criar(d).escrever(CAMINHO_AUDITORIA, novo);
      assert.equal(readFileSync(d.arquivo, 'utf8'), novo);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('store.atualizar com linha removida é recusado sem gravar nenhum arquivo do lote', async () => {
    const d = novoDir();
    try {
      const l1 = JSON.stringify(edicao('e-1'));
      const original = `${l1}\n${JSON.stringify(edicao('e-2'))}\n`;
      writeFileSync(d.arquivo, original);
      const store = criar(d);
      await assert.rejects(store.atualizar(async () => [['memory/INDEX.md', '# Memória\n'], [CAMINHO_AUDITORIA, `${l1}\n`]]), { codigo: 'auditoria_so_acrescimo' });
      assert.equal(readFileSync(d.arquivo, 'utf8'), original);
      assert.equal(await store.ler('memory/INDEX.md'), null);
      const novo = `${original}${JSON.stringify(edicao('e-3'))}\n`;
      await store.atualizar(async ({ ler }) => [[CAMINHO_AUDITORIA, `${await ler(CAMINHO_AUDITORIA)}${JSON.stringify(edicao('e-3'))}\n`]]);
      assert.equal(readFileSync(d.arquivo, 'utf8'), novo);
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });

  test('arquivo ausente: store.escrever cria a auditoria', async () => {
    const d = novoDir();
    try {
      await criar(d).escrever(CAMINHO_AUDITORIA, '');
      assert.equal(readFileSync(d.arquivo, 'utf8'), '');
    } finally { rmSync(d.raiz, { recursive: true, force: true }); }
  });
});

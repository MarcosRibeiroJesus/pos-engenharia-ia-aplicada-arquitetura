// T011: fixtures gravadas dos CLIs e tabela de flags confirmadas (RF-116, RF-122, RF-101, RF-129; Art. III e VIII).
// Offline: só lê arquivos do repositório; nenhum CLI é executado aqui (RNF-105).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encontrarSensiveis } from '../../../packages/sdd-harness/scripts/gravar-cli.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const DIR_FIXTURES = join(AQUI, 'fixtures', 'cli');
const RAIZ = resolve(AQUI, '..', '..', '..');
const FLAGS_MD = join(RAIZ, 'specs', '00-sdd-harness-multiagente', 'flags-confirmadas.md');

const CLIS = ['claude', 'codex', 'agy', 'copilot', 'gh'];
const AGENTES_EXECUCAO = ['claude', 'codex', 'agy', 'copilot'];
const ASPECTOS = ['perfil_restrito', 'perfil_amplo', 'negar_push_remote_gh', 'lista_permissao_git', 'desligar_mcp'];
const STATUS = ['confirmado', 'sem_flag', 'nao_verificado'];

function listarJson(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((nome) => {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) return listarJson(caminho);
    return nome.endsWith('.json') ? [caminho] : [];
  });
}

function lerFixture(caminho) {
  return JSON.parse(readFileSync(caminho, 'utf8'));
}

function fixturesDe(agente) {
  return listarJson(join(DIR_FIXTURES, agente));
}

test('existe ao menos uma fixture para cada um dos cinco CLIs', () => {
  for (const cli of CLIS) {
    assert.ok(fixturesDe(cli).length > 0, `falta fixture de ${cli} em test/fixtures/cli/${cli}/`);
  }
});

test('toda fixture tem origem real|sintetica, versão do CLI e campos do gravador', () => {
  const todas = listarJson(DIR_FIXTURES);
  assert.ok(todas.length > 0, 'nenhuma fixture em test/fixtures/cli/');
  for (const caminho of todas) {
    const nome = relative(DIR_FIXTURES, caminho);
    const f = lerFixture(caminho);
    assert.ok(['real', 'sintetica'].includes(f.origem), `${nome}: origem inválida (${f.origem})`);
    assert.equal(typeof f.versaoCli, 'string', `${nome}: versaoCli ausente`);
    assert.ok(f.versaoCli.trim().length > 0, `${nome}: versaoCli vazia`);
    assert.ok(Array.isArray(f.argv) && f.argv.every((a) => typeof a === 'string'), `${nome}: argv inválido`);
    assert.equal(typeof f.stdout, 'string', `${nome}: stdout ausente`);
    assert.equal(typeof f.stderr, 'string', `${nome}: stderr ausente`);
    assert.ok(f.codigo === null || Number.isInteger(f.codigo), `${nome}: codigo inválido`);
  }
});

test('nenhuma fixture contém dado sensível (passa pelo detector do gravador)', () => {
  for (const caminho of listarJson(DIR_FIXTURES)) {
    const nome = relative(DIR_FIXTURES, caminho);
    const bruto = readFileSync(caminho, 'utf8');
    const f = JSON.parse(bruto);
    const campos = [f.versaoCli, f.stdout, f.stderr, ...f.argv];
    const achados = [...new Set(campos.flatMap((c) => encontrarSensiveis(c)))];
    assert.deepEqual(achados, [], `${nome}: dado sensível encontrado (${achados.join(', ')})`);
    assert.doesNotMatch(bruto, /claude\.ai\/[^\s"]*(session_|chat\/)/, `${nome}: link de sessão`);
  }
});

test('cada agente de execução tem a fixture de cota esgotada (sintetica quando não houve gravação real)', () => {
  for (const agente of AGENTES_EXECUCAO) {
    const caminho = join(DIR_FIXTURES, agente, 'cota_esgotada.json');
    assert.ok(existsSync(caminho), `falta ${agente}/cota_esgotada.json`);
    assert.ok(['real', 'sintetica'].includes(lerFixture(caminho).origem));
  }
});

function linhasDePermissao() {
  assert.ok(existsSync(FLAGS_MD), 'falta specs/00-sdd-harness-multiagente/flags-confirmadas.md');
  const texto = readFileSync(FLAGS_MD, 'utf8');
  const inicio = texto.indexOf('## Permissão dos agentes de execução');
  assert.ok(inicio >= 0, 'flags-confirmadas.md sem a seção "## Permissão dos agentes de execução"');
  const resto = texto.slice(inicio + 3);
  const fim = resto.search(/\n## /);
  const secao = fim >= 0 ? resto.slice(0, fim) : resto;
  return secao
    .split(/\r?\n/)
    .filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l))
    .map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
    .filter((cols) => AGENTES_EXECUCAO.includes(cols[0]));
}

test('flags-confirmadas.md tem, por agente de execução, cada aspecto de permissão com status e fonte', () => {
  const linhas = linhasDePermissao();
  for (const agente of AGENTES_EXECUCAO) {
    for (const aspecto of ASPECTOS) {
      const linha = linhas.find((c) => c[0] === agente && c[1] === aspecto);
      assert.ok(linha, `flags-confirmadas.md: falta a linha ${agente} · ${aspecto}`);
      assert.ok(linha.length >= 9, `${agente} · ${aspecto}: tabela com colunas a menos`);
      const [, , status, forma, comando, versao, data, fonte] = linha;
      assert.ok(STATUS.includes(status), `${agente} · ${aspecto}: status inválido (${status})`);
      assert.ok(forma && comando && versao && fonte, `${agente} · ${aspecto}: forma, comando, versão ou fonte vazios`);
      assert.match(data, /^\d{4}-\d{2}-\d{2}$/, `${agente} · ${aspecto}: data inválida`);
    }
  }
});

test('linha sem confirmação (sem_flag ou nao_verificado) aponta para uma fixture sintetica do agente', () => {
  for (const [agente, aspecto, status, , , , , , fixture] of linhasDePermissao()) {
    if (status === 'confirmado') continue;
    const rel = (fixture ?? '').replace(/`/g, '');
    assert.ok(rel.startsWith(`${agente}/`), `${agente} · ${aspecto}: fixture deve ser ${agente}/<cenario>.json`);
    const caminho = join(DIR_FIXTURES, rel);
    assert.ok(existsSync(caminho), `${agente} · ${aspecto}: fixture ${rel} não existe`);
    assert.equal(lerFixture(caminho).origem, 'sintetica', `${agente} · ${aspecto}: ${rel} deve ser sintetica`);
  }
});

test('linha confirmada que cita fixture aponta para gravação real do agente', () => {
  for (const [agente, aspecto, status, , , , , , fixture] of linhasDePermissao()) {
    if (status !== 'confirmado') continue;
    const rel = (fixture ?? '').replace(/`/g, '');
    if (!rel || rel === '—') continue;
    const caminho = join(DIR_FIXTURES, rel);
    assert.ok(rel.startsWith(`${agente}/`) && existsSync(caminho), `${agente} · ${aspecto}: fixture ${rel} não existe`);
    assert.equal(lerFixture(caminho).origem, 'real', `${agente} · ${aspecto}: ${rel} deve ser real`);
  }
});

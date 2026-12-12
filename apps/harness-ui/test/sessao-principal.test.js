import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { criarSessaoPrincipal } from '../src/sessao-principal.js';
import { criarEstadoLocal } from '../src/estado-projeto.js';
import { criarMotorGravado } from '../src/motor-chat/motor-gravado.js';

const PROJ = 'o/r';
function cenario(opts = {}) {
  const repo = mkdtempSync(join(tmpdir(), 'sddh-sp-repo-'));
  const home = mkdtempSync(join(tmpdir(), 'sddh-sp-home-'));
  mkdirSync(join(repo, 'docs'));
  writeFileSync(join(repo, 'docs', 'a.md'), 'conteudo-a');
  const estado = criarEstadoLocal({ homeDir: home });
  const motor = opts.motor ?? criarMotorGravado(opts.roteiro ? { roteiro: opts.roteiro } : {});
  const sessao = criarSessaoPrincipal({ motor, estado, projetoId: PROJ, raiz: repo });
  return { repo, home, estado, motor, sessao };
}

test('enviar guarda session_id e o chat no estado local, fora do repositório', async () => {
  const { sessao, estado, repo } = cenario();
  const r = await sessao.enviar('olá');
  assert.equal(r.ok, true);
  const s = await estado.carregar(PROJ, 'sessao.json');
  assert.equal(s.session_id, r.sessionId);
  const chat = await estado.lerChat(PROJ);
  assert.equal(chat.length, 2);
  assert.equal(chat[0].papel, 'usuario');
  assert.equal(chat[0].texto, 'olá');
  assert.equal(chat[1].papel, 'assistente');
  assert.equal(existsSync(join(repo, '.harness')), false);
  assert.equal(readdirSync(repo).includes('chat.jsonl'), false);
});

test('segundo envio retoma com o session_id guardado', async () => {
  let visto;
  const motor = { async enviar(p) { visto = p; return { ok: true, sessionId: 's1', texto: 'x' }; } };
  const { sessao } = cenario({ motor });
  await sessao.enviar('um');
  assert.equal(visto.sessionId, undefined);
  await sessao.enviar('dois');
  assert.equal(visto.sessionId, 's1');
});

test('aviso de session_id novo grava o novo', async () => {
  const motor = { async enviar() { return { ok: true, sessionId: 'novo', texto: 'x', aviso: 'diferente' }; } };
  const { sessao, estado } = cenario({ motor });
  const r = await sessao.enviar('oi');
  assert.equal(r.aviso, 'diferente');
  assert.equal((await estado.carregar(PROJ, 'sessao.json')).session_id, 'novo');
});

test('erro do motor é repassado como valor, sem exceção, e não grava session_id', async () => {
  const motor = { async enviar() { return { ok: false, categoria: 'cota_esgotada', retentavel: false, mensagem: 'cota' }; } };
  const { sessao, estado } = cenario({ motor });
  const r = await sessao.enviar('oi');
  assert.deepEqual(r, { ok: false, categoria: 'cota_esgotada', retentavel: false, mensagem: 'cota' });
  assert.notEqual((await estado.carregar(PROJ, 'sessao.json'))?.session_id, 'x');
});

test('texto colado e arquivo do repositório entram no contexto enviado ao motor', async () => {
  let visto;
  const motor = { async enviar(p) { visto = p; return { ok: true, sessionId: 's', texto: 'ok' }; } };
  const { sessao } = cenario({ motor });
  sessao.colarTexto('trecho colado');
  const a = await sessao.indicarArquivo('docs/a.md');
  assert.equal(a.ok, true);
  assert.equal(sessao.contexto().length, 2);
  await sessao.enviar('pergunta');
  assert.match(visto.mensagem, /trecho colado/);
  assert.match(visto.mensagem, /conteudo-a/);
  assert.match(visto.mensagem, /pergunta/);
});

test('caminhos fora do repositório são recusados: .., absoluto e link simbólico', async () => {
  const { sessao, repo } = cenario();
  const fora = mkdtempSync(join(tmpdir(), 'sddh-sp-fora-'));
  writeFileSync(join(fora, 'x.txt'), 'segredo');
  const tentativas = ['../x.txt', 'docs/../../x.txt', resolve(fora, 'x.txt')];
  let linkOk = true;
  try {
    symlinkSync(fora, join(repo, 'lnk'), 'junction');
    symlinkSync(join(fora, 'x.txt'), join(repo, 'arq-lnk'));
  } catch { linkOk = false; }
  if (linkOk) tentativas.push('arq-lnk', 'lnk/x.txt');
  for (const t of tentativas) {
    const r = await sessao.indicarArquivo(t);
    assert.equal(r.ok, false, t);
    assert.equal(r.categoria, 'validacao', t);
    assert.equal(r.retentavel, false, t);
  }
  assert.equal(sessao.contexto().length, 0);
});

test('arquivo inexistente é recusado com erro estruturado', async () => {
  const { sessao } = cenario();
  const r = await sessao.indicarArquivo('docs/nao-existe.md');
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'validacao');
});

// ---- T053: grill uma pergunta por vez e geração de spec e plano (RF-110, RF-111, RNF-107) ----
import { readFileSync, readdirSync as lerDir } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { criarStore } from '../src/harness-store/index.js';
import { criarPlano } from '../src/plano.js';
import { criarGrill } from '../src/grill.js';

async function cenarioGrill(roteiro) {
  const c = cenario({ roteiro });
  const dirHarness = join(c.repo, '.harness');
  const store = criarStore({ dirHarness, dono: 'teste', auditar: async () => {} });
  const plano = criarPlano({ store });
  const chamadas = [];
  const motor = { async enviar(p) { chamadas.push(p); return c.motor.enviar(p); } };
  const sessao = criarSessaoPrincipal({ motor, estado: c.estado, projetoId: PROJ, raiz: c.repo });
  const grill = criarGrill({ sessao, plano });
  return { ...c, plano, grill, chamadas };
}

test('grill: a 2ª pergunta só sai depois de a 1ª ser respondida ou pulada', async () => {
  const c = await cenarioGrill(['grill_pergunta1', 'grill_pergunta2', 'grill_pergunta2']);
  const p1 = await c.grill.proximaPergunta();
  assert.equal(p1.ok, true);
  assert.match(p1.pergunta, /usa o sistema/i);
  const bloqueada = await c.grill.proximaPergunta();
  assert.equal(bloqueada.ok, false);
  assert.equal(bloqueada.categoria, 'validacao');
  assert.equal(c.chamadas.length, 1); // nem chamou o motor
  assert.equal((await c.grill.responder('Equipe interna.')).ok, true);
  const p2 = await c.grill.proximaPergunta();
  assert.equal(p2.ok, true);
  assert.match(p2.pergunta, /custo/i);
  assert.equal((await c.grill.pularPergunta()).ok, true);
  assert.equal((await c.grill.proximaPergunta()).ok, true);
});

test('grill: resposta sem pergunta pendente é recusada', async () => {
  const c = await cenarioGrill(['grill_pergunta1']);
  const r = await c.grill.responder('x');
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'validacao');
});

test('grill: resposta do motor com duas perguntas usa só a primeira', async () => {
  const c = await cenarioGrill(['grill_duas_perguntas']);
  const p = await c.grill.proximaPergunta();
  assert.equal(p.ok, true);
  assert.equal(p.pergunta, 'Quem são os usuários?');
});

test('grill.md grava perguntas e respostas em ordem pelo store; pulada fica marcada', async () => {
  const c = await cenarioGrill(['grill_pergunta1', 'grill_pergunta2']);
  await c.grill.proximaPergunta();
  await c.grill.responder('Equipe interna.');
  await c.grill.proximaPergunta();
  await c.grill.pularPergunta();
  const md = await c.plano.ler('grill');
  const i1 = md.indexOf('Quem usa o sistema');
  const i2 = md.indexOf('Equipe interna.');
  const i3 = md.indexOf('Qual é o limite de custo');
  assert.ok(i1 >= 0 && i1 < i2 && i2 < i3, md);
  assert.match(md, /pulada/i);
});

test('gerar grava spec.md e plan.md pelo store, com no máximo 3 chamadas ao motor', async () => {
  const c = await cenarioGrill(['gerar_spec', 'gerar_plano']);
  const r = await c.grill.gerar();
  assert.equal(r.ok, true);
  assert.match(await c.plano.ler('spec'), /Especificação/);
  assert.match(await c.plano.ler('plano'), /Plano/);
  assert.ok(c.chamadas.length <= 3);
  assert.ok(c.chamadas.every((x) => x.esquema), 'toda chamada estruturada leva esquema');
});

test('gerar: saída fora do esquema devolve erro e não grava nada', async () => {
  const c = await cenarioGrill(['gerar_spec', 'fora_do_esquema']);
  const r = await c.grill.gerar();
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'fora_do_esquema');
  assert.equal(await c.plano.ler('spec'), null);
  assert.equal(await c.plano.ler('plano'), null);
});

test('gerar: erro do motor é repassado como valor e nada é gravado', async () => {
  const c = await cenarioGrill(['autenticacao']);
  const r = await c.grill.gerar();
  assert.equal(r.ok, false);
  assert.equal(r.categoria, 'autenticacao');
  assert.equal(await c.plano.ler('spec'), null);
});

test('prompts neutros: sem termos da pós', () => {
  const dir = fileURLToPath(new URL('../src/prompts/', import.meta.url));
  const arquivos = lerDir(dir).filter((f) => f.endsWith('.md'));
  assert.ok(arquivos.length >= 3);
  const proibidos = /pós|\bpos-|D-0\d|disciplina|marcos|assinatura|ccar/i;
  for (const f of arquivos) assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), proibidos, f);
});

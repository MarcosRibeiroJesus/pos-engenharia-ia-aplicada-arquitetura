// T023 · detector de segredos (RNF-101, Art. IV, ADR-0004 item 4).
// Todos os exemplos de segredo são SINTÉTICOS e montados em tempo de teste
// (concatenação + gerador determinístico). Nenhum literal com formato de
// segredo existe neste arquivo, para a varredura de segredos do repositório
// (gitleaks) não alertar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PADROES, detectarSegredos, garantirSemSegredo, escreverSemSegredo, ErroSegredo,
} from '../src/harness-store/segredos.js';

const MAIUSC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MINUSC = 'abcdefghijklmnopqrstuvwxyz';
const DIGITOS = '0123456789';
const ALFANUM = MAIUSC + MINUSC + DIGITOS;

// Gerador determinístico (LCG): mesmo resultado a cada execução, sem literal.
function gerar(alfabeto, n, semente = 7) {
  let s = semente;
  let out = '';
  for (let i = 0; i < n; i += 1) {
    s = (s * 1103515245 + 12345) % 2147483648;
    out += alfabeto[s % alfabeto.length];
  }
  return out;
}

const traco5 = '-'.repeat(5);
const SINTETICOS = {
  anthropic: ['sk', 'ant', 'api03', gerar(ALFANUM + '_-', 93, 1)].join('-'),
  openai: ['sk', 'proj', gerar(ALFANUM + '_-', 48, 2)].join('-'),
  google: 'AI' + 'za' + gerar(ALFANUM + '_-', 35, 3),
  'github-classico': 'gh' + 'p_' + gerar(ALFANUM, 36, 4),
  'github-oauth': 'gh' + 'o_' + gerar(ALFANUM, 36, 5),
  'github-fine-grained': 'github' + '_pat_' + gerar(ALFANUM, 22, 6) + '_' + gerar(ALFANUM, 59, 8),
  'aws-chave-acesso': 'AK' + 'IA' + gerar(MAIUSC + DIGITOS, 16, 9),
  'pem-chave-privada': traco5 + 'BEGIN RSA ' + 'PRIVATE KEY' + traco5 + '\n'
    + gerar(ALFANUM, 64, 10) + '\n' + traco5 + 'END RSA ' + 'PRIVATE KEY' + traco5,
};
const valorSintetico = (semente) => gerar(ALFANUM, 24, semente);

test('a tabela cobre todos os padrões exigidos pelo RNF-101', () => {
  const ids = PADROES.map((p) => p.id).sort();
  for (const id of [...Object.keys(SINTETICOS), 'campo-json-nomeado']) {
    assert.ok(ids.includes(id), `padrão ausente: ${id}`);
  }
});

for (const [padrao, segredo] of Object.entries(SINTETICOS)) {
  test(`recusa exemplo sintético do padrão ${padrao}, sem citar o valor`, () => {
    const conteudo = `# Handoff\n\nContexto do projeto. ${segredo} fim.\n`;
    const achados = detectarSegredos(conteudo, { caminho: 'handoff.md' });
    assert.ok(achados.some((a) => a.padrao === padrao), JSON.stringify(achados));
    assert.ok(!JSON.stringify(achados).includes(segredo));
    assert.ok(achados.every((a) => Number.isInteger(a.posicao) && a.posicao >= 0));

    assert.throws(() => garantirSemSegredo(conteudo, { caminho: 'handoff.md' }), (erro) => {
      assert.ok(erro instanceof ErroSegredo);
      assert.equal(erro.codigo, 'segredo_detectado');
      assert.equal(erro.categoria, 'segredo');
      assert.equal(erro.retentavel, false);
      assert.match(erro.message, new RegExp(padrao));
      assert.match(erro.message, /handoff\.md/);
      // Orientação: registrar só onde o segredo fica.
      assert.match(erro.message, /env:|cofre:/);
      for (const texto of [erro.message, String(erro.stack), JSON.stringify(erro), JSON.stringify(erro.paraResposta())]) {
        assert.ok(!texto.includes(segredo), 'o valor do segredo vazou no erro');
      }
      return true;
    });
  });
}

test('chave Anthropic é classificada como anthropic, não como openai', () => {
  const achados = detectarSegredos(SINTETICOS.anthropic);
  assert.deepEqual(achados.map((a) => a.padrao), ['anthropic']);
});

for (const nome of ['token', 'githubToken', 'client_secret', 'senha', 'password', 'apiKey', 'api_key', 'OPENAI-APIKEY']) {
  test(`campo JSON "${nome}" com valor literal é recusado`, () => {
    const conteudo = JSON.stringify({ agente: 'codex', credenciais: { [nome]: valorSintetico(11) } }, null, 2);
    const achados = detectarSegredos(conteudo, { caminho: 'config.json' });
    assert.equal(achados.length, 1, JSON.stringify(achados));
    assert.equal(achados[0].padrao, 'campo-json-nomeado');
    assert.equal(achados[0].campo, `credenciais.${nome}`);
    assert.ok(!JSON.stringify(achados).includes(valorSintetico(11)));
  });
}

test('campos JSON com referência env: ou cofre: são aceitos', () => {
  const conteudo = JSON.stringify({
    token: 'env:GITHUB_TOKEN',
    apiKey: 'env:ANTHROPIC_API_KEY',
    senha: 'cofre:gerenciador de senhas pessoal',
    credenciais: [{ client_secret: 'cofre:item do projeto' }],
  });
  assert.deepEqual(detectarSegredos(conteudo), []);
  assert.doesNotThrow(() => garantirSemSegredo(conteudo, { caminho: 'config.json' }));
});

test('campo nomeado dentro de JSONL (eventos) também é recusado', () => {
  const conteudo = [
    JSON.stringify({ tipo: 'inicio', em: '2026-12-12T10:00:00Z' }),
    JSON.stringify({ tipo: 'auth', password: valorSintetico(12) }),
    '',
  ].join('\n');
  const achados = detectarSegredos(conteudo, { caminho: 'eventos.jsonl' });
  assert.deepEqual(achados.map((a) => [a.padrao, a.campo]), [['campo-json-nomeado', 'password']]);
});

test('campo nomeado em trecho JSON dentro de Markdown também é recusado', () => {
  const conteudo = '# Notas\n\n```json\n{ "secret": "' + valorSintetico(13) + '" }\n```\n';
  const achados = detectarSegredos(conteudo, { caminho: 'notas.md' });
  assert.deepEqual(achados.map((a) => [a.padrao, a.campo]), [['campo-json-nomeado', 'secret']]);
});

test('conteúdo comum, contagem numérica de tokens e valor vazio não são achados', () => {
  const conteudo = JSON.stringify({
    titulo: 'Plano da tarefa T-001',
    tokens: 1234,
    tokensEntrada: 500,
    maxTokens: '4096',
    senha: '',
    descricao: 'Use a variável ANTHROPIC_API_KEY no ambiente, nunca no arquivo.',
  });
  assert.deepEqual(detectarSegredos(conteudo), []);
  assert.deepEqual(detectarSegredos('# Handoff\n\nNada sensível aqui. sk-learn e ghp são só palavras.\n'), []);
});

test('aceita objeto e Buffer além de texto', () => {
  assert.equal(detectarSegredos({ token: valorSintetico(14) })[0].campo, 'token');
  assert.equal(detectarSegredos(Buffer.from(SINTETICOS.google))[0].padrao, 'google');
});

// Falsos positivos conhecidos (documentados, ADR-0004 "Consequências"):
// o detector é conservador e recusa; o contorno é renomear o campo ou tirar o
// exemplo do texto. Recusar a mais custa uma edição; gravar a menos vaza.
test('FALSO POSITIVO conhecido: a chave de exemplo da documentação AWS é recusada', () => {
  const exemploDocAws = 'AK' + 'IA' + 'IOSFODNN7' + 'EXAMPLE';
  assert.deepEqual(detectarSegredos(`exemplo ${exemploDocAws}`).map((a) => a.padrao), ['aws-chave-acesso']);
});

test('FALSO POSITIVO conhecido: campo cujo nome contém "token" com texto não secreto é recusado', () => {
  const achados = detectarSegredos(JSON.stringify({ tokenizer: 'cl100k_base' }));
  assert.deepEqual(achados.map((a) => [a.padrao, a.campo]), [['campo-json-nomeado', 'tokenizer']]);
});

test('nenhum arquivo nem temporário chega ao disco quando o valor é recusado', () => {
  const dir = mkdtempSync(join(tmpdir(), 'segredos-'));
  try {
    const chamadas = [];
    const escrever = (conteudo) => {
      chamadas.push(conteudo);
      writeFileSync(join(dir, 'tmp-escrita'), conteudo);
      writeFileSync(join(dir, 'handoff.md'), conteudo);
    };
    for (const segredo of Object.values(SINTETICOS)) {
      assert.throws(
        () => escreverSemSegredo(`texto ${segredo}`, { caminho: 'handoff.md', escrever }),
        ErroSegredo,
      );
    }
    assert.throws(
      () => escreverSemSegredo(JSON.stringify({ apikey: valorSintetico(15) }), { caminho: 'c.json', escrever }),
      ErroSegredo,
    );
    assert.equal(chamadas.length, 0, 'a escrita foi chamada apesar do segredo');
    assert.deepEqual(readdirSync(dir), []);

    // Conteúdo limpo segue para a escrita, uma única vez, sem alteração.
    const limpo = JSON.stringify({ token: 'env:GITHUB_TOKEN' });
    escreverSemSegredo(limpo, { caminho: 'c.json', escrever });
    assert.deepEqual(chamadas, [limpo]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('escreverSemSegredo devolve o resultado da escrita e exige a função de escrita', async () => {
  assert.equal(escreverSemSegredo('ok', { escrever: () => 42 }), 42);
  assert.equal(await escreverSemSegredo('ok', { escrever: async () => 'feito' }), 'feito');
  assert.throws(() => escreverSemSegredo('ok', {}), TypeError);
});

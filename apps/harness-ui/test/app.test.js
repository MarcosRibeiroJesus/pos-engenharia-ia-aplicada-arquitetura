// Funções puras de public/app.js (T082 a T085, RF-127, RF-128, RF-108). O bloco entre os marcadores
// `@puro` não toca DOM, rede nem relógio: é carregado aqui sem navegador, por node:test.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fonte = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const bloco = /\/\* @puro:inicio \*\/([\s\S]*?)\/\* @puro:fim \*\//.exec(fonte);
assert.ok(bloco, 'public/app.js precisa ter o bloco entre /* @puro:inicio */ e /* @puro:fim */');
const T = new Function(`${bloco[1]}; return HarnessTelas;`)();

describe('navegação sem recarregar (RF-127)', () => {
  test('hash vira tela e tela vira hash; hash desconhecido cai em projeto', () => {
    assert.deepEqual([...T.TELAS], ['projeto', 'sessao', 'tarefas', 'memoria']);
    for (const t of T.TELAS) assert.equal(T.telaDoHash(T.hashDaTela(t)), t);
    assert.equal(T.telaDoHash('#/nada'), 'projeto');
    assert.equal(T.telaDoHash(''), 'projeto');
    assert.equal(T.telaDoHash('#/__proto__'), 'projeto');
  });
});

describe('estado da tela: vazio, carregando e erro (RF-127)', () => {
  test('carregando vence; erro vem antes do vazio; lista com itens é pronta', () => {
    assert.equal(T.estadoDaTela({ carregando: true, erro: 'x', itens: [1] }).fase, 'carregando');
    assert.equal(T.estadoDaTela({ erro: 'falhou', itens: [1] }).fase, 'erro');
    assert.equal(T.estadoDaTela({ erro: 'falhou' }).mensagem, 'falhou');
    assert.equal(T.estadoDaTela({ itens: [] }).fase, 'vazio');
    assert.equal(T.estadoDaTela({}).fase, 'vazio');
    assert.equal(T.estadoDaTela({ itens: [1] }).fase, 'pronto');
  });
});

describe('T082 tela Projeto (H6.a, RF-127)', () => {
  const resp = {
    ativoId: 'dono/app',
    erros: [{ fonte: 'gh', mensagem: 'gh ausente' }],
    projetos: [
      { id: 'dono/app', origem: 'github', caminho: 'C:/x/app', temHarness: true },
      { id: 'dono/outro', origem: 'github', temHarness: false },
      { id: 'pasta-local', origem: 'local', caminho: 'C:/y', temHarness: false },
    ],
  };

  test('marca o ativo e se tem .harness/', () => {
    const m = T.modeloProjetos(resp, '');
    assert.equal(m.fase, 'pronto');
    assert.equal(m.itens.length, 3);
    assert.equal(m.itens[0].ativo, true);
    assert.equal(m.itens[0].harness, 'com .harness/');
    assert.equal(m.itens[1].ativo, false);
    assert.equal(m.itens[1].harness, 'sem .harness/');
    assert.equal(m.itens[2].origem, 'local');
    assert.deepEqual(m.avisos, ['gh: gh ausente']);
  });

  test('busca local por id, sem diferenciar maiúsculas', () => {
    assert.deepEqual(T.modeloProjetos(resp, 'OUTRO').itens.map((i) => i.id), ['dono/outro']);
    assert.equal(T.modeloProjetos(resp, 'zzz').fase, 'vazio');
  });

  test('resposta vazia ou ausente dá vazio, sem quebrar', () => {
    assert.equal(T.modeloProjetos({ projetos: [] }, '').fase, 'vazio');
    assert.equal(T.modeloProjetos(null, '').fase, 'vazio');
  });

  test('corpos das rotas de escolher: github divide owner/repo, local exige caminho absoluto, novo valida o nome', () => {
    assert.deepEqual(T.corpoAtivarGithub('dono/app'), { owner: 'dono', repo: 'app' });
    assert.equal(T.corpoAtivarGithub('sem-barra'), null);
    assert.deepEqual(T.corpoAtivarLocal('C:\\pasta\\x'), { caminho: 'C:\\pasta\\x' });
    assert.deepEqual(T.corpoAtivarLocal('/home/x'), { caminho: '/home/x' });
    assert.equal(T.corpoAtivarLocal('relativo/x'), null);
    assert.deepEqual(T.corpoProjetoNovo('meu-app', true), { nome: 'meu-app', github: { criar: true } });
    assert.deepEqual(T.corpoProjetoNovo('meu-app', false), { nome: 'meu-app' });
    for (const ruim of ['', '..', '-x', 'a b', 'a/b', 'con', 'x'.repeat(101)]) assert.equal(T.corpoProjetoNovo(ruim, false), null, ruim);
  });
});

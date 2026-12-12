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

describe('T083 tela Sessão principal (H6.b, RF-127)', () => {
  test('chat: vazio sem mensagens, pronto com histórico em ordem, papéis normalizados', () => {
    assert.equal(T.modeloSessao(null).chat.fase, 'vazio');
    assert.equal(T.modeloSessao({ chat: [] }).chat.fase, 'vazio');
    const m = T.modeloSessao({
      chat: [{ papel: 'usuario', texto: 'oi', em: 1 }, { papel: 'assistente', texto: '<b>x</b>', em: 2 }, { papel: 'estranho', texto: 'y' }],
      contexto: [{ tipo: 'arquivo', caminho: 'a.md', tamanho: 10 }, { tipo: 'texto', tamanho: 5 }],
      grill: { pendente: 'Qual o escopo?', respondidas: 2 },
    });
    assert.equal(m.chat.fase, 'pronto');
    assert.deepEqual(m.chat.itens.map((i) => i.papel), ['usuario', 'assistente', 'sistema']);
    assert.equal(m.chat.itens[1].texto, '<b>x</b>'); // texto cru: quem desenha usa textContent
    assert.deepEqual(m.contexto, ['arquivo a.md (10)', 'texto colado (5)']);
    assert.deepEqual(m.grill, { pendente: 'Qual o escopo?', respondidas: 2 });
  });

  test('indicador do modelo principal vem da configuração, ou diz que não está definido', () => {
    assert.equal(T.indicadorPrincipal({ papeis: { principal: { agente: 'claude', modelo: 'opus' } } }), 'Principal: claude · opus');
    assert.equal(T.indicadorPrincipal({ papeis: {} }), 'Principal: não definido');
    assert.equal(T.indicadorPrincipal(null), 'Principal: não definido');
  });

  test('cada ação só chega à própria rota; aprovar exige confirmação explícita e só ela chega a /aprovar', () => {
    assert.deepEqual(T.requisicaoSessao('enviar', { mensagem: ' oi ' }), { rota: '/api/sessao/enviar', corpo: { mensagem: 'oi' } });
    assert.equal(T.requisicaoSessao('enviar', { mensagem: '   ' }), null);
    assert.deepEqual(T.requisicaoSessao('quebrar'), { rota: '/api/sessao/quebrar', corpo: {} });
    assert.deepEqual(T.requisicaoSessao('revisar'), { rota: '/api/sessao/revisar', corpo: {} });
    assert.deepEqual(T.requisicaoSessao('pular', { etapa: 'grill' }), { rota: '/api/sessao/pular', corpo: { etapa: 'grill' } });
    assert.equal(T.requisicaoSessao('pular', { etapa: 'aprovar' }), null);
    assert.deepEqual(T.requisicaoSessao('aprovar', { confirmado: true }), { rota: '/api/sessao/aprovar', corpo: { confirmar: true } });
    for (const confirmado of [undefined, false, 'true', 1, 'sim']) assert.equal(T.requisicaoSessao('aprovar', { confirmado }), null);
    assert.equal(T.requisicaoSessao('aprovar'), null);
    assert.equal(T.requisicaoSessao('desconhecida'), null);
    assert.equal(T.requisicaoSessao('__proto__'), null);
    const aprovam = T.ACOES_SESSAO.filter((a) => T.requisicaoSessao(a, { confirmado: true, mensagem: 'x', etapa: 'grill', texto: 'y' })?.rota.endsWith('/aprovar'));
    assert.deepEqual(aprovam, ['aprovar']);
  });

  test('resumos de quebra e de revisão', () => {
    assert.equal(T.resumoQuebra({ criadas: ['T-001', 'T-002'], recusadas: [{ indice: 3, erros: [{ arquivo: 'propostas', campo: 'criterios', regra: 'x' }] }] }),
      '2 tarefas criadas (T-001, T-002); 1 recusada');
    assert.equal(T.resumoQuebra({ criadas: [], recusadas: [] }), 'Nenhuma tarefa criada');
    assert.equal(T.resumoRevisao({ resultado: 'aprovado', itens: [1, 2] }), 'Revisão: aprovado (2 itens)');
    assert.equal(T.resumoRevisao({}), 'Revisão sem resultado');
  });

  test('situação da aprovação em texto', () => {
    assert.equal(T.textoAprovacao({ estado: 'valida', etapasPuladas: [] }), 'Plano aprovado');
    assert.equal(T.textoAprovacao({ estado: 'invalida' }), 'Aprovação inválida: spec ou plano mudou depois de aprovar');
    assert.equal(T.textoAprovacao({ estado: 'ausente' }), 'Plano ainda não aprovado');
    assert.equal(T.textoAprovacao({ estado: 'rascunho', etapasPuladas: [{ etapa: 'grill' }] }), 'Plano ainda não aprovado (puladas: grill)');
  });
});

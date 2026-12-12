import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aplicarApontadores, ARQUIVOS_APONTADORES, INICIO, FIM } from '../src/apontadores.js';

function repo() {
  return mkdtempSync(join(tmpdir(), 'apont-'));
}

test('arquivo inexistente e criado so com o bloco', () => {
  const d = repo();
  try {
    aplicarApontadores(d);
    for (const nome of ARQUIVOS_APONTADORES) {
      const txt = readFileSync(join(d, nome), 'utf8');
      assert.ok(txt.startsWith(INICIO));
      assert.ok(txt.trimEnd().endsWith(FIM));
      assert.equal(txt.split(INICIO).length, 2);
      assert.match(txt, /\.harness\/memory\/INDEX\.md/);
      assert.match(txt, /\.harness\/handoff\.md/);
    }
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('inicializar duas vezes gera o mesmo arquivo', () => {
  const d = repo();
  try {
    writeFileSync(join(d, 'CLAUDE.md'), '# Meu projeto\n\ntexto\n');
    aplicarApontadores(d);
    const a = readFileSync(join(d, 'CLAUDE.md'));
    const b2 = readFileSync(join(d, 'AGENTS.md'));
    aplicarApontadores(d);
    assert.deepEqual(readFileSync(join(d, 'CLAUDE.md')), a);
    assert.deepEqual(readFileSync(join(d, 'AGENTS.md')), b2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

for (const [rotulo, eol] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  test(`conteudo fora do bloco intacto byte a byte (${rotulo})`, () => {
    const d = repo();
    try {
      const antes = `# Titulo${eol}${eol}  texto com espaco e acento é${eol}`;
      const depois = `${eol}## Final${eol}fim sem quebra`;
      writeFileSync(join(d, 'CLAUDE.md'), antes + depois);
      aplicarApontadores(d);
      const novo = readFileSync(join(d, 'CLAUDE.md'), 'utf8');
      assert.ok(novo.startsWith(antes + depois + eol));
      assert.ok(novo.includes(INICIO + eol));
      if (eol === '\r\n') assert.ok(!/[^\r]\n/.test(novo.slice(novo.indexOf(INICIO))));
      // bloco antigo no meio: so o bloco muda
      const meio = `${antes}${INICIO}${eol}velho${eol}${FIM}${eol}${depois}`;
      writeFileSync(join(d, 'AGENTS.md'), meio);
      aplicarApontadores(d);
      const n2 = readFileSync(join(d, 'AGENTS.md'), 'utf8');
      assert.ok(n2.startsWith(antes + INICIO));
      assert.ok(n2.endsWith(FIM + eol + depois));
      assert.ok(!n2.includes('velho'));
      assert.equal(n2.split(INICIO).length, 2);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
}

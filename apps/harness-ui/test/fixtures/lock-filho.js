// Processo filho do teste `lock` (T022, RNF-102): disputa `.harness/.lock` com outro filho.
// Argumentos: <dirHarness> <dono> <iteracoes>. Espera a mensagem "ir" do pai (barreira) e então,
// em cada iteração, toma o lock, faz um ler-somar-gravar lento em `contador.txt` e libera.
// Sem exclusão mútua, as atualizações se perdem e o contador final fica menor que a soma.
import { readFile, writeFile, open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { adquirirLock } from '../../src/harness-store/lock.js';

const [dir, dono, n] = process.argv.slice(2);
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

async function rodar() {
  let sobreposicoes = 0;
  for (let i = 0; i < Number(n); i += 1) {
    const lock = await adquirirLock(dir, { dono, auditar: async () => {} });
    try {
      // Marca de seção crítica criada de forma exclusiva: se já existe, o outro processo está dentro.
      const marca = await open(join(dir, 'dentro'), 'wx').catch(() => null);
      if (!marca) sobreposicoes += 1;
      const arq = join(dir, 'contador.txt');
      const v = Number(await readFile(arq, 'utf8').catch(() => '0'));
      await pausa(3);
      await writeFile(arq, String(v + 1));
      if (marca) { await marca.close(); await rm(join(dir, 'dentro'), { force: true }); }
    } finally {
      await lock.liberar();
    }
  }
  return sobreposicoes;
}

process.on('message', (m) => {
  if (m !== 'ir') return;
  rodar().then(
    (sobreposicoes) => process.send({ ok: true, sobreposicoes }, () => process.exit(0)),
    (e) => process.send({ ok: false, erro: String(e?.stack ?? e), codigo: e?.codigo }, () => process.exit(1)),
  );
});
process.send('pronto');

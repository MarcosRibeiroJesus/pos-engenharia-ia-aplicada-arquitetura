// Processo filho do teste de integração do store (T024). Argumentos: <dirHarness> <dono> <iteracoes>.
// Espera "ir" do pai e grava `config.json` pelo store N vezes; cada versão é única e válida.
import { criarStore } from '../../src/harness-store/index.js';
import { versao } from './store-versao.js';

const [dir, dono, n] = process.argv.slice(2);

process.on('message', async (m) => {
  if (m !== 'ir') return;
  const store = criarStore({ dirHarness: dir, dono, auditar: async () => {} });
  try {
    for (let i = 0; i < Number(n); i += 1) await store.escrever('config.json', versao(dono, i));
    process.send({ ok: true }, () => process.exit(0));
  } catch (e) {
    process.send({ ok: false, erro: String(e?.stack ?? e), codigo: e?.codigo }, () => process.exit(1));
  }
});
process.send('pronto');

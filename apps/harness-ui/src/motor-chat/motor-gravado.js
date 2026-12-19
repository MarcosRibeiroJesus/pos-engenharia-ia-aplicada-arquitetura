// Motor gravado (T050, RF-122, RNF-105, Art. III): serve respostas de fixtures, sem chamar nenhum CLI.
// Fixtures reais do `claude -p` ficam em test/fixtures/cli/claude (T011); as de erro ainda
// não gravadas de execução real ficam em test/fixtures/motor-chat, marcadas `sintetica`.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { erro, interpretarExecucao, validarEnvio } from './interface.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ_FIXTURES = join(AQUI, '..', '..', 'test', 'fixtures');
const DIRS_PADRAO = [join(RAIZ_FIXTURES, 'cli', 'claude'), join(RAIZ_FIXTURES, 'motor-chat')];

function lerFixture(dirs, nome) {
  for (const dir of dirs) {
    const caminho = join(dir, `${nome}.json`);
    if (existsSync(caminho)) return JSON.parse(readFileSync(caminho, 'utf8'));
  }
  throw new Error(`fixture não gravada: ${nome}`);
}

// `roteiro`: nomes de fixtures consumidos em ordem. Sem roteiro, o 1º envio usa `ok` e
// o envio com session_id usa `resume_json_schema`; um session_id nunca emitido é sessão inexistente.
export function criarMotorGravado({ roteiro, dirs = DIRS_PADRAO } = {}) {
  const fila = roteiro ? [...roteiro] : null;
  const emitidas = new Set();

  return {
    async enviar({ sessionId, mensagem, esquema } = {}) {
      const invalido = validarEnvio({ mensagem });
      if (invalido) return invalido;

      let nome;
      if (fila) {
        nome = fila.shift();
        if (nome === undefined) throw new Error('roteiro do motor gravado esgotado');
      } else if (sessionId === undefined) {
        nome = 'ok';
      } else if (emitidas.has(sessionId)) {
        nome = 'resume_json_schema';
      } else {
        return interpretarExecucao(lerFixture(dirs, 'sessao_inexistente'), esquema) ?? erro('sessao_inexistente', '');
      }

      const resposta = interpretarExecucao(lerFixture(dirs, nome), esquema);
      if (resposta.ok && resposta.sessionId) emitidas.add(resposta.sessionId);
      return resposta;
    },
  };
}

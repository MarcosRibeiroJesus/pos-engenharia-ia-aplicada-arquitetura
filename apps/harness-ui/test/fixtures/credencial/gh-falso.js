// Reproduz a ordem de busca de token do gh: variáveis, depois hosts.yml em GH_CONFIG_DIR.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const env = process.env;
const viaVar = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'].some((k) => env[k]);
let viaArquivo = false;
if (env.GH_CONFIG_DIR) {
  const hosts = join(env.GH_CONFIG_DIR, 'hosts.yml');
  viaArquivo = existsSync(hosts) && /oauth_token|token/.test(readFileSync(hosts, 'utf8'));
}
if (viaVar || viaArquivo) { console.log('logado'); process.exit(0); }
console.log('não logado');
process.exit(1);

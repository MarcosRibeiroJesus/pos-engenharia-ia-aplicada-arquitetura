/**
 * Verificador das regras transversais da D03 (T012) sobre o plan (`terraform show -json`) e sobre o código.
 * Art. IV, Art. V, RNF-001, RNF-002, RF-022 · TT-SEC-01, TT-COST-02, TT-MCP-01, TH-PLAT-01.
 *
 * Por que um verificador próprio além do checkov: as regras D-044 (nada público), "servidor MCP sem estado"
 * e "consumo exclusivo via registro-produto" são do projeto e não existem como política pronta. Só olha
 * declarações com Effect "Allow": um Deny com Principal "*" (ex.: negar tráfego sem TLS) é o padrão
 * recomendado e não pode reprovar.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

export interface Violacao {
  regra: "TT-SEC-01" | "TT-COST-02" | "TT-MCP-01" | "TH-PLAT-01";
  recurso: string;
  mensagem: string;
}

/** Endereço do módulo da plataforma no plan da D03 (chamada `module "registro_produto"`, ADR-0004). */
const MODULO_PLATAFORMA = /^module\.registro_produto(\[[^\]]*\])?\./;

/** Chaves de condição que identificam conta; curinga nelas abre a política para qualquer conta (D-044). */
const CHAVES_CONTA = new Set(["aws:sourceaccount", "aws:principalaccount", "aws:resourceaccount", "aws:sourceowner"]);
const CHAVES_ARN = new Set(["aws:sourcearn", "aws:principalarn"]);

const NAT = new Set(["aws_nat_gateway"]);
const CACHE = /^aws_(elasticache_|memorydb_|dax_)/;
const CLUSTER = /(^|_)cluster$|^aws_opensearch_domain$|^aws_elasticsearch_domain$/;
const INSTANCIA = /^aws_instance$|_instance$|^aws_autoscaling_group$|^aws_sagemaker_endpoint$/;
/** Tipos que terminam em _instance mas não são computação ligada (sem custo fixo próprio). */
const INSTANCIA_ISENTA = new Set(["aws_service_discovery_instance"]);
const SESSAO = /sess(ao|oes|ion|ions)\b|sess(ao|ion)_?id|mcp[-_]?session/i;
const AGENTCORE = /^aws_bedrockagentcore_/;

/* ------------------------------------------------------------------ plan */

interface RecursoPlan {
  address: string;
  type: string;
  mode?: string;
  values?: Record<string, unknown>;
}

interface ModuloPlan {
  resources?: RecursoPlan[];
  child_modules?: ModuloPlan[];
}

function recursosDoPlan(plan: unknown): RecursoPlan[] {
  const raiz = (plan as { planned_values?: { root_module?: ModuloPlan } } | null)?.planned_values?.root_module;
  if (!raiz) throw new Error("plan sem planned_values.root_module: gere com `terraform show -json`");
  const saida: RecursoPlan[] = [];
  const visitar = (m: ModuloPlan): void => {
    for (const r of m.resources ?? []) if ((r.mode ?? "managed") === "managed") saida.push(r);
    for (const c of m.child_modules ?? []) visitar(c);
  };
  visitar(raiz);
  return saida;
}

function comoLista(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
}

type Politica = { caminho: string; doc: { Statement?: unknown } };

/** Acha todo documento de política IAM (string JSON com Statement) nos valores do recurso. */
function politicas(valor: unknown, caminho: string, saida: Politica[]): void {
  if (typeof valor === "string") {
    const t = valor.trim();
    if (t.startsWith("{") && t.includes("Statement")) {
      try {
        saida.push({ caminho, doc: JSON.parse(t) as { Statement?: unknown } });
      } catch {
        /* não é JSON: ignora */
      }
    }
  } else if (Array.isArray(valor)) {
    valor.forEach((v, i) => politicas(v, `${caminho}[${i}]`, saida));
  } else if (valor && typeof valor === "object") {
    for (const [k, v] of Object.entries(valor)) politicas(v, caminho ? `${caminho}.${k}` : k, saida);
  }
}

function principalPublico(principal: unknown): boolean {
  if (principal === "*") return true;
  if (principal && typeof principal === "object") {
    return comoLista((principal as Record<string, unknown>).AWS).some((p) => p === "*");
  }
  return false;
}

function verificarDeclaracoes(recurso: string, valores: Record<string, unknown>, out: Violacao[]): void {
  const docs: Politica[] = [];
  politicas(valores, "", docs);
  for (const { caminho, doc } of docs) {
    for (const st of comoLista(doc.Statement) as Array<Record<string, unknown>>) {
      if (st?.Effect !== "Allow") continue;
      const onde = `${recurso} (${caminho}${st.Sid ? `, Sid ${String(st.Sid)}` : ""})`;
      if (principalPublico(st.Principal)) {
        out.push({ regra: "TT-SEC-01", recurso: onde, mensagem: 'declaração Allow com Principal "*": acesso público é proibido (D-044, Art. IV)' });
      }
      if (comoLista(st.Action).includes("*") && comoLista(st.Resource).includes("*")) {
        out.push({ regra: "TT-SEC-01", recurso: onde, mensagem: 'declaração Allow com Action "*" com Resource "*": viola o menor privilégio (Art. IV)' });
      }
      const condicao = (st.Condition ?? {}) as Record<string, Record<string, unknown> | undefined>;
      for (const chaves of Object.values(condicao)) {
        for (const [chave, valor] of Object.entries(chaves ?? {})) {
          const k = chave.toLowerCase();
          for (const v of comoLista(valor).map(String)) {
            // no ARN, o campo da conta é o 5º (arn:partição:serviço:região:conta:recurso)
            const alvo = CHAVES_CONTA.has(k) ? v : CHAVES_ARN.has(k) ? (v.split(":")[4] ?? "") : "";
            if (/[*?]/.test(alvo)) {
              out.push({ regra: "TT-SEC-01", recurso: onde, mensagem: `curinga em condição de conta (${chave} = "${v}"): a política vale para qualquer conta (D-044)` });
            }
          }
        }
      }
    }
  }
}

function verificarTipo(recurso: string, tipo: string, valores: Record<string, unknown>, out: Violacao[]): void {
  if (NAT.has(tipo)) {
    out.push({ regra: "TT-COST-02", recurso, mensagem: "NAT Gateway é custo fixo ocioso; proibido sem ADR (Art. V)" });
  }
  // o default do provider para vpc_endpoint_type é Gateway (sem custo por hora)
  if (tipo === "aws_vpc_endpoint" && String(valores.vpc_endpoint_type ?? "Gateway") === "Interface") {
    out.push({ regra: "TT-COST-02", recurso, mensagem: "VPC endpoint do tipo Interface é cobrado por hora; proibido sem ADR (Art. V)" });
  }
  if (CACHE.test(tipo)) {
    out.push({ regra: "TT-MCP-01", recurso, mensagem: `cache de sessão (${tipo}): o servidor MCP 2026-07-28 é sem estado (RF-001)` });
  }
  if (CLUSTER.test(tipo)) {
    out.push({ regra: "TT-COST-02", recurso, mensagem: `cluster (${tipo}) é custo fixo ocioso; a D03 é serverless (Art. V)` });
  }
  if (INSTANCIA.test(tipo) && !INSTANCIA_ISENTA.has(tipo)) {
    out.push({ regra: "TT-COST-02", recurso, mensagem: `instância (${tipo}) é custo fixo ocioso; a D03 é serverless (Art. V)` });
  }
}

function verificarSessao(recurso: string, tipo: string, valores: Record<string, unknown>, out: Violacao[]): void {
  if (tipo !== "aws_dynamodb_table") return;
  const nomes = [valores.name, valores.hash_key, valores.range_key, ...comoLista(valores.attribute).map((a) => (a as { name?: unknown } | null)?.name)]
    .filter((x): x is string => typeof x === "string");
  const achado = nomes.find((n) => SESSAO.test(n));
  if (achado) {
    out.push({ regra: "TT-MCP-01", recurso, mensagem: `tabela de sessão ("${achado}"): o servidor MCP 2026-07-28 é sem estado, sem Mcp-Session-Id (RF-001)` });
  }
}

export function verificarPlan(plan: unknown): Violacao[] {
  const out: Violacao[] = [];
  for (const r of recursosDoPlan(plan)) {
    const valores = r.values ?? {};
    verificarDeclaracoes(r.address, valores, out);
    verificarTipo(r.address, r.type, valores, out);
    verificarSessao(r.address, r.type, valores, out);
    if (r.type === "aws_lambda_permission") {
      if (valores.principal === "*") {
        out.push({ regra: "TT-SEC-01", recurso: r.address, mensagem: 'aws_lambda_permission com Principal "*": só a role do gateway da plataforma pode invocar (D-044)' });
      }
      if (/[*?]/.test(String(valores.source_account ?? ""))) {
        out.push({ regra: "TT-SEC-01", recurso: r.address, mensagem: "curinga em condição de conta (source_account) na permissão da Lambda (D-044)" });
      }
    }
    if (r.type === "aws_lambda_function_url" && valores.authorization_type !== "AWS_IAM") {
      out.push({ regra: "TT-SEC-01", recurso: r.address, mensagem: `Function URL com authorization_type "${String(valores.authorization_type)}": exige AWS_IAM (D-044)` });
    }
    if (AGENTCORE.test(r.type) && !MODULO_PLATAFORMA.test(r.address)) {
      out.push({ regra: "TH-PLAT-01", recurso: r.address, mensagem: `recurso bruto ${r.type} fora do módulo registro-produto da plataforma (RF-022)` });
    }
  }
  return out;
}

/* ---------------------------------------------------------------- código */

const EXTENSOES = new Set([".tf", ".tfvars", ".hcl", ".ts", ".js", ".mjs", ".cjs", ".json", ".py", ".yml", ".yaml"]);
/** Fixtures e gravações guardam exemplos violadores de propósito; dependências e builds não são código do projeto. */
const PASTAS_IGNORADAS = new Set(["node_modules", ".terraform", "fixtures", "gravacoes", "dist"]);
/** Montado em partes para este arquivo não casar consigo mesmo. */
const ARN_BEDROCK = new RegExp("arn:aws:" + "bedrock");
const RECURSO_HCL = /^\s*resource\s+"([a-z0-9_]+)"\s+"([A-Za-z0-9_-]+)"/;

function arquivos(dir: string, saida: string[]): void {
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) {
      if (!PASTAS_IGNORADAS.has(nome)) arquivos(caminho, saida);
    } else if (EXTENSOES.has(extname(nome)) && nome !== "package-lock.json") {
      saida.push(caminho);
    }
  }
}

export function verificarCodigo(raiz: string): Violacao[] {
  const out: Violacao[] = [];
  const lista: string[] = [];
  arquivos(raiz, lista);
  for (const arq of lista.sort()) {
    const rel = relative(raiz, arq).split(sep).join("/");
    const daPlataforma = arq.split(sep).join("/").includes("plataforma/agentes/");
    const linhas = readFileSync(arq, "utf-8").split(/\r?\n/);
    linhas.forEach((linha, i) => {
      const onde = `${rel}:${i + 1}`;
      if (!daPlataforma && ARN_BEDROCK.test(linha)) {
        out.push({ regra: "TH-PLAT-01", recurso: onde, mensagem: "ARN do Bedrock hardcoded fora de fixtures gravadas: leia do contrato SSM v1 (RF-022)" });
      }
      if (/^\s*vpc_endpoint_type\s*=\s*"Interface"/.test(linha)) {
        out.push({ regra: "TT-COST-02", recurso: onde, mensagem: "VPC endpoint do tipo Interface é cobrado por hora; proibido sem ADR (Art. V)" });
      }
      const m = RECURSO_HCL.exec(linha);
      if (!m) return;
      const tipo = m[1] ?? "";
      const endereco = `${onde} (${tipo}.${m[2] ?? ""})`;
      if (AGENTCORE.test(tipo) && !daPlataforma) {
        out.push({ regra: "TH-PLAT-01", recurso: endereco, mensagem: `recurso bruto ${tipo} fora do módulo registro-produto da plataforma (RF-022)` });
      }
      // o tipo do endpoint é conferido linha a linha acima; aqui só tipos que já são violação por si
      if (tipo !== "aws_vpc_endpoint") verificarTipo(endereco, tipo, {}, out);
    });
  }
  return out;
}

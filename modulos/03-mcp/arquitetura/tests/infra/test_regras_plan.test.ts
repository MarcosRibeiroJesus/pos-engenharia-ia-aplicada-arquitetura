/**
 * T012 · Regras transversais de segurança, custo e isolamento da plataforma sobre o plan e o código da D03.
 * Art. IV, Art. V, RNF-001, RNF-002, RF-022 · TT-SEC-01, TT-COST-02, TT-MCP-01, TH-PLAT-01.
 *
 * Cada fixture violadora em `fixtures/` tem de reprovar com a regra e a mensagem esperadas; o plan
 * conforme e o esqueleto Terraform da T011 (`infra/terraform`) têm de passar sem violação.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { verificarCodigo, verificarPlan, type Violacao } from "./verificador-regras.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(AQUI, "fixtures");
const RAIZ_M = join(AQUI, "..", "..");

function plan(nome: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, "plan", nome), "utf-8"));
}

function resumo(v: Violacao[]): string {
  return v.map((x) => `${x.regra} ${x.recurso}: ${x.mensagem}`).join("\n");
}

const CASOS_PLAN: Array<{ fixture: string; regra: string; mensagem: RegExp }> = [
  // (1) D-044 (nada público), TT-SEC-01
  { fixture: "sec01-principal-estrela.json", regra: "TT-SEC-01", mensagem: /Principal "\*"/ },
  { fixture: "sec01-principal-aws-estrela.json", regra: "TT-SEC-01", mensagem: /Principal "\*"/ },
  { fixture: "sec01-condicao-conta-curinga.json", regra: "TT-SEC-01", mensagem: /curinga em condição de conta.*aws:SourceAccount/ },
  { fixture: "sec01-sourcearn-conta-curinga.json", regra: "TT-SEC-01", mensagem: /curinga em condição de conta.*aws:SourceArn/ },
  { fixture: "sec01-function-url-publica.json", regra: "TT-SEC-01", mensagem: /authorization_type "NONE"/ },
  // (2) menor privilégio
  { fixture: "iam-acao-recurso-estrela.json", regra: "TT-SEC-01", mensagem: /Action "\*" com Resource "\*"/ },
  // (3) TT-COST-02 (sem custo fixo ocioso)
  { fixture: "cost02-nat-gateway.json", regra: "TT-COST-02", mensagem: /NAT Gateway/ },
  { fixture: "cost02-endpoint-interface.json", regra: "TT-COST-02", mensagem: /VPC endpoint do tipo Interface/ },
  { fixture: "cost02-cluster.json", regra: "TT-COST-02", mensagem: /cluster/ },
  { fixture: "cost02-instancia.json", regra: "TT-COST-02", mensagem: /instância/ },
  // (4) TT-MCP-01 (servidor sem estado)
  { fixture: "mcp01-tabela-sessao.json", regra: "TT-MCP-01", mensagem: /tabela de sessão/ },
  { fixture: "mcp01-cache-sessao.json", regra: "TT-MCP-01", mensagem: /cache de sessão/ },
  // (5) TH-PLAT-01 (consumo exclusivo via registro-produto)
  { fixture: "plat01-agentcore-fora-do-modulo.json", regra: "TH-PLAT-01", mensagem: /fora do módulo registro-produto/ },
];

describe("verificador de plan (T012)", () => {
  it.each(CASOS_PLAN)("reprova $fixture com $regra", ({ fixture, regra, mensagem }) => {
    const violacoes = verificarPlan(plan(fixture));
    const daRegra = violacoes.filter((v) => v.regra === regra);
    expect(daRegra.length, `esperava violação ${regra} em ${fixture}; obtido:\n${resumo(violacoes)}`).toBeGreaterThan(0);
    expect(daRegra.some((v) => mensagem.test(v.mensagem)), resumo(daRegra)).toBe(true);
    for (const v of daRegra) {
      expect(v.recurso, "violação sem endereço do recurso").not.toBe("");
    }
  });

  it("aceita o plan conforme (Deny com Principal \"*\" para TLS, endpoint Gateway, AgentCore no módulo)", () => {
    const violacoes = verificarPlan(plan("conforme.json"));
    expect(violacoes, resumo(violacoes)).toEqual([]);
  });

  it("toda fixture violadora de plan está coberta por um caso", () => {
    // impede fixture órfã: fixture nova sem caso de teste vira falha (matriz regra → teste)
    const listadas = new Set(CASOS_PLAN.map((c) => c.fixture));
    const existentes = readdirPlan().filter((f) => f !== "conforme.json");
    expect(existentes.filter((f) => !listadas.has(f))).toEqual([]);
  });
});

describe("verificador de código (T012)", () => {
  it("reprova recurso bruto aws_bedrockagentcore_* fora do módulo da plataforma (TH-PLAT-01)", () => {
    const v = verificarCodigo(join(FIXTURES, "codigo", "plat01-agentcore-bruto"));
    expect(v.some((x) => x.regra === "TH-PLAT-01" && /aws_bedrockagentcore_gateway_target.*fora do módulo registro-produto/.test(x.mensagem)), resumo(v)).toBe(true);
  });

  it("reprova ARN do Bedrock escrito à mão fora de fixtures gravadas (TH-PLAT-01)", () => {
    const v = verificarCodigo(join(FIXTURES, "codigo", "plat01-arn-hardcoded"));
    expect(v.some((x) => x.regra === "TH-PLAT-01" && /ARN do Bedrock hardcoded/.test(x.mensagem) && /main\.tf:\d+/.test(x.recurso)), resumo(v)).toBe(true);
  });

  it("reprova NAT e endpoint de interface declarados no código (TT-COST-02)", () => {
    const v = verificarCodigo(join(FIXTURES, "codigo", "cost02-nat-no-codigo"));
    expect(v.some((x) => x.regra === "TT-COST-02" && /NAT Gateway/.test(x.mensagem)), resumo(v)).toBe(true);
    expect(v.some((x) => x.regra === "TT-COST-02" && /VPC endpoint do tipo Interface/.test(x.mensagem)), resumo(v)).toBe(true);
  });

  it("o esqueleto Terraform da T011 passa", () => {
    const v = verificarCodigo(join(RAIZ_M, "infra", "terraform"));
    expect(v, resumo(v)).toEqual([]);
  });

  it("o código da D03 fora de fixtures gravadas passa (TH-PLAT-01 no módulo inteiro)", () => {
    const v = verificarCodigo(RAIZ_M);
    expect(v, resumo(v)).toEqual([]);
  });
});

function readdirPlan(): string[] {
  return readdirSync(join(FIXTURES, "plan")).filter((f) => f.endsWith(".json"));
}

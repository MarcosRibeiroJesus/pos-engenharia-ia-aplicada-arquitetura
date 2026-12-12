# TT-PRE-01: nomes com prefixo 03-mcp-regras-cdb-, salvo as exceções do ADR-0006.
mock_provider "aws" {}

run "nomes_validos" {
  command = plan
  variables {
    nomes_planejados = [
      "03-mcp-regras-cdb-servidor",
      "p03_mcp_regras_cdb_leitura",
      "/00-plataforma-agentes/contrato/v1/produtos/03-mcp-regras-cdb",
    ]
  }
}

run "nome_fora_do_prefixo_reprova" {
  command = plan
  variables {
    nomes_planejados = ["servidor-mcp"]
  }
  expect_failures = [var.nomes_planejados]
}

# TT-TAG-01 (D-031): mesmos padrões da política de tags do Infracost.
mock_provider "aws" {}

run "tags_no_padrao_da_politica" {
  command = plan

  assert {
    condition     = var.projeto == "03-mcp-regras-cdb"
    error_message = "project deve ser a chave 03-mcp-regras-cdb."
  }
  assert {
    condition     = can(regex("^[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*$", var.projeto))
    error_message = "project fora do padrão NN-nome-em-kebab."
  }
  assert {
    condition = alltrue([for t in output.tags_dos_modulos : (
      can(regex("^[a-z0-9]+(-[a-z0-9]+)*$", t["module"]))
      && t["project"] == var.projeto
      && t["managed-by"] == "terraform"
    )])
    error_message = "Tags fora do padrão (Art. VI, D-031)."
  }
  assert {
    condition     = output.default_tags["project"] == "03-mcp-regras-cdb" && output.default_tags["managed-by"] == "terraform"
    error_message = "default_tags do provider devem trazer project e managed-by."
  }
}

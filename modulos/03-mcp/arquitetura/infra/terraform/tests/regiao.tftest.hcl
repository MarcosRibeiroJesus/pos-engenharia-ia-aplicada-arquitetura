# TT-REG-01: região fixa e state remoto com lock nativo do S3.
mock_provider "aws" {}

run "regiao_e_state" {
  command = plan

  assert {
    condition     = var.regiao == "us-east-1"
    error_message = "A região da D03 é us-east-1."
  }
  assert {
    condition     = can(regex("backend \"s3\" \\{[^}]*use_lockfile\\s*=\\s*true", file("${path.module}/versions.tf")))
    error_message = "versions.tf deve declarar backend s3 com use_lockfile = true."
  }
}

run "regiao_diferente_reprova" {
  command = plan
  variables {
    regiao = "sa-east-1"
  }
  expect_failures = [var.regiao]
}

run "teto_diario_igual_ao_estado" {
  command = plan
  assert {
    condition     = var.teto_diario_usd == 0.5
    error_message = "teto_diario_usd deve ser 0.50 (harness/estado.json, D-073)."
  }
}

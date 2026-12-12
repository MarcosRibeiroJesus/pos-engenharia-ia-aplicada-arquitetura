variable "projeto" {
  description = "Chave do projeto (harness/estado.json); vira a tag project e o prefixo dos nomes."
  type        = string
  default     = "03-mcp-regras-cdb"

  validation {
    condition     = can(regex("^[0-9]{2}-[a-z0-9]+(-[a-z0-9]+)*$", var.projeto))
    error_message = "projeto deve seguir NN-nome-em-kebab."
  }
}

variable "regiao" {
  description = "Região AWS da D03."
  type        = string
  default     = "us-east-1"

  validation {
    condition     = var.regiao == "us-east-1"
    error_message = "A D03 roda somente em us-east-1."
  }
}

variable "teto_diario_usd" {
  description = "Teto de custo de 24 h (igual a teto_diario_usd em harness/estado.json)."
  type        = number
  default     = 0.50
}

variable "nomes_planejados" {
  description = "Nomes de recursos a validar contra o prefixo (ADR-0006 lista as exceções)."
  type        = list(string)
  default     = []

  validation {
    condition = alltrue([for n in var.nomes_planejados : (
      startswith(n, "${var.projeto}-")
      || can(regex("^p03_mcp_regras_cdb_[a-z0-9_]+$", n))
      || n == "/00-plataforma-agentes/contrato/v1/produtos/${var.projeto}"
    )])
    error_message = "Nome fora do prefixo 03-mcp-regras-cdb- e fora das exceções do ADR-0006."
  }
}

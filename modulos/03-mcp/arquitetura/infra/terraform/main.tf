locals {
  default_tags = {
    project      = var.projeto
    "managed-by" = "terraform"
  }

  modulos = ["nucleo", "dados", "servidor-mcp", "agente", "observabilidade", "registro-produto"]

  # module em kebab; project e managed-by repetidos aqui só para o teste conferir o conjunto final.
  tags = {
    for m in local.modulos : m => merge(local.default_tags, { module = m })
  }
}

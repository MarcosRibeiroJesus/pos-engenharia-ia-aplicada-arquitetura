provider "aws" {
  region = var.regiao

  default_tags {
    tags = local.default_tags
  }
}

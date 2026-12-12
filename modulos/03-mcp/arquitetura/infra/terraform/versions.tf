terraform {
  required_version = ">= 1.11.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Backend parcial: bucket, key e region vêm de -backend-config (sem conta em literal).
  backend "s3" {
    use_lockfile = true
    encrypt      = true
  }
}

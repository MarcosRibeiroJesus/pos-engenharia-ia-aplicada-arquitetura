output "default_tags" {
  description = "Tags aplicadas pelo provider."
  value       = local.default_tags
}

output "tags_dos_modulos" {
  description = "Tags por módulo (project, module, managed-by)."
  value       = local.tags
}

# Fixture violadora sintética (T012, TH-PLAT-01): alvo do gateway criado direto, sem o módulo registro-produto.
resource "aws_bedrockagentcore_gateway_target" "direto" {
  name = "03-mcp-regras-cdb-alvo"
}

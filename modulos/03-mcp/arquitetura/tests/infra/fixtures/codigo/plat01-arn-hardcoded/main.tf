# Fixture violadora sintética (T012, TH-PLAT-01): ARN do perfil de inferência escrito à mão
# em vez de lido do contrato SSM v1. Conta de exemplo da documentação da AWS.
locals {
  perfil_arn = "arn:aws:bedrock:us-east-1:111122223333:application-inference-profile/exemplo"
}

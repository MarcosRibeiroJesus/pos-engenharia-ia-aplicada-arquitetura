# Fixture violadora sintética (T012, TT-COST-02): NAT e endpoint de interface declarados no código.
resource "aws_nat_gateway" "saida" {
  connectivity_type = "public"
}

resource "aws_vpc_endpoint" "ssm" {
  service_name      = "com.amazonaws.us-east-1.ssm"
  vpc_endpoint_type = "Interface"
}

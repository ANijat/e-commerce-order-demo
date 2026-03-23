# ─── API Gateway (REST) ──────────────────────────────────────────────────────

resource "aws_api_gateway_rest_api" "ecommerce" {
  name        = "E-Commerce API"
  description = "REST API for the e-commerce order processing system"

  endpoint_configuration {
    types = ["REGIONAL"]
  }
}

# ── /orders resource ─────────────────────────────────────────────────────────

resource "aws_api_gateway_resource" "orders" {
  rest_api_id = aws_api_gateway_rest_api.ecommerce.id
  parent_id   = aws_api_gateway_rest_api.ecommerce.root_resource_id
  path_part   = "orders"
}

# POST /orders → Order Service Lambda
resource "aws_api_gateway_method" "create_order" {
  rest_api_id   = aws_api_gateway_rest_api.ecommerce.id
  resource_id   = aws_api_gateway_resource.orders.id
  http_method   = "POST"
  authorization = "NONE" # In production: use COGNITO or CUSTOM authorizer
}

resource "aws_api_gateway_integration" "create_order" {
  rest_api_id             = aws_api_gateway_rest_api.ecommerce.id
  resource_id             = aws_api_gateway_resource.orders.id
  http_method             = aws_api_gateway_method.create_order.http_method
  type                    = "AWS_PROXY"
  integration_http_method = "POST"
  uri                     = aws_lambda_function.order_service.invoke_arn
}

# ── /orders/{orderId} resource ───────────────────────────────────────────────

resource "aws_api_gateway_resource" "single_order" {
  rest_api_id = aws_api_gateway_rest_api.ecommerce.id
  parent_id   = aws_api_gateway_resource.orders.id
  path_part   = "{orderId}"
}

# GET /orders/{orderId} → Get Order Lambda
resource "aws_api_gateway_method" "get_order" {
  rest_api_id   = aws_api_gateway_rest_api.ecommerce.id
  resource_id   = aws_api_gateway_resource.single_order.id
  http_method   = "GET"
  authorization = "NONE"

  request_parameters = {
    "method.request.path.orderId" = true
  }
}

resource "aws_api_gateway_integration" "get_order" {
  rest_api_id             = aws_api_gateway_rest_api.ecommerce.id
  resource_id             = aws_api_gateway_resource.single_order.id
  http_method             = aws_api_gateway_method.get_order.http_method
  type                    = "AWS_PROXY"
  integration_http_method = "POST"
  uri                     = aws_lambda_function.get_order_service.invoke_arn
}

# ── CORS (OPTIONS) ───────────────────────────────────────────────────────────

resource "aws_api_gateway_method" "orders_options" {
  rest_api_id   = aws_api_gateway_rest_api.ecommerce.id
  resource_id   = aws_api_gateway_resource.orders.id
  http_method   = "OPTIONS"
  authorization = "NONE"
}

resource "aws_api_gateway_integration" "orders_options" {
  rest_api_id = aws_api_gateway_rest_api.ecommerce.id
  resource_id = aws_api_gateway_resource.orders.id
  http_method = aws_api_gateway_method.orders_options.http_method
  type        = "MOCK"

  request_templates = {
    "application/json" = "{\"statusCode\": 200}"
  }
}

resource "aws_api_gateway_method_response" "orders_options" {
  rest_api_id = aws_api_gateway_rest_api.ecommerce.id
  resource_id = aws_api_gateway_resource.orders.id
  http_method = aws_api_gateway_method.orders_options.http_method
  status_code = "200"

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = true
    "method.response.header.Access-Control-Allow-Methods" = true
    "method.response.header.Access-Control-Allow-Origin"  = true
  }
}

resource "aws_api_gateway_integration_response" "orders_options" {
  rest_api_id = aws_api_gateway_rest_api.ecommerce.id
  resource_id = aws_api_gateway_resource.orders.id
  http_method = aws_api_gateway_method.orders_options.http_method
  status_code = aws_api_gateway_method_response.orders_options.status_code

  response_parameters = {
    "method.response.header.Access-Control-Allow-Headers" = "'Content-Type,Authorization,Idempotency-Key'"
    "method.response.header.Access-Control-Allow-Methods" = "'GET,POST,OPTIONS'"
    "method.response.header.Access-Control-Allow-Origin"  = "'*'"
  }
}

# ── Deployment & Stage ───────────────────────────────────────────────────────

resource "aws_api_gateway_deployment" "ecommerce" {
  rest_api_id = aws_api_gateway_rest_api.ecommerce.id

  depends_on = [
    aws_api_gateway_integration.create_order,
    aws_api_gateway_integration.get_order,
    aws_api_gateway_integration.orders_options,
  ]

  # Redeploy when any integration changes
  triggers = {
    redeployment = sha1(jsonencode([
      aws_api_gateway_resource.orders.id,
      aws_api_gateway_resource.single_order.id,
      aws_api_gateway_method.create_order.id,
      aws_api_gateway_method.get_order.id,
      aws_api_gateway_integration.create_order.id,
      aws_api_gateway_integration.get_order.id,
    ]))
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_api_gateway_stage" "v1" {
  deployment_id = aws_api_gateway_deployment.ecommerce.id
  rest_api_id   = aws_api_gateway_rest_api.ecommerce.id
  stage_name    = "v1"

  xray_tracing_enabled = true
}

# ── Lambda Permissions for API Gateway ───────────────────────────────────────

resource "aws_lambda_permission" "apigw_order_service" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.order_service.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.ecommerce.execution_arn}/*/*"
}

resource "aws_lambda_permission" "apigw_get_order_service" {
  statement_id  = "AllowAPIGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.get_order_service.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_api_gateway_rest_api.ecommerce.execution_arn}/*/*"
}

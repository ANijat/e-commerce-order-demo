# ─── Lambda Functions ────────────────────────────────────────────────────────

locals {
  shared_env = {
    ORDERS_TABLE   = aws_dynamodb_table.orders.name
    PRODUCTS_TABLE = aws_dynamodb_table.products.name
    EVENT_BUS_NAME = aws_cloudwatch_event_bus.ecommerce.name
  }
}

# ── Order Service ────────────────────────────────────────────────────────────

resource "aws_lambda_function" "order_service" {
  function_name = "order-service"
  role          = aws_iam_role.order_service.arn
  handler       = "dist/src/order-service/handler.handler"
  runtime       = var.lambda_runtime
  timeout       = var.lambda_timeout
  memory_size   = var.lambda_memory
  filename      = data.archive_file.lambda_zip.output_path

  tracing_config {
    mode = "Active"
  }

  environment {
    variables = local.shared_env
  }
}

# ── Get Order Service ────────────────────────────────────────────────────────

resource "aws_lambda_function" "get_order_service" {
  function_name = "get-order-service"
  role          = aws_iam_role.get_order_service.arn
  handler       = "dist/src/order-service/getOrder.handler"
  runtime       = var.lambda_runtime
  timeout       = var.lambda_timeout
  memory_size   = var.lambda_memory
  filename      = data.archive_file.lambda_zip.output_path

  tracing_config {
    mode = "Active"
  }

  environment {
    variables = local.shared_env
  }
}

# ── Invoice Service ──────────────────────────────────────────────────────────

resource "aws_lambda_function" "invoice_service" {
  function_name = "invoice-service"
  role          = aws_iam_role.invoice_service.arn
  handler       = "dist/src/invoice-service/handler.handler"
  runtime       = var.lambda_runtime
  timeout       = var.lambda_timeout
  memory_size   = var.lambda_memory
  filename      = data.archive_file.lambda_zip.output_path

  tracing_config {
    mode = "Active"
  }

  dead_letter_config {
    target_arn = aws_sqs_queue.invoice_dlq.arn
  }

  environment {
    variables = merge(local.shared_env, {
      INVOICE_BUCKET = aws_s3_bucket.invoices.id
    })
  }
}

# ── Payment Service ──────────────────────────────────────────────────────────

resource "aws_lambda_function" "payment_service" {
  function_name = "payment-service"
  role          = aws_iam_role.payment_service.arn
  handler       = "dist/src/payment-service/handler.handler"
  runtime       = var.lambda_runtime
  timeout       = var.lambda_timeout
  memory_size   = var.lambda_memory
  filename      = data.archive_file.lambda_zip.output_path

  tracing_config {
    mode = "Active"
  }

  dead_letter_config {
    target_arn = aws_sqs_queue.payment_dlq.arn
  }

  environment {
    variables = merge(local.shared_env, {
      STRIPE_SECRET_NAME = aws_secretsmanager_secret.stripe_key.name
    })
  }
}

# ── Shipment Service ─────────────────────────────────────────────────────────

resource "aws_lambda_function" "shipment_service" {
  function_name = "shipment-service"
  role          = aws_iam_role.shipment_service.arn
  handler       = "dist/src/shipment-service/handler.handler"
  runtime       = var.lambda_runtime
  timeout       = var.lambda_timeout
  memory_size   = var.lambda_memory
  filename      = data.archive_file.lambda_zip.output_path

  tracing_config {
    mode = "Active"
  }

  dead_letter_config {
    target_arn = aws_sqs_queue.shipment_dlq.arn
  }

  environment {
    variables = merge(local.shared_env, {
      FEDEX_SECRET_NAME = aws_secretsmanager_secret.fedex_key.name
    })
  }
}

# ── Notification Service ─────────────────────────────────────────────────────

resource "aws_lambda_function" "notification_service" {
  function_name = "notification-service"
  role          = aws_iam_role.notification_service.arn
  handler       = "dist/src/notification-service/handler.handler"
  runtime       = var.lambda_runtime
  timeout       = var.lambda_timeout
  memory_size   = var.lambda_memory
  filename      = data.archive_file.lambda_zip.output_path

  tracing_config {
    mode = "Active"
  }

  dead_letter_config {
    target_arn = aws_sqs_queue.notification_dlq.arn
  }

  environment {
    variables = merge(local.shared_env, {
      FROM_EMAIL = var.from_email
    })
  }
}

# ─── Lambda Deployment Package ───────────────────────────────────────────────

data "archive_file" "lambda_zip" {
  type        = "zip"
  source_dir  = "${path.module}/.."
  output_path = "${path.module}/.build/lambda.zip"

  excludes = [
    "infra",
    "tests",
    "coverage",
    ".git",
    "*.tf",
    "*.tfstate",
    "*.tfstate.backup",
  ]
}

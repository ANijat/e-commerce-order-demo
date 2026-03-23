# ─── Data Sources ────────────────────────────────────────────────────────────

data "aws_caller_identity" "current" {}
data "aws_region" "current" {}

# ─── DynamoDB Tables ─────────────────────────────────────────────────────────

resource "aws_dynamodb_table" "orders" {
  name         = "Orders"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "orderId"

  attribute {
    name = "orderId"
    type = "S"
  }

  attribute {
    name = "customerId"
    type = "S"
  }

  attribute {
    name = "createdAt"
    type = "S"
  }

  global_secondary_index {
    name            = "customerId-createdAt-index"
    hash_key        = "customerId"
    range_key       = "createdAt"
    projection_type = "ALL"
  }

  point_in_time_recovery {
    enabled = true
  }
}

resource "aws_dynamodb_table" "products" {
  name         = "Products"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "productId"

  attribute {
    name = "productId"
    type = "S"
  }
}

# ─── S3 Bucket (Invoices) ───────────────────────────────────────────────────

resource "aws_s3_bucket" "invoices" {
  bucket = "store-invoices-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "invoices" {
  bucket = aws_s3_bucket.invoices.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "invoices" {
  bucket = aws_s3_bucket.invoices.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# ─── EventBridge Bus ─────────────────────────────────────────────────────────

resource "aws_cloudwatch_event_bus" "ecommerce" {
  name = "ecommerce-bus"
}

# ─── SQS Dead Letter Queues ─────────────────────────────────────────────────

resource "aws_sqs_queue" "invoice_dlq" {
  name                      = "invoice-service-dlq"
  message_retention_seconds = 1209600 # 14 days
}

resource "aws_sqs_queue" "payment_dlq" {
  name                      = "payment-service-dlq"
  message_retention_seconds = 1209600
}

resource "aws_sqs_queue" "shipment_dlq" {
  name                      = "shipment-service-dlq"
  message_retention_seconds = 1209600
}

resource "aws_sqs_queue" "notification_dlq" {
  name                      = "notification-service-dlq"
  message_retention_seconds = 1209600
}

# ─── Secrets Manager (placeholders) ─────────────────────────────────────────

resource "aws_secretsmanager_secret" "stripe_key" {
  name = "ecommerce/stripe-key"
}

resource "aws_secretsmanager_secret" "fedex_key" {
  name = "ecommerce/fedex-key"
}

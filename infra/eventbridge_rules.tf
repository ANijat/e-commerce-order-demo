# ─── EventBridge Rules ───────────────────────────────────────────────────────
# Each rule routes a domain event to the appropriate Lambda target(s).
# The Notification Service listens to ALL events.

locals {
  event_source = "com.store.ecommerce"
}

# ── order.created → Invoice Service + Notification Service ───────────────────

resource "aws_cloudwatch_event_rule" "order_created" {
  name           = "order-created"
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name

  event_pattern = jsonencode({
    source      = [local.event_source]
    detail-type = ["order.created"]
  })
}

resource "aws_cloudwatch_event_target" "order_created_invoice" {
  rule           = aws_cloudwatch_event_rule.order_created.name
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name
  target_id      = "invoice-service"
  arn            = aws_lambda_function.invoice_service.arn

  retry_policy {
    maximum_event_age_in_seconds = 7200
    maximum_retry_attempts       = 3
  }

  dead_letter_config {
    arn = aws_sqs_queue.invoice_dlq.arn
  }
}

resource "aws_cloudwatch_event_target" "order_created_notification" {
  rule           = aws_cloudwatch_event_rule.order_created.name
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name
  target_id      = "notification-service"
  arn            = aws_lambda_function.notification_service.arn

  retry_policy {
    maximum_event_age_in_seconds = 7200
    maximum_retry_attempts       = 3
  }

  dead_letter_config {
    arn = aws_sqs_queue.notification_dlq.arn
  }
}

# ── invoice.issued → Payment Service + Notification Service ──────────────────

resource "aws_cloudwatch_event_rule" "invoice_issued" {
  name           = "invoice-issued"
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name

  event_pattern = jsonencode({
    source      = [local.event_source]
    detail-type = ["invoice.issued"]
  })
}

resource "aws_cloudwatch_event_target" "invoice_issued_payment" {
  rule           = aws_cloudwatch_event_rule.invoice_issued.name
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name
  target_id      = "payment-service"
  arn            = aws_lambda_function.payment_service.arn

  retry_policy {
    maximum_event_age_in_seconds = 7200
    maximum_retry_attempts       = 3
  }

  dead_letter_config {
    arn = aws_sqs_queue.payment_dlq.arn
  }
}

resource "aws_cloudwatch_event_target" "invoice_issued_notification" {
  rule           = aws_cloudwatch_event_rule.invoice_issued.name
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name
  target_id      = "notification-service"
  arn            = aws_lambda_function.notification_service.arn

  retry_policy {
    maximum_event_age_in_seconds = 7200
    maximum_retry_attempts       = 3
  }

  dead_letter_config {
    arn = aws_sqs_queue.notification_dlq.arn
  }
}

# ── payment.completed → Shipment Service + Notification Service ──────────────

resource "aws_cloudwatch_event_rule" "payment_completed" {
  name           = "payment-completed"
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name

  event_pattern = jsonencode({
    source      = [local.event_source]
    detail-type = ["payment.completed"]
  })
}

resource "aws_cloudwatch_event_target" "payment_completed_shipment" {
  rule           = aws_cloudwatch_event_rule.payment_completed.name
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name
  target_id      = "shipment-service"
  arn            = aws_lambda_function.shipment_service.arn

  retry_policy {
    maximum_event_age_in_seconds = 7200
    maximum_retry_attempts       = 3
  }

  dead_letter_config {
    arn = aws_sqs_queue.shipment_dlq.arn
  }
}

resource "aws_cloudwatch_event_target" "payment_completed_notification" {
  rule           = aws_cloudwatch_event_rule.payment_completed.name
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name
  target_id      = "notification-service"
  arn            = aws_lambda_function.notification_service.arn

  retry_policy {
    maximum_event_age_in_seconds = 7200
    maximum_retry_attempts       = 3
  }

  dead_letter_config {
    arn = aws_sqs_queue.notification_dlq.arn
  }
}

# ── payment.failed → Notification Service ────────────────────────────────────

resource "aws_cloudwatch_event_rule" "payment_failed" {
  name           = "payment-failed"
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name

  event_pattern = jsonencode({
    source      = [local.event_source]
    detail-type = ["payment.failed"]
  })
}

resource "aws_cloudwatch_event_target" "payment_failed_notification" {
  rule           = aws_cloudwatch_event_rule.payment_failed.name
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name
  target_id      = "notification-service"
  arn            = aws_lambda_function.notification_service.arn

  retry_policy {
    maximum_event_age_in_seconds = 7200
    maximum_retry_attempts       = 3
  }

  dead_letter_config {
    arn = aws_sqs_queue.notification_dlq.arn
  }
}

# ── shipment.dispatched → Notification Service ───────────────────────────────

resource "aws_cloudwatch_event_rule" "shipment_dispatched" {
  name           = "shipment-dispatched"
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name

  event_pattern = jsonencode({
    source      = [local.event_source]
    detail-type = ["shipment.dispatched"]
  })
}

resource "aws_cloudwatch_event_target" "shipment_dispatched_notification" {
  rule           = aws_cloudwatch_event_rule.shipment_dispatched.name
  event_bus_name = aws_cloudwatch_event_bus.ecommerce.name
  target_id      = "notification-service"
  arn            = aws_lambda_function.notification_service.arn

  retry_policy {
    maximum_event_age_in_seconds = 7200
    maximum_retry_attempts       = 3
  }

  dead_letter_config {
    arn = aws_sqs_queue.notification_dlq.arn
  }
}

# ─── Lambda Permissions (allow EventBridge to invoke) ────────────────────────

resource "aws_lambda_permission" "allow_eventbridge_invoice" {
  statement_id  = "AllowEventBridgeInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.invoice_service.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.order_created.arn
}

resource "aws_lambda_permission" "allow_eventbridge_payment" {
  statement_id  = "AllowEventBridgeInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.payment_service.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.invoice_issued.arn
}

resource "aws_lambda_permission" "allow_eventbridge_shipment" {
  statement_id  = "AllowEventBridgeInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.shipment_service.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.payment_completed.arn
}

# Notification service is invoked by multiple rules
resource "aws_lambda_permission" "allow_eventbridge_notification_order" {
  statement_id  = "AllowEventBridgeOrderCreated"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.notification_service.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.order_created.arn
}

resource "aws_lambda_permission" "allow_eventbridge_notification_invoice" {
  statement_id  = "AllowEventBridgeInvoiceIssued"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.notification_service.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.invoice_issued.arn
}

resource "aws_lambda_permission" "allow_eventbridge_notification_payment_ok" {
  statement_id  = "AllowEventBridgePaymentCompleted"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.notification_service.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.payment_completed.arn
}

resource "aws_lambda_permission" "allow_eventbridge_notification_payment_fail" {
  statement_id  = "AllowEventBridgePaymentFailed"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.notification_service.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.payment_failed.arn
}

resource "aws_lambda_permission" "allow_eventbridge_notification_shipment" {
  statement_id  = "AllowEventBridgeShipmentDispatched"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.notification_service.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.shipment_dispatched.arn
}

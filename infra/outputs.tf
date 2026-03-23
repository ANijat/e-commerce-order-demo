output "api_url" {
  description = "Base URL for the e-commerce API"
  value       = "${aws_api_gateway_stage.v1.invoke_url}/orders"
}

output "orders_table_name" {
  description = "DynamoDB Orders table name"
  value       = aws_dynamodb_table.orders.name
}

output "products_table_name" {
  description = "DynamoDB Products table name"
  value       = aws_dynamodb_table.products.name
}

output "invoice_bucket" {
  description = "S3 bucket for invoice PDFs"
  value       = aws_s3_bucket.invoices.id
}

output "event_bus_name" {
  description = "EventBridge bus name"
  value       = aws_cloudwatch_event_bus.ecommerce.name
}

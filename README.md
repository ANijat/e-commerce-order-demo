# E-Commerce Order Processing System

An event-driven e-commerce order processing system built with AWS serverless primitives and TypeScript.

## Project Structure

```
src/
  shared/
    types.ts              # Domain types (Order, LineItem, ShippingAddress, event payloads)
    common.ts             # AWS clients, helpers, logger, tax calculation
  order-service/
    handler.ts            # POST /orders — validate, price lookup, persist, emit event
    getOrder.ts           # GET /orders/:orderId — return order with timeline
    validation.ts         # Input validation (pure function)
  invoice-service/
    handler.ts            # Generate PDF, upload S3, emit invoice.issued
  payment-service/
    handler.ts            # Charge Stripe, emit payment.completed/failed
  shipment-service/
    handler.ts            # Create FedEx shipment, emit shipment.dispatched
  notification-service/
    handler.ts            # Send SES email for every lifecycle event
tests/
  fixtures.ts             # Shared mock data
  shared/common.test.ts
  order-service/validation.test.ts
  order-service/handler.test.ts
  order-service/getOrder.test.ts
  invoice-service/handler.test.ts
  payment-service/handler.test.ts
  shipment-service/handler.test.ts
  notification-service/handler.test.ts
infra/
  main.tf                 # Terraform provider & backend
  variables.tf            # Configurable inputs
  dynamodb_s3_eventbridge.tf  # Tables, S3, event bus, DLQs, secrets
  iam.tf                  # Least-privilege IAM roles per Lambda
  lambda.tf               # 6 Lambda functions
  eventbridge_rules.tf    # Event routing rules + permissions
  api_gateway.tf          # REST API (POST /orders, GET /orders/{orderId})
  outputs.tf              # API URL, table names
```

## Prerequisites

- **Node.js** >= 20
- **Terraform** >= 1.5
- **AWS CLI** configured with credentials

### Install

```bash
# Install Node.js (macOS)
brew install node

# Install Terraform (macOS)
brew install terraform

# Configure AWS credentials
aws configure
```

## Local Development

```bash
# Install dependencies
npm install

# Build TypeScript
npm run build

# Run tests
npm test

# Run tests in watch mode
npm run test:watch
```

## Deployment

### 1. One-Time Setup

**Create the Terraform state bucket:**

```bash
aws s3 mb s3://ecommerce-terraform-state --region us-east-1
```

**Store API secrets in Secrets Manager:**

```bash
aws secretsmanager create-secret \
  --name ecommerce/stripe-key \
  --secret-string '{"apiKey":"sk_live_YOUR_STRIPE_KEY"}'

aws secretsmanager create-secret \
  --name ecommerce/fedex-key \
  --secret-string '{"accountNumber":"YOUR_ACCT","accessToken":"YOUR_TOKEN"}'
```

**Verify sender email in SES:**

```bash
aws ses verify-email-identity --email-address orders@store.example.com
```

> **Note:** If your SES account is in sandbox mode, you must also verify recipient emails. Request production access for unrestricted sending.

### 2. Deploy

```bash
# Build TypeScript → JavaScript
npm run build

# Initialize Terraform (first time only)
cd infra
terraform init

# Preview changes
terraform plan

# Deploy all resources
terraform apply
```

Or use the shortcut:

```bash
npm run deploy
```

Terraform will output the live API URL:

```
Outputs:

api_url = "https://abc123.execute-api.us-east-1.amazonaws.com/v1/orders"
```

### 3. Verify

```bash
# Create an order
curl -X POST https://YOUR_API_URL/orders \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{
    "customerId": "cust_abc123",
    "items": [
      { "productId": "prod_001", "quantity": 2 }
    ],
    "shippingAddress": {
      "name": "Jane Doe",
      "line1": "123 Main St",
      "city": "New York",
      "state": "NY",
      "postalCode": "10001",
      "country": "US"
    },
    "paymentMethodId": "pm_stripe_xyz"
  }'

# Check order status
curl https://YOUR_API_URL/orders/ord_xxxxxxxx
```

### 4. Tear Down

```bash
cd infra
terraform destroy
```

## How It Works

### Event Flow

```
Client → POST /orders → Order Service → order.created
                                              ↓
                                       Invoice Service → invoice.issued
                                                              ↓
                                                       Payment Service → payment.completed
                                                                              ↓
                                                                       Shipment Service → shipment.dispatched

                                       Notification Service listens to ALL events → sends email at each stage
```

### Order State Machine

```
PENDING → INVOICED → PAID → SHIPPED
                       ↘
                   PAYMENT_FAILED
```

Each transition is guarded by a DynamoDB conditional write, ensuring:
- **Idempotency** — duplicate events are safely ignored
- **Correct ordering** — events arriving out of order can't corrupt state

### Key Design Decisions

| Decision | Why |
|---|---|
| **Server-side price lookup** | Never trust prices from the client — prevents tampering |
| **EventBridge choreography** | No central orchestrator; services are independently deployable |
| **Conditional DynamoDB writes** | Idempotent handlers safe for at-least-once delivery |
| **Stripe idempotency keys** | `payment_{orderId}` makes retries safe |
| **Per-service DLQs** | A FedEx outage doesn't block payments or notifications |
| **Secrets Manager** | API keys never in code or environment variables |

## API Reference

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/v1/orders` | Create order from shopping cart |
| `GET` | `/v1/orders/:orderId` | Get order details + timeline + tracking |

See [ARCHITECTURE.md](ARCHITECTURE.md) for full request/response specs and error codes.

## AWS Resources Created

| Resource | Service | Purpose |
|---|---|---|
| Orders table | DynamoDB | Order state & timeline |
| Products table | DynamoDB | Product catalogue (prices) |
| Invoice bucket | S3 | Invoice PDF storage |
| ecommerce-bus | EventBridge | Domain event routing |
| 6 Lambda functions | Lambda | Microservice handlers |
| 5 EventBridge rules | EventBridge | Event → Lambda wiring |
| 4 SQS queues | SQS | Dead letter queues for failed events |
| REST API | API Gateway | Public HTTP endpoints |
| 2 secrets | Secrets Manager | Stripe & FedEx API keys |

## License

MIT

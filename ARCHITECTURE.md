# E-Commerce Order Processing System — Architecture Design

## Table of Contents
1. [Overview](#overview)
2. [Architecture Principles](#architecture-principles)
3. [System Diagram](#system-diagram)
4. [Event Flow](#event-flow)
5. [REST API Design](#rest-api-design)
6. [Microservices](#microservices)
7. [Error Handling & Resilience](#error-handling--resilience)
8. [Non-Functional Requirements](#non-functional-requirements)

---

## Overview

This system processes e-commerce orders through a pipeline of loosely-coupled microservices orchestrated by events. When a customer submits a shopping cart, the system calculates totals, issues an invoice, charges payment via a third-party provider, arranges shipment, and sends email notifications at every stage.

**Key AWS primitives used:**
| Concern | AWS Service |
|---|---|
| API Gateway | Amazon API Gateway (REST) |
| Compute | AWS Lambda (Node.js 20.x) |
| Event Bus | Amazon EventBridge |
| Database | Amazon DynamoDB |
| Object Storage | Amazon S3 |
| Email | Amazon SES |
| Dead Letter Queues | Amazon SQS |
| Observability | CloudWatch + X-Ray |

---

## Architecture Principles

1. **Event-Driven Choreography** — Each service reacts to domain events published on EventBridge. There is no central orchestrator; each service owns its own step and emits the next event upon completion. This keeps services independently deployable and replaceable.

2. **Single Responsibility** — Each Lambda function (microservice) owns exactly one bounded context: orders, invoices, payments, shipments, or notifications.

3. **Idempotency** — Every handler uses the `orderId` as an idempotency key. Re-processing the same event produces no side effects (achieved via DynamoDB conditional writes and Stripe idempotency keys).

4. **Eventual Consistency** — The order status progresses asynchronously (`PENDING → INVOICED → PAID → SHIPPED`). The client receives an immediate `201 Created` and polls or subscribes for updates.

5. **Failure Isolation** — Each event rule has a Dead Letter Queue (SQS). Failed events are captured, alarmed on, and can be replayed after the root cause is fixed.

---

## System Diagram

> **Recommended:** Open the Mermaid diagram below in Mermaid Live Editor [https://mermaid.live], for a polished version. The source is in `diagrams/` for copy-paste.

```
┌──────────────┐
│  Client App  │
│ (Web/Mobile) │
└──────┬───────┘
       │ POST /orders
       ▼
┌──────────────┐
│ API Gateway  │
└──────┬───────┘
       ▼
┌──────────────┐    ┌─────────────┐    ┌──────────────┐
│ Order Service├───►│  DynamoDB   │    │  Products DB │
│   (Lambda)   │    │ Orders Table│    │  (DynamoDB)  │
└──────┬───────┘    └─────────────┘    └──────────────┘
       │ emit: order.created
       ▼
┌──────────────────────────────────────────────────────┐
│                  Amazon EventBridge                    │
└───┬──────────┬───────────┬───────────┬───────────────┘
    │          │           │           │
    ▼          ▼           ▼           ▼
┌────────┐ ┌─────────┐ ┌──────────┐ ┌──────────────┐
│Invoice │ │ Payment │ │ Shipment │ │ Notification │
│Service │ │ Service │ │ Service  │ │   Service    │
│(Lambda)│ │(Lambda) │ │ (Lambda) │ │  (Lambda)    │
└───┬────┘ └────┬────┘ └────┬─────┘ └──────┬───────┘
    │           │           │               │
    ▼           ▼           ▼               ▼
┌────────┐ ┌────────┐ ┌─────────┐   ┌──────────┐
│   S3   │ │ Stripe │ │  FedEx  │   │   SES    │
│Invoices│ │  API   │ │   API   │   │  Email   │
└────────┘ └────────┘ └─────────┘   └──────────┘
```

**Event chain:**
```
order.created → Invoice Service → invoice.issued → Payment Service → payment.completed → Shipment Service → shipment.dispatched
                                                                                                              ↓
                                                                              Notification Service listens to ALL events
```

---

## Event Flow

| # | Event | Publisher | Subscriber(s) | Trigger |
|---|---|---|---|---|
| 1 | `order.created` | Order Service | Invoice Service, Notification Service | Client POSTs cart |
| 2 | `invoice.issued` | Invoice Service | Payment Service, Notification Service | Invoice PDF generated |
| 3 | `payment.completed` | Payment Service | Shipment Service, Notification Service | Stripe charge succeeds |
| 4 | `payment.failed` | Payment Service | Notification Service | Stripe charge fails |
| 5 | `shipment.dispatched` | Shipment Service | Notification Service | FedEx tracking created |
| 6 | `shipment.failed` | Shipment Service | Notification Service | FedEx API error |

---

## REST API Design

### Base URL
```
https://api.store.example.com/v1
```

---

### 1. Create Order

**`POST /v1/orders`**

Creates a new order from the shopping cart contents. This is the primary entry point that kicks off the entire order processing pipeline.

**Request Headers:**
```
Content-Type: application/json
Authorization: Bearer <jwt_token>
Idempotency-Key: <uuid>        # Prevents duplicate orders on retry
```

**Request Body:**
```json
{
  "customerId": "cust_abc123",
  "items": [
    {
      "productId": "prod_001",
      "quantity": 2
    },
    {
      "productId": "prod_042",
      "quantity": 1
    }
  ],
  "shippingAddress": {
    "name": "Jane Doe",
    "line1": "123 Main St",
    "line2": "Apt 4B",
    "city": "New York",
    "state": "NY",
    "postalCode": "10001",
    "country": "US"
  },
  "paymentMethodId": "pm_stripe_xyz789"
}
```

**Success Response — `201 Created`:**
```json
{
  "orderId": "ord_7f3a9c2e",
  "status": "PENDING",
  "items": [
    {
      "productId": "prod_001",
      "name": "Wireless Headphones",
      "quantity": 2,
      "unitPrice": 49.99,
      "lineTotal": 99.98
    },
    {
      "productId": "prod_042",
      "name": "USB-C Cable",
      "quantity": 1,
      "unitPrice": 12.99,
      "lineTotal": 12.99
    }
  ],
  "subtotal": 112.97,
  "tax": 10.04,
  "shippingCost": 5.99,
  "total": 129.00,
  "currency": "USD",
  "createdAt": "2026-03-22T14:30:00.000Z"
}
```

**Error Responses:**

| Status | Body | Condition |
|---|---|---|
| `400 Bad Request` | `{ "error": "VALIDATION_ERROR", "message": "items array must not be empty" }` | Missing/invalid fields |
| `401 Unauthorized` | `{ "error": "UNAUTHORIZED", "message": "Invalid or expired token" }` | Bad JWT |
| `404 Not Found` | `{ "error": "PRODUCT_NOT_FOUND", "message": "Product prod_999 not found" }` | Invalid product ID |
| `409 Conflict` | `{ "error": "DUPLICATE_ORDER", "message": "Order already exists for idempotency key" }` | Duplicate idempotency key |
| `422 Unprocessable` | `{ "error": "INSUFFICIENT_STOCK", "message": "prod_001 only has 1 unit available" }` | Out of stock |
| `500 Internal` | `{ "error": "INTERNAL_ERROR", "message": "An unexpected error occurred" }` | Unhandled error |

---

### 2. Get Order

**`GET /v1/orders/:orderId`**

**Response — `200 OK`:**
```json
{
  "orderId": "ord_7f3a9c2e",
  "customerId": "cust_abc123",
  "status": "SHIPPED",
  "items": [ ... ],
  "subtotal": 112.97,
  "tax": 10.04,
  "shippingCost": 5.99,
  "total": 129.00,
  "currency": "USD",
  "invoiceUrl": "https://invoices.store.example.com/ord_7f3a9c2e.pdf",
  "paymentId": "pi_stripe_abc",
  "trackingNumber": "FEDEX123456789",
  "trackingUrl": "https://www.fedex.com/fedextrack/?trknbr=FEDEX123456789",
  "timeline": [
    { "status": "PENDING",   "timestamp": "2026-03-22T14:30:00.000Z" },
    { "status": "INVOICED",  "timestamp": "2026-03-22T14:30:02.000Z" },
    { "status": "PAID",      "timestamp": "2026-03-22T14:30:05.000Z" },
    { "status": "SHIPPED",   "timestamp": "2026-03-22T14:30:10.000Z" }
  ],
  "createdAt": "2026-03-22T14:30:00.000Z",
  "updatedAt": "2026-03-22T14:30:10.000Z"
}
```

---

### 3. List Orders (for a customer)

**`GET /v1/orders?customerId=cust_abc123&status=SHIPPED&limit=20&cursor=eyJ...`**

Returns paginated orders filtered by status.

**Response — `200 OK`:**
```json
{
  "orders": [ ... ],
  "nextCursor": "eyJvcmRlcklkIjoib3JkXzEyMyJ9",
  "hasMore": true
}
```

---

## Microservices

### Order Service
- **Trigger:** API Gateway `POST /v1/orders`
- **Responsibilities:** Validate input, look up product prices from Products table, calculate subtotal/tax/shipping, persist order in DynamoDB with `PENDING` status, emit `order.created` event.
- **Idempotency:** Uses `Idempotency-Key` header. Checks DynamoDB for existing order with same key before processing.

### Invoice Service
- **Trigger:** EventBridge `order.created`
- **Responsibilities:** Generate an invoice PDF, store it in S3, update order status to `INVOICED`, emit `invoice.issued` event.
- **Idempotency:** Conditional DynamoDB update (`status = PENDING`). If order is already `INVOICED`, the handler exits early.

### Payment Service
- **Trigger:** EventBridge `invoice.issued`
- **Responsibilities:** Charge the customer's payment method via Stripe using the pre-approved `paymentMethodId`. Update order status to `PAID` or `PAYMENT_FAILED`, emit `payment.completed` or `payment.failed` event.
- **Idempotency:** Stripe idempotency key set to `orderId`. Conditional DynamoDB update (`status = INVOICED`).

### Shipment Service
- **Trigger:** EventBridge `payment.completed`
- **Responsibilities:** Create a shipment via FedEx API, store the tracking number, update order status to `SHIPPED`, emit `shipment.dispatched` event.
- **Idempotency:** Conditional DynamoDB update (`status = PAID`).

### Notification Service
- **Trigger:** EventBridge — listens to ALL domain events
- **Responsibilities:** Sends contextual email to the customer via Amazon SES at each stage:
  - `order.created` → "Order Received" confirmation
  - `invoice.issued` → "Your Invoice" with PDF link
  - `payment.completed` → "Payment Confirmed"
  - `payment.failed` → "Payment Issue — Action Required"
  - `shipment.dispatched` → "Your Order Has Shipped" with tracking link

---

## Error Handling & Resilience

### Retry Strategy
Each EventBridge rule is configured with:
- **Retry attempts:** 3 (with exponential backoff built into Lambda)
- **Dead Letter Queue:** An SQS queue per service for events that exhaust retries
- **CloudWatch Alarms:** Trigger on DLQ message count > 0

### Failure Scenarios

| Failure | Handling |
|---|---|
| **Product not found** | Synchronous 404 returned to client immediately |
| **Invoice generation fails** | Retried 3x → DLQ → alarm → manual replay |
| **Stripe charge declined** | `payment.failed` event emitted → customer emailed → order stays `INVOICED` for retry |
| **Stripe timeout** | Retried 3x with idempotency key → safe to retry |
| **FedEx API down** | Retried 3x → DLQ → alarm → manual replay once API recovers |
| **SES email fails** | Retried 3x → DLQ → non-blocking (order still progresses) |
| **DynamoDB throttle** | Lambda auto-retries with backoff via AWS SDK |
| **Duplicate events** | Idempotent handlers (conditional writes) ensure at-most-once processing |

---

## Non-Functional Requirements

| Requirement | Approach |
|---|---|
| **Scalability** | All services are AWS Lambda — scales automatically from 0 to thousands of concurrent executions. DynamoDB on-demand mode handles traffic spikes. |
| **Latency** | Synchronous path (POST → 201) completes in < 500ms. Downstream processing is async. |
| **Durability** | DynamoDB stores order state. S3 stores invoices. EventBridge guarantees at-least-once delivery. |
| **Observability** | All Lambdas instrumented with X-Ray tracing. Structured JSON logs to CloudWatch. Correlation ID (`orderId`) threaded through all events. |
| **Security** | API Gateway validates JWT (Cognito or custom authorizer). Lambda roles follow least-privilege IAM. Secrets (Stripe API key) stored in AWS Secrets Manager. Data encrypted at rest (DynamoDB, S3) and in transit (TLS). |
| **Cost** | Pay-per-use model with Lambda + DynamoDB on-demand. No idle costs. |
| **Idempotency** | All handlers are idempotent — safe for at-least-once event delivery. |
| **Ordering** | EventBridge does not guarantee ordering, but the state machine (conditional writes on `status`) ensures correct progression. |

// ─── Payment Service ────────────────────────────────────────────────────────
// Trigger: EventBridge  "invoice.issued"
// Responsibilities:
//   1. Charge the customer via Stripe using their pre-approved payment method
//   2. Update order status to PAID (or PAYMENT_FAILED)
//   3. Emit "payment.completed" or "payment.failed" event
// ────────────────────────────────────────────────────────────────────────────

import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from "@aws-sdk/client-secrets-manager";
import Stripe from "stripe";
import type { EventBridgeEvent, Context } from "aws-lambda";
import {
  dynamoClient,
  ORDERS_TABLE,
  OrderStatus,
  EventType,
  publishEvent,
  createLogger,
  UpdateCommand,
} from "../shared/common";
import type { InvoiceIssuedDetail } from "../shared/types";

const secretsClient = new SecretsManagerClient({});

// Cache the Stripe instance across warm invocations
let stripeInstance: Stripe | null = null;

async function getStripeClient(): Promise<Stripe> {
  if (stripeInstance) return stripeInstance;

  const secretName = process.env.STRIPE_SECRET_NAME ?? "ecommerce/stripe-key";
  const { SecretString } = await secretsClient.send(
    new GetSecretValueCommand({ SecretId: secretName })
  );

  const { apiKey } = JSON.parse(SecretString!) as { apiKey: string };
  stripeInstance = new Stripe(apiKey, { apiVersion: "2024-04-10" as Stripe.LatestApiVersion });
  return stripeInstance;
}

// ─── Lambda Handler ─────────────────────────────────────────────────────────

export const handler = async (
  event: EventBridgeEvent<"invoice.issued", InvoiceIssuedDetail>,
  context: Context
): Promise<void> => {
  const logger = createLogger(context);
  const detail = event.detail;
  const { orderId, customerId, total, currency, paymentMethodId } = detail;

  logger.info("Processing payment", { orderId, total });

  // ── 1. Idempotency: only process if status is INVOICED ─────────────────
  try {
    await dynamoClient.send(
      new UpdateCommand({
        TableName: ORDERS_TABLE,
        Key: { orderId },
        UpdateExpression: "SET #status = :processing, updatedAt = :now",
        ConditionExpression: "#status = :expectedStatus",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":processing": "PROCESSING_PAYMENT",
          ":expectedStatus": OrderStatus.INVOICED,
          ":now": new Date().toISOString(),
        },
      })
    );
  } catch (err: unknown) {
    if ((err as { name: string }).name === "ConditionalCheckFailedException") {
      logger.info("Order not in INVOICED state, skipping", { orderId });
      return;
    }
    throw err;
  }

  // ── 2. Charge via Stripe ───────────────────────────────────────────────
  const stripe = await getStripeClient();
  let paymentIntent: Stripe.PaymentIntent;

  try {
    const amountInCents = Math.round(total * 100);

    paymentIntent = await stripe.paymentIntents.create(
      {
        amount: amountInCents,
        currency: (currency ?? "USD").toLowerCase(),
        customer: customerId,
        payment_method: paymentMethodId,
        confirm: true,
        off_session: true,
        description: `Order ${orderId}`,
        metadata: { orderId },
      },
      {
        idempotencyKey: `payment_${orderId}`,
      }
    );

    logger.info("Stripe charge succeeded", {
      orderId,
      paymentIntentId: paymentIntent.id,
    });
  } catch (stripeError: unknown) {
    const err = stripeError as Stripe.errors.StripeError;
    logger.error("Stripe charge failed", {
      orderId,
      code: err.code,
      message: err.message,
    });

    // Update order to PAYMENT_FAILED
    await dynamoClient.send(
      new UpdateCommand({
        TableName: ORDERS_TABLE,
        Key: { orderId },
        UpdateExpression:
          "SET #status = :failed, updatedAt = :now, paymentError = :err, #timeline = list_append(#timeline, :event)",
        ExpressionAttributeNames: {
          "#status": "status",
          "#timeline": "timeline",
        },
        ExpressionAttributeValues: {
          ":failed": OrderStatus.PAYMENT_FAILED,
          ":now": new Date().toISOString(),
          ":err": err.message,
          ":event": [
            {
              status: OrderStatus.PAYMENT_FAILED,
              timestamp: new Date().toISOString(),
            },
          ],
        },
      })
    );

    await publishEvent(EventType.PAYMENT_FAILED, {
      orderId,
      customerId,
      error: err.message,
      code: err.code,
    });

    return;
  }

  // ── 3. Update order to PAID ────────────────────────────────────────────
  await dynamoClient.send(
    new UpdateCommand({
      TableName: ORDERS_TABLE,
      Key: { orderId },
      UpdateExpression:
        "SET #status = :paid, updatedAt = :now, paymentId = :pid, #timeline = list_append(#timeline, :event)",
      ExpressionAttributeNames: {
        "#status": "status",
        "#timeline": "timeline",
      },
      ExpressionAttributeValues: {
        ":paid": OrderStatus.PAID,
        ":now": new Date().toISOString(),
        ":pid": paymentIntent.id,
        ":event": [
          { status: OrderStatus.PAID, timestamp: new Date().toISOString() },
        ],
      },
    })
  );

  // ── 4. Emit payment.completed event ────────────────────────────────────
  await publishEvent(EventType.PAYMENT_COMPLETED, {
    orderId,
    customerId,
    paymentIntentId: paymentIntent.id,
    total,
    currency,
    shippingAddress: detail.shippingAddress,
    items: detail.items,
  });

  logger.info("payment.completed event published", { orderId });
};

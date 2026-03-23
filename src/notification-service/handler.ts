// ─── Notification Service ───────────────────────────────────────────────────
// Trigger: EventBridge — subscribes to ALL domain events
// Sends contextual email to the customer at each order lifecycle stage via SES.
// ────────────────────────────────────────────────────────────────────────────

import { SESClient, SendEmailCommand } from "@aws-sdk/client-ses";
import type { EventBridgeEvent, Context } from "aws-lambda";
import { EventType, createLogger } from "../shared/common";
import type {
  OrderCreatedDetail,
  InvoiceIssuedDetail,
  PaymentCompletedDetail,
  PaymentFailedDetail,
  ShipmentDispatchedDetail,
} from "../shared/types";

const sesClient = new SESClient({});
const FROM_ADDRESS = process.env.FROM_EMAIL ?? "orders@store.example.com";
const STORE_NAME = "Example Store";

// ─── Email Content ──────────────────────────────────────────────────────────

interface EmailContent {
  subject: string;
  html: string;
}

type EventDetail =
  | OrderCreatedDetail
  | InvoiceIssuedDetail
  | PaymentCompletedDetail
  | PaymentFailedDetail
  | ShipmentDispatchedDetail;

// ─── Template Builders ──────────────────────────────────────────────────────

function orderCreatedEmail(d: OrderCreatedDetail): EmailContent {
  const rows = d.items
    .map(
      (i) =>
        `<tr><td>${i.name}</td><td>${i.quantity}</td><td>$${i.lineTotal.toFixed(2)}</td></tr>`
    )
    .join("");

  return {
    subject: `${STORE_NAME} — Order Received (${d.orderId})`,
    html: `
      <h2>Thank you for your order!</h2>
      <p>We've received your order <strong>${d.orderId}</strong> and are processing it now.</p>
      <h3>Order Summary</h3>
      <table border="1" cellpadding="8" cellspacing="0">
        <tr><th>Item</th><th>Qty</th><th>Price</th></tr>
        ${rows}
      </table>
      <p><strong>Total: $${d.total.toFixed(2)} ${d.currency ?? "USD"}</strong></p>
      <p>We'll send you another email once your invoice is ready.</p>`,
  };
}

function invoiceIssuedEmail(d: InvoiceIssuedDetail): EmailContent {
  return {
    subject: `${STORE_NAME} — Invoice for Order ${d.orderId}`,
    html: `
      <h2>Your Invoice is Ready</h2>
      <p>Your invoice for order <strong>${d.orderId}</strong> has been generated.</p>
      <p><a href="${d.invoiceUrl}">Download Invoice PDF</a></p>
      <p><strong>Amount: $${d.total.toFixed(2)} ${d.currency ?? "USD"}</strong></p>
      <p>We will now process your payment.</p>`,
  };
}

function paymentCompletedEmail(d: PaymentCompletedDetail): EmailContent {
  return {
    subject: `${STORE_NAME} — Payment Confirmed (${d.orderId})`,
    html: `
      <h2>Payment Confirmed</h2>
      <p>Your payment for order <strong>${d.orderId}</strong> has been successfully processed.</p>
      <p>Payment ID: ${d.paymentIntentId}</p>
      <p>We are now preparing your shipment. You'll receive tracking information shortly.</p>`,
  };
}

function paymentFailedEmail(d: PaymentFailedDetail): EmailContent {
  return {
    subject: `${STORE_NAME} — Payment Issue with Order ${d.orderId}`,
    html: `
      <h2>Payment Issue — Action Required</h2>
      <p>We were unable to process payment for order <strong>${d.orderId}</strong>.</p>
      <p>Reason: ${d.error}</p>
      <p>Please update your payment method and try again.</p>`,
  };
}

function shipmentDispatchedEmail(d: ShipmentDispatchedDetail): EmailContent {
  return {
    subject: `${STORE_NAME} — Your Order Has Shipped! (${d.orderId})`,
    html: `
      <h2>Your Order is On Its Way!</h2>
      <p>Order <strong>${d.orderId}</strong> has been shipped.</p>
      <p><strong>Tracking Number:</strong> ${d.trackingNumber}</p>
      <p><a href="${d.trackingUrl}">Track Your Package</a></p>
      <p>Shipping to: ${d.shippingAddress.name}, ${d.shippingAddress.city}, ${d.shippingAddress.state}</p>`,
  };
}

const templateMap: Record<string, (detail: never) => EmailContent> = {
  [EventType.ORDER_CREATED]: orderCreatedEmail as (d: never) => EmailContent,
  [EventType.INVOICE_ISSUED]: invoiceIssuedEmail as (d: never) => EmailContent,
  [EventType.PAYMENT_COMPLETED]: paymentCompletedEmail as (d: never) => EmailContent,
  [EventType.PAYMENT_FAILED]: paymentFailedEmail as (d: never) => EmailContent,
  [EventType.SHIPMENT_DISPATCHED]: shipmentDispatchedEmail as (d: never) => EmailContent,
};

// ─── Customer Email Lookup ──────────────────────────────────────────────────

export async function getCustomerEmail(customerId: string): Promise<string> {
  // In production, query a Users table or customer service
  return `${customerId}@example.com`;
}

// ─── Lambda Handler ─────────────────────────────────────────────────────────

export const handler = async (
  event: EventBridgeEvent<string, EventDetail>,
  context: Context
): Promise<void> => {
  const logger = createLogger(context);

  const detailType = event["detail-type"];
  const detail = event.detail;
  const orderId = "orderId" in detail ? (detail as { orderId: string }).orderId : "unknown";
  const customerId = "customerId" in detail ? (detail as { customerId: string }).customerId : "unknown";

  logger.info("Notification triggered", { eventType: detailType, orderId });

  // ── 1. Look up the email template for this event type ──────────────────
  const templateFn = templateMap[detailType];
  if (!templateFn) {
    logger.warn("No email template for event type", { detailType });
    return;
  }

  const { subject, html } = templateFn(detail as never);

  // ── 2. Resolve customer email ──────────────────────────────────────────
  const toAddress = await getCustomerEmail(customerId);

  // ── 3. Send email via SES ──────────────────────────────────────────────
  try {
    await sesClient.send(
      new SendEmailCommand({
        Source: FROM_ADDRESS,
        Destination: { ToAddresses: [toAddress] },
        Message: {
          Subject: { Data: subject, Charset: "UTF-8" },
          Body: { Html: { Data: html, Charset: "UTF-8" } },
        },
      })
    );

    logger.info("Email sent", { orderId, eventType: detailType, to: toAddress });
  } catch (sesError: unknown) {
    const error = sesError as Error;
    logger.error("Failed to send email", {
      orderId,
      eventType: detailType,
      error: error.message,
    });
    throw sesError; // Let Lambda retry / DLQ handle it
  }
};

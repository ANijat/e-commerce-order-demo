// ─── Invoice Service ────────────────────────────────────────────────────────
// Trigger: EventBridge  "order.created"
// Responsibilities:
//   1. Generate an invoice PDF for the order
//   2. Upload it to S3
//   3. Update order status to INVOICED
//   4. Emit "invoice.issued" event
// ────────────────────────────────────────────────────────────────────────────

import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import PDFDocument from "pdfkit";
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
import type { OrderCreatedDetail } from "../shared/types";

const s3Client = new S3Client({});
const INVOICE_BUCKET = process.env.INVOICE_BUCKET ?? "store-invoices";

// ─── PDF Generation ─────────────────────────────────────────────────────────

export function generateInvoicePdf(order: OrderCreatedDetail): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks: Buffer[] = [];

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.fontSize(20).text("INVOICE", { align: "center" });
    doc.moveDown();
    doc.fontSize(12).text(`Order: ${order.orderId}`);
    doc.text(`Date: ${order.createdAt ?? new Date().toISOString()}`);
    doc.text(`Customer: ${order.customerId}`);
    doc.moveDown();

    doc.fontSize(10);
    doc.text("Item                          Qty    Unit Price    Total", {
      underline: true,
    });

    for (const item of order.items) {
      const name = item.name.padEnd(30);
      const qty = String(item.quantity).padStart(3);
      const unit = `$${item.unitPrice.toFixed(2)}`.padStart(12);
      const lineTotal = `$${item.lineTotal.toFixed(2)}`.padStart(10);
      doc.text(`${name}${qty}${unit}${lineTotal}`);
    }

    doc.moveDown();
    doc.text(`Subtotal:  $${order.subtotal.toFixed(2)}`, { align: "right" });
    doc.text(`Tax:       $${order.tax.toFixed(2)}`, { align: "right" });
    doc.text(`Shipping:  $${order.shippingCost.toFixed(2)}`, { align: "right" });
    doc.fontSize(14).text(`Total:     $${order.total.toFixed(2)}`, { align: "right" });

    doc.end();
  });
}

// ─── Lambda Handler ─────────────────────────────────────────────────────────

export const handler = async (
  event: EventBridgeEvent<"order.created", OrderCreatedDetail>,
  context: Context
): Promise<void> => {
  const logger = createLogger(context);
  const order = event.detail;
  const { orderId } = order;

  logger.info("Processing invoice", { orderId });

  // ── 1. Idempotency: only process if status is still PENDING ────────────
  try {
    await dynamoClient.send(
      new UpdateCommand({
        TableName: ORDERS_TABLE,
        Key: { orderId },
        UpdateExpression:
          "SET #status = :newStatus, updatedAt = :now, #timeline = list_append(#timeline, :event)",
        ConditionExpression: "#status = :expectedStatus",
        ExpressionAttributeNames: {
          "#status": "status",
          "#timeline": "timeline",
        },
        ExpressionAttributeValues: {
          ":newStatus": OrderStatus.INVOICED,
          ":expectedStatus": OrderStatus.PENDING,
          ":now": new Date().toISOString(),
          ":event": [
            { status: OrderStatus.INVOICED, timestamp: new Date().toISOString() },
          ],
        },
        ReturnValues: "ALL_NEW",
      })
    );
  } catch (err: unknown) {
    if ((err as { name: string }).name === "ConditionalCheckFailedException") {
      logger.info("Order already invoiced, skipping", { orderId });
      return;
    }
    throw err;
  }

  // ── 2. Generate invoice PDF ────────────────────────────────────────────
  const pdfBuffer = await generateInvoicePdf(order);
  const invoiceKey = `invoices/${orderId}.pdf`;

  await s3Client.send(
    new PutObjectCommand({
      Bucket: INVOICE_BUCKET,
      Key: invoiceKey,
      Body: pdfBuffer,
      ContentType: "application/pdf",
    })
  );

  const invoiceUrl = `https://${INVOICE_BUCKET}.s3.amazonaws.com/${invoiceKey}`;
  logger.info("Invoice PDF uploaded", { orderId, invoiceUrl });

  // ── 3. Store invoice URL on order ──────────────────────────────────────
  await dynamoClient.send(
    new UpdateCommand({
      TableName: ORDERS_TABLE,
      Key: { orderId },
      UpdateExpression: "SET invoiceUrl = :url",
      ExpressionAttributeValues: { ":url": invoiceUrl },
    })
  );

  // ── 4. Emit invoice.issued event ───────────────────────────────────────
  await publishEvent(EventType.INVOICE_ISSUED, {
    orderId,
    customerId: order.customerId,
    invoiceUrl,
    total: order.total,
    currency: order.currency ?? "USD",
    paymentMethodId: order.paymentMethodId,
    shippingAddress: order.shippingAddress,
    items: order.items,
  });

  logger.info("invoice.issued event published", { orderId });
};

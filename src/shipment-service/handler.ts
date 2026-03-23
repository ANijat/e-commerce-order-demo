// ─── Shipment Service ───────────────────────────────────────────────────────
// Trigger: EventBridge  "payment.completed"
// Responsibilities:
//   1. Create a shipment with FedEx API
//   2. Store tracking number on the order
//   3. Update order status to SHIPPED
//   4. Emit "shipment.dispatched" event
// ────────────────────────────────────────────────────────────────────────────

import https from "https";
import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from "@aws-sdk/client-secrets-manager";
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
import type {
  PaymentCompletedDetail,
  ShippingAddress,
  LineItem,
  FedExCredentials,
  ShipmentResult,
} from "../shared/types";

const secretsClient = new SecretsManagerClient({});
let fedexCredentials: FedExCredentials | null = null;

async function getFedExCredentials(): Promise<FedExCredentials> {
  if (fedexCredentials) return fedexCredentials;

  const secretName = process.env.FEDEX_SECRET_NAME ?? "ecommerce/fedex-key";
  const { SecretString } = await secretsClient.send(
    new GetSecretValueCommand({ SecretId: secretName })
  );

  fedexCredentials = JSON.parse(SecretString!) as FedExCredentials;
  return fedexCredentials;
}

// ─── FedEx API Client ───────────────────────────────────────────────────────

function callFedExApi(
  path: string,
  body: Record<string, unknown>,
  credentials: FedExCredentials
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const options: https.RequestOptions = {
      hostname: "apis.fedex.com",
      port: 443,
      path,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${credentials.accessToken}`,
        "Content-Length": Buffer.byteLength(data),
      },
    };

    const req = https.request(options, (res) => {
      let responseBody = "";
      res.on("data", (chunk: string) => (responseBody += chunk));
      res.on("end", () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(responseBody));
        } else {
          reject(
            new Error(`FedEx API error ${res.statusCode}: ${responseBody}`)
          );
        }
      });
    });

    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

export async function createFedExShipment(
  shippingAddress: ShippingAddress,
  items: LineItem[],
  credentials: FedExCredentials
): Promise<ShipmentResult> {
  const shipmentRequest = {
    accountNumber: { value: credentials.accountNumber },
    requestedShipment: {
      shipper: {
        address: {
          streetLines: ["456 Warehouse Ave"],
          city: "Memphis",
          stateOrProvinceCode: "TN",
          postalCode: "38118",
          countryCode: "US",
        },
      },
      recipients: [
        {
          address: {
            streetLines: [shippingAddress.line1, shippingAddress.line2].filter(
              Boolean
            ),
            city: shippingAddress.city,
            stateOrProvinceCode: shippingAddress.state,
            postalCode: shippingAddress.postalCode,
            countryCode: shippingAddress.country,
          },
          contact: { personName: shippingAddress.name },
        },
      ],
      serviceType: "FEDEX_GROUND",
      packagingType: "YOUR_PACKAGING",
      requestedPackageLineItems: [
        {
          weight: {
            value: items.reduce((sum, i) => sum + i.quantity, 0),
            units: "LB",
          },
        },
      ],
    },
  };

  const response = (await callFedExApi(
    "/ship/v1/shipments",
    shipmentRequest,
    credentials
  )) as {
    output?: {
      transactionShipments?: Array<{
        masterTrackingNumber?: { trackingNumber?: string };
      }>;
    };
  };

  const trackingNumber =
    response.output?.transactionShipments?.[0]?.masterTrackingNumber
      ?.trackingNumber ?? `FEDEX${Date.now()}`;

  return {
    trackingNumber,
    trackingUrl: `https://www.fedex.com/fedextrack/?trknbr=${trackingNumber}`,
  };
}

// ─── Lambda Handler ─────────────────────────────────────────────────────────

export const handler = async (
  event: EventBridgeEvent<"payment.completed", PaymentCompletedDetail>,
  context: Context
): Promise<void> => {
  const logger = createLogger(context);
  const detail = event.detail;
  const { orderId, customerId, shippingAddress, items } = detail;

  logger.info("Processing shipment", { orderId });

  // ── 1. Idempotency: only process if status is PAID ─────────────────────
  try {
    await dynamoClient.send(
      new UpdateCommand({
        TableName: ORDERS_TABLE,
        Key: { orderId },
        UpdateExpression: "SET #status = :processing, updatedAt = :now",
        ConditionExpression: "#status = :expectedStatus",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":processing": "PROCESSING_SHIPMENT",
          ":expectedStatus": OrderStatus.PAID,
          ":now": new Date().toISOString(),
        },
      })
    );
  } catch (err: unknown) {
    if ((err as { name: string }).name === "ConditionalCheckFailedException") {
      logger.info("Order not in PAID state, skipping", { orderId });
      return;
    }
    throw err;
  }

  // ── 2. Create shipment via FedEx ───────────────────────────────────────
  let shipment: ShipmentResult;
  try {
    const credentials = await getFedExCredentials();
    shipment = await createFedExShipment(shippingAddress, items, credentials);
    logger.info("FedEx shipment created", {
      orderId,
      trackingNumber: shipment.trackingNumber,
    });
  } catch (fedexError: unknown) {
    const error = fedexError as Error;
    logger.error("FedEx shipment failed", {
      orderId,
      error: error.message,
    });

    // Roll back status so the event can be retried
    await dynamoClient.send(
      new UpdateCommand({
        TableName: ORDERS_TABLE,
        Key: { orderId },
        UpdateExpression: "SET #status = :paid, updatedAt = :now",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: {
          ":paid": OrderStatus.PAID,
          ":now": new Date().toISOString(),
        },
      })
    );

    throw fedexError; // Let Lambda retry via EventBridge DLQ
  }

  // ── 3. Update order to SHIPPED ─────────────────────────────────────────
  await dynamoClient.send(
    new UpdateCommand({
      TableName: ORDERS_TABLE,
      Key: { orderId },
      UpdateExpression:
        "SET #status = :shipped, updatedAt = :now, trackingNumber = :tn, trackingUrl = :tu, #timeline = list_append(#timeline, :event)",
      ExpressionAttributeNames: {
        "#status": "status",
        "#timeline": "timeline",
      },
      ExpressionAttributeValues: {
        ":shipped": OrderStatus.SHIPPED,
        ":now": new Date().toISOString(),
        ":tn": shipment.trackingNumber,
        ":tu": shipment.trackingUrl,
        ":event": [
          { status: OrderStatus.SHIPPED, timestamp: new Date().toISOString() },
        ],
      },
    })
  );

  // ── 4. Emit shipment.dispatched event ──────────────────────────────────
  await publishEvent(EventType.SHIPMENT_DISPATCHED, {
    orderId,
    customerId,
    trackingNumber: shipment.trackingNumber,
    trackingUrl: shipment.trackingUrl,
    shippingAddress,
  });

  logger.info("shipment.dispatched event published", { orderId });
};

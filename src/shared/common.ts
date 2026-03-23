import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  QueryCommand,
  BatchGetCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  EventBridgeClient,
  PutEventsCommand,
} from "@aws-sdk/client-eventbridge";
import type { Context } from "aws-lambda";
import type { ApiGatewayResponse, LineItem, OrderTotals } from "./types";
export { OrderStatus, EventType } from "./types";

// ─── Singleton AWS Clients (reused across warm Lambda invocations) ───────────

export const dynamoClient = DynamoDBDocumentClient.from(
  new DynamoDBClient({}),
  { marshallOptions: { removeUndefinedValues: true } }
);

export const eventBridgeClient = new EventBridgeClient({});

// ─── Table / Bus Names (injected via environment) ───────────────────────────

export const ORDERS_TABLE = process.env.ORDERS_TABLE ?? "Orders";
export const PRODUCTS_TABLE = process.env.PRODUCTS_TABLE ?? "Products";
export const EVENT_BUS_NAME = process.env.EVENT_BUS_NAME ?? "ecommerce-bus";
export const EVENT_SOURCE = "com.store.ecommerce";

// ─── Re-export DynamoDB Commands ────────────────────────────────────────────

export { GetCommand, PutCommand, UpdateCommand, QueryCommand, BatchGetCommand };

// ─── Helpers ────────────────────────────────────────────────────────────────

export async function publishEvent(
  detailType: string,
  detail: Record<string, unknown>
): Promise<void> {
  const result = await eventBridgeClient.send(
    new PutEventsCommand({
      Entries: [
        {
          Source: EVENT_SOURCE,
          EventBusName: EVENT_BUS_NAME,
          DetailType: detailType,
          Detail: JSON.stringify(detail),
          Time: new Date(),
        },
      ],
    })
  );

  if (result.FailedEntryCount && result.FailedEntryCount > 0) {
    throw new Error(
      `Failed to publish event ${detailType}: ${JSON.stringify(result.Entries)}`
    );
  }
}

export function apiResponse(
  statusCode: number,
  body: Record<string, unknown>
): ApiGatewayResponse {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
    body: JSON.stringify(body),
  };
}

// ─── Logger ─────────────────────────────────────────────────────────────────

export interface Logger {
  info: (msg: string, data?: Record<string, unknown>) => void;
  warn: (msg: string, data?: Record<string, unknown>) => void;
  error: (msg: string, data?: Record<string, unknown>) => void;
}

export function createLogger(context?: Context): Logger {
  const base = {
    requestId: context?.awsRequestId,
    functionName: context?.functionName,
  };

  return {
    info: (msg, data) =>
      console.log(JSON.stringify({ level: "INFO", msg, ...base, ...data })),
    warn: (msg, data) =>
      console.warn(JSON.stringify({ level: "WARN", msg, ...base, ...data })),
    error: (msg, data) =>
      console.error(
        JSON.stringify({ level: "ERROR", msg, ...base, ...data })
      ),
  };
}

// ─── Tax Calculation ────────────────────────────────────────────────────────

const TAX_RATE = 0.089; // 8.9% — simplified; in production, this would be more complex and configurable
const SHIPPING_FLAT_RATE = 3.99;

export function calculateTotals(lineItems: LineItem[]): OrderTotals {
  const subtotal = lineItems.reduce((sum, item) => sum + item.lineTotal, 0);
  const tax = Math.round(subtotal * TAX_RATE * 100) / 100;
  const shippingCost = SHIPPING_FLAT_RATE;
  const total = Math.round((subtotal + tax + shippingCost) * 100) / 100;
  return { subtotal, tax, shippingCost, total };
}

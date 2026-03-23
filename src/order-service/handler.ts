// ─── Order Service ──────────────────────────────────────────────────────────
// Trigger: API Gateway  POST /v1/orders
// Responsibilities:
//   1. Validate the incoming request
//   2. Look up product catalogue prices (prevent client-side price tampering)
//   3. Calculate subtotal, tax, shipping, and total
//   4. Persist order in DynamoDB with PENDING status
//   5. Emit "order.created" event to EventBridge
//   6. Return 201 with order summary
// ────────────────────────────────────────────────────────────────────────────

import { v4 as uuidv4 } from "uuid";
import type { APIGatewayProxyEvent, Context } from "aws-lambda";
import {
  dynamoClient,
  ORDERS_TABLE,
  PRODUCTS_TABLE,
  OrderStatus,
  EventType,
  publishEvent,
  apiResponse,
  createLogger,
  calculateTotals,
  PutCommand,
  BatchGetCommand,
} from "../shared/common";
import type {
  ApiGatewayResponse,
  CreateOrderRequest,
  LineItem,
  Product,
  Order,
} from "../shared/types";
import { validateCreateOrderRequest } from "./validation";

// ─── Product Price Lookup ───────────────────────────────────────────────────

async function lookupProducts(
  productIds: string[]
): Promise<Map<string, Product>> {
  const keys = productIds.map((id) => ({ productId: id }));

  const { Responses } = await dynamoClient.send(
    new BatchGetCommand({
      RequestItems: {
        [PRODUCTS_TABLE]: { Keys: keys },
      },
    })
  );

  const products = (Responses?.[PRODUCTS_TABLE] ?? []) as Product[];
  return new Map(products.map((p) => [p.productId, p]));
}

// ─── Lambda Handler ─────────────────────────────────────────────────────────

export const handler = async (
  event: APIGatewayProxyEvent,
  context: Context
): Promise<ApiGatewayResponse> => {
  const logger = createLogger(context);

  try {
    // ── 1. Parse & validate ──────────────────────────────────────────────
    const body: Partial<CreateOrderRequest> = JSON.parse(event.body ?? "{}");
    const idempotencyKey =
      event.headers?.["Idempotency-Key"] ??
      event.headers?.["idempotency-key"];

    const validationErrors = validateCreateOrderRequest(body);
    if (validationErrors.length > 0) {
      logger.warn("Validation failed", { errors: validationErrors });
      return apiResponse(400, {
        error: "VALIDATION_ERROR",
        message: validationErrors.join("; "),
      });
    }

    // After validation, body is a full CreateOrderRequest
    const request = body as CreateOrderRequest;

    // ── 2. Look up product prices from catalogue ─────────────────────────
    const productIds = request.items.map((i) => i.productId);
    const productMap = await lookupProducts(productIds);

    const missingProducts = productIds.filter((id) => !productMap.has(id));
    if (missingProducts.length > 0) {
      return apiResponse(404, {
        error: "PRODUCT_NOT_FOUND",
        message: `Products not found: ${missingProducts.join(", ")}`,
      });
    }

    // ── 3. Build line items with server-side prices ──────────────────────
    const lineItems: LineItem[] = request.items.map((item) => {
      const product = productMap.get(item.productId)!;
      const unitPrice = product.price;
      const lineTotal = Math.round(unitPrice * item.quantity * 100) / 100;
      return {
        productId: item.productId,
        name: product.name,
        quantity: item.quantity,
        unitPrice,
        lineTotal,
      };
    });

    // ── 4. Calculate totals ──────────────────────────────────────────────
    const { subtotal, tax, shippingCost, total } = calculateTotals(lineItems);

    // ── 5. Create order record ───────────────────────────────────────────
    const orderId = `ord_${uuidv4().replace(/-/g, "").slice(0, 8)}`;
    const now = new Date().toISOString();

    const order: Order = {
      orderId,
      customerId: request.customerId,
      status: OrderStatus.PENDING,
      items: lineItems,
      subtotal,
      tax,
      shippingCost,
      total,
      currency: "USD",
      shippingAddress: request.shippingAddress,
      paymentMethodId: request.paymentMethodId,
      idempotencyKey: idempotencyKey ?? orderId,
      timeline: [{ status: OrderStatus.PENDING, timestamp: now }],
      createdAt: now,
      updatedAt: now,
    };

    // Conditional put: prevent duplicate orders
    try {
      await dynamoClient.send(
        new PutCommand({
          TableName: ORDERS_TABLE,
          Item: order,
          ConditionExpression: "attribute_not_exists(orderId)",
        })
      );
    } catch (err: unknown) {
      if ((err as { name: string }).name === "ConditionalCheckFailedException") {
        logger.warn("Duplicate order detected", { idempotencyKey });
        return apiResponse(409, {
          error: "DUPLICATE_ORDER",
          message: "Order already exists for this idempotency key",
        });
      }
      throw err;
    }

    logger.info("Order created", { orderId, total });

    // ── 6. Emit order.created event ──────────────────────────────────────
    await publishEvent(EventType.ORDER_CREATED, {
      orderId,
      customerId: request.customerId,
      items: lineItems,
      subtotal,
      tax,
      shippingCost,
      total,
      currency: "USD",
      shippingAddress: request.shippingAddress,
      paymentMethodId: request.paymentMethodId,
    });

    logger.info("order.created event published", { orderId });

    // ── 7. Return success response ───────────────────────────────────────
    return apiResponse(201, {
      orderId,
      status: OrderStatus.PENDING,
      items: lineItems,
      subtotal,
      tax,
      shippingCost,
      total,
      currency: "USD",
      createdAt: now,
    });
  } catch (err: unknown) {
    const error = err as Error;
    logger.error("Unhandled error in Order Service", {
      error: error.message,
      stack: error.stack,
    });

    return apiResponse(500, {
      error: "INTERNAL_ERROR",
      message: "An unexpected error occurred",
    });
  }
};

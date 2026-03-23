// ─── Get Order Handler ──────────────────────────────────────────────────────
// Trigger: API Gateway  GET /v1/orders/:orderId
// ────────────────────────────────────────────────────────────────────────────

import type { APIGatewayProxyEvent, Context } from "aws-lambda";
import {
  dynamoClient,
  ORDERS_TABLE,
  apiResponse,
  createLogger,
  GetCommand,
} from "../shared/common";
import type { ApiGatewayResponse, Order } from "../shared/types";

export const handler = async (
  event: APIGatewayProxyEvent,
  context: Context
): Promise<ApiGatewayResponse> => {
  const logger = createLogger(context);

  try {
    const orderId = event.pathParameters?.orderId;

    if (!orderId) {
      return apiResponse(400, {
        error: "VALIDATION_ERROR",
        message: "orderId path parameter is required",
      });
    }

    const { Item } = await dynamoClient.send(
      new GetCommand({
        TableName: ORDERS_TABLE,
        Key: { orderId },
      })
    );

    if (!Item) {
      return apiResponse(404, {
        error: "ORDER_NOT_FOUND",
        message: `Order ${orderId} not found`,
      });
    }

    const order = Item as Order;

    // Strip internal fields before returning
    const {
      idempotencyKey: _idemKey,
      paymentMethodId: _pmId,
      paymentError: _pErr,
      ...safeOrder
    } = order;

    return apiResponse(200, safeOrder as unknown as Record<string, unknown>);
  } catch (err: unknown) {
    const error = err as Error;
    logger.error("Error fetching order", {
      error: error.message,
      stack: error.stack,
    });

    return apiResponse(500, {
      error: "INTERNAL_ERROR",
      message: "An unexpected error occurred",
    });
  }
};

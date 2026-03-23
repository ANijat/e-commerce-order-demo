// ─── Order Service Handler Tests ────────────────────────────────────────────

// Mock AWS SDK modules before importing the handler
const mockDynamoSend = jest.fn();
const mockPublishEvent = jest.fn();

jest.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: mockDynamoSend }),
  },
  GetCommand: jest.fn().mockImplementation((p: Record<string, unknown>) => ({ ...p, _type: "Get" })),
  PutCommand: jest.fn().mockImplementation((p: Record<string, unknown>) => ({ ...p, _type: "Put" })),
  UpdateCommand: jest.fn().mockImplementation((p: Record<string, unknown>) => ({ ...p, _type: "Update" })),
  QueryCommand: jest.fn().mockImplementation((p: Record<string, unknown>) => ({ ...p, _type: "Query" })),
  BatchGetCommand: jest.fn().mockImplementation((p: Record<string, unknown>) => ({ ...p, _type: "BatchGet" })),
}));

jest.mock("@aws-sdk/client-eventbridge", () => ({
  EventBridgeClient: jest.fn().mockImplementation(() => ({
    send: mockPublishEvent,
  })),
  PutEventsCommand: jest.fn().mockImplementation((p: unknown) => p),
}));

jest.mock("uuid", () => ({
  v4: () => "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
}));

import { handler } from "../../src/order-service/handler";
import {
  TEST_CREATE_ORDER_REQUEST,
  TEST_PRODUCTS,
  createMockContext,
  createApiGatewayEvent,
} from "../fixtures";

describe("Order Service Handler", () => {
  const context = createMockContext();

  beforeEach(() => {
    jest.clearAllMocks();

    // Default: BatchGet returns products, PutCommand succeeds, EventBridge succeeds
    mockDynamoSend.mockImplementation((cmd: { _type?: string }) => {
      if (cmd._type === "BatchGet") {
        return Promise.resolve({
          Responses: { Products: TEST_PRODUCTS },
        });
      }
      return Promise.resolve({});
    });

    mockPublishEvent.mockResolvedValue({ FailedEntryCount: 0, Entries: [] });
  });

  it("returns 201 with order summary on success", async () => {
    const event = createApiGatewayEvent(TEST_CREATE_ORDER_REQUEST, {
      "Idempotency-Key": "idem-123",
    });

    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(201);
    const body = JSON.parse(response.body);
    expect(body.orderId).toMatch(/^ord_/);
    expect(body.status).toBe("PENDING");
    expect(body.items).toHaveLength(2);
    expect(body.total).toBeDefined();
    expect(body.currency).toBe("USD");
  });

  it("returns 400 for invalid request body", async () => {
    const event = createApiGatewayEvent({});
    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.body);
    expect(body.error).toBe("VALIDATION_ERROR");
  });

  it("returns 404 when a product is not found", async () => {
    mockDynamoSend.mockImplementation((cmd: { _type?: string }) => {
      if (cmd._type === "BatchGet") {
        // Only return one product — the other is "missing"
        return Promise.resolve({
          Responses: { Products: [TEST_PRODUCTS[0]] },
        });
      }
      return Promise.resolve({});
    });

    const event = createApiGatewayEvent(TEST_CREATE_ORDER_REQUEST);
    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(404);
    const body = JSON.parse(response.body);
    expect(body.error).toBe("PRODUCT_NOT_FOUND");
    expect(body.message).toContain("prod_042");
  });

  it("returns 409 for duplicate idempotency key", async () => {
    mockDynamoSend.mockImplementation((cmd: { _type?: string }) => {
      if (cmd._type === "BatchGet") {
        return Promise.resolve({ Responses: { Products: TEST_PRODUCTS } });
      }
      if (cmd._type === "Put") {
        const error = new Error("ConditionalCheckFailedException");
        error.name = "ConditionalCheckFailedException";
        return Promise.reject(error);
      }
      return Promise.resolve({});
    });

    const event = createApiGatewayEvent(TEST_CREATE_ORDER_REQUEST, {
      "Idempotency-Key": "duplicate-key",
    });
    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(409);
    const body = JSON.parse(response.body);
    expect(body.error).toBe("DUPLICATE_ORDER");
  });

  it("returns 500 for unexpected errors", async () => {
    mockDynamoSend.mockRejectedValue(new Error("DynamoDB unavailable"));

    const event = createApiGatewayEvent(TEST_CREATE_ORDER_REQUEST);
    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(500);
    const body = JSON.parse(response.body);
    expect(body.error).toBe("INTERNAL_ERROR");
  });

  it("publishes order.created event to EventBridge", async () => {
    const event = createApiGatewayEvent(TEST_CREATE_ORDER_REQUEST);
    await handler(event as never, context);

    // EventBridge send is called once
    expect(mockPublishEvent).toHaveBeenCalledTimes(1);
  });

  it("calculates prices server-side, not from client", async () => {
    const event = createApiGatewayEvent(TEST_CREATE_ORDER_REQUEST);
    const response = await handler(event as never, context);
    const body = JSON.parse(response.body);

    // Should use prices from product lookup (49.99, 12.99), not anything from client
    const headphones = body.items.find(
      (i: { productId: string }) => i.productId === "prod_001"
    );
    expect(headphones.unitPrice).toBe(49.99);
    expect(headphones.lineTotal).toBe(99.98); // 49.99 * 2
  });

  it("persists order with correct structure", async () => {
    const event = createApiGatewayEvent(TEST_CREATE_ORDER_REQUEST);
    await handler(event as never, context);

    // Find the PutCommand call
    const putCall = mockDynamoSend.mock.calls.find(
      ([cmd]: [{ _type?: string }]) => cmd._type === "Put"
    );
    expect(putCall).toBeDefined();

    const putParams = putCall![0];
    expect(putParams.TableName).toBe("Orders");
    expect(putParams.Item.status).toBe("PENDING");
    expect(putParams.Item.timeline).toHaveLength(1);
    expect(putParams.ConditionExpression).toBe("attribute_not_exists(orderId)");
  });
});

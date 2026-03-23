// ─── Get Order Handler Tests ────────────────────────────────────────────────

const mockDynamoSend = jest.fn();

jest.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: mockDynamoSend }),
  },
  GetCommand: jest.fn().mockImplementation((p: Record<string, unknown>) => ({ ...p, _type: "Get" })),
  PutCommand: jest.fn(),
  UpdateCommand: jest.fn(),
  QueryCommand: jest.fn(),
  BatchGetCommand: jest.fn(),
}));

jest.mock("@aws-sdk/client-eventbridge", () => ({
  EventBridgeClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PutEventsCommand: jest.fn(),
}));

import { handler } from "../../src/order-service/getOrder";
import { createMockContext, createApiGatewayEvent, TEST_LINE_ITEMS } from "../fixtures";

describe("Get Order Handler", () => {
  const context = createMockContext();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("returns 200 with order data", async () => {
    mockDynamoSend.mockResolvedValue({
      Item: {
        orderId: "ord_test1234",
        customerId: "cust_abc123",
        status: "SHIPPED",
        items: TEST_LINE_ITEMS,
        subtotal: 112.97,
        tax: 10.05,
        total: 129.01,
        currency: "USD",
        idempotencyKey: "secret-key",
        paymentMethodId: "pm_secret",
        createdAt: "2026-03-22T14:30:00Z",
        updatedAt: "2026-03-22T14:30:10Z",
      },
    });

    const event = createApiGatewayEvent(null, {}, { orderId: "ord_test1234" });
    event.httpMethod = "GET";
    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.orderId).toBe("ord_test1234");
    expect(body.status).toBe("SHIPPED");
    // Internal fields should be stripped
    expect(body.idempotencyKey).toBeUndefined();
    expect(body.paymentMethodId).toBeUndefined();
  });

  it("returns 404 for non-existent order", async () => {
    mockDynamoSend.mockResolvedValue({ Item: undefined });

    const event = createApiGatewayEvent(null, {}, { orderId: "ord_nonexist" });
    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(404);
    const body = JSON.parse(response.body);
    expect(body.error).toBe("ORDER_NOT_FOUND");
  });

  it("returns 400 when orderId is missing", async () => {
    const event = createApiGatewayEvent(null, {}, {});
    event.pathParameters = null;
    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(400);
  });

  it("returns 500 on DynamoDB failure", async () => {
    mockDynamoSend.mockRejectedValue(new Error("Connection timeout"));

    const event = createApiGatewayEvent(null, {}, { orderId: "ord_test1234" });
    const response = await handler(event as never, context);

    expect(response.statusCode).toBe(500);
  });
});

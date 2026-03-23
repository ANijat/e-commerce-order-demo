// ─── Payment Service Handler Tests ──────────────────────────────────────────

const mockDynamoSend = jest.fn();
const mockPublishEvent = jest.fn();
const mockStripeCreate = jest.fn();
const mockSecretsManagerSend = jest.fn();

jest.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: mockDynamoSend }),
  },
  GetCommand: jest.fn(),
  PutCommand: jest.fn(),
  UpdateCommand: jest.fn().mockImplementation((p: Record<string, unknown>) => ({ ...p, _type: "Update" })),
  QueryCommand: jest.fn(),
  BatchGetCommand: jest.fn(),
}));

jest.mock("@aws-sdk/client-eventbridge", () => ({
  EventBridgeClient: jest.fn().mockImplementation(() => ({
    send: mockPublishEvent,
  })),
  PutEventsCommand: jest.fn().mockImplementation((p: unknown) => p),
}));

jest.mock("@aws-sdk/client-secrets-manager", () => ({
  SecretsManagerClient: jest.fn().mockImplementation(() => ({
    send: mockSecretsManagerSend,
  })),
  GetSecretValueCommand: jest.fn().mockImplementation((p: unknown) => p),
}));

jest.mock("stripe", () => {
  return jest.fn().mockImplementation(() => ({
    paymentIntents: {
      create: mockStripeCreate,
    },
  }));
});

import { handler } from "../../src/payment-service/handler";
import {
  TEST_INVOICE_ISSUED_DETAIL,
  createMockContext,
  createEventBridgeEvent,
} from "../fixtures";

describe("Payment Service Handler", () => {
  const context = createMockContext({ functionName: "payment-service" });

  beforeEach(() => {
    jest.clearAllMocks();
    mockDynamoSend.mockResolvedValue({});
    mockPublishEvent.mockResolvedValue({ FailedEntryCount: 0, Entries: [] });
    mockSecretsManagerSend.mockResolvedValue({
      SecretString: JSON.stringify({ apiKey: "sk_test_123" }),
    });
    mockStripeCreate.mockResolvedValue({
      id: "pi_test_abc",
      status: "succeeded",
    });
  });

  it("charges Stripe and emits payment.completed", async () => {
    const event = createEventBridgeEvent("invoice.issued", TEST_INVOICE_ISSUED_DETAIL);
    await handler(event as never, context);

    // Stripe should be called once
    expect(mockStripeCreate).toHaveBeenCalledTimes(1);
    expect(mockStripeCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 12901, // 129.01 * 100
        currency: "usd",
        customer: "cust_abc123",
        payment_method: "pm_stripe_xyz789",
        confirm: true,
        off_session: true,
      }),
      expect.objectContaining({
        idempotencyKey: "payment_ord_test1234",
      })
    );

    // EventBridge: payment.completed
    expect(mockPublishEvent).toHaveBeenCalledTimes(1);
  });

  it("skips processing if not in INVOICED state (idempotent)", async () => {
    const conditionError = new Error("ConditionalCheckFailedException");
    conditionError.name = "ConditionalCheckFailedException";
    mockDynamoSend.mockRejectedValueOnce(conditionError);

    const event = createEventBridgeEvent("invoice.issued", TEST_INVOICE_ISSUED_DETAIL);
    await handler(event as never, context);

    expect(mockStripeCreate).not.toHaveBeenCalled();
    expect(mockPublishEvent).not.toHaveBeenCalled();
  });

  it("emits payment.failed on Stripe decline", async () => {
    const stripeError = new Error("Your card was declined") as Error & {
      code: string;
    };
    stripeError.code = "card_declined";
    mockStripeCreate.mockRejectedValue(stripeError);

    const event = createEventBridgeEvent("invoice.issued", TEST_INVOICE_ISSUED_DETAIL);
    await handler(event as never, context);

    // Should update status to PAYMENT_FAILED (second DynamoDB call after the lock)
    const failedUpdate = mockDynamoSend.mock.calls.find(
      ([cmd]: [{ ExpressionAttributeValues?: Record<string, string> }]) =>
        cmd.ExpressionAttributeValues?.[":failed"] === "PAYMENT_FAILED"
    );
    expect(failedUpdate).toBeDefined();

    // Should publish payment.failed
    expect(mockPublishEvent).toHaveBeenCalledTimes(1);
  });

  it("updates order status to PAID on success", async () => {
    const event = createEventBridgeEvent("invoice.issued", TEST_INVOICE_ISSUED_DETAIL);
    await handler(event as never, context);

    const paidUpdate = mockDynamoSend.mock.calls.find(
      ([cmd]: [{ ExpressionAttributeValues?: Record<string, string> }]) =>
        cmd.ExpressionAttributeValues?.[":paid"] === "PAID"
    );
    expect(paidUpdate).toBeDefined();
  });

  it("uses Stripe idempotency key based on orderId", async () => {
    const event = createEventBridgeEvent("invoice.issued", TEST_INVOICE_ISSUED_DETAIL);
    await handler(event as never, context);

    const [, opts] = mockStripeCreate.mock.calls[0];
    expect(opts.idempotencyKey).toBe("payment_ord_test1234");
  });
});

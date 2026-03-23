// ─── Notification Service Handler Tests ─────────────────────────────────────

const mockSesSend = jest.fn();

jest.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: jest.fn().mockImplementation(() => ({})),
}));

jest.mock("@aws-sdk/lib-dynamodb", () => ({
  DynamoDBDocumentClient: {
    from: jest.fn().mockReturnValue({ send: jest.fn() }),
  },
  GetCommand: jest.fn(),
  PutCommand: jest.fn(),
  UpdateCommand: jest.fn(),
  QueryCommand: jest.fn(),
  BatchGetCommand: jest.fn(),
}));

jest.mock("@aws-sdk/client-eventbridge", () => ({
  EventBridgeClient: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PutEventsCommand: jest.fn(),
}));

jest.mock("@aws-sdk/client-ses", () => ({
  SESClient: jest.fn().mockImplementation(() => ({ send: mockSesSend })),
  SendEmailCommand: jest.fn().mockImplementation((p: unknown) => p),
}));

import { handler } from "../../src/notification-service/handler";
import {
  TEST_ORDER_CREATED_DETAIL,
  TEST_INVOICE_ISSUED_DETAIL,
  TEST_PAYMENT_COMPLETED_DETAIL,
  TEST_PAYMENT_FAILED_DETAIL,
  TEST_SHIPMENT_DISPATCHED_DETAIL,
  createMockContext,
  createEventBridgeEvent,
} from "../fixtures";

describe("Notification Service Handler", () => {
  const context = createMockContext({ functionName: "notification-service" });

  beforeEach(() => {
    jest.clearAllMocks();
    mockSesSend.mockResolvedValue({});
  });

  it("sends 'Order Received' email on order.created", async () => {
    const event = createEventBridgeEvent("order.created", TEST_ORDER_CREATED_DETAIL);
    await handler(event as never, context);

    expect(mockSesSend).toHaveBeenCalledTimes(1);
    const emailCmd = mockSesSend.mock.calls[0][0];
    expect(emailCmd.Message.Subject.Data).toContain("Order Received");
    expect(emailCmd.Destination.ToAddresses[0]).toBe("cust_abc123@example.com");
  });

  it("sends 'Invoice' email on invoice.issued", async () => {
    const event = createEventBridgeEvent("invoice.issued", TEST_INVOICE_ISSUED_DETAIL);
    await handler(event as never, context);

    expect(mockSesSend).toHaveBeenCalledTimes(1);
    const emailCmd = mockSesSend.mock.calls[0][0];
    expect(emailCmd.Message.Subject.Data).toContain("Invoice");
    expect(emailCmd.Message.Body.Html.Data).toContain("Download Invoice PDF");
  });

  it("sends 'Payment Confirmed' email on payment.completed", async () => {
    const event = createEventBridgeEvent("payment.completed", TEST_PAYMENT_COMPLETED_DETAIL);
    await handler(event as never, context);

    expect(mockSesSend).toHaveBeenCalledTimes(1);
    const emailCmd = mockSesSend.mock.calls[0][0];
    expect(emailCmd.Message.Subject.Data).toContain("Payment Confirmed");
  });

  it("sends 'Payment Issue' email on payment.failed", async () => {
    const event = createEventBridgeEvent("payment.failed", TEST_PAYMENT_FAILED_DETAIL);
    await handler(event as never, context);

    expect(mockSesSend).toHaveBeenCalledTimes(1);
    const emailCmd = mockSesSend.mock.calls[0][0];
    expect(emailCmd.Message.Subject.Data).toContain("Payment Issue");
    expect(emailCmd.Message.Body.Html.Data).toContain("card was declined");
  });

  it("sends 'Shipped' email on shipment.dispatched", async () => {
    const event = createEventBridgeEvent("shipment.dispatched", TEST_SHIPMENT_DISPATCHED_DETAIL);
    await handler(event as never, context);

    expect(mockSesSend).toHaveBeenCalledTimes(1);
    const emailCmd = mockSesSend.mock.calls[0][0];
    expect(emailCmd.Message.Subject.Data).toContain("Shipped");
    expect(emailCmd.Message.Body.Html.Data).toContain("FEDEX123456789");
    expect(emailCmd.Message.Body.Html.Data).toContain("Track Your Package");
  });

  it("skips unknown event types gracefully", async () => {
    const event = createEventBridgeEvent("order.cancelled", { orderId: "ord_1", customerId: "c1" });
    await handler(event as never, context);

    expect(mockSesSend).not.toHaveBeenCalled();
  });

  it("rethrows SES errors to trigger DLQ retry", async () => {
    mockSesSend.mockRejectedValue(new Error("SES throttled"));

    const event = createEventBridgeEvent("order.created", TEST_ORDER_CREATED_DETAIL);
    await expect(handler(event as never, context)).rejects.toThrow("SES throttled");
  });
});

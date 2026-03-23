// ─── Invoice Service Handler Tests ──────────────────────────────────────────

const mockDynamoSend = jest.fn();
const mockS3Send = jest.fn();
const mockPublishEvent = jest.fn();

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

jest.mock("@aws-sdk/client-s3", () => ({
  S3Client: jest.fn().mockImplementation(() => ({ send: mockS3Send })),
  PutObjectCommand: jest.fn().mockImplementation((p: unknown) => p),
}));

jest.mock("pdfkit", () => {
  const { EventEmitter } = require("events");
  return jest.fn().mockImplementation(() => {
    const emitter = new EventEmitter();
    const mock = Object.assign(emitter, {
      fontSize: jest.fn().mockReturnThis(),
      text: jest.fn().mockReturnThis(),
      moveDown: jest.fn().mockReturnThis(),
      end: jest.fn().mockImplementation(function (this: InstanceType<typeof EventEmitter>) {
        this.emit("data", Buffer.from("fake-pdf"));
        this.emit("end");
      }),
    });
    return mock;
  });
});

import { handler } from "../../src/invoice-service/handler";
import {
  TEST_ORDER_CREATED_DETAIL,
  createMockContext,
  createEventBridgeEvent,
} from "../fixtures";

describe("Invoice Service Handler", () => {
  const context = createMockContext({ functionName: "invoice-service" });

  beforeEach(() => {
    jest.clearAllMocks();
    mockDynamoSend.mockResolvedValue({ Attributes: {} });
    mockS3Send.mockResolvedValue({});
    mockPublishEvent.mockResolvedValue({ FailedEntryCount: 0, Entries: [] });
  });

  it("processes a valid order.created event", async () => {
    const event = createEventBridgeEvent("order.created", TEST_ORDER_CREATED_DETAIL);
    await handler(event as never, context);

    // DynamoDB should be called at least twice (status update + invoice URL)
    expect(mockDynamoSend).toHaveBeenCalledTimes(2);
    // S3 should be called once (upload PDF)
    expect(mockS3Send).toHaveBeenCalledTimes(1);
    // EventBridge should be called once (invoice.issued)
    expect(mockPublishEvent).toHaveBeenCalledTimes(1);
  });

  it("updates order status to INVOICED", async () => {
    const event = createEventBridgeEvent("order.created", TEST_ORDER_CREATED_DETAIL);
    await handler(event as never, context);

    const firstCall = mockDynamoSend.mock.calls[0][0];
    expect(firstCall.ExpressionAttributeValues[":newStatus"]).toBe("INVOICED");
    expect(firstCall.ExpressionAttributeValues[":expectedStatus"]).toBe("PENDING");
  });

  it("skips processing if order is already invoiced (idempotent)", async () => {
    const conditionError = new Error("ConditionalCheckFailedException");
    conditionError.name = "ConditionalCheckFailedException";
    mockDynamoSend.mockRejectedValueOnce(conditionError);

    const event = createEventBridgeEvent("order.created", TEST_ORDER_CREATED_DETAIL);
    await handler(event as never, context);

    // Should not upload to S3 or publish event
    expect(mockS3Send).not.toHaveBeenCalled();
    expect(mockPublishEvent).not.toHaveBeenCalled();
  });

  it("rethrows non-conditional DynamoDB errors", async () => {
    mockDynamoSend.mockRejectedValueOnce(new Error("Throttled"));

    const event = createEventBridgeEvent("order.created", TEST_ORDER_CREATED_DETAIL);
    await expect(handler(event as never, context)).rejects.toThrow("Throttled");
  });

  it("uploads PDF to correct S3 key", async () => {
    const event = createEventBridgeEvent("order.created", TEST_ORDER_CREATED_DETAIL);
    await handler(event as never, context);

    const s3Call = mockS3Send.mock.calls[0][0];
    expect(s3Call.Key).toBe("invoices/ord_test1234.pdf");
    expect(s3Call.ContentType).toBe("application/pdf");
  });
});

// ─── Shipment Service Handler Tests ─────────────────────────────────────────

const mockDynamoSend = jest.fn();
const mockPublishEvent = jest.fn();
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

// Mock the https module to simulate FedEx API responses
jest.mock("https", () => {
  const { EventEmitter } = require("events");
  return {
    request: jest.fn().mockImplementation((_opts: unknown, callback: (res: unknown) => void) => {
      const res = new EventEmitter();
      Object.assign(res, { statusCode: 200 });

      // Simulate async response
      process.nextTick(() => {
        callback(res);
        res.emit(
          "data",
          JSON.stringify({
            output: {
              transactionShipments: [
                {
                  masterTrackingNumber: {
                    trackingNumber: "FEDEX999888777",
                  },
                },
              ],
            },
          })
        );
        res.emit("end");
      });

      const req = new EventEmitter();
      Object.assign(req, {
        write: jest.fn(),
        end: jest.fn(),
      });
      return req;
    }),
  };
});

import { handler } from "../../src/shipment-service/handler";
import {
  TEST_PAYMENT_COMPLETED_DETAIL,
  createMockContext,
  createEventBridgeEvent,
} from "../fixtures";

describe("Shipment Service Handler", () => {
  const context = createMockContext({ functionName: "shipment-service" });

  beforeEach(() => {
    jest.clearAllMocks();
    mockDynamoSend.mockResolvedValue({});
    mockPublishEvent.mockResolvedValue({ FailedEntryCount: 0, Entries: [] });
    mockSecretsManagerSend.mockResolvedValue({
      SecretString: JSON.stringify({
        accountNumber: "ACCT123",
        accessToken: "token_xyz",
      }),
    });
  });

  it("creates shipment and emits shipment.dispatched", async () => {
    const event = createEventBridgeEvent(
      "payment.completed",
      TEST_PAYMENT_COMPLETED_DETAIL
    );
    await handler(event as never, context);

    // EventBridge should receive shipment.dispatched
    expect(mockPublishEvent).toHaveBeenCalledTimes(1);

    // Final DynamoDB update should set SHIPPED with tracking info
    const shippedUpdate = mockDynamoSend.mock.calls.find(
      ([cmd]: [{ ExpressionAttributeValues?: Record<string, string> }]) =>
        cmd.ExpressionAttributeValues?.[":shipped"] === "SHIPPED"
    );
    expect(shippedUpdate).toBeDefined();

    const params = shippedUpdate![0];
    expect(params.ExpressionAttributeValues[":tn"]).toBe("FEDEX999888777");
  });

  it("skips processing if not in PAID state (idempotent)", async () => {
    const conditionError = new Error("ConditionalCheckFailedException");
    conditionError.name = "ConditionalCheckFailedException";
    mockDynamoSend.mockRejectedValueOnce(conditionError);

    const event = createEventBridgeEvent(
      "payment.completed",
      TEST_PAYMENT_COMPLETED_DETAIL
    );
    await handler(event as never, context);

    // No FedEx call, no EventBridge publish
    expect(mockPublishEvent).not.toHaveBeenCalled();
  });

  it("rolls back status and rethrows on FedEx failure", async () => {
    // Make FedEx API fail
    const https = require("https");
    const { EventEmitter } = require("events");
    https.request.mockImplementationOnce(
      (_opts: unknown, callback: (res: unknown) => void) => {
        const res = new EventEmitter();
        Object.assign(res, { statusCode: 500 });

        process.nextTick(() => {
          callback(res);
          res.emit("data", "Internal Server Error");
          res.emit("end");
        });

        const req = new EventEmitter();
        Object.assign(req, { write: jest.fn(), end: jest.fn() });
        return req;
      }
    );

    const event = createEventBridgeEvent(
      "payment.completed",
      TEST_PAYMENT_COMPLETED_DETAIL
    );

    await expect(handler(event as never, context)).rejects.toThrow("FedEx API error");

    // Should roll back to PAID
    const rollbackCall = mockDynamoSend.mock.calls.find(
      ([cmd]: [{ ExpressionAttributeValues?: Record<string, string> }]) =>
        cmd.ExpressionAttributeValues?.[":paid"] === "PAID"
    );
    expect(rollbackCall).toBeDefined();
  });
});

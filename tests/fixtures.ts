// ─── Test Fixtures ──────────────────────────────────────────────────────────
// Shared mock data used across all test suites.
// ────────────────────────────────────────────────────────────────────────────

import type {
  CreateOrderRequest,
  ShippingAddress,
  LineItem,
  OrderCreatedDetail,
  InvoiceIssuedDetail,
  PaymentCompletedDetail,
  PaymentFailedDetail,
  ShipmentDispatchedDetail,
  Product,
} from "../src/shared/types";
import type { Context } from "aws-lambda";

export const TEST_SHIPPING_ADDRESS: ShippingAddress = {
  name: "Jane Doe",
  line1: "123 Main St",
  line2: "Apt 4B",
  city: "New York",
  state: "NY",
  postalCode: "10001",
  country: "US",
};

export const TEST_PRODUCTS: Product[] = [
  { productId: "prod_001", name: "Wireless Headphones", price: 49.99 },
  { productId: "prod_042", name: "USB-C Cable", price: 12.99 },
];

export const TEST_LINE_ITEMS: LineItem[] = [
  {
    productId: "prod_001",
    name: "Wireless Headphones",
    quantity: 2,
    unitPrice: 49.99,
    lineTotal: 99.98,
  },
  {
    productId: "prod_042",
    name: "USB-C Cable",
    quantity: 1,
    unitPrice: 12.99,
    lineTotal: 12.99,
  },
];

export const TEST_CREATE_ORDER_REQUEST: CreateOrderRequest = {
  customerId: "cust_abc123",
  items: [
    { productId: "prod_001", quantity: 2 },
    { productId: "prod_042", quantity: 1 },
  ],
  shippingAddress: TEST_SHIPPING_ADDRESS,
  paymentMethodId: "pm_stripe_xyz789",
};

export const TEST_ORDER_CREATED_DETAIL: OrderCreatedDetail = {
  orderId: "ord_test1234",
  customerId: "cust_abc123",
  items: TEST_LINE_ITEMS,
  subtotal: 112.97,
  tax: 10.05,
  shippingCost: 5.99,
  total: 129.01,
  currency: "USD",
  shippingAddress: TEST_SHIPPING_ADDRESS,
  paymentMethodId: "pm_stripe_xyz789",
};

export const TEST_INVOICE_ISSUED_DETAIL: InvoiceIssuedDetail = {
  orderId: "ord_test1234",
  customerId: "cust_abc123",
  invoiceUrl: "https://store-invoices.s3.amazonaws.com/invoices/ord_test1234.pdf",
  total: 129.01,
  currency: "USD",
  paymentMethodId: "pm_stripe_xyz789",
  shippingAddress: TEST_SHIPPING_ADDRESS,
  items: TEST_LINE_ITEMS,
};

export const TEST_PAYMENT_COMPLETED_DETAIL: PaymentCompletedDetail = {
  orderId: "ord_test1234",
  customerId: "cust_abc123",
  paymentIntentId: "pi_test_abc",
  total: 129.01,
  currency: "USD",
  shippingAddress: TEST_SHIPPING_ADDRESS,
  items: TEST_LINE_ITEMS,
};

export const TEST_PAYMENT_FAILED_DETAIL: PaymentFailedDetail = {
  orderId: "ord_test1234",
  customerId: "cust_abc123",
  error: "Your card was declined",
  code: "card_declined",
};

export const TEST_SHIPMENT_DISPATCHED_DETAIL: ShipmentDispatchedDetail = {
  orderId: "ord_test1234",
  customerId: "cust_abc123",
  trackingNumber: "FEDEX123456789",
  trackingUrl: "https://www.fedex.com/fedextrack/?trknbr=FEDEX123456789",
  shippingAddress: TEST_SHIPPING_ADDRESS,
};

export function createMockContext(overrides?: Partial<Context>): Context {
  return {
    awsRequestId: "test-request-id",
    functionName: "test-function",
    functionVersion: "$LATEST",
    invokedFunctionArn: "arn:aws:lambda:us-east-1:123456789:function:test",
    memoryLimitInMB: "256",
    logGroupName: "/aws/lambda/test",
    logStreamName: "2026/03/22/[$LATEST]abc123",
    callbackWaitsForEmptyEventLoop: true,
    getRemainingTimeInMillis: () => 30000,
    done: () => {},
    fail: () => {},
    succeed: () => {},
    ...overrides,
  };
}

export function createApiGatewayEvent(
  body: unknown,
  headers?: Record<string, string>,
  pathParameters?: Record<string, string>
) {
  return {
    body: JSON.stringify(body),
    headers: headers ?? {},
    pathParameters: pathParameters ?? null,
    multiValueHeaders: {},
    httpMethod: "POST",
    isBase64Encoded: false,
    path: "/v1/orders",
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    stageVariables: null,
    requestContext: {} as never,
    resource: "",
  };
}

export function createEventBridgeEvent<T>(
  detailType: string,
  detail: T
) {
  return {
    version: "0",
    id: "test-event-id",
    "detail-type": detailType,
    source: "com.store.ecommerce",
    account: "123456789",
    time: "2026-03-22T14:30:00Z",
    region: "us-east-1",
    resources: [],
    detail,
  };
}

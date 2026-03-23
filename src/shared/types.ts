// ─── Domain Types ───────────────────────────────────────────────────────────

export const OrderStatus = {
  PENDING: "PENDING",
  INVOICED: "INVOICED",
  PAID: "PAID",
  PAYMENT_FAILED: "PAYMENT_FAILED",
  SHIPPED: "SHIPPED",
  SHIPMENT_FAILED: "SHIPMENT_FAILED",
} as const;

export type OrderStatusValue = (typeof OrderStatus)[keyof typeof OrderStatus];

export const EventType = {
  ORDER_CREATED: "order.created",
  INVOICE_ISSUED: "invoice.issued",
  PAYMENT_COMPLETED: "payment.completed",
  PAYMENT_FAILED: "payment.failed",
  SHIPMENT_DISPATCHED: "shipment.dispatched",
  SHIPMENT_FAILED: "shipment.failed",
} as const;

export type EventTypeValue = (typeof EventType)[keyof typeof EventType];

// ─── Shipping Address ───────────────────────────────────────────────────────

export interface ShippingAddress {
  name: string;
  line1: string;
  line2?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

// ─── Line Item ──────────────────────────────────────────────────────────────

export interface LineItem {
  productId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

// ─── Cart Item (from client request) ────────────────────────────────────────

export interface CartItem {
  productId: string;
  quantity: number;
}

// ─── Order ──────────────────────────────────────────────────────────────────

export interface TimelineEntry {
  status: string;
  timestamp: string;
}

export interface Order {
  orderId: string;
  customerId: string;
  status: OrderStatusValue;
  items: LineItem[];
  subtotal: number;
  tax: number;
  shippingCost: number;
  total: number;
  currency: string;
  shippingAddress: ShippingAddress;
  paymentMethodId: string;
  idempotencyKey: string;
  timeline: TimelineEntry[];
  invoiceUrl?: string;
  paymentId?: string;
  paymentError?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  createdAt: string;
  updatedAt: string;
}

// ─── Create Order Request ───────────────────────────────────────────────────

export interface CreateOrderRequest {
  customerId: string;
  items: CartItem[];
  shippingAddress: ShippingAddress;
  paymentMethodId: string;
}

// ─── Product (from catalogue) ───────────────────────────────────────────────

export interface Product {
  productId: string;
  name: string;
  price: number;
}

// ─── Totals ─────────────────────────────────────────────────────────────────

export interface OrderTotals {
  subtotal: number;
  tax: number;
  shippingCost: number;
  total: number;
}

// ─── API Response ───────────────────────────────────────────────────────────

export interface ApiGatewayResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

// ─── EventBridge Detail Payloads ────────────────────────────────────────────

export interface OrderCreatedDetail {
  orderId: string;
  customerId: string;
  items: LineItem[];
  subtotal: number;
  tax: number;
  shippingCost: number;
  total: number;
  currency: string;
  shippingAddress: ShippingAddress;
  paymentMethodId: string;
  createdAt?: string;
}

export interface InvoiceIssuedDetail {
  orderId: string;
  customerId: string;
  invoiceUrl: string;
  total: number;
  currency: string;
  paymentMethodId: string;
  shippingAddress: ShippingAddress;
  items: LineItem[];
}

export interface PaymentCompletedDetail {
  orderId: string;
  customerId: string;
  paymentIntentId: string;
  total: number;
  currency: string;
  shippingAddress: ShippingAddress;
  items: LineItem[];
}

export interface PaymentFailedDetail {
  orderId: string;
  customerId: string;
  error: string;
  code?: string;
}

export interface ShipmentDispatchedDetail {
  orderId: string;
  customerId: string;
  trackingNumber: string;
  trackingUrl: string;
  shippingAddress: ShippingAddress;
}

// ─── FedEx Types ────────────────────────────────────────────────────────────

export interface FedExCredentials {
  accountNumber: string;
  accessToken: string;
}

export interface ShipmentResult {
  trackingNumber: string;
  trackingUrl: string;
}

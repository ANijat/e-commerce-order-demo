import type { CreateOrderRequest, ShippingAddress } from "../shared/types";

const REQUIRED_ADDRESS_FIELDS: (keyof ShippingAddress)[] = [
  "name",
  "line1",
  "city",
  "state",
  "postalCode",
  "country",
];

export function validateCreateOrderRequest(body: Partial<CreateOrderRequest>): string[] {
  const errors: string[] = [];

  if (!body.customerId || typeof body.customerId !== "string") {
    errors.push("customerId is required and must be a string");
  }

  if (!Array.isArray(body.items) || body.items.length === 0) {
    errors.push("items array must not be empty");
  } else {
    for (const item of body.items) {
      if (!item.productId) errors.push("Each item must have a productId");
      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        errors.push(`Invalid quantity for product ${item.productId}`);
      }
    }
  }

  if (!body.shippingAddress) {
    errors.push("shippingAddress is required");
  } else {
    for (const field of REQUIRED_ADDRESS_FIELDS) {
      if (!body.shippingAddress[field]) {
        errors.push(`shippingAddress.${field} is required`);
      }
    }
  }

  if (!body.paymentMethodId || typeof body.paymentMethodId !== "string") {
    errors.push("paymentMethodId is required");
  }

  return errors;
}

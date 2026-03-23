import { validateCreateOrderRequest } from "../../src/order-service/validation";
import type { CreateOrderRequest } from "../../src/shared/types";
import { TEST_CREATE_ORDER_REQUEST, TEST_SHIPPING_ADDRESS } from "../fixtures";

describe("validateCreateOrderRequest", () => {
  it("returns no errors for a valid request", () => {
    const errors = validateCreateOrderRequest(TEST_CREATE_ORDER_REQUEST);
    expect(errors).toHaveLength(0);
  });

  it("requires customerId", () => {
    const body = { ...TEST_CREATE_ORDER_REQUEST, customerId: "" };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("customerId is required and must be a string");
  });

  it("requires customerId to be a string", () => {
    const body = { ...TEST_CREATE_ORDER_REQUEST, customerId: 123 as unknown as string };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("customerId is required and must be a string");
  });

  it("requires items array to be non-empty", () => {
    const body: Partial<CreateOrderRequest> = {
      ...TEST_CREATE_ORDER_REQUEST,
      items: [],
    };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("items array must not be empty");
  });

  it("requires items to be an array", () => {
    const body = {
      ...TEST_CREATE_ORDER_REQUEST,
      items: "not-an-array" as unknown as CreateOrderRequest["items"],
    };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("items array must not be empty");
  });

  it("requires each item to have a productId", () => {
    const body: Partial<CreateOrderRequest> = {
      ...TEST_CREATE_ORDER_REQUEST,
      items: [{ productId: "", quantity: 1 }],
    };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("Each item must have a productId");
  });

  it("requires quantity to be a positive integer", () => {
    const body: Partial<CreateOrderRequest> = {
      ...TEST_CREATE_ORDER_REQUEST,
      items: [{ productId: "prod_001", quantity: 0 }],
    };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("Invalid quantity for product prod_001");
  });

  it("rejects fractional quantities", () => {
    const body: Partial<CreateOrderRequest> = {
      ...TEST_CREATE_ORDER_REQUEST,
      items: [{ productId: "prod_001", quantity: 1.5 }],
    };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("Invalid quantity for product prod_001");
  });

  it("requires shippingAddress", () => {
    const { shippingAddress: _, ...rest } = TEST_CREATE_ORDER_REQUEST;
    const errors = validateCreateOrderRequest(rest);
    expect(errors).toContain("shippingAddress is required");
  });

  it("requires all shipping address fields", () => {
    const body: Partial<CreateOrderRequest> = {
      ...TEST_CREATE_ORDER_REQUEST,
      shippingAddress: { ...TEST_SHIPPING_ADDRESS, city: "", postalCode: "" },
    };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("shippingAddress.city is required");
    expect(errors).toContain("shippingAddress.postalCode is required");
  });

  it("requires paymentMethodId", () => {
    const body = { ...TEST_CREATE_ORDER_REQUEST, paymentMethodId: "" };
    const errors = validateCreateOrderRequest(body);
    expect(errors).toContain("paymentMethodId is required");
  });

  it("collects multiple errors at once", () => {
    const errors = validateCreateOrderRequest({});
    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(errors).toContain("customerId is required and must be a string");
    expect(errors).toContain("items array must not be empty");
    expect(errors).toContain("shippingAddress is required");
    expect(errors).toContain("paymentMethodId is required");
  });
});

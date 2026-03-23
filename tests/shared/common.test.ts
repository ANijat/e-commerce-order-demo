import { calculateTotals } from "../../src/shared/common";
import { TEST_LINE_ITEMS } from "../fixtures";

describe("calculateTotals", () => {
  it("calculates subtotal as sum of line totals", () => {
    const result = calculateTotals(TEST_LINE_ITEMS);
    // 99.98 + 12.99 = 112.97
    expect(result.subtotal).toBe(112.97);
  });

  it("calculates tax at 8.9%", () => {
    const result = calculateTotals(TEST_LINE_ITEMS);
    // 112.97 * 0.089 = 10.05433 → rounded to 10.05
    expect(result.tax).toBe(10.05);
  });

  it("applies flat-rate shipping", () => {
    const result = calculateTotals(TEST_LINE_ITEMS);
    expect(result.shippingCost).toBe(3.99);
  });

  it("calculates correct total", () => {
    const result = calculateTotals(TEST_LINE_ITEMS);
    // 112.97 + 10.05 + 3.99 = 127.01
    expect(result.total).toBe(127.01);
  });

  it("handles an empty items array", () => {
    const result = calculateTotals([]);
    expect(result.subtotal).toBe(0);
    expect(result.tax).toBe(0);
    expect(result.shippingCost).toBe(3.99);
    expect(result.total).toBe(3.99);
  });

  it("handles a single item", () => {
    const result = calculateTotals([
      { productId: "p1", name: "Widget", quantity: 1, unitPrice: 100, lineTotal: 100 },
    ]);
    expect(result.subtotal).toBe(100);
    expect(result.tax).toBe(8.9); // 100 * 0.089
    expect(result.total).toBe(112.89); // 100 + 8.9 + 3.99
  });

  it("rounds tax to two decimal places", () => {
    // 33.33 * 0.089 = 2.96637 → 2.97
    const result = calculateTotals([
      { productId: "p1", name: "Widget", quantity: 1, unitPrice: 33.33, lineTotal: 33.33 },
    ]);
    expect(result.tax).toBe(2.97);
  });
});

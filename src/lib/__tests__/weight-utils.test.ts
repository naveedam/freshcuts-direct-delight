import { describe, it, expect } from "vitest";
import {
  isWeightBased,
  formatQuantityDisplay,
  formatWeight,
  getPriceUnitLabel,
  getTotalWeightKg,
  calculatePrice,
  derivePricingModel,
  WEIGHT_UNIT_GRAMS,
  DEFAULT_WEIGHT_MIN_GRAMS,
  DEFAULT_WEIGHT_STEP_GRAMS,
  quantityRules,
  snapQuantity,
  quantityRulesNote,
} from "@/lib/weight-utils";

// ─── Constants ──────────────────────────────────────────────────────

describe("weight defaults", () => {
  it("add more is 500 g", () => expect(WEIGHT_UNIT_GRAMS).toBe(500));
  it("from 1 kg in 50 g steps", () => {
    expect(DEFAULT_WEIGHT_MIN_GRAMS).toBe(1000);
    expect(DEFAULT_WEIGHT_STEP_GRAMS).toBe(50);
  });
});

// ─── isWeightBased ──────────────────────────────────────────────────

describe("isWeightBased", () => {
  it("returns true for weight_based", () => expect(isWeightBased("weight_based")).toBe(true));
  it("returns false for unit_based", () => expect(isWeightBased("unit_based")).toBe(false));
});

// ─── formatWeight (grams) ───────────────────────────────────────────

describe("formatWeight", () => {
  it("650 → 650 g", () => expect(formatWeight(650)).toBe("650 g"));
  it("1000 → 1 kg", () => expect(formatWeight(1000)).toBe("1 kg"));
  it("1850 → 1.85 kg", () => expect(formatWeight(1850)).toBe("1.85 kg"));
  it("2500 → 2.5 kg", () => expect(formatWeight(2500)).toBe("2.5 kg"));
});

// ─── formatQuantityDisplay ──────────────────────────────────────────

describe("formatQuantityDisplay", () => {
  it("shows weight for weight_based", () => {
    expect(formatQuantityDisplay(1000, "weight_based")).toBe("1 kg");
  });
  it("shows units for unit_based singular", () => {
    expect(formatQuantityDisplay(1, "unit_based")).toBe("1 unit");
  });
  it("shows units for unit_based plural", () => {
    expect(formatQuantityDisplay(3, "unit_based")).toBe("3 units");
  });
});

// ─── getPriceUnitLabel ──────────────────────────────────────────────

describe("getPriceUnitLabel", () => {
  it("returns 'per kg' for weight_based", () => expect(getPriceUnitLabel("weight_based")).toBe("per kg"));
  it("returns 'per unit' for unit_based", () => expect(getPriceUnitLabel("unit_based")).toBe("per unit"));
  it("defaults to 'per kg'", () => expect(getPriceUnitLabel()).toBe("per kg"));
});

// ─── getTotalWeightKg ───────────────────────────────────────────────

describe("getTotalWeightKg", () => {
  it("500 g → 0.5kg", () => expect(getTotalWeightKg(500)).toBe(0.5));
  it("1850 g → 1.85kg", () => expect(getTotalWeightKg(1850)).toBe(1.85));
});

// ─── quantity rules ─────────────────────────────────────────────────

describe("quantityRules / snapQuantity", () => {
  it("weight items default to 1 kg in 50 g steps", () => {
    const r = quantityRules({});
    expect(r).toEqual({ min: 1000, step: 50, weight: true });
    expect(snapQuantity(500, r)).toBe(1000);
    expect(snapQuantity(1830, r)).toBe(1850);
    expect(quantityRulesNote(r)).toBe("From 1 kg, in 50 g steps");
  });
  it("a product's own weight setting wins", () => {
    const r = quantityRules({ minOrderQty: 500, orderStep: 50 });
    expect(snapQuantity(650, r)).toBe(650);
  });
  it("eggs: 12 then sixes", () => {
    const r = quantityRules({ pricingModel: "unit_based", minOrderQty: 12, orderStep: 6 });
    expect([snapQuantity(1, r), snapQuantity(13, r)]).toEqual([12, 18]);
    expect(quantityRulesNote(r)).toBe("Minimum 12, then in steps of 6");
  });
});

// ─── calculatePrice ─────────────────────────────────────────────────

describe("calculatePrice", () => {
  describe("weight_based", () => {
    it("500 g at ₹600/kg = ₹300", () => {
      expect(calculatePrice(600, 500, "weight_based")).toBe(300);
    });
    it("1 kg at ₹600/kg = ₹600", () => {
      expect(calculatePrice(600, 1000, "weight_based")).toBe(600);
    });
    it("1.85 kg at ₹200/kg = ₹370", () => {
      expect(calculatePrice(200, 1850, "weight_based")).toBe(370);
    });
  });

  describe("unit_based", () => {
    it("qty=1 at ₹250/unit = ₹250", () => {
      expect(calculatePrice(250, 1, "unit_based")).toBe(250);
    });
    it("qty=3 at ₹150/unit = ₹450", () => {
      expect(calculatePrice(150, 3, "unit_based")).toBe(450);
    });
  });

  it("defaults to weight_based", () => {
    expect(calculatePrice(600, 1000)).toBe(600);
  });
});

// ─── derivePricingModel ─────────────────────────────────────────────

describe("derivePricingModel", () => {
  it.each([
    ["kg", "weight_based"],
    ["g", "weight_based"],
    ["gram", "weight_based"],
    ["grams", "weight_based"],
    ["kilogram", "weight_based"],
    ["kilograms", "weight_based"],
  ] as const)("'%s' → %s", (unit, expected) => {
    expect(derivePricingModel(unit)).toBe(expected);
  });

  it.each([
    ["unit", "unit_based"],
    ["pack", "unit_based"],
    ["bottle", "unit_based"],
    ["jar", "unit_based"],
    ["can", "unit_based"],
    ["box", "unit_based"],
    ["piece", "unit_based"],
  ] as const)("'%s' → %s", (unit, expected) => {
    expect(derivePricingModel(unit)).toBe(expected);
  });
});

// ─── Cart total integrity (mixed cart) ──────────────────────────────

describe("Mixed cart total integrity", () => {
  it("correctly totals a mixed weight + unit cart", () => {
    const cartItems = [
      { price: 800, quantity: 1000, pricingModel: "weight_based" as const }, // 1kg @ 800 = 800
      { price: 250, quantity: 3, pricingModel: "unit_based" as const },   // 3 × 250 = 750
      { price: 600, quantity: 500, pricingModel: "weight_based" as const }, // 0.5kg @ 600 = 300
    ];

    const total = cartItems.reduce(
      (sum, item) => sum + calculatePrice(item.price, item.quantity, item.pricingModel),
      0
    );

    expect(total).toBe(1850);
  });
});

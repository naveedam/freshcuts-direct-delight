import type { PricingModel } from '@/types/product';

// Storefront quantities.
//   Weight items (chicken, mutton, beef, seafood): the basket quantity is in GRAMS
//     (650 = 650 g, 1850 = 1.85 kg). From 1 kg in 50 g steps, unless the product has its own
//     minimum and step (set in Products).
//   Unit items (eggs): the basket quantity is a count, from the product's minimum in its steps.

/** Weight items without their own settings: from 1 kg, in 50 g steps. */
export const DEFAULT_WEIGHT_MIN_GRAMS = 1000;
export const DEFAULT_WEIGHT_STEP_GRAMS = 50;
/** What "add more" on a product card adds for weight items. */
export const WEIGHT_UNIT_GRAMS = 500;

/**
 * Check if a product uses weight-based pricing
 */
export function isWeightBased(pricingModel: PricingModel): boolean {
  return pricingModel === 'weight_based';
}

/**
 * Format quantity for display based on pricing model
 */
export function formatQuantityDisplay(quantity: number, pricingModel: PricingModel): string {
  if (pricingModel === 'unit_based') {
    return `${quantity} ${quantity === 1 ? 'unit' : 'units'}`;
  }
  return formatWeight(quantity);
}

/**
 * Grams for display: 650 → "650 g", 1000 → "1 kg", 1850 → "1.85 kg".
 */
export function formatWeight(grams: number): string {
  const g = Math.round(grams);
  if (g < 1000) return `${g} g`;
  return `${Number((g / 1000).toFixed(3))} kg`;
}

/**
 * Get unit label for price display based on pricing model
 */
export function getPriceUnitLabel(pricingModel: PricingModel = 'weight_based'): string {
  return pricingModel === 'unit_based' ? 'per unit' : 'per kg';
}

/**
 * Grams to kg (what's stored on the order line).
 */
export function getTotalWeightKg(grams: number): number {
  return Math.round(grams) / 1000;
}

/**
 * Calculate price based on pricing model
 * - weight_based: price is per kg, quantity is in grams
 * - unit_based: price is per unit, quantity is a count
 */
export function calculatePrice(pricePerUnit: number, quantity: number, pricingModel: PricingModel = 'weight_based'): number {
  if (pricingModel === 'unit_based') {
    return pricePerUnit * quantity;
  }
  return pricePerUnit * getTotalWeightKg(quantity);
}

/**
 * Derive pricing model from unit type string
 */
export function derivePricingModel(unitType: string): PricingModel {
  const weightUnits = ['kg', 'g', 'gram', 'grams', 'kilogram', 'kilograms'];
  return weightUnits.includes(unitType.toLowerCase()) ? 'weight_based' : 'unit_based';
}

/**
 * The product's smallest quantity and steps above it (grams for weight items, a count for units).
 */
export interface QuantityRules { min: number; step: number; weight: boolean }
export function quantityRules(product: {
  pricingModel?: PricingModel; minOrderQty?: number | null; orderStep?: number | null;
}): QuantityRules {
  const weight = (product.pricingModel || 'weight_based') !== 'unit_based';
  const step = Math.max(1, Math.floor(Number(product.orderStep) || (weight ? DEFAULT_WEIGHT_STEP_GRAMS : 1)));
  const min = Math.max(step, Math.floor(Number(product.minOrderQty) || (weight ? DEFAULT_WEIGHT_MIN_GRAMS : step)));
  return { min, step, weight };
}

/** The nearest allowed quantity at or above q (min, min + step, min + 2·step…). */
export function snapQuantity(q: number, { min, step }: Pick<QuantityRules, 'min' | 'step'>): number {
  if (!(q > min)) return min;
  return min + Math.ceil(Math.round((q - min) * 1000) / 1000 / step) * step;
}

/** How much "add more" on a product card adds: one step, but at least 500 g for weight items. */
export function addMoreAmount(rules: QuantityRules): number {
  return rules.weight ? Math.ceil(WEIGHT_UNIT_GRAMS / rules.step) * rules.step : rules.step;
}

/**
 * The note shown with the product: "Sold in 500 g steps", "From 1 kg, in 50 g steps",
 * "Minimum 12, then in steps of 6". Empty for unit items with no rules.
 */
export function quantityRulesNote(rules: QuantityRules): string {
  if (rules.weight) {
    if (rules.min === rules.step) return `Sold in ${formatWeight(rules.step)} steps`;
    return `From ${formatWeight(rules.min)}, in ${formatWeight(rules.step)} steps`;
  }
  if (rules.min <= 1 && rules.step <= 1) return '';
  if (rules.step <= 1) return `Minimum ${rules.min}`;
  return `Minimum ${rules.min}, then in steps of ${rules.step}`;
}

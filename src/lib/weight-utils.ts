import type { PricingModel } from '@/types/product';

// Weight utility functions for 500g ordering system

// Base unit is 500g - quantity 1 = 500g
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
 * Format quantity to display weight (e.g., 1 = "500g", 2 = "1kg", 3 = "1.5kg")
 */
export function formatWeight(quantity: number): string {
  const totalGrams = quantity * WEIGHT_UNIT_GRAMS;
  
  if (totalGrams < 1000) {
    return `${totalGrams}g`;
  }
  
  const kg = totalGrams / 1000;
  if (kg === Math.floor(kg)) {
    return `${kg}kg`;
  }
  return `${kg}kg`;
}

/**
 * Get unit label for price display based on pricing model
 */
export function getPriceUnitLabel(pricingModel: PricingModel = 'weight_based'): string {
  return pricingModel === 'unit_based' ? 'per unit' : 'per kg';
}

/**
 * Get total weight in kg (only meaningful for weight-based)
 */
export function getTotalWeightKg(quantity: number): number {
  return (quantity * WEIGHT_UNIT_GRAMS) / 1000;
}

/**
 * Calculate price based on pricing model
 * - weight_based: price is per kg, quantity is in 500g units
 * - unit_based: price is per unit, quantity is integer count
 */
export function calculatePrice(pricePerUnit: number, quantity: number, pricingModel: PricingModel = 'weight_based'): number {
  if (pricingModel === 'unit_based') {
    return pricePerUnit * quantity;
  }
  const weightInKg = getTotalWeightKg(quantity);
  return pricePerUnit * weightInKg;
}

/**
 * Derive pricing model from unit type string
 */
export function derivePricingModel(unitType: string): PricingModel {
  const weightUnits = ['kg', 'g', 'gram', 'grams', 'kilogram', 'kilograms'];
  return weightUnits.includes(unitType.toLowerCase()) ? 'weight_based' : 'unit_based';
}

/**
 * Storefront quantity rules. Weight-based items: quantity counts 500 g steps, from 500 g.
 * Unit-based items: a whole count from the product's minimum, in its steps (eggs: 12, 18, 24…).
 */
export interface QuantityRules { min: number; step: number }
export function quantityRules(product: {
  pricingModel?: PricingModel; minOrderQty?: number | null; orderStep?: number | null;
}): QuantityRules {
  if ((product.pricingModel || 'weight_based') !== 'unit_based') return { min: 1, step: 1 };
  const step = Math.max(1, Math.floor(Number(product.orderStep) || 1));
  const min = Math.max(1, Math.floor(Number(product.minOrderQty) || step));
  return { min, step };
}

/** The nearest allowed quantity at or above q (min, min + step, min + 2·step…). */
export function snapQuantity(q: number, { min, step }: QuantityRules): number {
  if (!(q > min)) return min;
  return min + Math.ceil(Math.round((q - min) * 1000) / 1000 / step) * step;
}

/** "Minimum 12, in sixes" style note for unit items with rules; empty when there are none. */
export function quantityRulesNote(rules: QuantityRules): string {
  if (rules.min <= 1 && rules.step <= 1) return '';
  if (rules.step <= 1) return `Minimum ${rules.min}`;
  return `Minimum ${rules.min}, then in steps of ${rules.step}`;
}

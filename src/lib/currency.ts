/**
 * Currency formatting utility for Indian Rupees (INR)
 */

export const formatCurrency = (amount: number, options?: {
  showDecimals?: boolean;
  compact?: boolean;
  /** Never round: show paise when there are any (₹9.50, ₹1,398.60), none when whole (₹740). */
  exact?: boolean;
}): string => {
  const { showDecimals = false, compact = false, exact = false } = options || {};

  if (exact) {
    const v = Math.round((Number(amount) || 0) * 100) / 100;
    const whole = Number.isInteger(v);
    return `₹${v.toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
  }
  
  if (compact && amount >= 100000) {
    // Format in lakhs
    const lakhs = amount / 100000;
    return `₹${lakhs.toFixed(1)}L`;
  }
  
  if (compact && amount >= 1000) {
    // Format in thousands
    const thousands = amount / 1000;
    return `₹${thousands.toFixed(1)}K`;
  }
  
  if (showDecimals) {
    return `₹${amount.toFixed(2)}`;
  }
  
  // Format with Indian number system (lakh, crore separators)
  return `₹${amount.toLocaleString('en-IN', { 
    maximumFractionDigits: 0,
    minimumFractionDigits: 0
  })}`;
};

/** Rates and line values: never rounded to whole rupees. */
export const formatRate = (amount: number): string => formatCurrency(amount, { exact: true });

export const formatCurrencyCompact = (amount: number): string => {
  return formatCurrency(amount, { compact: true });
};

export const CURRENCY_SYMBOL = '₹';
export const CURRENCY_CODE = 'INR';
export const FREE_SHIPPING_THRESHOLD = 2000;
export const DEFAULT_SHIPPING_COST = 99;

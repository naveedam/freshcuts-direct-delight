// Selling prices include GST. A ₹295 item at 5% costs the customer ₹295: ₹280.95 before tax plus
// ₹14.05 GST (CGST ₹7.02 + SGST ₹7.03 within Karnataka, or IGST ₹14.05 to another state).
// The database works the split out the same way (order_items trigger), so every screen agrees.

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface GstSplit {
  taxableValue: number;
  tax: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** What the customer pays for the line: the GST-inclusive amount. */
  total: number;
}

export const isTaxable = (gstType: string | null | undefined, rate: number | null | undefined) =>
  String(gstType || '').toLowerCase() === 'taxable' && Number(rate) > 0;

/** Splits a GST-inclusive line amount into value before tax and the GST in it. */
export function splitGstInclusive(
  gross: number,
  gstType: string | null | undefined,
  rate: number | null | undefined,
  isIGST: boolean,
): GstSplit {
  const total = r2(Number(gross) || 0);
  if (!isTaxable(gstType, rate)) {
    return { taxableValue: total, tax: 0, cgst: 0, sgst: 0, igst: 0, total };
  }
  const taxableValue = r2(total / (1 + Number(rate) / 100));
  const tax = r2(total - taxableValue);
  if (isIGST) return { taxableValue, tax, cgst: 0, sgst: 0, igst: tax, total };
  const cgst = r2(tax / 2);
  return { taxableValue, tax, cgst, sgst: r2(tax - cgst), igst: 0, total };
}

/** Karnataka (29) unless the business settings name another state. */
export const BUSINESS_STATE_FALLBACK = '29';

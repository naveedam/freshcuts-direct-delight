import { describe, expect, it } from 'vitest';
import { checkEntryLines, PriceStats } from './entry-checks';

const prawns: PriceStats = {
  product_name: 'prawns - medium', sale_median: 620, sale_n: 9, cost_median: 500, cost_n: 9, qty_median: 1,
  usual_vendor_id: 'F', usual_vendor_name: 'Feroz', vendor_share: 0.9, vendor_n: 9,
};

describe('entry checks', () => {
  it('flags a missing zero in the selling rate', () => {
    const w = checkEntryLines([{ product_name: 'Prawns - Medium', quantity: 1.5, unit_price: 62, vendor_id: 'F' }], [prawns]);
    expect(w[0].messages[0]).toContain('Did you mean ₹620');
  });
  it('accepts a normal line', () => {
    expect(checkEntryLines([{ product_name: 'Prawns - Medium', quantity: 1, unit_price: 640, unit_cost: 520, vendor_id: 'F' }], [prawns])).toEqual([]);
  });
  it('flags the wrong vendor and a large quantity', () => {
    const m = checkEntryLines([{ product_name: 'Prawns - Medium', quantity: 10, unit_price: 620, vendor_id: 'M', vendor_name: 'MN' }], [prawns])[0].messages;
    expect(m.some((x) => x.includes('usually Feroz'))).toBe(true);
    expect(m.some((x) => x.startsWith('Quantity 10'))).toBe(true);
  });
  it('flags ₹0 lines even without history', () => {
    expect(checkEntryLines([{ product_name: 'Soup bones', quantity: 1, unit_price: 0 }], [])[0].messages[0]).toContain('₹0');
  });
  it('checks only the buying rate on purchase orders', () => {
    const m = checkEntryLines([{ product_name: 'Prawns - Medium', quantity: 1, unit_cost: 750, vendor_id: 'F' }], [prawns], { isPurchase: true })[0].messages;
    expect(m).toEqual(['Buying rate ₹750 is 50% higher than usual (₹500)']);
  });
  it('stays quiet with too little history', () => {
    expect(checkEntryLines([{ product_name: 'Prawns - Medium', quantity: 1, unit_price: 62 }], [{ ...prawns, sale_n: 2, vendor_n: 0, usual_vendor_id: null }])).toEqual([]);
  });
});

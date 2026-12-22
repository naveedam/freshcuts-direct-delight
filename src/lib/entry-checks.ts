// Checks run before an order or PO is saved, to catch typing mistakes on the spot:
// a rate far from the usual one (₹62 instead of ₹620), a ₹0 line, a vendor that doesn't usually
// supply the product, a quantity far larger than usual, or a buying cost above the selling price.
// The usual figures come from the last 60 days (entry_price_stats in the database).

export interface PriceStats {
  product_name: string; // lower-cased, trimmed
  sale_median: number | null;
  sale_n: number;
  cost_median: number | null;
  cost_n: number;
  qty_median: number | null;
  usual_vendor_id: string | null;
  usual_vendor_name: string | null;
  vendor_share: number | null;
  vendor_n: number;
}

export interface EntryLine {
  product_name: string;
  quantity?: number | null;
  /** selling rate (per kg / per piece); leave out on purchase orders */
  unit_price?: number | null;
  /** buying rate */
  unit_cost?: number | null;
  vendor_id?: string | null;
  vendor_name?: string | null;
}

export const statsKey = (name: string) => (name || '').trim().toLowerCase();

const MIN_HISTORY = 3;
const OFF_BY = 1.25; // 25% away from the usual rate

const rupees = (n: number) =>
  '₹' + (Math.round(n * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const qty = (n: number) => String(Math.round(n * 1000) / 1000);

/** "missing or extra zero" when the entered value is about 10× or 1/10 of the usual one */
function zeroSlip(entered: number, usual: number): string | null {
  const r = entered / usual;
  if (r >= 8 && r <= 12) return ` Did you mean ${rupees(entered / 10)}?`;
  if (r >= 0.08 && r <= 0.125) return ` Did you mean ${rupees(entered * 10)}?`;
  return null;
}

function rateCheck(label: string, entered: number, usual: number | null, n: number): string | null {
  if (!usual || usual <= 0 || n < MIN_HISTORY || !(entered > 0)) return null;
  const ratio = Math.max(entered / usual, usual / entered);
  if (ratio < OFF_BY) return null;
  const slip = zeroSlip(entered, usual);
  if (slip) return `${label} ${rupees(entered)} looks wrong: usually ${rupees(usual)}.${slip}`;
  const pct = Math.round(Math.abs(entered / usual - 1) * 100);
  return `${label} ${rupees(entered)} is ${pct}% ${entered > usual ? 'higher' : 'lower'} than usual (${rupees(usual)})`;
}

/** Warnings for one line, each a short sentence. Empty when nothing looks unusual. */
export function checkEntryLine(line: EntryLine, s: PriceStats | undefined, opts: { isPurchase?: boolean } = {}): string[] {
  const out: string[] = [];
  const name = line.product_name?.trim();
  if (!name) return out;
  const q = Number(line.quantity) || 0;
  const price = line.unit_price == null ? null : Number(line.unit_price);
  const cost = line.unit_cost == null ? null : Number(line.unit_cost);

  if (!opts.isPurchase && price != null && q > 0 && price * q < 1) {
    out.push('Selling price is ₹0. If it is complimentary or free, say so in the reason.');
  }
  if (!opts.isPurchase && price != null) {
    const w = rateCheck('Selling rate', price, s?.sale_median ?? null, s?.sale_n ?? 0);
    if (w) out.push(w);
  }
  if (cost != null && cost > 0) {
    const w = rateCheck('Buying rate', cost, s?.cost_median ?? null, s?.cost_n ?? 0);
    if (w) out.push(w);
  }
  if (!opts.isPurchase && price != null && price > 0 && cost != null && cost > price * 1.02) {
    out.push(`Buying rate ${rupees(cost)} is more than the selling rate ${rupees(price)}`);
  }
  if (s && s.qty_median && s.sale_n >= 5 && q >= s.qty_median * 4 && q - s.qty_median >= 2) {
    out.push(`Quantity ${qty(q)} is much more than usual (${qty(s.qty_median)})`);
  }
  if (
    line.vendor_id && s?.usual_vendor_id && line.vendor_id !== s.usual_vendor_id &&
    (s.vendor_n ?? 0) >= 5 && (s.vendor_share ?? 0) >= 0.7
  ) {
    out.push(
      `Vendor ${line.vendor_name || 'selected'} — usually ${s.usual_vendor_name || 'another vendor'} ` +
      `(${Math.round((s.vendor_share ?? 0) * 100)}% of the time)`,
    );
  }
  if (!opts.isPurchase && !line.vendor_id && s?.usual_vendor_id && (s.vendor_n ?? 0) >= 3) {
    out.push(`No vendor selected — usually ${s.usual_vendor_name || 'bought from a vendor'}`);
  }
  return out;
}

export interface EntryWarning {
  product_name: string;
  messages: string[];
}

export function checkEntryLines(
  lines: EntryLine[],
  stats: PriceStats[] | undefined,
  opts: { isPurchase?: boolean } = {},
): EntryWarning[] {
  const byName = new Map((stats || []).map((s) => [s.product_name, s]));
  const out: EntryWarning[] = [];
  for (const l of lines) {
    const messages = checkEntryLine(l, byName.get(statsKey(l.product_name)), opts);
    if (messages.length) out.push({ product_name: l.product_name, messages });
  }
  return out;
}

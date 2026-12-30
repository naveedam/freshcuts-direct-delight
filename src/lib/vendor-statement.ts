import { supabase } from '@/integrations/supabase/client';
import { fetchAllRowsFast, mapLimit } from '@/lib/supabase-paginate';
import { fmtQty } from '@/lib/ist';

// Vendor statement for a date range: every order line supplied by the vendor, with the vendor's
// quantity and rate taken from the order (the same figures the invoice and PO are built from),
// matched to its purchase order line, plus the vendor's ledger and the settlements paid.

const db = supabase as any;

export type LineStatus = 'paid' | 'partial' | 'pending' | 'no_po' | 'awaiting_weights';

export interface StatementLine {
  orderItemId: string;
  orderId: string;
  vendorId: string;
  vendorName: string;
  date: string; // YYYY-MM-DD, IST
  apartment: string;
  flat: string;
  item: string;
  qty: number;
  /** 'pcs' for items sold by the piece, else 'kg'. */
  unit: 'kg' | 'pcs';
  rate: number;
  amount: number;
  invoice: string | null;
  weightFinalized: boolean;
  po: null | {
    id: string;
    number: string;
    lineId: string;
    qty: number;
    rate: number;
    amount: number;
    taxAmount: number | null;
  };
  status: LineStatus;
  /** Order and PO line disagree on quantity, rate or amount. */
  mismatch: boolean;
  rateMissing: boolean;
}

export interface StatementPO {
  id: string;
  number: string;
  vendorId: string;
  date: string;
  total: number;
  paid: number;
  status: string;
  paymentStatus: string;
  /** Value of this PO's lines that belong to orders on this statement. */
  linesOnStatement: number;
}

export interface OrphanPOLine {
  poNumber: string;
  item: string;
  amount: number;
  reason: string;
  /** Already settled: on a fully paid PO, or a deliberate adjustment line (bill difference, loss, …) */
  settled: boolean;
}

export interface VendorPayment {
  id: string;
  vendorId: string;
  poId: string | null;
  amount: number;
  date: string;
  method: string;
  reference: string | null;
  notes: string | null;
  batchId: string | null;
  periodFrom: string | null;
  periodTo: string | null;
}

export interface Settlement {
  key: string;
  batchId: string | null;
  vendorId: string;
  date: string;
  amount: number;
  advance: number;
  method: string;
  reference: string | null;
  notes: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  poCount: number;
}

// What's still owed, worked out the same way as the Vendors, Purchase Orders and Vendor Ledger tabs:
// for each purchase order, its total less what has been applied to it (never below zero).
export interface LedgerSummary {
  posToDate: number;      // purchase orders dated up to the end of the range
  paidToDate: number;     // paid against those purchase orders
  owedToDate: number;     // still owed on them
  owedAllDates: number;   // still owed on every purchase order, whatever its date
  advance: number;        // paid but not yet applied to any purchase order
}

export interface VendorStatement {
  from: string;
  to: string;
  lines: StatementLine[];
  pos: StatementPO[];
  orphans: OrphanPOLine[];
  settlements: Settlement[];
  ledger: LedgerSummary;
  totals: {
    statement: number;
    payable: number; // POs touched + lines without a PO
    paid: number;
    outstanding: number;
    noPoAmount: number;
    noPoCount: number;
    mismatchCount: number;   // PO lines that differ from the order, on POs not yet paid
    mismatchDelta: number;
    settledMismatchCount: number; // differences on POs that already have payments (left as billed)
    rateMissingCount: number;
    settledOrphanCount: number;
    settledOrphanAmount: number;
    orphanAmount: number;
  };
}

export const istDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
// PO dates are IST calendar days (older POs were stored at midnight UTC, which is the same IST day).
const poDay = (iso: string) => istDate(iso);
const round2 = (n: number) => Math.round(n * 100) / 100;
const chunk = <T,>(a: T[], n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** True when the line's purchase order already has money paid against it. */
// Lines added to a PO on purpose to match the vendor's bill (bill differences, extra charged,
// stock lost in delivery, reconciliation): they have no order line by design.
const ADJUSTMENT_LINE = /bill difference|feroz charged|charged ₹|lost in delivery|theft|reconciliation|rounding|round-?off/i;

export const onPaidPO = (l: { status: LineStatus }) => l.status === 'paid' || l.status === 'partial';

export const vendorQty = (oi: any) =>
  Number(oi.vendor_supplied_weight ?? oi.actual_weight ?? oi.quantity ?? 0) || 0;

/** Monday-to-Sunday week containing the given IST date (YYYY-MM-DD). */
export function weekOf(day: string, offsetWeeks = 0): { from: string; to: string } {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + offsetWeeks * 7);
  const end = new Date(d);
  end.setUTCDate(end.getUTCDate() + 6);
  return { from: d.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}
export const todayIST = () => istDate(new Date().toISOString());

export async function loadVendorStatement(vendorId: string | 'all', from: string, to: string,
  vendorNames: Record<string, string>): Promise<VendorStatement> {
  // 1–3 run together: order lines in the range, every PO of the vendor(s), and their payments.
  const [items, allPOs, payRows] = await Promise.all([
    // Order lines supplied by the vendor, for orders placed in the range (IST).
    fetchAllRowsFast<any>(() => {
      let q = db.from('order_items')
        .select(`id, order_id, vendor_id, product_id, product_name, quantity, actual_weight, vendor_supplied_weight, vendor_cost,
          orders!inner(id, created_at, invoice_number, building_name, flat_number, shipping_address, status, invoice_cancelled, weight_finalized)`)
        .not('vendor_id', 'is', null)
        .gte('orders.created_at', `${from}T00:00:00+05:30`)
        .lte('orders.created_at', `${to}T23:59:59.999+05:30`)
        .order('id');
      if (vendorId !== 'all') q = q.eq('vendor_id', vendorId);
      return q;
    }),
    fetchAllRowsFast<any>(() => {
      let q = db.from('purchase_orders')
        .select('id, po_number, vendor_id, order_date, total_amount, paid_amount, status, payment_status')
        .neq('status', 'cancelled').order('order_date').order('id');
      if (vendorId !== 'all') q = q.eq('vendor_id', vendorId);
      return q;
    }),
    fetchAllRowsFast<any>(() => {
      let q = db.from('vendor_payments')
        .select('id, vendor_id, purchase_order_id, amount, payment_date, payment_method, reference_number, notes, batch_id, period_from, period_to')
        .order('payment_date').order('id');
      if (vendorId !== 'all') q = q.eq('vendor_id', vendorId);
      return q;
    }),
  ]);
  // Leave out cancelled orders, and lines removed from an order (zeroed: no quantity, no amount).
  const live = items.filter((i) => i.orders && i.orders.status !== 'cancelled' && !i.orders.invoice_cancelled
    && (Number(i.quantity) > 0 || Number(i.actual_weight) > 0 || Number(i.vendor_supplied_weight) > 0));
  const poById = new Map<string, any>(allPOs.map((p) => [p.id, p]));

  // PO lines: everything on the POs dated in the range (a few requests, run together), then any order
  // line whose PO is dated outside the range.
  const PO_LINE_COLS = 'id, purchase_order_id, order_item_id, product_name, quantity, actual_received_weight, unit_cost, total_cost, tax_amount';
  const linesById = new Map<string, any>();
  const fetchLines = async (col: 'purchase_order_id' | 'order_item_id', ids: string[]) => {
    const pages = await mapLimit(chunk(ids, 150), 6, async (part) => {
      const { data, error } = await db.from('purchase_order_items').select(PO_LINE_COLS).in(col, part);
      if (error) throw error;
      return data || [];
    });
    pages.flat().forEach((l: any) => linesById.set(l.id, l));
  };
  const datedInRange = allPOs.filter((p) => { const d = poDay(p.order_date); return d >= from && d <= to; }).map((p) => p.id);
  await fetchLines('purchase_order_id', datedInRange);
  const lineByItem = new Map<string, any>();
  linesById.forEach((l) => { if (l.order_item_id) lineByItem.set(l.order_item_id, l); });
  const missing = live.map((i) => i.id).filter((id) => !lineByItem.has(id));
  if (missing.length) {
    await fetchLines('order_item_id', missing);
    linesById.forEach((l) => { if (l.order_item_id && !lineByItem.has(l.order_item_id)) lineByItem.set(l.order_item_id, l); });
  }

  const payments: VendorPayment[] = payRows.map((p) => ({
    id: p.id, vendorId: p.vendor_id, poId: p.purchase_order_id, amount: Number(p.amount) || 0,
    date: istDate(p.payment_date), method: p.payment_method, reference: p.reference_number, notes: p.notes,
    batchId: p.batch_id ?? null, periodFrom: p.period_from ?? null, periodTo: p.period_to ?? null,
  }));
  // Paid on each PO: the PO's own paid amount, the figure every other vendor screen uses.
  const paidByPO = new Map<string, number>();
  allPOs.forEach((po) => paidByPO.set(po.id, Number(po.paid_amount) || 0));

  // Which products are sold by the piece (for the quantity unit and totals), and each product's current
  // name: order lines keep the name from when the order was placed, so a product renamed since would
  // otherwise appear twice (e.g. "Chicken Skin Out" and "Chicken - Skin out").
  const pieceProducts = new Set<string>();
  const currentName = new Map<string, string>();
  const productIds = [...new Set(live.map((i) => i.product_id).filter(Boolean))] as string[];
  for (const part of chunk(productIds, 150)) {
    const { data } = await db.from('products').select('id, name, pricing_model').in('id', part);
    (data || []).forEach((p: any) => {
      if (p.pricing_model === 'unit_based') pieceProducts.add(p.id);
      if (p.name && String(p.name).trim()) currentName.set(p.id, String(p.name).trim());
    });
  }

  // Build statement lines.
  const lines: StatementLine[] = live.map((oi) => {
    const o = oi.orders;
    // Vendor weights go to 3 decimals (1.535 kg); rounding to 2 made 1.535 look like 1.54.
    const qty = Math.round(vendorQty(oi) * 1000) / 1000;
    const pl = lineByItem.get(oi.id);
    // The order's vendor rate; when the order has none, the rate on its PO line (or the PO line's
    // amount ÷ its quantity), so a line only counts as "no vendor rate" when neither has one.
    const plQty = pl ? (Number(pl.actual_received_weight) || Number(pl.quantity) || 0) : 0;
    const poRate = pl ? (Number(pl.unit_cost) || (plQty > 0 ? (Number(pl.total_cost) || 0) / plQty : 0)) : 0;
    const rate = Number(oi.vendor_cost) || Math.round(poRate * 10000) / 10000 || 0;
    const amount = round2(qty * rate);
    const po = pl ? poById.get(pl.purchase_order_id) : null;
    const poInfo = pl && po ? {
      id: po.id, number: po.po_number, lineId: pl.id,
      // amount includes any GST on the line: the order's rate is GST-inclusive (₹295 Perrier), the PO stores it split
      qty: Number(pl.quantity) || 0, rate: Number(pl.unit_cost) || 0, amount: round2((Number(pl.total_cost) || 0) + (Number(pl.tax_amount) || 0)),
      taxAmount: pl.tax_amount == null ? null : Number(pl.tax_amount),
    } : null;
    const paid = po ? (paidByPO.get(po.id) || 0) : 0;
    const poTotal = po ? Number(po.total_amount) || 0 : 0;
    const status: LineStatus = !poInfo ? (o.weight_finalized ? 'no_po' : 'awaiting_weights')
      // Same rule as the database: ₹1 or less left on a PO is round-off, so the PO is paid.
      : paid <= 0.009 ? 'pending' : (po?.payment_status === 'paid' || paid + 1 >= poTotal) ? 'paid' : 'partial';
    return {
      orderItemId: oi.id, orderId: oi.order_id, vendorId: oi.vendor_id, vendorName: vendorNames[oi.vendor_id] || '—',
      date: istDate(o.created_at),
      apartment: (o.building_name || o.shipping_address || '').trim(),
      flat: (o.flat_number || '').trim(),
      item: (oi.product_id && currentName.get(oi.product_id)) || oi.product_name, qty, unit: oi.product_id && pieceProducts.has(oi.product_id) ? 'pcs' : 'kg', rate, amount,
      invoice: o.invoice_number || null,
      weightFinalized: !!o.weight_finalized,
      po: poInfo, status,
      mismatch: !!poInfo && (Math.abs(poInfo.amount - amount) > 0.5 || Math.abs(poInfo.qty - qty) > 0.005
        || (poInfo.rate > 0 && Math.abs(poInfo.rate - rate) > 0.005)),
      rateMissing: rate <= 0,
    };
  }).sort((a, b) => a.date.localeCompare(b.date) || a.apartment.localeCompare(b.apartment) || a.item.localeCompare(b.item));

  // POs on this statement.
  const posOnStatement = new Map<string, StatementPO>();
  lines.forEach((l) => {
    if (!l.po) return;
    const po = poById.get(l.po.id);
    const cur = posOnStatement.get(po.id) || {
      id: po.id, number: po.po_number, vendorId: po.vendor_id, date: poDay(po.order_date),
      total: Number(po.total_amount) || 0, paid: paidByPO.get(po.id) || 0,
      status: po.status, paymentStatus: po.payment_status, linesOnStatement: 0,
    };
    cur.linesOnStatement = round2(cur.linesOnStatement + l.po.amount);
    posOnStatement.set(po.id, cur);
  });
  const pos = [...posOnStatement.values()].sort((a, b) => a.date.localeCompare(b.date));

  // PO lines that sit in those POs, or in POs dated in the range, but match no order line here.
  const rangePOIds = new Set([...datedInRange, ...pos.map((p) => p.id)]);
  const notYetFetched = pos.map((p) => p.id).filter((id) => !datedInRange.includes(id));
  if (notYetFetched.length) await fetchLines('purchase_order_id', notYetFetched);
  const orphans: OrphanPOLine[] = [];
  const known = new Set(lines.map((l) => l.po?.lineId).filter(Boolean));
  const itemIdsAll = new Set(items.map((i) => i.id));
  linesById.forEach((pl: any) => {
    if (!rangePOIds.has(pl.purchase_order_id) || known.has(pl.id)) return;
    const po = poById.get(pl.purchase_order_id);
    const poPaidFull = !!po && (paidByPO.get(po.id) || 0) + 1 >= (Number(po.total_amount) || 0);
    const adjustment = !pl.order_item_id && ADJUSTMENT_LINE.test(String(pl.product_name || ''));
    orphans.push({
      settled: poPaidFull || adjustment,
      poNumber: po?.po_number || '—', item: pl.product_name, amount: Number(pl.total_cost) || 0,
      reason: !pl.order_item_id ? 'Added to the PO by hand (no order line)'
        : itemIdsAll.has(pl.order_item_id) ? 'Order is cancelled or its invoice was cancelled'
        : 'Order is outside this date range or no longer exists',
    });
  });

  // Ledger: what's owed on purchase orders up to the end of the range, and on all of them.
  const poAmt = (p: any) => Number(p.total_amount) || 0;
  const poPaid = (p: any) => Math.min(Number(p.paid_amount) || 0, poAmt(p));
  const upTo = allPOs.filter((p) => poDay(p.order_date) <= to);
  const posToDate = upTo.reduce((s, p) => s + poAmt(p), 0);
  const paidToDate = upTo.reduce((s, p) => s + poPaid(p), 0);
  const owedAllDates = allPOs.reduce((s, p) => s + (poAmt(p) - poPaid(p)), 0);
  const advance = payments.filter((p) => !p.poId).reduce((s, p) => s + p.amount, 0);

  // Settlements touching this range: paid for an overlapping period, or paid within it.
  const groups = new Map<string, Settlement>();
  payments.filter((p) => (p.periodFrom && p.periodTo ? p.periodFrom <= to && p.periodTo >= from
      : p.date >= from && p.date <= to))
    .forEach((p) => {
      const key = p.batchId || p.id;
      const g = groups.get(key) || {
        key, batchId: p.batchId, vendorId: p.vendorId, date: p.date, amount: 0, advance: 0, method: p.method,
        reference: p.reference, notes: p.notes, periodFrom: p.periodFrom, periodTo: p.periodTo, poCount: 0,
      };
      g.amount = round2(g.amount + p.amount);
      if (p.poId) g.poCount += 1; else g.advance = round2(g.advance + p.amount);
      groups.set(key, g);
    });

  const noPo = lines.filter((l) => !l.po);
  const statement = round2(lines.reduce((s, l) => s + l.amount, 0));
  const poTotal = pos.reduce((s, p) => s + p.total, 0);
  const paid = round2(pos.reduce((s, p) => s + Math.min(p.paid, p.total), 0));
  const noPoAmount = round2(noPo.reduce((s, l) => s + l.amount, 0));
  const payable = round2(poTotal + noPoAmount);
  // Differences on POs that already have payments are left as billed (that period is settled).
  const mism = lines.filter((l) => l.mismatch && !onPaidPO(l));
  const settledMism = lines.filter((l) => l.mismatch && onPaidPO(l));

  return {
    from, to, lines, pos, orphans,
    settlements: [...groups.values()].sort((a, b) => b.date.localeCompare(a.date)),
    ledger: {
      posToDate: round2(posToDate), paidToDate: round2(paidToDate), owedToDate: round2(posToDate - paidToDate),
      owedAllDates: round2(owedAllDates), advance: round2(advance),
    },
    totals: {
      statement, payable, paid, outstanding: round2(payable - paid),
      noPoAmount, noPoCount: noPo.length,
      mismatchCount: mism.length,
      settledMismatchCount: settledMism.length,
      mismatchDelta: round2(mism.reduce((s, l) => s + (l.po!.amount - l.amount), 0)),
      rateMissingCount: lines.filter((l) => l.rateMissing).length,
      orphanAmount: round2(orphans.filter((o) => !o.settled).reduce((s, o) => s + o.amount, 0)),
      settledOrphanCount: orphans.filter((o) => o.settled).length,
      settledOrphanAmount: round2(orphans.filter((o) => o.settled).reduce((s, o) => s + o.amount, 0)),
    },
  };
}

export const STATUS_LABEL: Record<LineStatus, string> = {
  paid: 'Paid', partial: 'Part paid', pending: 'Unpaid', no_po: 'No PO yet', awaiting_weights: 'Weights pending',
};

export const fmtDay = (d: string) =>
  new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: '2-digit' }).replace(/ /g, '-');

// ---------- Excel ----------
export async function downloadStatementExcel(st: VendorStatement, vendorLabel: string) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Statement');
  const multi = new Set(st.lines.map((l) => l.vendorId)).size > 1;
  const cols = [
    { h: 'Date', w: 12 }, ...(multi ? [{ h: 'Vendor', w: 22 }] : []), { h: 'Apartment', w: 26 }, { h: 'Flat No.', w: 10 },
    { h: 'Item', w: 22 }, { h: 'Quantity', w: 10 }, { h: 'Vendor Rate', w: 12 }, { h: 'Amount', w: 12 },
    { h: 'Linked Invoice', w: 16 }, { h: 'Linked PO', w: 16 }, { h: 'Status', w: 14 },
  ];
  ws.columns = cols.map((c) => ({ width: c.w }));
  const bold = { bold: true } as const;
  const border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } } as any;

  ws.addRow([vendorLabel, '', '', 'Period', `${fmtDay(st.from)} to ${fmtDay(st.to)}`]).font = bold;
  ws.addRow([]);
  const head = ws.addRow(cols.map((c) => c.h));
  head.eachCell((c) => { c.font = bold; c.border = border; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAF5EE' } }; });
  st.lines.forEach((l) => {
    const r = ws.addRow([
      fmtDay(l.date), ...(multi ? [l.vendorName] : []), l.apartment, l.flat, l.item, l.qty, l.rate, l.amount,
      l.invoice || '', l.po?.number || '', STATUS_LABEL[l.status],
    ]);
    r.eachCell({ includeEmpty: true }, (c) => { c.border = border; });
  });
  const qtyCol = multi ? 6 : 5;
  ws.getColumn(qtyCol).numFmt = '0.0##';
  ws.getColumn(qtyCol + 1).numFmt = '#,##0';
  ws.getColumn(qtyCol + 2).numFmt = '#,##0';
  const total = ws.addRow([]);
  total.getCell(qtyCol + 1).value = 'Total';
  total.getCell(qtyCol + 2).value = st.totals.statement;
  total.font = bold;

  ws.addRow([]);
  const sum = (label: string, v: number) => { const r = ws.addRow([label, '', '', '', v]); r.getCell(5).numFmt = '#,##0'; return r; };
  ws.addRow(['Summary']).font = bold;
  sum('Payable for the period (POs + lines without a PO)', st.totals.payable);
  sum('Paid', st.totals.paid);
  sum('Outstanding', st.totals.outstanding).font = bold;
  ws.addRow([]);
  ws.addRow(['Vendor ledger']).font = bold;
  sum(`Purchase orders up to ${fmtDay(st.to)}`, st.ledger.posToDate);
  sum('Paid against them', st.ledger.paidToDate);
  sum(`Owed up to ${fmtDay(st.to)}`, st.ledger.owedToDate).font = bold;
  sum('Owed on all purchase orders (any date)', st.ledger.owedAllDates);
  if (st.ledger.advance > 0) sum('Paid in advance (not yet on a PO)', st.ledger.advance);

  if (st.settlements.length) {
    const ps = wb.addWorksheet('Payments');
    ps.columns = [{ width: 12 }, { width: 12 }, { width: 14 }, { width: 18 }, { width: 24 }, { width: 40 }];
    const h = ps.addRow(['Paid on', 'Amount', 'Method', 'Reference', 'For period', 'Notes']);
    h.font = bold;
    st.settlements.forEach((s) => ps.addRow([
      fmtDay(s.date), s.amount, s.method, s.reference || '',
      s.periodFrom && s.periodTo ? `${fmtDay(s.periodFrom)} to ${fmtDay(s.periodTo)}` : '', s.notes || '',
    ]));
  }

  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${vendorLabel.replace(/[^\w]+/g, '_')}_${st.from}_to_${st.to}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}


// ---------- PDF ----------
// A real PDF (sharp text, selectable and searchable), not a picture of the page: rows never split
// across pages, the column headings repeat on every page, and the totals stay together.
// Fira Sans is embedded (public/fonts, Latin + ₹ only, about 16 KB each) because the PDF's built-in
// fonts have no rupee sign.

const PDF_FONTS = [
  { file: '/fonts/statement-FiraSans-Regular.ttf', style: 'normal' },
  { file: '/fonts/statement-FiraSans-SemiBold.ttf', style: 'bold' },
] as const;

async function fontBase64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load the statement font (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function downloadStatementPdf(st: VendorStatement, vendorLabel: string, logoDataUrl?: string) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });

  let font = 'helvetica';
  try {
    const data = await Promise.all(PDF_FONTS.map((f) => fontBase64(f.file)));
    PDF_FONTS.forEach((f, i) => {
      const name = f.file.split('/').pop()!;
      doc.addFileToVFS(name, data[i]);
      doc.addFont(name, 'Fira', f.style);
    });
    font = 'Fira';
  } catch {
    /* fall back to Helvetica: amounts then show "Rs" instead of the rupee sign */
  }
  const rupee = font === 'Fira' ? '₹' : 'Rs ';
  const money = (n: number) => `${rupee}${Math.round(n).toLocaleString('en-IN')}`;
  const rate = (n: number) => `${rupee}${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

  // Page and colours
  const W = 297, H = 210, M = 10, R = W - M, BOTTOM = H - 14;
  const OX: [number, number, number] = [109, 40, 26];      // the logo's oxblood
  const INK: [number, number, number] = [28, 35, 33];
  const MUTED: [number, number, number] = [92, 103, 99];
  const LINE: [number, number, number] = [211, 218, 214];
  const ZEBRA: [number, number, number] = [246, 248, 247];
  const HEAD: [number, number, number] = [237, 240, 238];
  const set = (size: number, bold = false, color = INK) => {
    doc.setFont(font, bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const fit = (text: string, width: number) => {
    let t = text || '';
    if (doc.getTextWidth(t) <= width) return t;
    while (t.length > 1 && doc.getTextWidth(t + '…') > width) t = t.slice(0, -1);
    return t + '…';
  };

  // Columns
  const multi = new Set(st.lines.map((l) => l.vendorId)).size > 1;
  type Col = { label: string; w: number; right?: boolean; indent?: number; get: (l: StatementLine) => string };
  const cols: Col[] = [
    { label: 'Date', w: 19, get: (l) => fmtDay(l.date) },
    ...(multi ? [{ label: 'Vendor', w: 30, get: (l: StatementLine) => l.vendorName }] : []),
    { label: 'Apartment', w: multi ? 30 : 44, get: (l) => l.apartment },
    { label: 'Flat', w: multi ? 18 : 22, get: (l) => l.flat },
    { label: 'Item', w: multi ? 36 : 48, get: (l) => l.item },
    { label: 'Quantity', w: 20, right: true, get: (l) => `${fmtQty(l.qty)} ${l.unit === 'pcs' ? 'pcs' : 'kg'}` },
    { label: 'Vendor rate', w: 20, right: true, get: (l) => rate(l.rate) },
    { label: 'Amount', w: 22, right: true, get: (l) => money(l.amount) },
    { label: 'Invoice', w: 28, indent: 3, get: (l) => l.invoice || '' },
    { label: 'Purchase order', w: 26, get: (l) => l.po?.number || '' },
    { label: 'Status', w: 0, get: (l) => STATUS_LABEL[l.status] },
  ];
  const used = cols.reduce((sum, c) => sum + c.w, 0);
  cols[cols.length - 1].w = R - M - used;
  const xs: number[] = [];
  cols.reduce((x, c) => { xs.push(x); return x + c.w; }, M);
  const PAD = 1.6, ROW = 6.4;
  const period = `${fmtDay(st.from)} to ${fmtDay(st.to)}`;

  // Page furniture
  const firstHeader = () => {
    let x = M;
    if (logoDataUrl) {
      try { doc.addImage(logoDataUrl, 'PNG', M, 9, 25, 16.5); x = M + 29; } catch { /* no logo */ }
    }
    set(17, true, OX); doc.text('Vendor statement', x, 16);
    set(11, false); doc.text(vendorLabel, x, 22.5);
    set(8.5, false, MUTED); doc.text('Period', R, 14, { align: 'right' });
    set(11, true); doc.text(period, R, 20, { align: 'right' });
    doc.setDrawColor(...OX); doc.setLineWidth(0.7); doc.line(M, 28, R, 28);
    return 33;
  };
  const laterHeader = () => {
    set(9, true, OX); doc.text('Vendor statement', M, 12);
    set(9, false, MUTED); doc.text(`${vendorLabel}, ${period} (continued)`, M + 30, 12);
    doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(M, 15, R, 15);
    return 19;
  };
  const tableHead = (y: number) => {
    doc.setFillColor(...HEAD); doc.rect(M, y, R - M, ROW + 0.6, 'F');
    set(8, true, MUTED);
    cols.forEach((c, i) => {
      const tx = c.right ? xs[i] + c.w - PAD : xs[i] + PAD + (c.indent || 0);
      doc.text(c.label, tx, y + 4.4, c.right ? { align: 'right' } : undefined);
    });
    return y + ROW + 0.6;
  };

  let y = tableHead(firstHeader());
  const newPage = (withTable: boolean) => {
    doc.addPage();
    const top = laterHeader();
    return withTable ? tableHead(top) : top;
  };

  // Rows
  if (st.lines.length === 0) {
    set(9, false, MUTED); doc.text('No orders in this period', M + PAD, y + 5); y += ROW + 2;
  }
  st.lines.forEach((l, n) => {
    if (y + ROW > BOTTOM) y = newPage(true);
    if (n % 2 === 1) { doc.setFillColor(...ZEBRA); doc.rect(M, y, R - M, ROW, 'F'); }
    cols.forEach((c, i) => {
      const bold = c.label === 'Amount';
      set(8.5, bold, c.label === 'Status' && l.status !== 'paid' ? OX : INK);
      const text = fit(c.get(l), c.w - PAD * 2 - (c.indent || 0));
      const tx = c.right ? xs[i] + c.w - PAD : xs[i] + PAD + (c.indent || 0);
      doc.text(text, tx, y + 4.3, c.right ? { align: 'right' } : undefined);
    });
    y += ROW;
  });

  // Total row
  if (y + ROW + 1 > BOTTOM) y = newPage(true);
  doc.setDrawColor(...INK); doc.setLineWidth(0.4); doc.line(M, y + 0.3, R, y + 0.3);
  const amountIdx = cols.findIndex((c) => c.label === 'Amount');
  set(9.5, true); doc.text('Total', xs[amountIdx] - PAD, y + 5.2, { align: 'right' });
  doc.text(money(st.totals.statement), xs[amountIdx] + cols[amountIdx].w - PAD, y + 5.2, { align: 'right' });
  y += ROW + 6;

  // Summary: two blocks side by side, kept together
  const block = (x: number, top: number, title: string, rows: [string, number, boolean?][]) => {
    set(10, true, OX); doc.text(title, x, top);
    let yy = top + 6;
    rows.forEach(([k, v, strong]) => {
      if (strong) { doc.setDrawColor(...LINE); doc.setLineWidth(0.3); doc.line(x, yy - 4, x + 92, yy - 4); }
      set(9.5, !!strong, strong ? INK : MUTED); doc.text(k, x, yy);
      set(9.5, !!strong); doc.text(money(v), x + 92, yy, { align: 'right' });
      yy += 6;
    });
    return yy;
  };
  const needed = 6 + 4 * 6 + 4;
  if (y + needed > BOTTOM) y = newPage(false);
  const end1 = block(M, y, 'For this period', [
    ['Payable', st.totals.payable], ['Paid', st.totals.paid], ['Outstanding', st.totals.outstanding, true],
  ]);
  const end2 = block(M + 110, y, 'Vendor ledger', [
    [`Purchase orders up to ${fmtDay(st.to)}`, st.ledger.posToDate],
    ['Paid against them', st.ledger.paidToDate],
    [`Owed up to ${fmtDay(st.to)}`, st.ledger.owedToDate, true],
    ['Owed, all dates', st.ledger.owedAllDates],
  ]);
  y = Math.max(end1, end2) + 4;

  // Payments
  if (st.settlements.length) {
    if (y + 14 > BOTTOM) y = newPage(false);
    set(10, true, OX); doc.text('Payments', M, y); y += 6;
    st.settlements.forEach((p) => {
      if (y + 6 > BOTTOM) { y = newPage(false); set(10, true, OX); doc.text('Payments (continued)', M, y); y += 6; }
      set(9.5, true); doc.text(fmtDay(p.date), M, y);
      doc.text(money(p.amount), M + 44, y, { align: 'right' });
      set(9.5, false, MUTED);
      const detail = [p.method?.toUpperCase() === 'UPI' ? 'UPI' : p.method, p.reference,
        p.periodFrom && p.periodTo ? `for ${fmtDay(p.periodFrom)} to ${fmtDay(p.periodTo)}` : null]
        .filter(Boolean).join(', ');
      doc.text(fit(detail, R - M - 52), M + 50, y);
      y += 6;
    });
  }

  // Footer on every page
  const pages = doc.getNumberOfPages();
  const generated = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    set(7.5, false, MUTED);
    doc.text(`Quantities and rates are the vendor's, as recorded on each order. Generated ${generated}.`, M, H - 7);
    doc.text(`Page ${i} of ${pages}`, R, H - 7, { align: 'right' });
  }

  doc.save(`${vendorLabel.replace(/[^\w]+/g, '_')}_${st.from}_to_${st.to}.pdf`);
}

import { forwardRef } from 'react';
import { formatCurrency, formatRate } from '@/lib/currency';
import { LOGO_PNG_DATA_URL } from '@/lib/brand-logo';
import { splitGstInclusive } from '@/lib/gst-inclusive';
import { unitNameKey } from '@/lib/invoice-extras';

interface ShareOrderItem {
  product_id?: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  hsn_code: string | null;
  gst_type: string;
  gst_rate: number;
  actual_weight: number | null;
  billed_weight: number | null;
  taxable_value: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  cut_note?: string | null;
}

interface ShareOrder {
  id: string;
  invoice_number: string | null;
  created_at: string;
  flat_number: string | null;
  building_name: string | null;
  shipping_city: string | null;
  shipping_postal_code: string | null;
  phone: string | null;
  customer_email: string | null;
  total_amount: number;
  amount_paid: number;
  balance_due: number;
  discount_amount: number | null;
  is_igst: boolean;
}

interface BusinessInfo {
  business_name: string;
  address: string | null;
  city: string | null;
  postal_code: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
}

interface InvoiceShareViewProps {
  order: ShareOrder;
  items: ShareOrderItem[];
  business: BusinessInfo;
  /** Products sold by the piece: their quantity shows as a whole number (12, not 12.000). */
  unitProductIds?: Set<string>;
  /** The customer's advance still held across all their orders; shown under Balance when above zero. */
  partyCredit?: number;
}

// The customer's weight, the same one the order total is worked out from (Actual in Adjust Weights).
// billed_weight was only set when a purchase order was received and could be out of date after a
// weight correction, which made the invoice disagree with the order total.
function getDisplayQty(item: ShareOrderItem): number {
  if (item.actual_weight != null && item.actual_weight > 0) return item.actual_weight;
  if (item.billed_weight != null && item.billed_weight > 0) return item.billed_weight;
  return item.quantity;
}

function normalizeGst(raw: string): string {
  const l = String(raw || '').toLowerCase();
  return l === 'nil-rated' ? 'nil' : l;
}

const InvoiceShareView = forwardRef<HTMLDivElement, InvoiceShareViewProps>(
  ({ order, items, business, unitProductIds, partyCredit }, ref) => {
    const invoiceNum = order.invoice_number || order.id.slice(0, 8).toUpperCase();
    const invoiceDate = new Date(order.created_at).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata',
      year: 'numeric', month: 'short', day: 'numeric',
    });

    // Process line items
    let subtotal = 0;
    let totalCgst = 0;
    let totalSgst = 0;
    let totalIgst = 0;
    const processedItems = items.map((item, idx) => {
      const qty = getDisplayQty(item);
      // Rates include GST: the customer pays quantity × rate, and the GST is the part of it.
      const gross = qty * Number(item.unit_price);
      const g = splitGstInclusive(gross, normalizeGst(item.gst_type), Number(item.gst_rate), order.is_igst);
      subtotal += g.taxableValue;
      totalCgst += g.cgst;
      totalSgst += g.sgst;
      totalIgst += g.igst;
      return {
        ...item, sn: idx + 1, displayQty: qty, lineValue: g.taxableValue, taxAmt: g.tax,
        cgst: g.cgst, sgst: g.sgst, igst: g.igst, amount: gross,
      };
    });

    const totalTax = totalCgst + totalSgst + totalIgst;
    const discount = Number(order.discount_amount) || 0;
    const grandTotal = subtotal + totalTax - discount;
    // Totals are in whole rupees; any paise are shown as a round-off line.
    const totalRounded = Math.round(grandTotal);
    const roundOff = Math.round((totalRounded - grandTotal) * 100) / 100;
    const received = Number(order.amount_paid) || 0;
    // Payment lines only when they mean something: paise left over from earlier rounding aren't
    // shown as a payment (a "Received ₹1" confused customers).
    const MEANINGFUL = 10;
    // Paid on this invoice, never more than its total (any extra is the customer's advance).
    const receivedShown = received >= MEANINGFUL ? Math.min(Math.round(received), totalRounded) : 0;
    const balance = Math.max(0, totalRounded - receivedShown);
    // Paise left from rounding aren't shown as an amount due.
    const balanceShown = balance < MEANINGFUL ? 0 : balance;

    // HSN summary
    const hsnMap = new Map<string, { hsn: string; taxable: number; cgst: number; sgst: number; igst: number; rate: number }>();
    processedItems.forEach(it => {
      const nt = normalizeGst(it.gst_type);
      if (nt !== 'taxable' || !it.hsn_code) return;
      const key = it.hsn_code;
      const existing = hsnMap.get(key) || { hsn: key, taxable: 0, cgst: 0, sgst: 0, igst: 0, rate: Number(it.gst_rate) };
      existing.taxable += it.lineValue;
      existing.cgst += it.cgst;
      existing.sgst += it.sgst;
      existing.igst += it.igst;
      hsnMap.set(key, existing);
    });
    const hsnRows = Array.from(hsnMap.values());

    const hasTax = totalTax > 0;
    const isIgst = order.is_igst;

    // Look: Roboto, bundled with the app and embedded in the image (public/fonts): a condensed cut
    // for headings, labels and amounts, like the website's headings, and the regular cut for text.
    // Sizes are set for a phone screen, since most invoices are read on WhatsApp.
    const sans = "'Invoice Sans', Roboto, 'Segoe UI', Arial, sans-serif";
    const cond = "'Invoice Condensed', 'Roboto Condensed', 'Arial Narrow', sans-serif";
    const brand = '#6D281A';     // logo brown
    const ink = '#1B1D1C';      // near-black, as in the website's headings
    const body = '#3D3633';
    const muted = '#7A706B';
    const line = '#E6E0DB';
    const soft = '#F6F3F0';      // light panel
    const green = '#1F7A3E';
    const red = '#B42318';
    const num: React.CSSProperties = { fontVariantNumeric: 'tabular-nums lining-nums' };

    const label: React.CSSProperties = {
      fontFamily: cond, fontSize: '11px', fontWeight: 700, color: brand, textTransform: 'uppercase',
      letterSpacing: '0.8px', margin: '0 0 5px',
    };
    const th: React.CSSProperties = {
      fontFamily: cond, fontSize: '11.5px', fontWeight: 700, color: brand, textTransform: 'uppercase',
      letterSpacing: '0.6px', padding: hasTax ? '0 6px 8px' : '0 8px 8px', borderBottom: `2px solid ${brand}`, whiteSpace: 'nowrap',
    };
    const td: React.CSSProperties = {
      padding: hasTax ? '10px 6px' : '10px 8px', fontSize: hasTax ? '12.5px' : '13px', color: body, borderBottom: `1px solid ${line}`, verticalAlign: 'top',
    };
    const tdNum: React.CSSProperties = { ...td, ...num, textAlign: 'right', whiteSpace: 'nowrap' };
    const sumRow: React.CSSProperties = {
      display: 'flex', justifyContent: 'space-between', gap: '16px', padding: '4px 0', fontSize: '13px', color: body,
    };
    const hasCredit = (partyCredit || 0) >= MEANINGFUL;
    const address = [business.address, business.city, business.postal_code].filter(Boolean).join(', ');
    const billTo = [order.flat_number, order.building_name].filter(Boolean).join(', ');

    return (
      <div ref={ref} style={{
        width: '760px', fontFamily: sans, backgroundColor: '#ffffff', padding: '32px 36px 26px',
        fontSize: '13px', color: ink, lineHeight: 1.45, WebkitFontSmoothing: 'antialiased',
      }}>
        {/* HEADER: logo and business on the left, document title on the right */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', minWidth: 0 }}>
            <img src={LOGO_PNG_DATA_URL} alt="Fresh Cuts Daily" style={{ height: '72px', width: 'auto', display: 'block' }} />
            {/* Name with the GSTIN under it, spaced out to the same width as the name */}
            <div style={{ display: 'inline-flex', flexDirection: 'column', minWidth: 0 }}>
              <p style={{ fontFamily: cond, fontSize: '28px', fontWeight: 800, color: ink, margin: 0, lineHeight: 1.05, letterSpacing: '-0.3px', whiteSpace: 'nowrap' }}>
                {business.business_name}
              </p>
              {business.gstin && (
                <p style={{ display: 'flex', justifyContent: 'space-between', margin: '6px 0 0', fontSize: '11.5px', fontWeight: 500, color: body, ...num }}>
                  {`GSTIN ${business.gstin}`.split('').map((ch, i) => (
                    <span key={i} style={{ minWidth: ch === ' ' ? '4px' : undefined }}>{ch === ' ' ? '\u00A0' : ch}</span>
                  ))}
                </p>
              )}
            </div>
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <p style={{ fontFamily: cond, fontSize: '30px', fontWeight: 700, color: ink, margin: 0, lineHeight: 1, letterSpacing: '0.5px', whiteSpace: 'nowrap' }}>
              TAX INVOICE
            </p>
            <p style={{ fontSize: '12px', color: muted, margin: '8px 0 0', whiteSpace: 'nowrap' }}>
              No. <span style={{ color: ink, fontWeight: 600, ...num }}>{invoiceNum}</span>
            </p>
            <p style={{ fontSize: '12px', color: muted, margin: '1px 0 0', whiteSpace: 'nowrap' }}>
              Date <span style={{ color: ink, fontWeight: 600 }}>{invoiceDate}</span>
            </p>
          </div>
        </div>

        {/* PARTIES */}
        <div style={{ display: 'flex', gap: '24px', margin: '22px 0 20px', padding: '14px 16px', backgroundColor: soft, borderRadius: '6px' }}>
          <div style={{ flex: 1.3, minWidth: 0 }}>
            <p style={label}>Billed to</p>
            <p style={{ fontSize: '15px', fontWeight: 600, color: ink, margin: 0 }}>{billTo || 'Customer'}</p>
            {(order.shipping_city || order.shipping_postal_code) && (
              <p style={{ fontSize: '12px', color: muted, margin: '2px 0 0' }}>
                {[order.shipping_city, order.shipping_postal_code].filter(Boolean).join(' ')}
              </p>
            )}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={label}>Sold by</p>
            <p style={{ fontSize: '13px', fontWeight: 600, color: ink, margin: 0 }}>{business.business_name}</p>
            {address && <p style={{ fontSize: '12px', color: muted, margin: '2px 0 0' }}>{address}</p>}
          </div>
        </div>

        {/* LINE ITEMS */}
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: 'left', width: '22px', paddingLeft: 0 }}>#</th>
              <th style={{ ...th, textAlign: 'left' }}>Item</th>
              <th style={{ ...th, textAlign: 'left', width: hasTax ? '44px' : '48px' }}>HSN</th>
              <th style={{ ...th, textAlign: 'right', width: hasTax ? '56px' : '64px' }}>Qty</th>
              <th style={{ ...th, textAlign: 'right', width: hasTax ? '62px' : '74px' }}>Rate</th>
              {hasTax && <th style={{ ...th, textAlign: 'right', width: '70px' }}>Value</th>}
              {hasTax && <th style={{ ...th, textAlign: 'right', width: '50px' }}>GST</th>}
              {hasTax && <th style={{ ...th, textAlign: 'right', width: '60px' }}>Tax</th>}
              <th style={{ ...th, textAlign: 'right', width: hasTax ? '80px' : '92px', paddingRight: 0 }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {processedItems.map((item) => {
              const nt = normalizeGst(item.gst_type);
              const isUnit = !!(item.product_id ? unitProductIds?.has(item.product_id) : unitProductIds?.has(unitNameKey(item.product_name)));
              return (
                <tr key={item.sn} style={{ pageBreakInside: 'avoid' }}>
                  <td style={{ ...td, paddingLeft: 0, color: muted, ...num }}>{item.sn}</td>
                  <td style={{ ...td, color: ink, fontWeight: 600 }}>
                    {item.product_name}
                    {item.cut_note && (
                      <span style={{ display: 'block', fontWeight: 400, fontSize: '12px', color: muted, marginTop: '1px' }}>{item.cut_note}</span>
                    )}
                  </td>
                  <td style={{ ...td, fontSize: '12px', color: muted, ...num }}>{item.hsn_code || '-'}</td>
                  <td style={tdNum}>
                    {isUnit ? Math.round(item.displayQty).toLocaleString('en-IN') : item.displayQty.toFixed(3)}
                    <span style={{ fontSize: '11px', color: muted }}>{isUnit ? '' : ' kg'}</span>
                  </td>
                  <td style={tdNum}>{formatRate(item.unit_price)}</td>
                  {hasTax && <td style={tdNum}>{formatRate(item.lineValue)}</td>}
                  {hasTax && <td style={tdNum}>{nt === 'taxable' ? `${item.gst_rate}%` : nt === 'exempt' ? 'Exempt' : 'Nil'}</td>}
                  {hasTax && <td style={tdNum}>{item.taxAmt > 0 ? formatRate(item.taxAmt) : '-'}</td>}
                  <td style={{ ...tdNum, color: ink, fontWeight: 600, paddingRight: 0 }}>{formatRate(item.amount)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* SUMMARY: tax details on the left (when there is tax), totals on the right */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '28px', marginTop: '18px' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            {hsnRows.length > 0 && (
              <div style={{ padding: '12px 14px', backgroundColor: soft, borderRadius: '6px' }}>
                <p style={label}>Tax summary <span style={{ color: muted, fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>· rates include GST</span></p>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px', ...num }}>
                  <thead>
                    <tr style={{ color: muted }}>
                      <th style={{ textAlign: 'left', fontWeight: 500, padding: '2px 0' }}>HSN</th>
                      <th style={{ textAlign: 'right', fontWeight: 500, padding: '2px 0' }}>Taxable</th>
                      {isIgst
                        ? <th style={{ textAlign: 'right', fontWeight: 500, padding: '2px 0' }}>IGST</th>
                        : <>
                            <th style={{ textAlign: 'right', fontWeight: 500, padding: '2px 0' }}>CGST</th>
                            <th style={{ textAlign: 'right', fontWeight: 500, padding: '2px 0' }}>SGST</th>
                          </>}
                    </tr>
                  </thead>
                  <tbody>
                    {hsnRows.map(r => (
                      <tr key={r.hsn} style={{ color: body }}>
                        <td style={{ padding: '2px 0' }}>{r.hsn} <span style={{ color: muted }}>({r.rate}%)</span></td>
                        <td style={{ padding: '2px 0', textAlign: 'right' }}>{formatRate(r.taxable)}</td>
                        {isIgst
                          ? <td style={{ padding: '2px 0', textAlign: 'right' }}>{formatRate(r.igst)}</td>
                          : <>
                              <td style={{ padding: '2px 0', textAlign: 'right' }}>{formatRate(r.cgst)}</td>
                              <td style={{ padding: '2px 0', textAlign: 'right' }}>{formatRate(r.sgst)}</td>
                            </>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div style={{ width: '290px', flexShrink: 0, ...num }}>
            <div style={sumRow}><span>{hasTax ? 'Value before GST' : 'Sub total'}</span><span>{formatRate(subtotal)}</span></div>
            {hasTax && (isIgst
              ? <div style={sumRow}><span>IGST</span><span>{formatRate(totalIgst)}</span></div>
              : <>
                  <div style={sumRow}><span>CGST</span><span>{formatRate(totalCgst)}</span></div>
                  <div style={sumRow}><span>SGST</span><span>{formatRate(totalSgst)}</span></div>
                </>)}
            {discount > 0 && (
              <div style={{ ...sumRow, color: red }}><span>Discount</span><span>−{formatRate(discount)}</span></div>
            )}
            {Math.abs(roundOff) >= 0.01 && (
              <div style={{ ...sumRow, color: muted }}>
                <span>Round off</span><span>{roundOff > 0 ? '+' : '−'}₹{Math.abs(roundOff).toFixed(2)}</span>
              </div>
            )}
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '8px',
              padding: '12px 16px', backgroundColor: brand, color: '#ffffff', borderRadius: '6px',
            }}>
              <span style={{ fontFamily: cond, fontSize: '16px', fontWeight: 700, letterSpacing: '0.6px', textTransform: 'uppercase' }}>Total</span>
              <span style={{ fontFamily: cond, fontSize: '28px', fontWeight: 700, lineHeight: 1 }}>{formatCurrency(totalRounded)}</span>
            </div>
            {/* Paid and balance due: shown once anything is paid, and for customers holding an advance */}
            {(receivedShown > 0 || hasCredit) && (
              <>
                <div style={{ ...sumRow, marginTop: '6px' }}>
                  <span>Paid{hasCredit && receivedShown > 0 ? ' (incl. advance)' : ''}</span><span>{formatCurrency(receivedShown)}</span>
                </div>
                <div style={{ ...sumRow, fontWeight: 700, color: balanceShown > 0 ? red : green }}>
                  <span>Balance due</span><span>{formatCurrency(balanceShown)}</span>
                </div>
              </>
            )}
            {hasCredit && (
              <div style={{ ...sumRow, color: green, fontWeight: 600 }}>
                <span>Advance remaining</span><span>{formatCurrency(partyCredit!)}</span>
              </div>
            )}
          </div>
        </div>

        {/* FOOTER */}
        <div style={{ marginTop: '26px', paddingTop: '12px', borderTop: `1px solid ${line}`, display: 'flex', justifyContent: 'space-between', gap: '16px', alignItems: 'baseline' }}>
          <p style={{ margin: 0, fontSize: '12.5px', color: body }}>
            Thank you for choosing <span style={{ fontWeight: 600, color: brand }}>{business.business_name}</span>
          </p>
          <p style={{ margin: 0, fontSize: '11.5px', color: muted, textAlign: 'right', whiteSpace: 'nowrap' }}>
            <a href="https://freshcutsdaily.com" style={{ color: brand, fontWeight: 600, textDecoration: 'none' }}>freshcutsdaily.com</a>
            {business.phone ? `  ·  ${business.phone}` : ''}  ·  Computer-generated invoice
          </p>
        </div>
      </div>
    );
  }
);

InvoiceShareView.displayName = 'InvoiceShareView';
export default InvoiceShareView;

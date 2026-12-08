import { forwardRef } from 'react';
import { formatCurrency, formatRate } from '@/lib/currency';
import { LOGO_PNG_DATA_URL } from '@/lib/brand-logo';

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
      const lineValue = qty * Number(item.unit_price);
      const nt = normalizeGst(item.gst_type);
      let taxAmt = 0;
      let cgst = 0, sgst = 0, igst = 0;
      if (nt === 'taxable' && Number(item.gst_rate) > 0) {
        taxAmt = (lineValue * Number(item.gst_rate)) / 100;
        if (order.is_igst) {
          igst = taxAmt;
        } else {
          cgst = taxAmt / 2;
          sgst = taxAmt / 2;
        }
      }
      subtotal += lineValue;
      totalCgst += cgst;
      totalSgst += sgst;
      totalIgst += igst;
      return {
        ...item, sn: idx + 1, displayQty: qty, lineValue, taxAmt, cgst, sgst, igst,
        amount: lineValue + taxAmt,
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
    const receivedShown = received >= MEANINGFUL ? Math.round(received) : 0;
    const balance = Math.max(0, totalRounded - receivedShown);
    const isPaid = receivedShown > 0 && balance < MEANINGFUL;
    const isPartPaid = receivedShown > 0 && !isPaid;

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

    // Styles
    // Fresh Cuts Daily colours and fonts, as on the website and logo.
    // The bundled 'Invoice Sans' (Source Sans 3) is embedded in the image; the heading uses Georgia, a
    // system font, so neither depends on downloading web fonts when the image is made.
    const font = "'Invoice Sans', 'Segoe UI', Arial, sans-serif";
    const headingFont = "Georgia, 'Times New Roman', serif";
    const brand = '#6D281A';      // logo brown: headings, rules, labels
    const brandDeep = '#8B1818';  // website red: the Total band
    const gold = '#D9A520';       // website gold: thin accent under the header
    const cream = '#FAF5EE';      // warm panel background (website background, a touch deeper)
    const creamLine = '#EADFD2';  // panel and table lines
    const gray100 = cream;
    const gray200 = creamLine;
    const gray400 = '#9ca3af';
    const gray500 = '#7A6E68'; // warm greys, as on the website
    const gray700 = '#4A403B';
    const gray900 = '#2A2522';

    const thStyle: React.CSSProperties = {
      padding: '5px 6px', fontWeight: 700, fontSize: '9px', color: brand, backgroundColor: cream,
      textTransform: 'uppercase', letterSpacing: '0.3px', borderBottom: `1.5px solid ${brand}`,
      whiteSpace: 'nowrap',
    };
    const tdStyle: React.CSSProperties = {
      padding: '5px 6px', fontSize: '11px', color: gray700, borderBottom: `1px solid ${gray100}`,
    };
    const tdRight: React.CSSProperties = { ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums' };

    return (
      <div ref={ref} style={{
        width: '760px', fontFamily: font, backgroundColor: '#ffffff',
        padding: '24px 28px', fontSize: '11px', color: gray900, lineHeight: '1.45',
      }}>
        {/* HEADER ROW */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', paddingBottom: '10px', borderBottom: `2px solid ${brand}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <img src={LOGO_PNG_DATA_URL} alt="Fresh Cuts Daily" style={{ height: '64px', width: 'auto', display: 'block' }} />
            <div>
            <p style={{ fontSize: '18px', fontWeight: 700, color: brand, margin: 0, fontFamily: headingFont, whiteSpace: 'nowrap' }}>{business.business_name}</p>
            {business.gstin && <p style={{ fontSize: '9px', color: gray700, margin: '2px 0 0', fontWeight: 600 }}>GSTIN: {business.gstin}</p>}
            <p style={{ fontSize: '9px', color: gray500, margin: '1px 0 0' }}>
              {[business.address, business.city, business.postal_code].filter(Boolean).join(', ')}
              {business.phone ? ` • ${business.phone}` : ''}
            </p>
            </div>
          </div>
          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <span style={{
              display: 'inline-block', whiteSpace: 'nowrap',
              fontSize: '10px', fontWeight: 700, color: brand,
              border: `1.5px solid ${brand}`, padding: '2px 10px',
              borderRadius: '2px', letterSpacing: '0.5px',
            }}>TAX INVOICE</span>
            <p style={{ fontSize: '9px', color: gray500, margin: '4px 0 0', lineHeight: '1.5', whiteSpace: 'nowrap' }}>
              No: <strong style={{ color: gray900 }}>{invoiceNum}</strong><br />
              Date: <strong style={{ color: gray900 }}>{invoiceDate}</strong>
            </p>
          </div>
        </div>
        {/* thin gold line under the brown rule */}
        <div style={{ height: '2px', backgroundColor: gold, marginBottom: '12px' }} />

        {/* BILL TO — 2-column */}
        <div style={{ display: 'flex', gap: '16px', marginBottom: '10px' }}>
          <div style={{ flex: 1, backgroundColor: gray100, borderRadius: '4px', padding: '8px 10px' }}>
            <p style={{ fontSize: '8px', fontWeight: 700, textTransform: 'uppercase', color: brand, letterSpacing: '0.6px', margin: '0 0 3px' }}>Sold By</p>
            <p style={{ fontSize: '11px', fontWeight: 600, margin: 0 }}>{business.business_name}</p>
            <p style={{ fontSize: '9px', color: gray500, margin: '1px 0 0' }}>
              {[business.address, business.city, business.postal_code].filter(Boolean).join(', ')}
            </p>
          </div>
          <div style={{ flex: 1, backgroundColor: gray100, borderRadius: '4px', padding: '8px 10px' }}>
            <p style={{ fontSize: '8px', fontWeight: 700, textTransform: 'uppercase', color: brand, letterSpacing: '0.6px', margin: '0 0 3px' }}>Bill To / Deliver To</p>
            <p style={{ fontSize: '11px', fontWeight: 600, margin: 0 }}>
              {order.flat_number && `${order.flat_number}, `}{order.building_name || ''}
            </p>
            {(order.shipping_city || order.shipping_postal_code) && (
              <p style={{ fontSize: '9px', color: gray500, margin: '1px 0 0' }}>
                {[order.shipping_city, order.shipping_postal_code].filter(Boolean).join(' – ')}
              </p>
            )}
          </div>
        </div>

        {/* LINE ITEMS TABLE */}
        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '10px' }}>
          <thead>
            <tr>
              <th style={{ ...thStyle, textAlign: 'center', width: '24px' }}>#</th>
              <th style={{ ...thStyle, textAlign: 'left' }}>Product</th>
              <th style={{ ...thStyle, textAlign: 'left', width: '50px' }}>HSN</th>
              <th style={{ ...thStyle, textAlign: 'right', width: '56px' }}>Qty</th>
              <th style={{ ...thStyle, textAlign: 'right', width: '60px' }}>Rate</th>
              <th style={{ ...thStyle, textAlign: 'right', width: '68px' }}>Value</th>
              {hasTax && <th style={{ ...thStyle, textAlign: 'right', width: '46px' }}>GST%</th>}
              {hasTax && <th style={{ ...thStyle, textAlign: 'right', width: '60px' }}>Tax</th>}
              <th style={{ ...thStyle, textAlign: 'right', width: '72px' }}>Total</th>
            </tr>
          </thead>
          <tbody>
            {processedItems.map((item) => {
              const nt = normalizeGst(item.gst_type);
              return (
                <tr key={item.sn} style={{ pageBreakInside: 'avoid' }}>
                  <td style={{ ...tdStyle, textAlign: 'center', color: gray400, fontSize: '10px' }}>{item.sn}</td>
                  <td style={{ ...tdStyle, fontWeight: 600, color: gray900 }}>
                    {item.product_name}
                    {item.cut_note && (
                      <span style={{ display: 'block', fontWeight: 400, fontSize: '10px', color: gray500 }}>{item.cut_note}</span>
                    )}
                  </td>
                  <td style={{ ...tdStyle, fontSize: '10px', color: gray500 }}>{item.hsn_code || '—'}</td>
                  <td style={tdRight}>{
                    item.product_id && unitProductIds?.has(item.product_id)
                      ? Math.round(item.displayQty).toLocaleString('en-IN')
                      : item.displayQty.toFixed(3)
                  }</td>
                  <td style={tdRight}>{formatRate(item.unit_price)}</td>
                  <td style={tdRight}>{formatRate(item.lineValue)}</td>
                  {hasTax && <td style={tdRight}>{nt === 'taxable' ? `${item.gst_rate}%` : nt === 'exempt' ? 'Exm' : 'Nil'}</td>}
                  {hasTax && <td style={tdRight}>{formatRate(item.taxAmt)}</td>}
                  <td style={{ ...tdRight, fontWeight: 700, color: gray900 }}>{formatRate(item.amount)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* INLINE SUMMARY ROW — 3-column grid */}
        <div style={{ display: 'flex', gap: '10px', marginBottom: '10px' }}>
          {/* HSN Summary (if taxable items exist) */}
          {hsnRows.length > 0 && (
            <div style={{ flex: 1, backgroundColor: gray100, borderRadius: '4px', padding: '8px 10px' }}>
              <p style={{ fontSize: '8px', fontWeight: 700, textTransform: 'uppercase', color: brand, letterSpacing: '0.5px', margin: '0 0 4px' }}>HSN Summary</p>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '9px' }}>
                <thead>
                  <tr style={{ borderBottom: `1px solid ${gray200}` }}>
                    <th style={{ textAlign: 'left', padding: '2px 0', fontWeight: 600, color: gray500 }}>HSN</th>
                    <th style={{ textAlign: 'right', padding: '2px 0', fontWeight: 600, color: gray500 }}>Taxable</th>
                    {isIgst
                      ? <th style={{ textAlign: 'right', padding: '2px 0', fontWeight: 600, color: gray500 }}>IGST</th>
                      : <>
                          <th style={{ textAlign: 'right', padding: '2px 0', fontWeight: 600, color: gray500 }}>CGST</th>
                          <th style={{ textAlign: 'right', padding: '2px 0', fontWeight: 600, color: gray500 }}>SGST</th>
                        </>
                    }
                  </tr>
                </thead>
                <tbody>
                  {hsnRows.map(r => (
                    <tr key={r.hsn}>
                      <td style={{ padding: '2px 0', color: gray700 }}>{r.hsn}</td>
                      <td style={{ padding: '2px 0', textAlign: 'right', color: gray700 }}>{formatCurrency(r.taxable)}</td>
                      {isIgst
                        ? <td style={{ padding: '2px 0', textAlign: 'right', color: gray700 }}>{formatCurrency(r.igst)}</td>
                        : <>
                            <td style={{ padding: '2px 0', textAlign: 'right', color: gray700 }}>{formatCurrency(r.cgst)}</td>
                            <td style={{ padding: '2px 0', textAlign: 'right', color: gray700 }}>{formatCurrency(r.sgst)}</td>
                          </>
                      }
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Tax Summary */}
          {hasTax && (
            <div style={{ flex: 1, backgroundColor: gray100, borderRadius: '4px', padding: '8px 10px' }}>
              <p style={{ fontSize: '8px', fontWeight: 700, textTransform: 'uppercase', color: brand, letterSpacing: '0.5px', margin: '0 0 4px' }}>Tax Breakup</p>
              <div style={{ fontSize: '10px' }}>
                {isIgst ? (
                  <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', color: gray700 }}>
                    <span>IGST</span><span style={{ fontWeight: 600 }}>{formatCurrency(totalIgst)}</span>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', color: gray700 }}>
                      <span>CGST</span><span style={{ fontWeight: 600 }}>{formatCurrency(totalCgst)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', color: gray700 }}>
                      <span>SGST</span><span style={{ fontWeight: 600 }}>{formatCurrency(totalSgst)}</span>
                    </div>
                  </>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0 0', borderTop: `1px solid ${gray200}`, marginTop: '2px', fontWeight: 700, color: gray900 }}>
                  <span>Total Tax</span><span>{formatCurrency(totalTax)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Invoice Total */}
          <div style={{ flex: 1, backgroundColor: gray100, borderRadius: '4px', padding: '8px 10px' }}>
            <p style={{ fontSize: '8px', fontWeight: 700, textTransform: 'uppercase', color: brand, letterSpacing: '0.5px', margin: '0 0 4px' }}>Invoice Total</p>
            <div style={{ fontSize: '10px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', color: gray700 }}>
                <span style={{ whiteSpace: 'nowrap' }}>Sub Total</span><span style={{ fontWeight: 600 }}>{formatRate(subtotal)}</span>
              </div>
              {hasTax && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', color: gray700 }}>
                  <span>Tax</span><span style={{ fontWeight: 600 }}>{formatRate(totalTax)}</span>
                </div>
              )}
              {discount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', color: '#dc2626' }}>
                  <span>Discount</span><span style={{ fontWeight: 600 }}>-{formatRate(discount)}</span>
                </div>
              )}
              {Math.abs(roundOff) >= 0.01 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', color: gray500 }}>
                  <span style={{ whiteSpace: 'nowrap' }}>Round off</span>
                  <span>{roundOff > 0 ? '+' : '−'}₹{Math.abs(roundOff).toFixed(2)}</span>
                </div>
              )}
            </div>
            <div style={{
              display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px',
              fontSize: '17px', fontWeight: 800, backgroundColor: brandDeep, color: '#ffffff',
              borderRadius: '4px', marginTop: '6px', letterSpacing: '0.2px',
            }}>
              <span>Total</span>
              <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {isPaid && (
                  <span style={{
                    fontSize: '10px', fontWeight: 800, letterSpacing: '1px', padding: '2px 6px',
                    border: '1.5px solid #ffffff', borderRadius: '3px',
                  }}>PAID</span>
                )}
                {formatCurrency(totalRounded)}
              </span>
            </div>
            {isPartPaid && (
              <div style={{
                display: 'flex', justifyContent: 'space-between', padding: '5px 0 0',
                fontSize: '11px', fontWeight: 700, color: '#dc2626',
              }}>
                <span style={{ color: gray700, fontWeight: 600 }}>Paid {formatCurrency(receivedShown)}</span>
                <span>Balance due {formatCurrency(balance)}</span>
              </div>
            )}
            {(partyCredit || 0) >= MEANINGFUL && (
              <div style={{
                display: 'flex', justifyContent: 'space-between', padding: '4px 0 0',
                fontSize: '11px', fontWeight: 600, color: '#15803d',
              }}>
                <span>Advance remaining</span><span>{formatCurrency(partyCredit!)}</span>
              </div>
            )}
          </div>
        </div>

        {/* FOOTER */}
        <div style={{ paddingTop: '6px', borderTop: `1px solid ${gray200}` }}>
          <p style={{ fontSize: '8px', color: gray400, margin: 0, lineHeight: '1.5' }}>
            Thank you for your business! Computer-generated invoice.
            {business.phone && ` Queries: ${business.phone}`}
          </p>
        </div>
      </div>
    );
  }
);

InvoiceShareView.displayName = 'InvoiceShareView';
export default InvoiceShareView;

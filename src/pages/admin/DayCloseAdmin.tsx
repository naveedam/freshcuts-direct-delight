import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon, AlertTriangle, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Loader2,
  Lock, MessageCircle, Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { addDays, istDayEnd, istDayStart, istToday } from '@/lib/ist';
import { buildWhatsAppUrl } from '@/lib/native-share';

// Close the day: everything entered on a day is checked, each vendor confirms their list, and the
// day is closed only when every item is fixed or marked OK with a reason. Money is shown without
// paise, weights to 3 decimals.

interface Check {
  check_key: string;
  severity: 'error' | 'warning';
  ref: string;
  title: string;
  detail: string;
  amount: number | null;
  order_id: string | null;
  po_number: string | null;
  vendor_id: string | null;
  ok_reason: string | null;
}
interface VendorDay {
  vendor_id: string;
  name: string;
  phone: string | null;
  pos: string[];
  total: number;
}
interface Confirmation {
  vendor_id: string;
  app_amount: number;
  vendor_amount: number | null;
  note: string | null;
  confirmed_at: string;
}
interface VendorLine {
  po_number: string;
  product_name: string;
  weight: number;
  unit_cost: number;
  total: number;
  customer: string | null;
  invoice_number: string | null;
  order_id: string | null;
  sold_weight: number | null;
  sale_rate: number | null;
  sale_total: number | null;
  is_unit: boolean | null;
  unit: string | null;
}

const rs = (n: number | null | undefined) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const rate = (n: number) => '₹' + (Math.round(n * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const wt = (n: number) => String(Math.round(n * 1000) / 1000);
// The unit a line is counted in, from the product: items sold by weight are in kg; items sold by
// count use the product's own unit (piece, box, pack, rack, dozen, …). "each"/"piece" read as "pc".
const unitOf = (l: { is_unit: boolean | null; unit: string | null }) => {
  if (!l.is_unit) return 'kg';
  const u = (l.unit || '').trim().toLowerCase().replace(/^per\s+/, '').replace(/^1\s+/, '');
  if (!u || ['each', 'piece', 'pieces', 'pc', 'pcs', 'unit', 'units', 'nos', 'no'].includes(u)) return 'pc';
  return u;
};
const plural = (u: string, n: number) => {
  if (n === 1 || u === 'kg' || u === 'g' || u === 'dozen' || u.endsWith('s')) return u;
  if (/(x|ch|sh)$/.test(u)) return u + 'es';
  return u + 's';
};
const qtyLabel = (n: number, l: { is_unit: boolean | null; unit: string | null }) => {
  const u = unitOf(l);
  if (u === 'kg') return `${wt(n)} kg`;
  const q = Math.round(n * 1000) / 1000;
  return `${q} ${plural(u, q)}`;
};
const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const VENDOR_KEYS = new Set(['vendor_unconfirmed', 'vendor_changed', 'vendor_disputed']);

function DayView() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const today = istToday();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') || '') ? (params.get('day') as string) : today;
  const setDay = (d: string) => setParams((p) => { p.set('day', d); return p; }, { replace: true });

  const [okFor, setOkFor] = useState<Check | null>(null);
  const [okReason, setOkReason] = useState('');
  const [confirmFor, setConfirmFor] = useState<VendorDay | null>(null);
  const [matches, setMatches] = useState<'yes' | 'no'>('yes');
  const [vendorAmount, setVendorAmount] = useState('');
  const [vendorNote, setVendorNote] = useState('');
  const [openVendor, setOpenVendor] = useState<string | null>(null);
  const [showOk, setShowOk] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  const invalidate = () => qc.invalidateQueries({ queryKey: ['day-close'] });

  const { data: checks, isLoading: checksLoading, error: checksError } = useQuery({
    queryKey: ['day-close', 'checks', day],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('day_checks' as any, { p_day: day });
      if (error) throw error;
      return (data as any[]) as Check[];
    },
  });

  const { data: closed } = useQuery({
    queryKey: ['day-close', 'closed', day],
    queryFn: async () => {
      const { data, error } = await supabase.from('day_closes' as any).select('day, closed_at, note').eq('day', day).maybeSingle();
      if (error) throw error;
      return data as { day: string; closed_at: string; note: string | null } | null;
    },
  });

  const { data: vendorDays } = useQuery({
    queryKey: ['day-close', 'vendors', day],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('purchase_orders')
        .select('po_number, total_amount, status, vendor_id, vendors(name, phone)')
        .gte('order_date', istDayStart(day))
        .lte('order_date', istDayEnd(day))
        .neq('status', 'cancelled');
      if (error) throw error;
      const by = new Map<string, VendorDay>();
      for (const p of (data as any[]) || []) {
        const v = by.get(p.vendor_id) || { vendor_id: p.vendor_id, name: p.vendors?.name || 'Vendor', phone: p.vendors?.phone || null, pos: [], total: 0 };
        v.pos.push(p.po_number);
        v.total += Number(p.total_amount) || 0;
        by.set(p.vendor_id, v);
      }
      return [...by.values()].filter((v) => Math.abs(v.total) >= 0.01).sort((a, b) => b.total - a.total);
    },
  });

  const { data: confirmations } = useQuery({
    queryKey: ['day-close', 'confirmations', day],
    queryFn: async () => {
      const { data, error } = await supabase.from('vendor_day_confirmations' as any).select('*').eq('day', day);
      if (error) throw error;
      return (data as any[]) as Confirmation[];
    },
  });

  const { data: vendorLines, isFetching: linesLoading } = useQuery({
    queryKey: ['day-close', 'lines', day, openVendor],
    enabled: !!openVendor,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('vendor_day_lines' as any, { p_vendor: openVendor, p_day: day });
      if (error) throw error;
      return (data as any[]) as VendorLine[];
    },
  });

  const open = useMemo(() => (checks || []).filter((c) => !c.ok_reason), [checks]);
  const okd = useMemo(() => (checks || []).filter((c) => c.ok_reason), [checks]);
  const openOther = open.filter((c) => !VENDOR_KEYS.has(c.check_key));
  const vendorIssue = (vid: string) => open.find((c) => VENDOR_KEYS.has(c.check_key) && c.vendor_id === vid);
  const isFuture = day > today;

  // ---------- actions ----------
  const okMutation = useMutation({
    mutationFn: async ({ c, reason }: { c: Check; reason: string | null }) => {
      if (reason == null) {
        const { error } = await supabase.from('day_check_oks' as any).delete()
          .eq('day', day).eq('check_key', c.check_key).eq('ref', c.ref);
        if (error) throw error;
      } else {
        const { error } = await supabase.from('day_check_oks' as any)
          .upsert({ day, check_key: c.check_key, ref: c.ref, reason }, { onConflict: 'day,check_key,ref' });
        if (error) throw error;
      }
    },
    onSuccess: () => { setOkFor(null); invalidate(); },
    onError: (e: any) => toast.error(e.message || 'Could not save'),
  });

  const confirmMutation = useMutation({
    mutationFn: async () => {
      if (!confirmFor) return;
      const amt = matches === 'no' ? Number(vendorAmount) : null;
      if (matches === 'no' && !(amt != null && isFinite(amt))) throw new Error("Enter the vendor's figure");
      const { error } = await supabase.rpc('confirm_vendor_day' as any, {
        p_vendor: confirmFor.vendor_id, p_day: day, p_vendor_amount: amt, p_note: vendorNote || null,
      });
      if (error) throw error;
    },
    onSuccess: () => { setConfirmFor(null); invalidate(); },
    onError: (e: any) => toast.error(e.message || 'Could not save'),
  });

  const closeMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('close_day' as any, { p_day: day, p_note: null });
      if (error) throw error;
    },
    onSuccess: () => { toast.success(`${dayLabel(day)} closed`); invalidate(); },
    onError: (e: any) => toast.error(e.message || 'Could not close the day'),
  });

  const reopenMutation = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc('reopen_day' as any, { p_day: day, p_reason: reopenReason });
      if (error) throw error;
    },
    onSuccess: () => { setReopenOpen(false); setReopenReason(''); invalidate(); },
    onError: (e: any) => toast.error(e.message || 'Could not reopen'),
  });

  const sendToVendor = async (v: VendorDay) => {
    const { data, error } = await supabase.rpc('vendor_day_lines' as any, { p_vendor: v.vendor_id, p_day: day });
    if (error) { toast.error(error.message); return; }
    const lines = (data as any[] as VendorLine[]) || [];
    const parts: string[] = [`Fresh Cuts Daily: purchases on ${dayLabel(day)}`, ''];
    let po = '';
    for (const l of lines) {
      if (l.po_number !== po) { po = l.po_number; parts.push(`*${po}*`); }
      const w = Number(l.weight);
      const r = Number(l.unit_cost);
      parts.push(r > 0 && w > 0
        ? `• ${l.product_name}: ${qtyLabel(w, l)} × ${rate(r)}/${unitOf(l)} = ${rs(l.total)}`
        : `• ${l.product_name}: ${rs(l.total)}`);
    }
    parts.push('', `*Total ${rs(v.total)}*`, '', 'Please check and reply OK, or tell us what is different.');
    window.open(buildWhatsAppUrl(parts.join('\n'), v.phone), '_blank', 'noopener');
  };

  const openConfirm = (v: VendorDay) => {
    const c = confirmations?.find((x) => x.vendor_id === v.vendor_id);
    setMatches(c?.vendor_amount != null ? 'no' : 'yes');
    setVendorAmount(c?.vendor_amount != null ? String(c.vendor_amount) : '');
    setVendorNote(c?.note || '');
    setConfirmFor(v);
  };

  // ---------- rendering ----------
  const link = (c: Check) =>
    c.order_id ? <Link className="text-primary underline-offset-2 hover:underline" to={`/admin/orders?orderId=${c.order_id}`}>Open order</Link>
      : c.po_number ? <Link className="text-primary underline-offset-2 hover:underline" to={`/admin/vendors?tab=purchase-orders&po=${encodeURIComponent(c.po_number)}`}>Open {c.po_number}</Link>
        : null;

  const CheckRow = ({ c }: { c: Check }) => (
    <li className="flex items-start gap-3 py-3">
      {c.ok_reason ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
        : c.severity === 'error' ? <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
      <div className="min-w-0 flex-1">
        <div className="font-medium">{c.title}</div>
        <div className="text-sm text-muted-foreground">{c.detail}</div>
        {c.ok_reason && <div className="mt-1 text-sm text-emerald-700">OK: {c.ok_reason}</div>}
        <div className="mt-1 flex flex-wrap gap-x-4 text-sm">{link(c)}</div>
      </div>
      {c.ok_reason ? (
        <Button size="sm" variant="ghost" onClick={() => okMutation.mutate({ c, reason: null })}>Undo OK</Button>
      ) : (
        <Button size="sm" variant="outline" onClick={() => { setOkReason(''); setOkFor(c); }}>Mark OK</Button>
      )}
    </li>
  );

  const errors = openOther.filter((c) => c.severity === 'error');
  const warnings = openOther.filter((c) => c.severity === 'warning');
  const openCount = open.length;

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" onClick={() => setParams((p) => { p.delete('day'); p.set('month', day.slice(0, 7)); return p; })}>
            <ChevronLeft className="mr-1 h-4 w-4" />All days
          </Button>
          <h1 className="font-heading text-2xl font-bold">Close the day</h1>
        </div>

        {/* Day picker and status */}
        <div className="flex flex-wrap items-center gap-3 rounded-md border bg-card p-4">
          <Button size="icon" variant="outline" aria-label="Previous day" onClick={() => setDay(addDays(day, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <Input type="date" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} className="w-44" />
          <Button size="icon" variant="outline" aria-label="Next day" disabled={day >= today} onClick={() => setDay(addDays(day, 1))}><ChevronRight className="h-4 w-4" /></Button>
          <span className="font-medium">{dayLabel(day)}</span>
          {closed ? <Badge className="bg-emerald-600 hover:bg-emerald-600"><Lock className="mr-1 h-3 w-3" />Closed</Badge>
            : <Badge variant="outline">Open</Badge>}
          <div className="ml-auto flex items-center gap-3">
            {!checksLoading && (
              <span className="text-sm text-muted-foreground">
                {openCount === 0 ? 'Nothing left to check' : `${openCount} item${openCount === 1 ? '' : 's'} to fix or OK`}
              </span>
            )}
            {closed ? (
              <Button variant="outline" onClick={() => setReopenOpen(true)}><Unlock className="mr-2 h-4 w-4" />Reopen</Button>
            ) : (
              <Button onClick={() => closeMutation.mutate()} disabled={isFuture || checksLoading || openCount > 0 || closeMutation.isPending}>
                {closeMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Lock className="mr-2 h-4 w-4" />}
                Close the day
              </Button>
            )}
          </div>
        </div>

        {checksError && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">Couldn't load the checks: {(checksError as any).message}</div>}

        {/* Vendors */}
        <section className="rounded-md border bg-card">
          <div className="border-b px-4 py-3">
            <h2 className="font-semibold">Vendors</h2>
            <p className="text-sm text-muted-foreground">Send each vendor their list. When they agree, mark it confirmed; if their total is different, enter it and correct the wrong lines.</p>
          </div>
          {!vendorDays?.length ? (
            <p className="px-4 py-6 text-sm text-muted-foreground">No purchases on this day.</p>
          ) : (
            <ul className="divide-y">
              {vendorDays.map((v) => {
                const conf = confirmations?.find((c) => c.vendor_id === v.vendor_id);
                const issue = vendorIssue(v.vendor_id);
                const expanded = openVendor === v.vendor_id;
                return (
                  <li key={v.vendor_id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <div className="min-w-[180px] flex-1">
                        <div className="font-medium">{v.name}</div>
                        <div className="text-sm text-muted-foreground">{v.pos.join(', ')}</div>
                      </div>
                      <div className="text-right font-medium tabular-nums">{rs(v.total)}</div>
                      <div className="w-56 text-sm">
                        {!issue && conf ? (
                          <span className="flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-4 w-4" />Confirmed</span>
                        ) : issue ? (
                          <span className={issue.check_key === 'vendor_unconfirmed' ? 'text-muted-foreground' : 'text-red-700'}>
                            {issue.check_key === 'vendor_unconfirmed' ? 'Not confirmed yet'
                              : issue.check_key === 'vendor_disputed' ? `Vendor says ${rs(conf?.vendor_amount)}, ${rs(Math.abs(Number(issue.amount)))} ${Number(issue.amount) > 0 ? 'more' : 'less'}`
                                : `Changed since confirmed (${rs(conf?.app_amount)})`}
                          </span>
                        ) : (
                          <span className="text-emerald-700">OK: {okd.find((c) => VENDOR_KEYS.has(c.check_key) && c.vendor_id === v.vendor_id)?.ok_reason}</span>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setOpenVendor(expanded ? null : v.vendor_id)}>
                          {expanded ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}Lines
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => sendToVendor(v)}><MessageCircle className="mr-1 h-4 w-4" />Send</Button>
                        <Button size="sm" onClick={() => openConfirm(v)}>{conf ? 'Update' : 'Confirm'}</Button>
                      </div>
                    </div>
                    {expanded && (
                      <div className="mt-3 overflow-x-auto">
                        {linesLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : (
                          <>
                          <Table className="text-sm">
                            <TableHeader>
                              <TableRow>
                                <TableHead rowSpan={2}>PO</TableHead>
                                <TableHead rowSpan={2}>Invoice</TableHead>
                                <TableHead rowSpan={2}>Customer</TableHead>
                                <TableHead rowSpan={2}>Item</TableHead>
                                <TableHead colSpan={3} className="border-l text-center">Bought</TableHead>
                                <TableHead colSpan={3} className="border-l text-center">Sold</TableHead>
                                <TableHead rowSpan={2} className="border-l text-right">Margin</TableHead>
                              </TableRow>
                              <TableRow>
                                <TableHead className="border-l text-right">Qty</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead>
                                <TableHead className="border-l text-right">Qty</TableHead><TableHead className="text-right">Rate</TableHead><TableHead className="text-right">Amount</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {(vendorLines || []).map((l, i) => {
                                const sold = l.sale_total != null;
                                const margin = sold ? Number(l.sale_total) - Number(l.total) : null;
                                const wDiff = sold && Number(l.weight) > 0 && Number(l.sold_weight) > 0
                                  && Math.abs(Number(l.weight) - Number(l.sold_weight)) >= 0.001;
                                return (
                                  <TableRow key={i}>
                                    <TableCell>
                                      <Link className="text-primary hover:underline" to={`/admin/vendors?tab=purchase-orders&po=${encodeURIComponent(l.po_number)}`}>{l.po_number}</Link>
                                    </TableCell>
                                    <TableCell>
                                      {l.order_id ? (
                                        <Link className="text-primary hover:underline" to={`/admin/orders?orderId=${l.order_id}`}>{l.invoice_number || 'Order'}</Link>
                                      ) : <span className="text-muted-foreground">Not linked</span>}
                                    </TableCell>
                                    <TableCell className="text-muted-foreground">{l.customer || '—'}</TableCell>
                                    <TableCell>{l.product_name}</TableCell>
                                    <TableCell className={`border-l text-right tabular-nums ${wDiff ? 'font-semibold text-amber-700' : ''}`}>{Number(l.weight) > 0 ? qtyLabel(Number(l.weight), l) : ''}</TableCell>
                                    <TableCell className="text-right tabular-nums">{Number(l.unit_cost) > 0 ? `${rate(Number(l.unit_cost))}/${unitOf(l)}` : ''}</TableCell>
                                    <TableCell className="text-right tabular-nums">{rs(l.total)}</TableCell>
                                    <TableCell className={`border-l text-right tabular-nums ${wDiff ? 'font-semibold text-amber-700' : ''}`}>{sold && Number(l.sold_weight) > 0 ? qtyLabel(Number(l.sold_weight), l) : ''}</TableCell>
                                    <TableCell className="text-right tabular-nums">{sold && Number(l.sale_rate) > 0 ? `${rate(Number(l.sale_rate))}/${unitOf(l)}` : ''}</TableCell>
                                    <TableCell className="text-right tabular-nums">{sold ? rs(l.sale_total) : ''}</TableCell>
                                    <TableCell className={`border-l text-right tabular-nums ${margin != null && margin < 0 ? 'font-semibold text-red-700' : ''}`}>{margin != null ? rs(margin) : ''}</TableCell>
                                  </TableRow>
                                );
                              })}
                              {(vendorLines || []).length > 0 && (() => {
                                const bought = (vendorLines || []).reduce((t, l) => t + (Number(l.total) || 0), 0);
                                const soldLines = (vendorLines || []).filter((l) => l.sale_total != null);
                                const soldAmt = soldLines.reduce((t, l) => t + (Number(l.sale_total) || 0), 0);
                                const soldCost = soldLines.reduce((t, l) => t + (Number(l.total) || 0), 0);
                                return (
                                  <TableRow className="font-semibold">
                                    <TableCell colSpan={4}>Total</TableCell>
                                    <TableCell colSpan={3} className="border-l text-right tabular-nums">{rs(bought)}</TableCell>
                                    <TableCell colSpan={3} className="border-l text-right tabular-nums">{rs(soldAmt)}</TableCell>
                                    <TableCell className="border-l text-right tabular-nums">{rs(soldAmt - soldCost)}</TableCell>
                                  </TableRow>
                                );
                              })()}
                            </TableBody>
                          </Table>
                          <p className="mt-1 text-xs text-muted-foreground">Quantities in amber differ between what was bought and what was sold. Margin is on linked lines only.</p>
                          </>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Checks */}
        <section className="rounded-md border bg-card">
          <div className="border-b px-4 py-3">
            <h2 className="font-semibold">Orders and purchases</h2>
            <p className="text-sm text-muted-foreground">Fix each item in the order or PO (it disappears once fixed), or mark it OK with the reason.</p>
          </div>
          <div className="px-4">
            {checksLoading ? (
              <div className="py-6"><Loader2 className="h-5 w-5 animate-spin" /></div>
            ) : openOther.length === 0 ? (
              <p className="py-6 text-sm text-muted-foreground">Nothing unusual found.</p>
            ) : (
              <>
                {errors.length > 0 && (
                  <>
                    <h3 className="pt-3 text-sm font-semibold text-red-700">Must fix ({errors.length})</h3>
                    <ul className="divide-y">{errors.map((c) => <CheckRow key={c.check_key + c.ref} c={c} />)}</ul>
                  </>
                )}
                {warnings.length > 0 && (
                  <>
                    <h3 className="pt-3 text-sm font-semibold text-amber-700">Please check ({warnings.length})</h3>
                    <ul className="divide-y">{warnings.map((c) => <CheckRow key={c.check_key + c.ref} c={c} />)}</ul>
                  </>
                )}
              </>
            )}
            {okd.length > 0 && (
              <div className="border-t py-2">
                <Button size="sm" variant="ghost" onClick={() => setShowOk(!showOk)}>
                  {showOk ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}
                  Marked OK ({okd.length})
                </Button>
                {showOk && <ul className="divide-y">{okd.map((c) => <CheckRow key={c.check_key + c.ref} c={c} />)}</ul>}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Mark OK */}
      <Dialog open={!!okFor} onOpenChange={(o) => !o && setOkFor(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Mark OK</DialogTitle>
            <DialogDescription>{okFor?.title}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="ok-reason">Why is it OK?</Label>
            <Textarea id="ok-reason" rows={3} maxLength={500} value={okReason} onChange={(e) => setOkReason(e.target.value)}
              placeholder="e.g. Complimentary, from our stock, vendor raised the price today" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOkFor(null)}>Cancel</Button>
            <Button disabled={okReason.trim().length < 3 || okMutation.isPending}
              onClick={() => okFor && okMutation.mutate({ c: okFor, reason: okReason.trim() })}>Mark OK</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm with vendor */}
      <Dialog open={!!confirmFor} onOpenChange={(o) => !o && setConfirmFor(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{confirmFor?.name}: {dayLabel(day)}</DialogTitle>
            <DialogDescription>App total {rs(confirmFor?.total)}</DialogDescription>
          </DialogHeader>
          <RadioGroup value={matches} onValueChange={(v) => setMatches(v as 'yes' | 'no')} className="space-y-2">
            <div className="flex items-center gap-2">
              <RadioGroupItem id="m-yes" value="yes" /><Label htmlFor="m-yes" className="font-normal">The vendor agrees with this list</Label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem id="m-no" value="no" /><Label htmlFor="m-no" className="font-normal">The vendor's total is different</Label>
            </div>
          </RadioGroup>
          {matches === 'no' && (
            <div className="space-y-1.5">
              <Label htmlFor="v-amt">Vendor's total (₹)</Label>
              <Input id="v-amt" type="number" inputMode="decimal" value={vendorAmount} onChange={(e) => setVendorAmount(e.target.value)} />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="v-note">Note (optional)</Label>
            <Input id="v-note" maxLength={500} value={vendorNote} onChange={(e) => setVendorNote(e.target.value)} placeholder="e.g. Confirmed on WhatsApp" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmFor(null)}>Cancel</Button>
            <Button onClick={() => confirmMutation.mutate()} disabled={confirmMutation.isPending}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reopen */}
      <Dialog open={reopenOpen} onOpenChange={setReopenOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reopen {dayLabel(day)}?</DialogTitle>
            <DialogDescription>Say why. The reason is kept in the day's history.</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} maxLength={500} value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} placeholder="e.g. Customer returned 500 g of prawns" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setReopenOpen(false)}>Cancel</Button>
            <Button disabled={reopenReason.trim().length < 3 || reopenMutation.isPending} onClick={() => reopenMutation.mutate()}>Reopen</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}

// ---------- month list ----------
interface MonthRow {
  day: string;
  orders: number;
  sales: number;
  purchases: number;
  vendors: number;
  vendors_confirmed: number;
  open_items: number;
  ok_items: number;
  checks_apply: boolean;
  closed: boolean;
  closed_at: string | null;
}

function MonthView() {
  const [params, setParams] = useSearchParams();
  const today = istToday();
  const month = /^\d{4}-\d{2}$/.test(params.get('month') || '') ? (params.get('month') as string) : today.slice(0, 7);
  const shiftMonth = (n: number) => {
    const d = new Date(`${month}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    const m = d.toISOString().slice(0, 7);
    setParams((p) => { p.set('month', m); return p; }, { replace: true });
  };
  const openDay = (d: string) => setParams((p) => { p.set('day', d); return p; });

  const { data: rows, isLoading, error } = useQuery({
    queryKey: ['day-close', 'month', month],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('day_close_month' as any, { p_month: `${month}-01` });
      if (error) throw error;
      return ((data as any[]) || []).map((r) => ({
        ...r,
        orders: Number(r.orders) || 0, sales: Number(r.sales) || 0, purchases: Number(r.purchases) || 0,
        vendors: Number(r.vendors) || 0, vendors_confirmed: Number(r.vendors_confirmed) || 0,
        open_items: Number(r.open_items) || 0, ok_items: Number(r.ok_items) || 0,
      })) as MonthRow[];
    },
  });

  const monthLabel = new Date(`${month}-01T00:00:00+05:30`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const totals = (rows || []).reduce((t, r) => ({ sales: t.sales + r.sales, purchases: t.purchases + r.purchases }), { sales: 0, purchases: 0 });
  const waiting = (rows || []).filter((r) => r.checks_apply && !r.closed && r.day < today && (r.orders > 0 || r.vendors > 0)).length;

  const status = (r: MonthRow) => {
    const active = r.orders > 0 || r.vendors > 0;
    if (r.closed && r.open_items > 0) return <Badge variant="outline" className="border-red-300 text-red-700">Changed after closing</Badge>;
    if (r.closed) return <Badge className="bg-emerald-600 hover:bg-emerald-600"><Lock className="mr-1 h-3 w-3" />Closed</Badge>;
    if (!active) return <span className="text-muted-foreground">No activity</span>;
    if (!r.checks_apply) return <span className="text-muted-foreground">Before daily checks</span>;
    if (r.day === today) return <Badge variant="outline">Today</Badge>;
    if (r.open_items === 0) return <Badge variant="outline" className="border-emerald-300 text-emerald-700">Ready to close</Badge>;
    return <Badge variant="outline" className="border-amber-300 text-amber-700">Open</Badge>;
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div>
          <h1 className="font-heading text-2xl font-bold">Close the day</h1>
          <p className="text-sm text-muted-foreground">Click a day to check it, confirm vendors and close it.</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button size="icon" variant="outline" aria-label="Previous month" onClick={() => shiftMonth(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="min-w-[140px] text-center font-semibold">{monthLabel}</span>
          <Button size="icon" variant="outline" aria-label="Next month" disabled={month >= today.slice(0, 7)} onClick={() => shiftMonth(1)}><ChevronRight className="h-4 w-4" /></Button>
          <Button variant="outline" onClick={() => openDay(today)}>Open today</Button>
          {waiting > 0 && <span className="text-sm text-amber-700">{waiting} day{waiting === 1 ? '' : 's'} waiting to be closed</span>}
        </div>

        {error && <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">Couldn't load the month: {(error as any).message}</div>}

        <div className="overflow-x-auto rounded-md border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Day</TableHead>
                <TableHead className="text-right">Orders</TableHead>
                <TableHead className="text-right">Sales</TableHead>
                <TableHead className="text-right">Purchases</TableHead>
                <TableHead className="text-right">Vendors confirmed</TableHead>
                <TableHead className="text-right">To fix or OK</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={7}><Loader2 className="h-5 w-5 animate-spin" /></TableCell></TableRow>
              ) : (rows || []).map((r) => {
                const active = r.orders > 0 || r.vendors > 0;
                return (
                  <TableRow
                    key={r.day}
                    tabIndex={0}
                    role="link"
                    onClick={() => openDay(r.day)}
                    onKeyDown={(e) => { if (e.key === 'Enter') openDay(r.day); }}
                    className={`cursor-pointer ${r.day === today ? 'bg-primary/5' : ''} ${active ? '' : 'text-muted-foreground'}`}
                  >
                    <TableCell className="font-medium">{dayLabel(r.day)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.orders || ''}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.sales ? rs(r.sales) : ''}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.purchases ? rs(r.purchases) : ''}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {r.vendors > 0 && r.checks_apply ? (
                        <span className={r.vendors_confirmed >= r.vendors ? 'text-emerald-700' : ''}>{r.vendors_confirmed} of {r.vendors}</span>
                      ) : ''}
                    </TableCell>
                    <TableCell className={`text-right tabular-nums ${r.open_items > 0 ? 'font-semibold text-amber-700' : ''}`}>
                      {r.checks_apply && active ? r.open_items : ''}
                    </TableCell>
                    <TableCell>{status(r)}</TableCell>
                  </TableRow>
                );
              })}
              {!isLoading && (rows || []).length > 0 && (
                <TableRow className="font-semibold">
                  <TableCell>Month</TableCell>
                  <TableCell className="text-right tabular-nums">{(rows || []).reduce((t, r) => t + r.orders, 0)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rs(totals.sales)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rs(totals.purchases)}</TableCell>
                  <TableCell colSpan={3} />
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </AdminLayout>
  );
}

export default function DayCloseAdmin() {
  const [params] = useSearchParams();
  return params.get('day') ? <DayView /> : <MonthView />;
}

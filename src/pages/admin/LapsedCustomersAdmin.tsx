import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Phone, NotebookPen, Download, Search } from 'lucide-react';
import { toast } from 'sonner';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatCurrency } from '@/lib/currency';
import { buildWhatsAppUrl } from '@/lib/native-share';

// Customers who haven't ordered for a chosen number of days, so they can be contacted.
// WhatsApp uses a click-to-chat link: it opens WhatsApp with the message filled in, and you press
// send. It's free; nothing is sent automatically.

interface Lapsed {
  party_key: string;
  customer_name: string | null;
  phone: string | null;
  building_name: string | null;
  flat_number: string | null;
  first_order: string;
  last_order: string;
  days_since: number;
  orders: number;
  total_spent: number;
  avg_order: number;
  usual_gap_days: number | null;
  last_items: string | null;
  last_contacted: string | null;
  last_reason: string | null;
  last_note: string | null;
}

const REASONS = [
  'Travelling / away',
  'Price',
  'Quality or freshness',
  'Delivery issue',
  'Buying elsewhere',
  'Eating less meat',
  'Will order soon',
  'No reply',
  'Other',
];

const DEFAULT_MESSAGE =
  'Hi {name}, this is Fresh Cuts Daily. We haven\'t had an order from you in {days} days and wanted to check that all is well. ' +
  'Is there anything we could do better? We\'d be glad to hear from you.';
const MESSAGE_KEY = 'fc-lapsed-message-v1';
const DAY_CHOICES = [7, 15, 20, 30, 60];

const fmtDate = (d: string | null) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : '';
const who = (c: Lapsed) =>
  c.customer_name || [c.flat_number && `Flat ${c.flat_number}`, c.building_name].filter(Boolean).join(', ') || c.phone || 'Customer';
const firstName = (c: Lapsed) => (c.customer_name || '').trim().split(/\s+/)[0] || 'there';

export default function LapsedCustomersAdmin() {
  const qc = useQueryClient();
  const [days, setDays] = useState(15);
  const [daysText, setDaysText] = useState('15');
  const [minOrders, setMinOrders] = useState('1');
  const [search, setSearch] = useState('');
  const [hideContacted, setHideContacted] = useState(true);
  const [message, setMessage] = useState(() => {
    try { return localStorage.getItem(MESSAGE_KEY) || DEFAULT_MESSAGE; } catch { return DEFAULT_MESSAGE; }
  });
  const [logFor, setLogFor] = useState<Lapsed | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [channel, setChannel] = useState('whatsapp');

  useEffect(() => {
    try { localStorage.setItem(MESSAGE_KEY, message); } catch { /* not saved */ }
  }, [message]);

  const { data = [], isLoading, error } = useQuery({
    queryKey: ['lapsed-customers', days, minOrders],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('lapsed_customers' as any, { p_days: days, p_min_orders: Number(minOrders) });
      if (error) throw error;
      return (data || []) as Lapsed[];
    },
  });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const weekAgo = Date.now() - 7 * 86400000;
    return data.filter((c) =>
      (!hideContacted || !c.last_contacted || new Date(c.last_contacted).getTime() < weekAgo)
      && (!q || [c.customer_name, c.phone, c.building_name, c.flat_number, c.last_items].some((v) => (v || '').toLowerCase().includes(q))));
  }, [data, search, hideContacted]);

  const hiddenCount = data.length - rows.length;
  const spent = rows.reduce((s, c) => s + Number(c.total_spent || 0), 0);

  const log = useMutation({
    mutationFn: async (v: { party_key: string; channel: string; reason?: string | null; note?: string | null }) => {
      const { error } = await supabase.from('customer_followups' as any).insert({
        party_key: v.party_key, channel: v.channel, reason: v.reason || null, note: v.note?.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lapsed-customers'] }),
    onError: (e: any) => toast.error(e.message || 'Could not save the follow-up'),
  });

  const textFor = (c: Lapsed) =>
    message
      .replace(/\{name\}/g, firstName(c))
      .replace(/\{days\}/g, String(c.days_since))
      .replace(/\{last_items\}/g, c.last_items || 'your usual order');

  const openWhatsApp = (c: Lapsed) => {
    window.open(buildWhatsAppUrl(textFor(c), c.phone), '_blank', 'noopener');
    log.mutate({ party_key: c.party_key, channel: 'whatsapp', reason: null, note: 'Messaged on WhatsApp' });
  };

  const applyDays = (v: string) => {
    setDaysText(v);
    const n = Math.floor(Number(v));
    if (n >= 1 && n <= 365) setDays(n);
  };

  const exportCsv = () => {
    const head = ['Customer', 'Phone', 'Apartment', 'Flat', 'Last order', 'Days since', 'Orders', 'Spent', 'Usual gap (days)', 'Last bought', 'Last contacted', 'Reason', 'Note'];
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = rows.map((c) => [c.customer_name, c.phone, c.building_name, c.flat_number, c.last_order, c.days_since, c.orders,
      c.total_spent, c.usual_gap_days, c.last_items, fmtDate(c.last_contacted), c.last_reason, c.last_note].map(esc).join(','));
    const blob = new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `customers-not-ordered-${days}-days.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const saveLog = () => {
    if (!logFor) return;
    if (!reason && !note.trim()) { toast.error('Choose a reason or add a note'); return; }
    log.mutate({ party_key: logFor.party_key, channel, reason, note }, {
      onSuccess: () => { toast.success('Follow-up saved'); setLogFor(null); },
    });
  };

  return (
    <AdminLayout>
      <div className="space-y-5">
        <div>
          <h1 className="font-heading text-2xl font-bold">Customers not ordering</h1>
          <p className="text-sm text-muted-foreground">
            Customers whose last order was a while ago. Message or call them, then note what they said.
          </p>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3 rounded-md border bg-card p-4">
          <div className="space-y-1.5">
            <Label htmlFor="lapsed-days">Not ordered for at least</Label>
            <div className="flex items-center gap-2">
              <Input id="lapsed-days" type="number" min={1} max={365} inputMode="numeric" value={daysText}
                onChange={(e) => applyDays(e.target.value)} className="w-20" />
              <span className="text-sm text-muted-foreground">days</span>
              <div className="flex gap-1">
                {DAY_CHOICES.map((d) => (
                  <Button key={d} type="button" size="sm" variant={days === d ? 'default' : 'outline'}
                    onClick={() => applyDays(String(d))}>{d}</Button>
                ))}
              </div>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Ordered at least</Label>
            <Select value={minOrders} onValueChange={setMinOrders}>
              <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>
                {['1', '2', '3', '5', '10'].map((n) => (
                  <SelectItem key={n} value={n}>{n === '1' ? 'once' : `${n} times`}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="relative min-w-[220px] flex-1 space-y-1.5">
            <Label htmlFor="lapsed-search">Search</Label>
            <Search className="pointer-events-none absolute left-2.5 top-[34px] h-4 w-4 text-muted-foreground" />
            <Input id="lapsed-search" value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, phone, apartment, flat or item" className="pl-8" />
          </div>
          <div className="flex items-center gap-2 pb-2">
            <Switch id="hide-contacted" checked={hideContacted} onCheckedChange={setHideContacted} />
            <Label htmlFor="hide-contacted" className="font-normal">Hide those contacted in the last 7 days</Label>
          </div>
        </div>

        {/* Message */}
        <div className="space-y-1.5 rounded-md border bg-card p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Label htmlFor="lapsed-message">WhatsApp message</Label>
            <span className="text-xs text-muted-foreground">
              {'{name}'} first name · {'{days}'} days since last order · {'{last_items}'} what they last bought
            </span>
          </div>
          <Textarea id="lapsed-message" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
          <div className="flex justify-between text-xs text-muted-foreground">
            <span>WhatsApp opens with this message filled in for each customer; you press send. Free, nothing goes out on its own.</span>
            {message !== DEFAULT_MESSAGE && (
              <button type="button" className="underline" onClick={() => setMessage(DEFAULT_MESSAGE)}>Reset message</button>
            )}
          </div>
        </div>

        {/* Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">
            <strong>{rows.length}</strong> customer{rows.length === 1 ? '' : 's'} haven't ordered for {days}+ days
            {rows.length > 0 && <> · they spent <strong>{formatCurrency(spent)}</strong> with us</>}
            {hiddenCount > 0 && <span className="text-muted-foreground"> · {hiddenCount} contacted recently, hidden</span>}
          </p>
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={!rows.length}>
            <Download className="mr-2 h-4 w-4" /> Download list
          </Button>
        </div>

        {error ? (
          <p className="text-sm text-destructive">Couldn't load the list: {(error as any).message}. Has lapsed_customers.sql been run?</p>
        ) : (
          <div className="overflow-x-auto rounded-md border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead>Last order</TableHead>
                  <TableHead className="text-right">Orders</TableHead>
                  <TableHead className="text-right">Spent</TableHead>
                  <TableHead>Last bought</TableHead>
                  <TableHead>Follow-up</TableHead>
                  <TableHead className="text-right">Contact</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">Loading…</TableCell></TableRow>
                )}
                {!isLoading && rows.length === 0 && (
                  <TableRow><TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    Everyone has ordered in the last {days} days.
                  </TableCell></TableRow>
                )}
                {rows.map((c) => {
                  const overdue = c.usual_gap_days && c.days_since > 2 * Number(c.usual_gap_days);
                  return (
                    <TableRow key={c.party_key}>
                      <TableCell>
                        <div className="font-medium">{who(c)}</div>
                        <div className="text-xs text-muted-foreground">
                          {c.customer_name && [c.flat_number, c.building_name].filter(Boolean).join(', ')}
                          {c.phone && <>{c.customer_name ? ' · ' : ''}{c.phone}</>}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <div>{fmtDate(c.last_order)}</div>
                        <div className="text-xs text-muted-foreground">
                          {c.days_since} days ago
                          {c.usual_gap_days != null && <> · usually every {Math.round(Number(c.usual_gap_days))} days</>}
                        </div>
                        {overdue && <Badge variant="destructive" className="mt-1">Well overdue</Badge>}
                      </TableCell>
                      <TableCell className="text-right">{c.orders}</TableCell>
                      <TableCell className="text-right whitespace-nowrap">{formatCurrency(Number(c.total_spent))}</TableCell>
                      <TableCell className="max-w-[220px] text-xs text-muted-foreground">{c.last_items}</TableCell>
                      <TableCell className="max-w-[200px] text-xs">
                        {c.last_contacted ? (
                          <>
                            <div className="text-muted-foreground">{fmtDate(c.last_contacted)}</div>
                            {c.last_reason && <div className="font-medium">{c.last_reason}</div>}
                            {c.last_note && <div className="text-muted-foreground">{c.last_note}</div>}
                          </>
                        ) : <span className="text-muted-foreground">Not contacted</span>}
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="outline" disabled={!c.phone} onClick={() => openWhatsApp(c)}
                            title={c.phone ? 'Open WhatsApp with the message' : 'No phone number'}>
                            <MessageCircle className="mr-1 h-4 w-4" /> WhatsApp
                          </Button>
                          {c.phone && (
                            <Button size="icon" variant="ghost" asChild aria-label={`Call ${who(c)}`}>
                              <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`}><Phone className="h-4 w-4" /></a>
                            </Button>
                          )}
                          <Button size="icon" variant="ghost" aria-label={`Note what ${who(c)} said`}
                            onClick={() => { setLogFor(c); setReason(''); setNote(''); setChannel('whatsapp'); }}>
                            <NotebookPen className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <Dialog open={!!logFor} onOpenChange={(o) => !o && setLogFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>What did {logFor ? who(logFor) : ''} say?</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Contacted by</Label>
              <Select value={channel} onValueChange={setChannel}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="whatsapp">WhatsApp</SelectItem>
                  <SelectItem value="call">Call</SelectItem>
                  <SelectItem value="in person">In person</SelectItem>
                  <SelectItem value="other">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Reason they stopped</Label>
              <div className="flex flex-wrap gap-1.5">
                {REASONS.map((r) => (
                  <Button key={r} type="button" size="sm" variant={reason === r ? 'default' : 'outline'}
                    onClick={() => setReason(reason === r ? '' : r)}>{r}</Button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="followup-note">Note</Label>
              <Textarea id="followup-note" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
                placeholder="e.g. Away until 20 Dec; found the mutton fatty last time" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLogFor(null)}>Cancel</Button>
            <Button onClick={saveLog} disabled={log.isPending}>Save follow-up</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}

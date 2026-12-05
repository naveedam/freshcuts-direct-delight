import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { PageFrame } from '@/components/admin/TabbedAdminPage';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Loader2, Pencil, Plus, Search } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '@/lib/currency';
import { fetchAllRows } from '@/lib/supabase-paginate';
import { istDateString } from '@/lib/live-rate';
import { VendorPaymentQRDialog, type QRVendor, type QRTable } from '@/components/admin/VendorPaymentQRDialog';
import { QRTag, QRButton, QRCountLine, hasPayDetails } from '@/components/admin/PaymentQRStatus';

// Who expenses are paid to, kept apart from the stock vendors (meat, chicken, fish):
// - suppliers and services: labels, boxes, printing, ice, electrician ...
// - delivery partners: the people and services who deliver orders.
// Each can carry a phone, UPI ID and payment QR. Spend is worked out from the Payee on expenses.

const db = supabase as any;

type Payee = {
  id: string; name: string; phone: string | null; upi_id: string | null; payment_qr_path: string | null;
  notes: string | null; is_active: boolean; payee_type?: string; default_category?: string | null;
};

const TYPES = [
  { value: 'supplier', label: 'Supplier (labels, boxes, ...)' },
  { value: 'service', label: 'Service (printing, repairs, ...)' },
  { value: 'other', label: 'Other' },
];
const CATEGORIES = ['Packaging', 'Delivery', 'Marketing', 'Utilities', 'Miscellaneous'];

const norm = (s: string | null | undefined) => (s || '').trim().toLowerCase();

export function useExpensePayeeNames() {
  return useQuery({
    queryKey: ['expense-payee-names'],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const [p, d] = await Promise.all([
        db.from('expense_payees').select('id, name, default_category, is_active').order('name'),
        db.from('delivery_partners').select('id, name, is_active').order('name'),
      ]);
      if (p.error) throw p.error;
      if (d.error) throw d.error;
      return [
        ...(p.data || []).map((x: any) => ({ ...x, table: 'expense_payees' as QRTable })),
        ...(d.data || []).map((x: any) => ({ ...x, table: 'delivery_partners' as QRTable, default_category: 'Delivery' })),
      ] as { id: string; name: string; default_category: string | null; is_active: boolean; table: QRTable }[];
    },
  });
}

function PayeeDialog({ open, onOpenChange, table, payee }: {
  open: boolean; onOpenChange: (o: boolean) => void; table: QRTable; payee: Payee | null;
}) {
  const qc = useQueryClient();
  const isPartner = table === 'delivery_partners';
  const [form, setForm] = useState<any>({});
  const value = (k: string, d: any = '') => (form[k] !== undefined ? form[k] : (payee as any)?.[k] ?? d);

  const save = useMutation({
    mutationFn: async () => {
      const name = String(value('name')).trim();
      if (!name) throw new Error('Enter a name');
      const row: any = {
        name,
        phone: String(value('phone')).trim() || null,
        notes: String(value('notes')).trim() || null,
        is_active: !!value('is_active', true),
      };
      if (!isPartner) {
        row.payee_type = value('payee_type', 'supplier');
        row.default_category = value('default_category', '') || null;
      }
      const q = payee ? db.from(table).update(row).eq('id', payee.id) : db.from(table).insert(row);
      const { error } = await q;
      if (error) {
        if (String(error.message).includes('duplicate') || error.code === '23505') throw new Error(`${name} is already on the list`);
        throw error;
      }
    },
    onSuccess: () => {
      toast.success(payee ? 'Saved' : 'Added');
      qc.invalidateQueries({ queryKey: ['expense-payees'] });
      qc.invalidateQueries({ queryKey: ['expense-payee-names'] });
      qc.invalidateQueries({ queryKey: ['delivery-partners'] });
      setForm({});
      onOpenChange(false);
    },
    onError: (e: any) => toast.error(e.message || String(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) setForm({}); onOpenChange(o); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{payee ? `Edit ${payee.name}` : isPartner ? 'Add delivery partner' : 'Add supplier or service'}</DialogTitle>
          <DialogDescription>
            {isPartner
              ? 'A person or service who delivers your orders. Their advances are kept under Delivery Partner Advances.'
              : 'Someone you pay through Expenses: labels, boxes, printing and so on. Not for meat, chicken or fish vendors.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Name *</Label>
            <Input value={value('name')} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          </div>
          {!isPartner && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={value('payee_type', 'supplier')} onValueChange={(v) => setForm({ ...form, payee_type: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Usual category</Label>
                <Select value={value('default_category', '') || 'none'} onValueChange={(v) => setForm({ ...form, default_category: v === 'none' ? '' : v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">None</SelectItem>
                    {CATEGORIES.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <div className="space-y-1.5">
            <Label>Phone</Label>
            <Input value={value('phone')} inputMode="tel" onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label>Notes</Label>
            <Textarea rows={2} value={value('notes')} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          {payee && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!value('is_active', true)} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
              Active (inactive ones are hidden from the Payee suggestions)
            </label>
          )}
          <p className="text-xs text-muted-foreground">Add the UPI ID and QR code with the QR button after saving.</p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              {payee ? 'Save' : 'Add'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PayeeTable({ title, table, rows, spend, onAdd, onEdit, onQR, search }: {
  title: string; table: QRTable; rows: Payee[]; spend: Map<string, { month: number; total: number; last: string | null }>;
  onAdd: () => void; onEdit: (p: Payee) => void; onQR: (p: QRVendor) => void; search: string;
}) {
  const [showInactive, setShowInactive] = useState(false);
  const [missingOnly, setMissingOnly] = useState(false);
  const visible = rows.filter((r) => showInactive || r.is_active);
  const list = visible
    .filter((r) => (!missingOnly || !hasPayDetails(r)) && (!search || norm(r.name).includes(norm(search))))
    .sort((a, b) => (spend.get(norm(b.name))?.total || 0) - (spend.get(norm(a.name))?.total || 0));
  const inactive = rows.filter((r) => !r.is_active).length;

  return (
    <Card>
      <CardHeader className="pb-2 flex flex-row items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">{title} <span className="text-muted-foreground font-normal text-sm">({list.length})</span></CardTitle>
        <div className="flex items-center gap-2">
          {inactive > 0 && (
            <Button variant="ghost" size="sm" className="text-xs" onClick={() => setShowInactive(!showInactive)}>
              {showInactive ? 'Hide' : 'Show'} inactive ({inactive})
            </Button>
          )}
          <Button size="sm" onClick={onAdd}><Plus className="h-4 w-4 mr-1" /> Add</Button>
        </div>
      </CardHeader>
      <CardContent>
        <div className="mb-2">
          <QRCountLine total={visible.length} withQR={visible.filter(hasPayDetails).length}
            missingOnly={missingOnly} onToggle={() => setMissingOnly(!missingOnly)} noun={table === 'delivery_partners' ? 'partners' : 'payees'} />
        </div>
        {list.length === 0 ? (
          <p className="text-sm text-muted-foreground py-6 text-center">None yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead className="text-right">This month</TableHead>
                  <TableHead className="text-right">All time</TableHead>
                  <TableHead>Last paid</TableHead>
                  <TableHead className="text-right"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((p) => {
                  const s = spend.get(norm(p.name));
                  return (
                    <TableRow key={p.id} className={p.is_active ? '' : 'opacity-50'}>
                      <TableCell>
                        <p className="font-medium text-sm inline-flex items-center gap-1.5">{p.name} <QRTag row={p} /></p>
                        <div className="flex flex-wrap gap-1 mt-0.5">
                          {p.default_category && <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{p.default_category}</Badge>}
                          {!p.is_active && <Badge variant="outline" className="text-[10px] px-1.5 py-0">Inactive</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">{p.phone || '-'}</TableCell>
                      <TableCell className="text-right tabular-nums text-sm">{s?.month ? formatCurrency(s.month) : '-'}</TableCell>
                      <TableCell className="text-right tabular-nums text-sm font-medium">{s?.total ? formatCurrency(s.total) : '-'}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{s?.last || '-'}</TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <QRButton row={p} onClick={() => onQR({ id: p.id, name: p.name, table })} />
                        <Button variant="ghost" size="icon" title="Edit" onClick={() => onEdit(p)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function ExpensePayeesAdmin({ embedded = false }: { embedded?: boolean } = {}) {
  const [search, setSearch] = useState('');
  const [edit, setEdit] = useState<{ table: QRTable; payee: Payee | null } | null>(null);
  const [qr, setQr] = useState<QRVendor | null>(null);
  const month = istDateString().slice(0, 7);

  const { data, isLoading } = useQuery({
    queryKey: ['expense-payees'],
    queryFn: async () => {
      const [p, d] = await Promise.all([
        db.from('expense_payees').select('*').order('name'),
        db.from('delivery_partners').select('*').order('name'),
      ]);
      if (p.error) throw p.error;
      if (d.error) throw d.error;
      return { payees: (p.data || []) as Payee[], partners: (d.data || []) as Payee[] };
    },
  });

  // What each payee has been paid, from the Payee on expenses.
  const { data: spend = new Map() } = useQuery({
    queryKey: ['expense-payees', 'spend', month],
    queryFn: async () => {
      const rows = await fetchAllRows<any>(() =>
        db.from('expenses').select('payee, amount, expense_date').not('payee', 'is', null).order('expense_date'));
      const m = new Map<string, { month: number; total: number; last: string | null }>();
      for (const r of rows) {
        const k = norm(r.payee);
        if (!k) continue;
        const cur = m.get(k) || { month: 0, total: 0, last: null };
        cur.total += Number(r.amount) || 0;
        if (String(r.expense_date).startsWith(month)) cur.month += Number(r.amount) || 0;
        if (!cur.last || r.expense_date > cur.last) cur.last = r.expense_date;
        m.set(k, cur);
      }
      return m;
    },
  });

  const totals = useMemo(() => {
    let monthSum = 0;
    for (const p of data?.payees || []) monthSum += spend.get(norm(p.name))?.month || 0;
    return monthSum;
  }, [data, spend]);

  return (
    <PageFrame embedded={embedded}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Payees</h2>
            <p className="text-sm text-muted-foreground">
              Suppliers, services and delivery partners you pay through Expenses, with their payment QR codes.
              Stock vendors (meat, chicken, fish) stay under Vendors.
              {totals > 0 && <> Suppliers and services this month: <span className="font-medium text-foreground">{formatCurrency(totals)}</span>.</>}
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="h-4 w-4 absolute left-2.5 top-2.5 text-muted-foreground" />
            <Input className="pl-8" placeholder="Search payees" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>

        {isLoading ? (
          <div className="py-12 flex justify-center text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : (
          <>
            <PayeeTable title="Suppliers and services" table="expense_payees" rows={data?.payees || []} spend={spend} search={search}
              onAdd={() => setEdit({ table: 'expense_payees', payee: null })}
              onEdit={(p) => setEdit({ table: 'expense_payees', payee: p })} onQR={setQr} />
            <PayeeTable title="Delivery partners" table="delivery_partners" rows={data?.partners || []} spend={spend} search={search}
              onAdd={() => setEdit({ table: 'delivery_partners', payee: null })}
              onEdit={(p) => setEdit({ table: 'delivery_partners', payee: p })} onQR={setQr} />
          </>
        )}
      </div>

      {edit && (
        <PayeeDialog key={`${edit.table}-${edit.payee?.id ?? 'new'}`} open={!!edit} table={edit.table} payee={edit.payee}
          onOpenChange={(o) => { if (!o) setEdit(null); }} />
      )}
      <VendorPaymentQRDialog vendor={qr} open={!!qr} onOpenChange={(o) => { if (!o) setQr(null); }} />
    </PageFrame>
  );
}

import { useState, useMemo } from 'react';
import { formatIST } from '@/lib/ist';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { PageFrame } from '@/components/admin/TabbedAdminPage';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { formatCurrency } from '@/lib/currency';
import { Plus, Trash2, Loader2, IndianRupee, Download, QrCode } from 'lucide-react';
import { useExpensePayeeNames } from './ExpensePayeesAdmin';
import { VendorPaymentQRDialog, type QRVendor } from '@/components/admin/VendorPaymentQRDialog';
import { writeExcelFile } from '@/lib/excel-utils';
import { istDateString } from '@/lib/live-rate';

const CATEGORIES = [
  { value: 'Delivery', label: 'Delivery', subCategories: ['Aslam', 'Rapido', 'Porter', 'Uber Courier', 'Uncle Delivery', 'Other'] },
  { value: 'Packaging', label: 'Packaging', subCategories: ['Bags', 'Boxes', 'Labels', 'Other'] },
  { value: 'Marketing', label: 'Marketing', subCategories: ['WhatsApp', 'Printing', 'Other'] },
  { value: 'Utilities', label: 'Utilities', subCategories: ['Electricity', 'Water', 'Rent', 'Phone', 'Internet', 'Other'] },
  { value: 'Salaries', label: 'Salaries & Wages', subCategories: ['Staff salary', 'Helper wages', 'Bonus / incentive', 'Other'] },
  { value: 'Professional Fees', label: 'Professional & Consulting Fees', subCategories: ['CA / Accounting', 'Consultant', 'Legal', 'Software / App', 'Other'] },
  { value: 'Miscellaneous', label: 'Miscellaneous', subCategories: ['Other'] },
  // Money the owner or a partner takes out for themselves: recorded so the cash is accounted for,
  // but never counted as a business cost (it is not an expense, so it stays out of profit).
  { value: 'Drawings', label: 'Owner / Partner Drawings', subCategories: ['Owner', 'Partner', 'Other'] },
];
const DRAWINGS = 'Drawings';

// How an expense counts towards profit. Spread types are shared out over a period, so a bulk
// purchase or a monthly bill doesn't make the day it's paid look like a loss.
const EXPENSE_TYPES = [
  { value: 'daily', label: 'Daily running cost', hint: 'Counted on the day (delivery, ice, fuel)' },
  { value: 'packaging', label: 'Packaging stock', hint: 'Boxes, covers, labels: shared out over the month of the expense date' },
  { value: 'overhead', label: 'Fixed overhead', hint: 'Electricity, water, rent, internet: shared out over the month of the expense date' },
  { value: 'capital', label: 'Capital purchase', hint: 'Freezer, scale: left out of daily profit' },
];
const TYPE_LABEL: Record<string, string> = Object.fromEntries(EXPENSE_TYPES.map((t) => [t.value, t.label]));

function monthBounds(date: string): { from: string; to: string } {
  const [y, m] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${date.slice(0, 7)}-01`, to: `${date.slice(0, 7)}-${String(last).padStart(2, '0')}` };
}

const PAID_BY = [
  { value: 'bank', label: 'FreshCuts Bank Account' },
  { value: 'out_of_pocket', label: 'Out of Pocket (Reimbursable)' },
];

export default function ExpensesAdmin({ embedded = false }: { embedded?: boolean } = {}) {
  const queryClient = useQueryClient();
  const today = istDateString();

  const [date, setDate] = useState(today);
  const [category, setCategory] = useState('');
  const [subCategory, setSubCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [paidBy, setPaidBy] = useState('bank');
  const [payee, setPayee] = useState('');
  const [notes, setNotes] = useState('');
  const [expenseType, setExpenseType] = useState('daily');
  const [filterMonth, setFilterMonth] = useState(today.slice(0, 7));
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterPayee, setFilterPayee] = useState('all');
  const [qrPayee, setQrPayee] = useState<QRVendor | null>(null);
  // Suppliers, services and delivery partners (Expenses > Payees), suggested in the Payee box.
  const { data: payeeList = [] } = useExpensePayeeNames();
  const knownPayee = payeeList.find((p) => p.name.trim().toLowerCase() === payee.trim().toLowerCase());

  // The last 12 months, newest first.
  const recentMonths = useMemo(() => Array.from({ length: 12 }, (_, i) => {
    const [y, m] = today.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return { value: d.toISOString().slice(0, 7), label: d.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  }), [today]);

  // Delivery's sub categories are the people and services who deliver: delivery partners and the
  // delivery services under Expenses > Payees, so anyone added there shows up here too.
  const subCategories = useMemo(() => {
    if (category !== 'Delivery') return CATEGORIES.find(c => c.value === category)?.subCategories || [];
    const names = payeeList
      .filter((p) => p.is_active && (p.table === 'delivery_partners' || p.default_category === 'Delivery'))
      .sort((a, b) => (a.table === b.table ? a.name.localeCompare(b.name) : a.table === 'delivery_partners' ? -1 : 1))
      .map((p) => p.name);
    const seen = new Set<string>();
    const list = names.filter((n) => { const k = n.trim().toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    return [...list, 'Other'];
  }, [category, payeeList]);

  const { data: expenses, isLoading } = useQuery({
    queryKey: ['expenses', filterMonth],
    queryFn: async () => {
      const [year, month] = filterMonth.split('-').map(Number);
      const lastDay = new Date(year, month, 0).getDate();
      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .gte('expense_date', filterMonth + '-01')
        .lte('expense_date', filterMonth + '-' + String(lastDay).padStart(2, '0'))
        .order('expense_date', { ascending: false });
      if (error) throw error;
      return data || [];
    }
  });

  const addMutation = useMutation({
    mutationFn: async () => {
      if (!category || !amount || parseFloat(amount) <= 0) throw new Error('Category and amount are required');
      // Packaging stock and fixed overheads are shared out over the month of the expense date, so
      // one bill doesn't make a single day look like a loss. Daily costs count on their own day.
      const spread = category !== DRAWINGS && (expenseType === 'packaging' || expenseType === 'overhead');
      const month = monthBounds(date || today);
      const { error } = await supabase.from('expenses').insert({
        expense_type: category === DRAWINGS ? 'capital' : expenseType, // drawings never count in profit
        spread_from: spread ? month.from : null,
        spread_to: spread ? month.to : null,
        expense_date: date,
        category,
        sub_category: subCategory || null,
        amount: parseFloat(amount),
        paid_by: paidBy,
        payee: payee || null,
        notes: notes || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      toast.success('Expense recorded');
      setAmount('');
      setPayee('');
      setNotes('');
      setSubCategory('');
      queryClient.invalidateQueries({ queryKey: ['expense-counted'] });
      queryClient.invalidateQueries({ queryKey: ['admin'] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('expenses').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      toast.success('Expense deleted');
    },
  });

  // What the month's expenses count for in profit (spread costs shared out by day; capital excluded).
  const { data: countedThisMonth } = useQuery({
    queryKey: ['expense-counted', filterMonth],
    queryFn: async () => {
      const { from, to } = monthBounds(`${filterMonth}-01`);
      const { data, error } = await (supabase as any).rpc('expense_cost_between', { p_from: from, p_to: to });
      if (error) throw error;
      return Number(data) || 0;
    },
  });

  const filtered = useMemo(() => {
    if (!expenses) return [];
    return expenses.filter((e: any) =>
      (filterCategory === 'all' || e.category === filterCategory) &&
      (filterPayee === 'all' || (e.payee || '').trim().toLowerCase() === filterPayee));
  }, [expenses, filterCategory, filterPayee]);
  // Payees in this month's expenses, for the filter
  const monthPayees = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of expenses || []) {
      const k = (e.payee || '').trim().toLowerCase();
      if (k && !m.has(k)) m.set(k, e.payee.trim());
    }
    return Array.from(m.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [expenses]);
  const filteredTotal = useMemo(() => filtered.reduce((sum: number, e: any) => sum + Number(e.amount), 0), [filtered]);

  const stats = useMemo(() => {
    if (!expenses) return null;
    const isDrawing = (e: any) => e.category === DRAWINGS;
    const drawings = expenses.filter(isDrawing).reduce((s: number, e: any) => s + Number(e.amount), 0);
    const total = expenses.filter((e: any) => !isDrawing(e)).reduce((s: number, e: any) => s + Number(e.amount), 0);
    const bank = expenses.filter((e: any) => e.paid_by === 'bank').reduce((s: number, e: any) => s + Number(e.amount), 0);
    const oop = expenses.filter((e: any) => e.paid_by === 'out_of_pocket').reduce((s: number, e: any) => s + Number(e.amount), 0);
    const byCat: Record<string, number> = {};
    expenses.filter((e: any) => !isDrawing(e)).forEach((e: any) => { byCat[e.category] = (byCat[e.category] || 0) + Number(e.amount); });
    return { total, bank, oop, byCat, drawings };
  }, [expenses]);

  const handleExport = () => {
    if (!filtered.length) { toast.error('No expenses to export'); return; }
    writeExcelFile('Expenses_' + filterMonth + '.xlsx', [{
      name: 'Expenses',
      data: filtered.map((e: any) => ({
        Date: formatIST(e.expense_date, 'dd MMM yyyy'),
        Category: e.category,
        'Sub Category': e.sub_category || '',
        Amount: Number(e.amount),
        Type: e.category === DRAWINGS ? 'Drawing (not an expense)' : (TYPE_LABEL[e.expense_type] || 'Daily running cost'),
        'Spread over': e.spread_from ? `${e.spread_from} to ${e.spread_to}` : '',
        'Paid By': e.paid_by === 'bank' ? 'FreshCuts Bank' : 'Out of Pocket',
        Payee: e.payee || '',
        Notes: e.notes || '',
      }))
    }]);
  };

  return (
    <PageFrame embedded={embedded}>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-heading text-3xl font-bold">Expenses</h1>
            <p className="text-muted-foreground">Track operating expenses for FreshCuts Daily</p>
          </div>
          <Button variant="outline" onClick={handleExport} disabled={!filtered.length}>
            <Download className="h-4 w-4 mr-2" /> Export Excel
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Plus className="h-4 w-4" /> Record Expense
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <p className="text-xs text-muted-foreground mb-1">Date</p>
                <Input type="date" value={date} onChange={e => setDate(e.target.value)} />
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Category *</p>
                <Select value={category} onValueChange={v => {
                  setCategory(v); setSubCategory('');
                  // Sensible default type for the category; can still be changed.
                  const t = v === DRAWINGS ? 'capital' : v === 'Packaging' ? 'packaging' : ['Utilities', 'Salaries', 'Professional Fees'].includes(v) ? 'overhead' : 'daily';
                  setExpenseType(t);
                }}>
                  <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Sub Category</p>
                <Select
                  value={subCategory}
                  onValueChange={(v) => {
                    // For Delivery the sub category is who was paid: fill in the Payee too.
                    if (category === 'Delivery' && v !== 'Other' && (!payee.trim() || payee === subCategory)) setPayee(v);
                    setSubCategory(v);
                  }}
                  disabled={!category}
                >
                  <SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
                  <SelectContent>
                    {subCategories.map((s: string) => <SelectItem key={s} value={s}>{s}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Amount (Rs) *</p>
                <Input type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" min="0" step="0.01" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Type</p>
                {category === DRAWINGS ? (
                  <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">Drawing: not counted in profit</p>
                ) : (
                <Select value={expenseType} onValueChange={setExpenseType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {EXPENSE_TYPES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                )}
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Paid By</p>
                <Select value={paidBy} onValueChange={setPaidBy}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PAID_BY.map(p => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Payee</p>
                <div className="flex gap-1">
                  <Input
                    value={payee}
                    list="expense-payee-options"
                    onChange={e => {
                      const v = e.target.value;
                      setPayee(v);
                      // Picking a known payee fills in its usual category when none is chosen yet.
                      const hit = payeeList.find((p) => p.name.trim().toLowerCase() === v.trim().toLowerCase());
                      if (hit?.default_category && !category && CATEGORIES.some((c) => c.value === hit.default_category)) {
                        setCategory(hit.default_category);
                      }
                    }}
                    placeholder="Pick or type, e.g. Aslam, Label Printers"
                  />
                  {knownPayee && (
                    <Button type="button" variant="outline" size="icon" title={`Pay ${knownPayee.name} with QR / UPI`}
                      onClick={() => setQrPayee({ id: knownPayee.id, name: knownPayee.name, table: knownPayee.table })}>
                      <QrCode className="h-4 w-4" />
                    </Button>
                  )}
                </div>
                <datalist id="expense-payee-options">
                  {payeeList.filter((p) => p.is_active).map((p) => <option key={`${p.table}-${p.id}`} value={p.name} />)}
                </datalist>
                {payee.trim() && !knownPayee && (
                  <p className="text-[11px] text-muted-foreground mt-1">New payee. Add them under the Payees tab to keep their QR code.</p>
                )}
              </div>
              <div className="md:col-span-2">
                <p className="text-xs text-muted-foreground mb-1">Notes</p>
                <Input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Optional description" />
              </div>
            </div>
            <p className="text-xs text-muted-foreground mt-2">{EXPENSE_TYPES.find((t) => t.value === expenseType)?.hint}</p>
            {category === 'Delivery' && (
              <p className="text-xs text-amber-700 mt-1">
                Delivery partners: enter the full amount for the days, including any part taken from their advance.
                Advances themselves are tracked in the Delivery Partner Advances tab, not here.
              </p>
            )}
            <Button
              className="mt-3"
              onClick={() => addMutation.mutate()}
              disabled={addMutation.isPending || !category || !amount}
            >
              {addMutation.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plus className="h-4 w-4 mr-2" />}
              Add Expense
            </Button>
          </CardContent>
        </Card>

        {stats && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">Paid this month</p>
                <p className="text-2xl font-bold text-destructive">{formatCurrency(stats.total)}</p>
                <p className="text-xs text-muted-foreground">
                  Counted in profit: {formatCurrency(countedThisMonth ?? 0)}
                </p>
                {stats.drawings > 0 && (
                  <p className="text-xs text-muted-foreground">Drawings (not an expense): {formatCurrency(stats.drawings)}</p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">From Bank</p>
                <p className="text-2xl font-bold">{formatCurrency(stats.bank)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">Out of Pocket</p>
                <p className="text-2xl font-bold text-amber-600">{formatCurrency(stats.oop)}</p>
                <p className="text-xs text-muted-foreground">Pending reimbursement</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">Top Category</p>
                <p className="text-lg font-bold truncate">
                  {Object.entries(stats.byCat).sort((a, b) => b[1] - a[1])[0]?.[0] || '-'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatCurrency(Object.entries(stats.byCat).sort((a, b) => b[1] - a[1])[0]?.[1] || 0)}
                </p>
              </CardContent>
            </Card>
          </div>
        )}

        {stats && Object.keys(stats.byCat).length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <IndianRupee className="h-4 w-4" /> Category Breakdown
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                {Object.entries(stats.byCat).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => (
                  <div key={cat} className="p-3 bg-muted/40 rounded-lg">
                    <p className="text-xs text-muted-foreground">{cat}</p>
                    <p className="text-lg font-bold">{formatCurrency(amt as number)}</p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <div className="flex flex-wrap gap-3 items-center justify-between">
              <CardTitle className="text-base">Expense Log</CardTitle>
              <div className="flex flex-wrap gap-3">
                <Select value={filterMonth} onValueChange={setFilterMonth}>
                  <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {recentMonths.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterCategory} onValueChange={setFilterCategory}>
                  <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Categories</SelectItem>
                    {CATEGORIES.map(c => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Select value={filterPayee} onValueChange={setFilterPayee}>
                  <SelectTrigger className="w-44"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Payees</SelectItem>
                    {monthPayees.map(([k, label]) => <SelectItem key={k} value={k}>{label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {(filterCategory !== 'all' || filterPayee !== 'all') && filtered.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {filtered.length} expense{filtered.length === 1 ? '' : 's'} · <span className="font-medium text-foreground">{formatCurrency(filteredTotal)}</span>
              </p>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="p-6 text-center text-muted-foreground">Loading...</div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center text-muted-foreground">No expenses recorded for this period</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Payee</TableHead>
                    <TableHead>Notes</TableHead>
                    <TableHead>Paid By</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((e: any) => (
                    <TableRow key={e.id}>
                      <TableCell className="text-sm">{formatIST(e.expense_date, 'dd MMM yyyy')}</TableCell>
                      <TableCell>
                        <div>
                          <p className="text-sm font-medium">{e.category}</p>
                          {e.sub_category && <p className="text-xs text-muted-foreground">{e.sub_category}</p>}
                          {e.category === DRAWINGS ? (
                            <p className="text-xs text-muted-foreground">Drawing: not counted in profit</p>
                          ) : e.expense_type && e.expense_type !== 'daily' && (
                            <p className="text-xs text-muted-foreground">{TYPE_LABEL[e.expense_type]}</p>
                          )}
                          {e.spread_from && (
                            <p className="text-xs text-muted-foreground">
                              Spread {formatIST(e.spread_from, 'dd MMM')} – {formatIST(e.spread_to, 'dd MMM')}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">{e.payee || '-'}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{e.notes || '-'}</TableCell>
                      <TableCell>
                        <Badge variant={e.paid_by === 'out_of_pocket' ? 'outline' : 'secondary'} className="text-xs">
                          {e.paid_by === 'out_of_pocket' ? 'Out of Pocket' : 'Bank'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-medium">{formatCurrency(Number(e.amount))}</TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" onClick={() => deleteMutation.mutate(e.id)} disabled={deleteMutation.isPending}>
                          <Trash2 className="h-4 w-4 text-muted-foreground" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
      <VendorPaymentQRDialog vendor={qrPayee} open={!!qrPayee} onOpenChange={(o) => { if (!o) setQrPayee(null); }}
        amount={amount && parseFloat(amount) > 0 ? parseFloat(amount) : null} />
    </PageFrame>
  );
}

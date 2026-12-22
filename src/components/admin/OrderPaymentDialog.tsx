import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/context/AuthContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { Loader2, Plus, IndianRupee, CreditCard, Pencil } from 'lucide-react';
import { formatCurrency } from '@/lib/currency';

interface OrderPaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: any;
  /** What is still owed on this invoice after the customer's credit from overpaid invoices is
   *  applied (the Orders list's "Inv Due"). Without it, only this invoice's own payments count. */
  partyDue?: number;
}

const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'card', label: 'Card' },
  { value: 'cheque', label: 'Cheque' },
];

export function OrderPaymentDialog({ open, onOpenChange, order, partyDue }: OrderPaymentDialogProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [showForm, setShowForm] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('upi'); // nearly all payments come by UPI
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');

  const { data: payments, isLoading } = useQuery({
    queryKey: ['customer_payments', order?.id],
    queryFn: async () => {
      if (!order) return [];
      const { data, error } = await supabase
        .from('customer_payments')
        .select('*')
        .eq('order_id', order.id)
        .order('payment_date', { ascending: false });
      if (error) throw error;
      return data;
    },
    enabled: !!order && open,
  });

  const totalPaid = payments?.reduce((sum, p) => sum + Number(p.amount), 0) || 0;
  const orderTotal = Number(order?.total_amount) || 0;
  // This invoice's own balance, and what is really owed once the customer's credit is used.
  // The amount is pre-filled with the second, so credit isn't paid for twice.
  const invoiceBalance = orderTotal - totalPaid;
  const balanceDue = partyDue != null && Number.isFinite(partyDue) ? Math.min(invoiceBalance, partyDue) : invoiceBalance;
  const coveredByCredit = Math.max(0, invoiceBalance - Math.max(0, balanceDue));

  // Open straight into the payment form with the balance filled in, so a full payment is one click.
  useEffect(() => {
    if (!open || isLoading || !payments) return;
    if (balanceDue > 0.01) {
      setAmount(balanceDue.toFixed(2));
      setShowForm(true);
    } else {
      setShowForm(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isLoading, order?.id, partyDue]);

  // Settle a small agreed shortfall (discount or round-off) so the invoice and Party Due show
  // nothing owed. Recorded as an adjustment, not money received, and kept in the payment history.
  const [settleReason, setSettleReason] = useState('');
  const [showSettle, setShowSettle] = useState(false);
  const settleMutation = useMutation({
    mutationFn: async () => {
      if (!(balanceDue > 0.01)) throw new Error('Nothing left to settle');
      if (!settleReason.trim()) throw new Error('Give a reason, e.g. round-off or agreed discount');
      const { error } = await supabase.from('customer_payments').insert({
        order_id: order.id,
        amount: Number(balanceDue.toFixed(2)),
        payment_method: 'settlement',
        is_adjustment: true,
        notes: settleReason.trim(),
        recorded_by: user?.id || null,
      } as any);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customer_payments', order?.id] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'all-customer-payments'] });
      queryClient.invalidateQueries({ queryKey: ['party-ledger'] });
      toast.success('Balance settled');
      setShowSettle(false);
      setSettleReason('');
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // Correct a payment entered for the wrong amount (or remove it). The reason is kept.
  const [editing, setEditing] = useState<{ id: string; old: number; amount: string; reason: string } | null>(null);
  const editMutation = useMutation({
    mutationFn: async ({ remove }: { remove: boolean }) => {
      if (!editing) return;
      const newAmount = remove ? 0 : parseFloat(editing.amount);
      if (!remove && (isNaN(newAmount) || newAmount < 0)) throw new Error('Enter a valid amount');
      if (editing.reason.trim().length < 3) throw new Error('Give a reason, e.g. customer paid ₹1,000 less');
      const { error } = await supabase.rpc('edit_customer_payment' as any, {
        p_payment_id: editing.id, p_new_amount: newAmount, p_reason: editing.reason.trim(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['customer_payments', order?.id] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'all-customer-payments'] });
      queryClient.invalidateQueries({ queryKey: ['party-ledger'] });
      toast.success('Payment updated');
      setEditing(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addPaymentMutation = useMutation({
    mutationFn: async () => {
      const payAmount = parseFloat(amount);
      if (isNaN(payAmount) || payAmount <= 0) throw new Error('Invalid amount');
      // More than this invoice's balance is fine: the database moves the extra to the customer's
      // other unpaid invoices (oldest first) and keeps any rest as credit. It also updates every
      // invoice's paid, balance and status, so nothing is written to the order here.

      const { error: payError } = await supabase.from('customer_payments').insert({
        order_id: order.id,
        amount: payAmount,
        payment_method: method,
        reference_number: reference || null,
        notes: notes || null,
        recorded_by: user?.id || null,
      });
      if (payError) throw payError;

      const newStatus = balanceDue - payAmount < 1 ? 'paid' : 'partial';
      return newStatus;
    },
    onSuccess: (newStatus) => {
      queryClient.invalidateQueries({ queryKey: ['customer_payments', order?.id] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      // Paid badges, invoice dues and Party Due are worked out from all payments: refresh them too.
      queryClient.invalidateQueries({ queryKey: ['admin', 'all-customer-payments'] });
      queryClient.invalidateQueries({ queryKey: ['party-ledger'] });
      toast.success('Payment recorded');
      setShowForm(false);
      setAmount('');
      setReference('');
      setNotes('');
      // Fully paid: nothing left to do here.
      if (newStatus === 'paid') onOpenChange(false);
    },
    onError: (e) => toast.error(e.message),
  });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'paid': return <Badge className="bg-green-600 text-xs">Paid</Badge>;
      case 'partial': return <Badge className="bg-yellow-500 text-xs">Partial</Badge>;
      default: return <Badge variant="destructive" className="text-xs">Unpaid</Badge>;
    }
  };

  if (!order) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CreditCard className="h-5 w-5" />
            Payments — #{order.id.slice(0, 8).toUpperCase()}
          </DialogTitle>
        </DialogHeader>

        {/* Summary */}
        <div className="grid grid-cols-3 gap-3 text-sm">
          <div className="bg-muted rounded-lg p-3 text-center">
            <p className="text-muted-foreground text-xs">Order Total</p>
            <p className="font-bold">{formatCurrency(orderTotal)}</p>
          </div>
          <div className="bg-muted rounded-lg p-3 text-center">
            <p className="text-muted-foreground text-xs">Paid</p>
            <p className="font-bold text-green-600">{formatCurrency(totalPaid)}</p>
          </div>
          <div className="bg-muted rounded-lg p-3 text-center">
            <p className="text-muted-foreground text-xs">Balance Due</p>
            <p className={`font-bold ${balanceDue > 0 ? 'text-destructive' : 'text-green-600'}`}>
              {formatCurrency(Math.max(0, balanceDue))}
            </p>
          </div>
        </div>

        {coveredByCredit > 0.01 && (
          <p className="text-xs text-muted-foreground text-center">
            {formatCurrency(coveredByCredit)} of this invoice is covered by the customer's credit from an overpaid invoice
            {balanceDue > 0.01 ? `, so only ${formatCurrency(balanceDue)} is left to collect.` : ', so nothing is left to collect.'}
          </p>
        )}

        <div className="text-center">
          {getStatusBadge(balanceDue <= 0.01 ? 'paid' : totalPaid > 0 ? 'partial' : 'unpaid')}
        </div>

        {/* Payment History */}
        {isLoading ? (
          <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : payments && payments.length > 0 ? (
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Ref</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="w-10"><span className="sr-only">Edit</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="text-xs">{new Date(p.payment_date).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata' })}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs capitalize">
                        {p.payment_method === 'settlement' ? `Settled${p.notes ? `: ${p.notes}` : ''}` : p.payment_method.replace('_', ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{p.reference_number || '-'}</TableCell>
                    <TableCell className="text-right font-medium">{formatCurrency(Number(p.amount))}</TableCell>
                    <TableCell className="p-1">
                      <Button
                        size="icon" variant="ghost" className="h-7 w-7" aria-label="Edit payment"
                        onClick={() => setEditing({ id: p.id, old: Number(p.amount), amount: String(Number(p.amount)), reason: '' })}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground text-center py-2">No payments recorded yet</p>
        )}

        {editing && (
          <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50/50 p-3">
            <div className="text-sm font-medium">Correct this payment (recorded as {formatCurrency(editing.old)})</div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Amount actually received</Label>
                <Input type="number" step="0.01" min="0" value={editing.amount}
                  onChange={(e) => setEditing({ ...editing, amount: e.target.value })} />
              </div>
              <div>
                <Label className="text-xs">Reason</Label>
                <Input value={editing.reason} maxLength={500} placeholder="e.g. customer paid ₹1,000 less"
                  onChange={(e) => setEditing({ ...editing, reason: e.target.value })} />
              </div>
            </div>
            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="ghost" size="sm" className="text-red-700" disabled={editMutation.isPending}
                onClick={() => editMutation.mutate({ remove: true })}>Remove payment</Button>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setEditing(null)}>Cancel</Button>
                <Button size="sm" disabled={editMutation.isPending} onClick={() => editMutation.mutate({ remove: false })}>
                  {editMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Add Payment Form */}
        {showForm ? (
          <div className="space-y-3 border rounded-lg p-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs">Amount</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={Math.max(balanceDue, invoiceBalance)}
                  placeholder={`Max: ${balanceDue.toFixed(2)}`}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div>
                <Label className="text-xs">Method</Label>
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <Label className="text-xs">Reference Number (optional)</Label>
              <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="UPI ID / Txn ref" />
            </div>
            <div>
              <Label className="text-xs">Notes (optional)</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button size="sm" onClick={() => addPaymentMutation.mutate()} disabled={addPaymentMutation.isPending || !amount}>
                {addPaymentMutation.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                Record Payment
              </Button>
            </div>
          </div>
        ) : balanceDue > 0.01 ? (
          <Button variant="outline" onClick={() => setShowForm(true)} className="w-full">
            <Plus className="h-4 w-4 mr-2" />
            Add Payment
          </Button>
        ) : null}

        {balanceDue > 0.01 && (showSettle ? (
          <div className="space-y-2 border rounded-lg p-3">
            <p className="text-sm">
              Settle the remaining <span className="font-medium">{formatCurrency(balanceDue)}</span> without payment? It is recorded as an adjustment, not cash received.
            </p>
            <Input value={settleReason} onChange={(e) => setSettleReason(e.target.value)} placeholder="Reason, e.g. round-off, agreed discount" />
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowSettle(false)}>Cancel</Button>
              <Button size="sm" onClick={() => settleMutation.mutate()} disabled={settleMutation.isPending || !settleReason.trim()}>
                {settleMutation.isPending && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                Settle {formatCurrency(balanceDue)}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={() => setShowSettle(true)}>
            Settle remaining balance (discount or round-off)
          </Button>
        ))}
      </DialogContent>
    </Dialog>
  );
}

import { useState, useEffect, useMemo } from 'react';
import { splitGstInclusive } from '@/lib/gst-inclusive';
import { refreshPOTotals, syncPOsFromWeightAdjustment } from '@/lib/po-lifecycle';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { vendorsForProduct } from '@/lib/vendor-mapping';
import { useOrderPricing } from '@/lib/seafood-rate';
import { gstTypeToUi, resolveGst } from '@/lib/gst-ui';
import { QuantityInput } from '@/components/admin/QuantityInput';
import { useAuth } from '@/context/AuthContext';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Info } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { Plus, Trash2, Loader2, AlertTriangle, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { useEntryCheckGate } from './EntryCheckGate';

interface OrderItem {
  id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  hsn_code: string | null;
  gst_type: string;
  gst_rate: number;
  taxable_value: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  cut_note?: string | null;
}

interface EditableItem {
  id: string | null; // null = newly added
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  vendor_cost: number;
  hsn_code: string;
  gst_type: string;
  gst_rate: number;
  vendor_id: string | null;
  // How the customer wants it cut (chicken), shown on the invoice and the vendor's PO.
  cut_note?: string;
  _removed?: boolean;
}

interface EditOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: {
    id: string;
    total_amount: number;
    is_igst: boolean;
    converted_to_sale: boolean | null;
    status: string;
    weight_finalized: boolean | null;
  } | null;
  orderItems: OrderItem[];
}

function isOrderLocked(order: EditOrderDialogProps['order']): string | null {
  if (!order) return 'No order selected';
  if (order.converted_to_sale) return 'This order has been invoiced and cannot be edited';
  if (order.status === 'delivered') return 'Delivered orders cannot be edited';
  if (order.status === 'cancelled') return 'Cancelled orders cannot be edited';
  return null;
}

// Rates include GST: the line costs quantity × rate, and the GST is the part of it.
function calculateLineGST(item: EditableItem, isIGST: boolean) {
  return splitGstInclusive(item.quantity * item.unit_price, item.gst_type, item.gst_rate, isIGST);
}

const gstTypeToDb = (t: string) => t === 'Nil-rated' ? 'nil' : t.toLowerCase();

export function EditOrderDialog({ open, onOpenChange, order, orderItems }: EditOrderDialogProps) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [items, setItems] = useState<EditableItem[]>([]);
  const [shippingCost, setShippingCost] = useState('0');

  // Fetch products for dropdown
  const { data: products } = useQuery({
    queryKey: ['products'],
    queryFn: async () => {
      const { data, error } = await supabase.from('products').select('*').order('name');
      if (error) throw error;
      return data;
    },
  });

  const { data: categories } = useQuery({
    queryKey: ['categories-gst'],
    queryFn: async () => {
      const { data, error } = await supabase.from('categories').select('*');
      if (error) throw error;
      return data;
    },
  });

  const livePricing = useOrderPricing();

  // Fetch vendors
  const { data: vendors } = useQuery({
    queryKey: ['vendors-active'],
    queryFn: async () => {
      const { data, error } = await supabase.from('vendors').select('*').eq('status', 'active').order('name');
      if (error) throw error;
      return data;
    },
  });

  // Fetch vendor-product mappings
  const { data: vendorProducts } = useQuery({
    queryKey: ['vendor-products-all'],
    queryFn: async () => {
      const { data, error } = await supabase.from('vendor_products').select('*').order('is_preferred_vendor', { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  // Initialize items from orderItems
  useEffect(() => {
    if (open && orderItems.length > 0) {
      setItems(
        orderItems.map((oi) => {
          const dbVendorId = (oi as any).vendor_id || null;
          const dbVendorCost = Number((oi as any).vendor_cost) || 0;
          // Only fall back to vendor-product mappings if DB has no vendor_id
          const preferredVp = !dbVendorId && oi.product_id ? vendorProducts?.find(vp => vp.product_id === oi.product_id && vp.is_preferred_vendor) : null;
          const anyVp = !dbVendorId && oi.product_id ? vendorProducts?.find(vp => vp.product_id === oi.product_id) : null;
          const finalVendorId = dbVendorId || preferredVp?.vendor_id || anyVp?.vendor_id || null;
          const finalVendorCost = dbVendorCost || preferredVp?.cost_price || anyVp?.cost_price || 0;
          return {
            id: oi.id,
            product_id: oi.product_id,
            product_name: oi.product_name,
            quantity: Number(oi.quantity),
            unit_price: Number(oi.unit_price),
            vendor_cost: finalVendorCost,
            hsn_code: oi.hsn_code || '',
            gst_type: oi.gst_type,
            gst_rate: Number(oi.gst_rate),
            vendor_id: finalVendorId,
            cut_note: oi.cut_note || '',
          };
        })
      );
      setShippingCost(String(Number((order as any)?.shipping_cost) || 0));
    }
  }, [open, orderItems, vendorProducts, order]);

  const lockReason = isOrderLocked(order);
  const isIGST = order?.is_igst ?? false;

  const activeItems = useMemo(() => items.filter((i) => !i._removed), [items]);

  const totals = useMemo(() => {
    return activeItems.reduce(
      (acc, item) => {
        const gst = calculateLineGST(item, isIGST);
        return {
          taxableValue: acc.taxableValue + gst.taxableValue,
          cgst: acc.cgst + gst.cgst,
          sgst: acc.sgst + gst.sgst,
          igst: acc.igst + gst.igst,
          total: acc.total + gst.total,
        };
      },
      { taxableValue: 0, cgst: 0, sgst: 0, igst: 0, total: 0 }
    );
  }, [activeItems, isIGST]);

  const updateItem = (index: number, field: keyof EditableItem, value: any) => {
    setItems((prev) => {
      const next = [...prev];
      // find the nth active item
      let activeIdx = -1;
      for (let i = 0; i < next.length; i++) {
        if (!next[i]._removed) activeIdx++;
        if (activeIdx === index) {
          next[i] = { ...next[i], [field]: value };
          // A new vendor brings its own buying price: today's live rate or rate sheet when it has
          // one, else its rate in Vendor Products.
          if (field === 'vendor_id' && value) {
            const quote = livePricing.priceFor(value, next[i].product_id);
            const rate = quote.price != null
              ? quote.price
              : Number(vendorProducts?.find((vp: any) => vp.product_id === next[i].product_id && vp.vendor_id === value)?.cost_price);
            if (rate > 0) next[i] = { ...next[i], vendor_cost: rate };
          }
          break;
        }
      }
      return next;
    });
  };

  const removeItem = (index: number) => {
    setItems((prev) => {
      const next = [...prev];
      let activeIdx = -1;
      for (let i = 0; i < next.length; i++) {
        if (!next[i]._removed) activeIdx++;
        if (activeIdx === index) {
          if (next[i].id) {
            next[i] = { ...next[i], _removed: true };
          } else {
            next.splice(i, 1);
          }
          break;
        }
      }
      return next;
    });
  };

  const addItem = () => {
    setItems((prev) => [
      ...prev,
      {
        id: null,
        product_id: null,
        product_name: '',
        quantity: 1,
        unit_price: 0,
        vendor_cost: 0,
        hsn_code: '',
        gst_type: 'Exempt',
        gst_rate: 0,
        vendor_id: null,
      },
    ]);
  };

  const getVendorsForProduct = (productId: string | null, currentVendorId?: string | null) =>
    vendorsForProduct({
      productId,
      product: products?.find((p: any) => p.id === productId) as any,
      vendors: vendors as any[],
      vendorProducts: vendorProducts as any[],
      categories: categories as any,
      currentVendorId,
    });

  const selectProduct = (index: number, productId: string) => {
    const product = products?.find((p) => p.id === productId);
    if (!product) return;
    const preferredVp = vendorProducts?.find(vp => vp.product_id === productId && vp.is_preferred_vendor);
    const anyVp = vendorProducts?.find(vp => vp.product_id === productId);
    const autoVendorId = preferredVp?.vendor_id || anyVp?.vendor_id || null;
    const vendorCost = preferredVp?.cost_price || anyVp?.cost_price || 0;
    const yieldMul = Number((product as any).yield_multiplier) || 1;
    const isProcessed = !!(product as any).is_processed;
    let finalVendorCost = isProcessed ? Number((vendorCost * yieldMul).toFixed(2)) : vendorCost;
    // Same as New Order: where the vendor has a live-rate rule (M N Broilers chicken) or a
    // purchase price on today's rate sheet, the buying price comes from there. Still editable.
    const quote = livePricing.priceFor(autoVendorId, productId);
    if (quote.hasRule) {
      if (quote.price != null) finalVendorCost = quote.price;
      else toast.warning("Today's live rate isn't set. Enter it under Chicken Rate or Mutton Rate to fill in the buying price.");
    }
    setItems((prev) => {
      const next = [...prev];
      let activeIdx = -1;
      for (let i = 0; i < next.length; i++) {
        if (!next[i]._removed) activeIdx++;
        if (activeIdx === index) {
          next[i] = {
            ...next[i],
            product_id: product.id,
            product_name: product.name,
            // Unit items with a minimum (eggs: 12) start there; any whole number can still be entered.
            quantity: (() => {
              const q = Number(next[i].quantity) || 1;
              const unitMin = (product as any).pricing_model === 'unit_based' ? Number((product as any).min_order_qty) || 0 : 0;
              return unitMin > 1 && q <= 1 ? unitMin : q;
            })(),
            unit_price: Number(product.price),
            vendor_cost: finalVendorCost,
            ...resolveGst(product as any, categories as any),
            vendor_id: autoVendorId,
          };
          break;
        }
      }
      return next;
    });
  };

  const entryGate = useEntryCheckGate('Edit order');
  const handleSave = async () => {
    // only lines that are new or changed are checked
    const changed = items.filter((it) => {
      if (it._removed || !it.product_name || !(it.quantity > 0)) return false;
      const orig = it.id ? orderItems.find((o) => o.id === it.id) : null;
      if (!orig) return true;
      return Number(orig.unit_price) !== it.unit_price || Number(orig.quantity) !== it.quantity
        || ((orig as any).vendor_id ?? null) !== (it.vendor_id ?? null)
        || (Number((orig as any).vendor_cost) || 0) !== (it.vendor_cost || 0);
    });
    const ok = await entryGate.confirm(
      changed.map((l) => ({
        product_name: l.product_name,
        quantity: l.quantity,
        unit_price: l.unit_price,
        unit_cost: l.vendor_cost || null,
        vendor_id: l.vendor_id,
        vendor_name: vendors?.find((v: any) => v.id === l.vendor_id)?.name ?? null,
      })),
      { ref: order?.id },
    );
    if (!ok) return;
    saveMutation.mutate();
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!order || !user) throw new Error('Missing order or user');
      if (activeItems.filter((i) => i.product_name).length === 0) {
        throw new Error('Order must have at least one item');
      }

      // Build before snapshot
      const snapshotBefore = {
        total_amount: order.total_amount,
        items: orderItems.map((oi) => ({
          id: oi.id,
          product_name: oi.product_name,
          quantity: Number(oi.quantity),
          unit_price: Number(oi.unit_price),
          total_price: Number(oi.total_price),
        })),
      };

      // Delete removed items
      const removedIds = items.filter((i) => i._removed && i.id).map((i) => i.id!);
      if (removedIds.length > 0) {
        // Removed lines come off the vendor's purchase order and are deleted from the order. If a line
        // can't be deleted (something else still refers to it), it's zeroed so it counts nowhere.
        const touchedPOs = new Set<string>();
        for (const rid of removedIds) {
          const { data: poLines } = await supabase
            .from('purchase_order_items').select('id, purchase_order_id').eq('order_item_id', rid);
          for (const l of poLines || []) {
            await supabase.from('purchase_order_items').delete().eq('id', l.id);
            touchedPOs.add(l.purchase_order_id);
          }
          const { error: delErr } = await supabase.from('order_items').delete().eq('id', rid);
          if (delErr) {
            const { error } = await supabase
              .from('order_items')
              .update({ quantity: 0, unit_price: 0, total_price: 0, taxable_value: 0, cgst_amount: 0, sgst_amount: 0, igst_amount: 0 })
              .eq('id', rid);
            if (error) throw error;
          }
        }
        for (const poId of touchedPOs) await refreshPOTotals(poId);
      }

      // Update existing items
      for (const item of activeItems.filter((i) => i.id)) {
        const gst = calculateLineGST(item, isIGST);
        // A changed quantity also moves the weighed / billed / vendor weights that were the same as
        // the old quantity, so the invoice, the vendor PO and Close the Day all show the new figure.
        // A weight recorded separately (e.g. vendor supplied 1.05 kg for 1 kg ordered) is left alone.
        const orig = orderItems.find((o) => o.id === item.id) as any;
        const weightFollow: Record<string, number> = {};
        if (orig && Number(orig.quantity) !== Number(item.quantity)) {
          for (const f of ['actual_weight', 'billed_weight', 'vendor_supplied_weight']) {
            const v = orig[f];
            if (v != null && Math.abs(Number(v) - Number(orig.quantity)) < 0.0005) weightFollow[f] = Number(item.quantity);
          }
        }
        const { error } = await supabase
          .from('order_items')
          .update({
            ...weightFollow,
            product_id: item.product_id || null,
            product_name: item.product_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
            cut_note: (item.cut_note || '').trim() || null,
            vendor_cost: item.vendor_cost || null,
            vendor_id: item.vendor_id || null,
            total_price: gst.total,
            hsn_code: item.hsn_code || null,
            gst_type: gstTypeToDb(item.gst_type),
            gst_rate: item.gst_rate,
            taxable_value: gst.taxableValue,
            cgst_amount: gst.cgst,
            sgst_amount: gst.sgst,
            igst_amount: gst.igst,
          })
          .eq('id', item.id!);
        if (error) throw error;
      }

      // Insert new items
      const newItems = activeItems.filter((i) => !i.id && i.product_name);
      if (newItems.length > 0) {
        const rows = newItems.map((item) => {
          const gst = calculateLineGST(item, isIGST);
          return {
            order_id: order.id,
            product_id: item.product_id || null,
            product_name: item.product_name,
            quantity: item.quantity,
            unit_price: item.unit_price,
            cut_note: (item.cut_note || '').trim() || null,
            vendor_cost: item.vendor_cost || null,
            vendor_id: item.vendor_id || null,
            total_price: gst.total,
            hsn_code: item.hsn_code || null,
            gst_type: gstTypeToDb(item.gst_type),
            gst_rate: item.gst_rate,
            taxable_value: gst.taxableValue,
            cgst_amount: gst.cgst,
            sgst_amount: gst.sgst,
            igst_amount: gst.igst,
          };
        });
        const { error } = await supabase.from('order_items').insert(rows);
        if (error) throw error;
      }

      // Update order total and shipping cost
      const { error: orderErr } = await supabase
        .from('orders')
        .update({ total_amount: Math.round(totals.total), shipping_cost: parseFloat(shippingCost) || 0 })
        .eq('id', order.id);
      if (orderErr) throw orderErr;

      // Build after snapshot
      const snapshotAfter = {
        total_amount: Math.round(totals.total),
        items: activeItems
          .filter((i) => i.product_name)
          .map((i) => {
            const gst = calculateLineGST(i, isIGST);
            return {
              id: i.id,
              product_name: i.product_name,
              quantity: i.quantity,
              unit_price: i.unit_price,
              total_price: gst.total,
            };
          }),
      };

      // Build changes array
      const changes: any[] = [];
      // Removed items
      for (const rid of removedIds) {
        const orig = orderItems.find((oi) => oi.id === rid);
        if (orig) changes.push({ type: 'item_removed', product_name: orig.product_name, before: { quantity: Number(orig.quantity), unit_price: Number(orig.unit_price) } });
      }
      // New items
      for (const ni of newItems) {
        changes.push({ type: 'item_added', product_name: ni.product_name, after: { quantity: ni.quantity, unit_price: ni.unit_price } });
      }
      // Modified existing
      for (const item of activeItems.filter((i) => i.id)) {
        const orig = orderItems.find((oi) => oi.id === item.id);
        if (!orig) continue;
        const diffs: Record<string, { before: any; after: any }> = {};
        if (Number(orig.quantity) !== item.quantity) diffs.quantity = { before: Number(orig.quantity), after: item.quantity };
        if (Number(orig.unit_price) !== item.unit_price) diffs.unit_price = { before: Number(orig.unit_price), after: item.unit_price };
        if (orig.product_name !== item.product_name) diffs.product_name = { before: orig.product_name, after: item.product_name };
        if (((orig as any).vendor_id ?? null) !== (item.vendor_id ?? null)) diffs.vendor_id = { before: (orig as any).vendor_id ?? null, after: item.vendor_id ?? null };
        if (Object.keys(diffs).length > 0) {
          changes.push({ type: 'item_modified', product_name: item.product_name, item_id: item.id, diffs });
        }
      }
      if (order.total_amount !== totals.total) {
        changes.push({ type: 'total_changed', before: order.total_amount, after: totals.total });
      }

      // Once an order is on vendor purchase orders, keep them in step: a changed vendor moves the
      // line to the new vendor's PO (and off the old one); changed or added lines update their POs.
      // Orders not yet on a PO are left alone: their lines are added when weights are saved.
      // PO lines are found by the order, or by its lines (some lines carry only the line link)
      const lineIds = orderItems.map((o) => o.id).filter(Boolean);
      const { count: poLines } = await supabase
        .from('purchase_order_items')
        .select('id', { count: 'exact', head: true })
        .or(lineIds.length ? `order_id.eq.${order.id},order_item_id.in.(${lineIds.join(',')})` : `order_id.eq.${order.id}`);
      if ((poLines ?? 0) > 0) {
        const r = await syncPOsFromWeightAdjustment(order.id);
        if (!r.success) toast.warning('Order saved, but the vendor purchase orders could not be updated: ' + (r.error || 'unknown error'));
      }

      // Write audit log
      if (changes.length > 0) {
        const { error: logErr } = await supabase.from('order_edit_logs' as any).insert({
          order_id: order.id,
          admin_user_id: user.id,
          action: 'edit',
          changes,
          snapshot_before: snapshotBefore,
          snapshot_after: snapshotAfter,
        });
        if (logErr) console.error('Audit log failed:', logErr);
      }

    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'orderItems'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'purchase-orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'purchase-order-stats'] });
      toast.success('Order updated.');
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error('Failed to update order: ' + error.message);
    },
  });

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[min(96vw,1200px)] max-h-[92dvh] flex flex-col">
        <DialogHeader>
          <DialogTitle>
            Edit Order {order ? `#${order.id.slice(0, 8)}` : ''}
          </DialogTitle>
        </DialogHeader>

        {lockReason ? (
          <div className="flex items-center gap-3 p-4 bg-destructive/10 text-destructive rounded-lg">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <p className="text-sm font-medium">{lockReason}</p>
          </div>
        ) : (
          <>
            <ScrollArea className="flex-1 pr-4">
              <div className="space-y-4">
                {/* Summary */}
                <div className="flex items-center gap-4 text-sm text-muted-foreground">
                  <span>Current Total: ₹{Number(order?.total_amount || 0).toFixed(2)}</span>
                  <span>→</span>
                  <span className="font-semibold text-foreground">New Total: ₹{totals.total.toFixed(2)}</span>
                  {isIGST ? (
                    <Badge variant="outline" className="text-xs">IGST</Badge>
                  ) : (
                    <Badge variant="outline" className="text-xs">CGST/SGST</Badge>
                  )}
                </div>

                {/* Items table */}
                <div className="border rounded-lg overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-[180px]">Product</TableHead>
                        <TableHead className="w-[130px]">Vendor</TableHead>
                        <TableHead className="w-[80px]">Qty</TableHead>
                        <TableHead className="w-[90px]">Sell Price</TableHead>
                        <TableHead className="w-[90px]">Vendor Cost</TableHead>
                        <TableHead className="w-[70px]">HSN</TableHead>
                        <TableHead className="w-[80px]">GST</TableHead>
                        <TableHead className="w-[80px] text-right">Total</TableHead>
                        <TableHead className="w-[40px]" />
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {activeItems.map((item, idx) => {
                        const gst = calculateLineGST(item, isIGST);
                        return (
                          <TableRow key={item.id || `new-${idx}`}>
                            <TableCell>
                              {item.id ? (
                                <span className="text-sm">{item.product_name}</span>
                              ) : (
                                <Select onValueChange={(v) => selectProduct(idx, v)}>
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue placeholder="Select product" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {(products || []).filter((p: any) => p.is_active !== false && p.show_in_order_form !== false).map((p) => (
                                      <SelectItem key={p.id} value={p.id} className="text-xs">
                                        {p.name}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              )}
                              {/* The cut the customer chose online; shown, not edited */}
                              {item.cut_note && (
                                <p className="mt-1 text-xs font-medium text-primary">{item.cut_note}</p>
                              )}
                            </TableCell>
                            <TableCell>
                              <Select
                                value={item.vendor_id || 'none'}
                                onValueChange={(v) => updateItem(idx, 'vendor_id', v === 'none' ? null : v)}
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue placeholder="No vendor" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none" className="text-xs">No vendor</SelectItem>
                                  {getVendorsForProduct(item.product_id, item.vendor_id)?.map((v) => (
                                    <SelectItem key={v.id} value={v.id} className="text-xs">
                                      {v.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </TableCell>
                            <TableCell>
                              <QuantityInput
                                className="h-8 w-20 text-xs"
                                value={item.quantity}
                                onChange={(q) => updateItem(idx, 'quantity', q)}
                              />
                            </TableCell>
                            <TableCell>
                              <Input
                                type="number"
                                className="h-8 w-20 text-xs"
                                value={item.unit_price}
                                min={0}
                                step="any"
                                onChange={(e) => updateItem(idx, 'unit_price', parseFloat(e.target.value) || 0)}
                              />
                            </TableCell>
                            <TableCell>
                              {(() => {
                                const prod = products?.find((p: any) => p.id === item.product_id) as any;
                                const isProcessed = !!prod?.is_processed;
                                const yieldMul = Number(prod?.yield_multiplier) || 1;
                                const rawCost = vendorProducts?.find(vp => vp.product_id === item.product_id && vp.vendor_id === item.vendor_id)?.cost_price
                                  ?? vendorProducts?.find(vp => vp.product_id === item.product_id && vp.is_preferred_vendor)?.cost_price
                                  ?? vendorProducts?.find(vp => vp.product_id === item.product_id)?.cost_price
                                  ?? 0;
                                const suggested = Number((rawCost * yieldMul).toFixed(2));
                                return (
                                  <div className="space-y-1">
                                    <Input
                                      type="number"
                                      className="h-8 w-20 text-xs font-semibold"
                                      value={item.vendor_cost}
                                      min={0}
                                      step="any"
                                      onChange={(e) => updateItem(idx, 'vendor_cost', parseFloat(e.target.value) || 0)}
                                    />
                                    {isProcessed && rawCost > 0 && (
                                      <TooltipProvider delayDuration={150}>
                                        <Tooltip>
                                          <TooltipTrigger asChild>
                                            <button
                                              type="button"
                                              onClick={() => updateItem(idx, 'vendor_cost', suggested)}
                                              className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
                                            >
                                              <Info className="h-3 w-3" />
                                              <span>raw ₹{rawCost} × {yieldMul} = ₹{suggested}</span>
                                            </button>
                                          </TooltipTrigger>
                                          <TooltipContent side="top" className="text-xs max-w-[220px]">
                                            For processed items, cost includes yield loss from raw material (e.g. 1.3 kg raw → 1 kg finished). Click to apply.
                                          </TooltipContent>
                                        </Tooltip>
                                      </TooltipProvider>
                                    )}
                                    {isProcessed && rawCost === 0 && (
                                      <span className="text-[10px] text-muted-foreground italic">
                                        Set vendor raw cost to get suggestion
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}
                            </TableCell>
                            <TableCell>
                              <span className="text-xs text-muted-foreground">{item.hsn_code || '—'}</span>
                            </TableCell>
                            <TableCell>
                              <span className="text-xs">
                                {item.gst_type === 'Exempt' || item.gst_type === 'Nil-rated'
                                  ? item.gst_type
                                  : `${item.gst_rate}%`}
                              </span>
                            </TableCell>
                            <TableCell className="text-right font-medium text-sm">
                              ₹{gst.total.toFixed(2)}
                            </TableCell>
                            <TableCell>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 w-7 p-0"
                                onClick={() => removeItem(idx)}
                                disabled={activeItems.length <= 1}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-destructive" />
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                <Button type="button" variant="outline" size="sm" onClick={addItem}>
                  <Plus className="h-4 w-4 mr-1" /> Add Item
                </Button>

                {/* Totals */}
                <div className="border rounded-lg p-4 space-y-1 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Taxable Value</span>
                    <span>₹{totals.taxableValue.toFixed(2)}</span>
                  </div>
                  {isIGST ? (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">IGST</span>
                      <span>₹{totals.igst.toFixed(2)}</span>
                    </div>
                  ) : (
                    <>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">CGST</span>
                        <span>₹{totals.cgst.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">SGST</span>
                        <span>₹{totals.sgst.toFixed(2)}</span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between font-bold border-t pt-1">
                    <span>Total</span>
                    <span>₹{totals.total.toFixed(2)}</span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t">
                    <div className="flex items-center gap-2">
                      <Truck className="h-4 w-4 text-muted-foreground" />
                      <span className="text-muted-foreground">Shipping Cost (₹)</span>
                    </div>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={shippingCost}
                      onChange={(e) => setShippingCost(e.target.value)}
                      className="h-8 w-28 text-xs text-right"
                      placeholder="0"
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">Internal only — not shown on customer invoice</p>
                </div>
              </div>
            </ScrollArea>

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={saveMutation.isPending || entryGate.checking}>
                {(saveMutation.isPending || entryGate.checking) && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                Save Changes
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
    {entryGate.element}
    </>
  );
}

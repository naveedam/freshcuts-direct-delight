import { useState, useEffect, useMemo, Fragment } from 'react';
import { splitGstInclusive } from '@/lib/gst-inclusive';
import { checkLine } from '@/lib/weight-checks';
import { checkEntryLine, PriceStats, statsKey } from '@/lib/entry-checks';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from 'sonner';
import { Loader2, Scale, Check, AlertCircle, AlertTriangle, Percent, IndianRupee } from 'lucide-react';
import { formatCurrency } from '@/lib/currency';
import { Badge } from '@/components/ui/badge';
import { syncPOsFromWeightAdjustment } from '@/lib/po-lifecycle';

interface OrderItem {
  id: string;
  product_id: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  actual_weight: number | null;
  weight_adjusted_at: string | null;
  vendor_supplied_weight?: number | null;
  vendor_id?: string | null;
  vendor_cost?: number | null;
  gst_rate: number;
  gst_type: string;
  hsn_code: string | null;
  taxable_value: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  cut_note?: string | null;
}

interface WeightAdjustmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: {
    id: string;
    total_amount: number;
    weight_finalized: boolean;
    place_of_supply: string | null;
    is_igst: boolean;
    discount_type?: string;
    discount_value?: number;
    discount_amount?: number;
  } | null;
  orderItems: OrderItem[];
}

export function WeightAdjustmentDialog({ 
  open, 
  onOpenChange, 
  order, 
  orderItems 
}: WeightAdjustmentDialogProps) {
  const queryClient = useQueryClient();
  const [adjustedItems, setAdjustedItems] = useState<Record<string, { weight: string; price: string }>>({});
  const [vendorWeights, setVendorWeights] = useState<Record<string, string>>({});
  const [discountType, setDiscountType] = useState<'none' | 'percentage' | 'flat'>('none');
  const [discountValue, setDiscountValue] = useState('0');
  const [correctionMode, setCorrectionMode] = useState(false);

  // Fetch product pricing models for the items
  const productIds = orderItems.map(i => i.product_id).filter(Boolean) as string[];
  const { data: products } = useQuery({
    queryKey: ['products-pricing', productIds],
    queryFn: async () => {
      if (productIds.length === 0) return [];
      const { data, error } = await supabase
        .from('products')
        .select('id, pricing_model, unit')
        .in('id', productIds);
      if (error) throw error;
      return data;
    },
    enabled: open && productIds.length > 0,
  });

  const productMap = useMemo(() => {
    const map: Record<string, { pricing_model: string; unit: string }> = {};
    products?.forEach(p => { map[p.id] = { pricing_model: p.pricing_model, unit: p.unit }; });
    return map;
  }, [products]);

  const getItemPricingModel = (item: OrderItem): 'weight_based' | 'unit_based' => {
    if (item.product_id && productMap[item.product_id]) {
      return productMap[item.product_id].pricing_model === 'unit_based' ? 'unit_based' : 'weight_based';
    }
    return 'weight_based';
  };

  // Initialize with current values when dialog opens
  useEffect(() => {
    if (open && orderItems) {
      const initial: Record<string, { weight: string; price: string }> = {};
      const initialVendor: Record<string, string> = {};
      orderItems.forEach(item => {
        initial[item.id] = {
          weight: item.actual_weight?.toString() || item.quantity.toString(),
          price: item.unit_price.toString()
        };
        initialVendor[item.id] = (item.vendor_supplied_weight ?? item.actual_weight)?.toString() || item.quantity.toString();
      });
      setAdjustedItems(initial);
      setVendorWeights(initialVendor);
      setDiscountType((order?.discount_type as any) || 'none');
      setDiscountValue(order?.discount_value?.toString() || '0');
      setCorrectionMode(false);
    }
  }, [open, orderItems, order]);

  const calculateItemTotal = (itemId: string, item: OrderItem) => {
    const adjusted = adjustedItems[itemId];
    const qty = parseFloat(adjusted?.weight || '0') || item.quantity;
    const price = parseFloat(adjusted?.price || '0') || item.unit_price;
    return qty * price;
  };

  const subtotal = useMemo(() => {
    return orderItems.reduce((sum, item) => sum + calculateItemTotal(item.id, item), 0);
  }, [orderItems, adjustedItems]);

  const discountAmount = useMemo(() => {
    const val = parseFloat(discountValue) || 0;
    if (discountType === 'percentage') return Math.min((subtotal * val) / 100, subtotal);
    if (discountType === 'flat') return Math.min(val, subtotal);
    return 0;
  }, [discountType, discountValue, subtotal]);

  // Rates include GST, so nothing is added on top.
  const newTotal = subtotal - discountAmount;

  const updateItemsMutation = useMutation({
    mutationFn: async () => {
      if (!order) return;

      const isIGST = order.is_igst;

      for (const item of orderItems) {
        const adjusted = adjustedItems[item.id];
        if (!adjusted) continue;

        const actualWeight = parseFloat(adjusted.weight) || item.quantity;
        const unitPrice = parseFloat(adjusted.price) || item.unit_price;
        const totalPrice = actualWeight * unitPrice;
        const vendorRaw = vendorWeights[item.id];
        const vendorWeightParsed = vendorRaw !== undefined && vendorRaw !== '' ? parseFloat(vendorRaw) : NaN;
        const vendorSuppliedWeight = isFinite(vendorWeightParsed) && vendorWeightParsed > 0 ? vendorWeightParsed : actualWeight;
        
        // GST is inside the line amount.
        const { taxableValue, cgst, sgst, igst } = splitGstInclusive(totalPrice, item.gst_type, item.gst_rate, isIGST);

        const { error } = await supabase
          .from('order_items')
          .update({
            actual_weight: actualWeight,
            billed_weight: actualWeight, // billed = the customer's weight, kept in step
            vendor_supplied_weight: vendorSuppliedWeight,
            unit_price: unitPrice,
            total_price: totalPrice,
            taxable_value: taxableValue,
            cgst_amount: cgst,
            sgst_amount: sgst,
            igst_amount: igst,
            weight_adjusted_at: new Date().toISOString()
          })
          .eq('id', item.id);

        if (error) throw error;
      }

      const { error: orderError } = await supabase
        .from('orders')
        .update({
          total_amount: Math.round(newTotal), // whole rupees; the invoice shows the round-off
          weight_finalized: true,
          weight_finalized_at: new Date().toISOString(),
          discount_type: discountType,
          discount_value: parseFloat(discountValue) || 0,
          discount_amount: discountAmount,
        })
        .eq('id', order.id);

      if (orderError) throw orderError;

      // Sync linked purchase orders with the finalized actuals (additive — no
      // change to order/invoice logic).
      return await syncPOsFromWeightAdjustment(order.id);
    },
    onSuccess: (poSyncResult) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'orderItems'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'purchase-orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'purchase-order-stats'] });
      if (poSyncResult && poSyncResult.success === false) {
        toast.warning('Weights saved, but vendor PO sync failed: ' + (poSyncResult.error || 'unknown error') + '. Please check the purchase order manually.');
      }
      toast.success('Weights, prices and discount updated successfully');
      onOpenChange(false);
    },
    onError: (error: Error) => {
      toast.error('Failed to update: ' + error.message);
    }
  });

  const handleWeightChange = (itemId: string, weight: string) => {
    // The vendor weight follows the actual weight while the two are the same; once it has been
    // typed differently (vendor supplied a little more or less), it is left as it is.
    const before = adjustedItems[itemId]?.weight;
    setVendorWeights(prev => {
      const v = prev[itemId];
      const inStep = v == null || v === '' || v === before || (parseFloat(v) === parseFloat(before ?? ''));
      return inStep ? { ...prev, [itemId]: weight } : prev;
    });
    setAdjustedItems(prev => ({
      ...prev,
      [itemId]: { ...prev[itemId], weight }
    }));
  };

  const handlePriceChange = (itemId: string, price: string) => {
    setAdjustedItems(prev => ({
      ...prev,
      [itemId]: { ...prev[itemId], price }
    }));
  };

  const handleVendorWeightChange = (itemId: string, weight: string) => {
    setVendorWeights(prev => ({ ...prev, [itemId]: weight }));
  };

  // Catch slips such as 13 kg typed for 1.3 kg before they reach the invoice, PO and margins.
  // usual selling rates, to catch a mistyped price (₹62 instead of ₹620)
  const statNames = useMemo(
    () => [...new Set((orderItems || []).map((i) => i.product_name).filter(Boolean))].sort(),
    [orderItems],
  );
  const { data: priceStats } = useQuery({
    queryKey: ['entry-price-stats', statNames],
    enabled: open && statNames.length > 0,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('entry_price_stats' as any, { p_names: statNames });
      if (error) return [] as PriceStats[];
      return ((data as any[]) || []).map((r) => ({
        ...r,
        sale_median: r.sale_median == null ? null : Number(r.sale_median),
        cost_median: r.cost_median == null ? null : Number(r.cost_median),
        sale_n: Number(r.sale_n) || 0,
        cost_n: Number(r.cost_n) || 0,
      })) as PriceStats[];
    },
  });

  const warnings = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const item of orderItems || []) {
      const a = adjustedItems[item.id];
      if (!a) continue;
      const actual = parseFloat(a.weight) || item.quantity;
      const vRaw = parseFloat(vendorWeights[item.id] ?? '');
      const vendor = isFinite(vRaw) && vRaw > 0 ? vRaw : actual;
      const list = checkLine({
        ordered: Number(item.quantity) || 0,
        actual,
        vendor,
        unitPrice: parseFloat(a.price) || Number(item.unit_price) || 0,
        vendorCost: item.vendor_cost,
        savedActual: order?.weight_finalized ? (item.actual_weight ?? null) : null,
        savedVendor: order?.weight_finalized ? (item.vendor_supplied_weight ?? null) : null,
        savedPrice: order?.weight_finalized ? Number(item.unit_price) : null,
        isUnit: getItemPricingModel(item) === 'unit_based',
      });
      const stat = priceStats?.find((p) => p.product_name === statsKey(item.product_name));
      const price = parseFloat(a.price) || Number(item.unit_price) || 0;
      for (const w of checkEntryLine({ product_name: item.product_name, unit_price: price, quantity: actual }, stat
        ? { ...stat, qty_median: null, usual_vendor_id: null } : undefined)) {
        if (!w.startsWith('Selling price is ₹0')) list.push(w);
      }
      if (list.length) out[item.id] = list;
    }
    return out;
  }, [orderItems, adjustedItems, vendorWeights, order?.weight_finalized, priceStats]);
  const warningCount = Object.values(warnings).reduce((s, l) => s + l.length, 0);
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!order) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl max-h-[90dvh] overflow-y-auto overflow-x-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scale className="h-5 w-5" />
            Adjust Weights & Prices
          </DialogTitle>
          <DialogDescription>
            Update actual weights/quantities after verification. Final prices will be recalculated.
          </DialogDescription>
        </DialogHeader>

        {order.weight_finalized && (
          <div className="flex items-center gap-2 p-3 rounded-lg bg-green-50 border border-green-200 text-green-800">
            <Check className="h-4 w-4" />
            <span className="text-sm">{correctionMode ? 'Correction mode — edit and save to resync PO' : 'Weights have been finalized for this order'}</span>
          </div>
        )}

        <div className="space-y-4">
          <div className="overflow-x-auto">
            <Table className="table-fixed w-full min-w-[720px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[40%] px-2 py-2">Product</TableHead>
                  <TableHead className="w-24 px-2 py-2 text-center">Ordered</TableHead>
                  <TableHead className="w-28 px-2 py-2 text-center">Actual</TableHead>
                  <TableHead className="w-28 px-2 py-2 text-center">Vendor Wt</TableHead>
                  <TableHead className="w-28 px-2 py-2 text-center">Unit Price</TableHead>
                  <TableHead className="w-24 px-2 py-2 text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orderItems.map((item) => {
                  const pm = getItemPricingModel(item);
                  const isUnit = pm === 'unit_based';
                  return (
                    <Fragment key={item.id}>
                    <TableRow>
                      <TableCell className="px-2 py-2">
                        <div>
                          <p className="font-medium text-sm">{item.product_name}</p>
                          {item.cut_note && <p className="text-xs font-semibold text-primary">{item.cut_note}</p>}
                          {item.hsn_code && (
                            <p className="text-xs text-muted-foreground">HSN: {item.hsn_code}</p>
                          )}
                          <Badge variant="outline" className="text-xs mt-1">
                            {(item.gst_type === 'taxable' || item.gst_type === 'Taxable') ? `GST ${item.gst_rate}%` : item.gst_type}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="px-2 py-2 text-center">
                        <span className="text-muted-foreground text-sm">
                          {item.quantity} {isUnit ? (item.quantity === 1 ? 'unit' : 'units') : 'kg'}
                        </span>
                      </TableCell>
                      <TableCell className="px-2 py-2">
                        <div className="flex items-center justify-center gap-1">
                          <Input
                            type="number"
                            step={isUnit ? '1' : '0.001'}
                            min={isUnit ? '1' : '0.001'}
                            value={adjustedItems[item.id]?.weight || ''}
                            onChange={(e) => {
                              let val = e.target.value;
                              if (isUnit) {
                                const parsed = parseInt(val, 10);
                                val = isNaN(parsed) || parsed < 1 ? '1' : parsed.toString();
                              }
                              handleWeightChange(item.id, val);
                            }}
                            className="w-20 px-1"
                            disabled={order.weight_finalized && !correctionMode}
                          />
                          <span className="text-xs text-muted-foreground w-8">
                            {isUnit ? 'unit' : 'kg'}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="px-2 py-2">
                        <div className="flex items-center justify-center gap-1">
                          <Input
                            type="number"
                            step={isUnit ? '1' : '0.001'}
                            min="0"
                            placeholder={adjustedItems[item.id]?.weight || ''}
                            value={vendorWeights[item.id] ?? ''}
                            onChange={(e) => handleVendorWeightChange(item.id, e.target.value)}
                            className="w-20 px-1"
                            disabled={order.weight_finalized && !correctionMode}
                          />
                          <span className="text-xs text-muted-foreground w-8">
                            {isUnit ? 'unit' : 'kg'}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="px-2 py-2">
                        <div className="flex justify-center">
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            value={adjustedItems[item.id]?.price || ''}
                            onChange={(e) => handlePriceChange(item.id, e.target.value)}
                            className="w-20 px-1"
                            disabled={order.weight_finalized && !correctionMode}
                          />
                        </div>
                      </TableCell>
                      <TableCell className="px-2 py-2 text-right font-medium text-sm">
                        {formatCurrency(calculateItemTotal(item.id, item))}
                      </TableCell>
                    </TableRow>
                    {warnings[item.id] && (
                      <TableRow className="border-0 hover:bg-transparent">
                        <TableCell colSpan={6} className="px-2 pt-0 pb-3">
                          {warnings[item.id].map((w) => (
                            <p key={w} className="flex items-center gap-1.5 text-xs text-amber-700">
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {w}
                            </p>
                          ))}
                        </TableCell>
                      </TableRow>
                    )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* Discount Section */}
          {!order.weight_finalized && (
            <div className="p-4 bg-muted/30 rounded-lg space-y-3">
              <Label className="font-medium">Order Discount</Label>
              <div className="flex items-center gap-3">
                <Select value={discountType} onValueChange={(v: any) => setDiscountType(v)}>
                  <SelectTrigger className="w-[160px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No Discount</SelectItem>
                    <SelectItem value="percentage">Percentage (%)</SelectItem>
                    <SelectItem value="flat">Flat Amount (₹)</SelectItem>
                  </SelectContent>
                </Select>
                {discountType !== 'none' && (
                  <div className="flex items-center gap-1">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      max={discountType === 'percentage' ? '100' : undefined}
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                      className="w-24"
                    />
                    {discountType === 'percentage' ? <Percent className="h-4 w-4 text-muted-foreground" /> : <IndianRupee className="h-4 w-4 text-muted-foreground" />}
                  </div>
                )}
                {discountAmount > 0 && (
                  <span className="text-sm text-destructive font-medium">
                    −{formatCurrency(discountAmount)}
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-between items-center p-4 bg-muted/50 rounded-lg">
            <div>
              <p className="text-sm text-muted-foreground">Original Total</p>
              <p className="font-medium">{formatCurrency(order.total_amount)}</p>
            </div>
            <div className="text-center">
              <p className="text-sm text-muted-foreground">Subtotal</p>
              <p className="font-medium">{formatCurrency(subtotal)}</p>
            </div>
            {discountAmount > 0 && (
              <div className="text-center">
                <p className="text-sm text-muted-foreground">Discount</p>
                <p className="font-medium text-destructive">−{formatCurrency(discountAmount)}</p>
              </div>
            )}
            <div className="text-right">
              <p className="text-sm text-muted-foreground">New Total</p>
              <p className="text-xl font-bold text-primary">{formatCurrency(newTotal)}</p>
            </div>
          </div>

          {!order.weight_finalized && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
              <AlertCircle className="h-4 w-4 mt-0.5 flex-shrink-0" />
              <p className="text-sm">
                Once finalized, you can convert this order to a sale and generate the invoice with the actual weights.
              </p>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            {order.weight_finalized && !correctionMode && (
              <Button variant="outline" onClick={() => setCorrectionMode(true)}>
                <Scale className="h-4 w-4 mr-2" />
                Correct Weights
              </Button>
            )}
            {(!order.weight_finalized || correctionMode) && (
              <Button 
                onClick={() => {
                  // Anything that looks wrong, or a correction to a finalized order, is confirmed first.
                  if (warningCount > 0 || correctionMode) { setConfirmOpen(true); return; }
                  updateItemsMutation.mutate();
                }}
                disabled={updateItemsMutation.isPending}
              >
                {updateItemsMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Check className="h-4 w-4 mr-2" />
                    {order.weight_finalized ? 'Save Correction' : 'Finalize Weights'}
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
          <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{warningCount > 0 ? 'Please check these numbers' : 'Save correction?'}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                {warningCount > 0 && (
                  <ul className="space-y-2">
                    {(orderItems || []).filter((i) => warnings[i.id]).map((i) => (
                      <li key={i.id}>
                        <span className="font-medium text-foreground">{i.product_name}</span>
                        {warnings[i.id].map((w) => <span key={w} className="block text-amber-700">{w}</span>)}
                      </li>
                    ))}
                  </ul>
                )}
                {correctionMode && (
                  <p>This order is already finalized and may have been invoiced. Saving updates the order total and the vendor purchase order.</p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Go back and fix</AlertDialogCancel>
            <AlertDialogAction onClick={() => { setConfirmOpen(false); updateItemsMutation.mutate(); }}>
              {warningCount > 0 ? 'Save anyway' : 'Save correction'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

import { istDateString } from '@/lib/live-rate';
import { splitGstInclusive, BUSINESS_STATE_FALLBACK } from '@/lib/gst-inclusive';
import { isSeafood, useSeafoodDayPrices } from '@/lib/seafood-availability';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { vendorsForProduct } from '@/lib/vendor-mapping';
import { gstTypeToUi, resolveGst } from '@/lib/gst-ui';
import { QuantityInput } from '@/components/admin/QuantityInput';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Checkbox } from '@/components/ui/checkbox';
import { Plus, Trash2, Loader2, PackagePlus, Percent, IndianRupee, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { formatCurrency } from '@/lib/currency';
import { BuildingAutocomplete } from './BuildingAutocomplete';
import { FlatAutocomplete } from './FlatAutocomplete';
import { useOrderPricing } from '@/lib/seafood-rate';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Info } from 'lucide-react';
import { useEntryCheckGate } from './EntryCheckGate';

interface OrderLineItem {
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
  is_custom?: boolean;
  unit_type?: 'weight_based' | 'unit_based';
  category?: string;
  sku?: string;
  save_to_catalog?: boolean;
}

interface NewOrderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prefill?: {
    customerEmail?: string;
    customerPhone?: string;
    buildingName?: string;
    flatNumber?: string;
    shippingAddress?: string;
    shippingCity?: string;
    shippingPostalCode?: string;
    placeOfSupply?: string;
    lineItems?: OrderLineItem[];
  } | null;
}

const INDIAN_STATES = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' },
  { code: '22', name: 'Chhattisgarh' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '32', name: 'Kerala' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
];


const defaultCustomItem: Omit<OrderLineItem, 'product_id'> & { product_id: null } = {
  product_id: null,
  product_name: '',
  quantity: 1,
  unit_price: 0,
  vendor_cost: 0,
  hsn_code: '',
  gst_type: 'Exempt',
  gst_rate: 0,
  vendor_id: null,
  is_custom: true,
  unit_type: 'weight_based',
  category: '',
  sku: '',
  save_to_catalog: false,
};

export function NewOrderDialog({ open, onOpenChange, prefill }: NewOrderDialogProps) {
  const queryClient = useQueryClient();
  
  // Customer details
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [buildingName, setBuildingName] = useState('');
  const [flatNumber, setFlatNumber] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [shippingCity, setShippingCity] = useState('');
  const [shippingPostalCode, setShippingPostalCode] = useState('');
  const [placeOfSupply, setPlaceOfSupply] = useState('29');
  // The day the order is for. Seafood is offered only if the sheet has a price for this day.
  const [deliveryDate, setDeliveryDate] = useState(istDateString());
  const [notes, setNotes] = useState('');
  const [discountType, setDiscountType] = useState<'none' | 'percentage' | 'flat'>('none');
  const [discountValue, setDiscountValue] = useState('0');
  const [shippingCost, setShippingCost] = useState('0');
  
  // Line items
  const [lineItems, setLineItems] = useState<OrderLineItem[]>([
    { product_id: null, product_name: '', quantity: 1, unit_price: 0, vendor_cost: 0, hsn_code: '', gst_type: 'Exempt', gst_rate: 0, vendor_id: null }
  ]);

  const livePricing = useOrderPricing();


  // Custom item dialog
  const [customItemOpen, setCustomItemOpen] = useState(false);
  const [customItemData, setCustomItemData] = useState<OrderLineItem>({ ...defaultCustomItem });

  // Fetch products
  const { data: products } = useQuery({
    queryKey: ['products'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('products')
        .select('*')
        .order('name');
      if (error) throw error;
      return data;
    }
  });

  const { data: seafoodPrices } = useSeafoodDayPrices(deliveryDate);
  const seafoodPriceFor = (p: any) => (isSeafood(p, categories as any) ? seafoodPrices?.get(p.id) ?? null : undefined);

  // Only products marked "Show in New Order dropdown" (and active) are offered; seafood also needs
  // a price on the sheet for the delivery date. A line that already holds a product keeps it.
  const orderFormProducts = (currentId?: string | null) =>
    (products || []).filter((p: any) => {
      if (p.id === currentId) return true;
      if (p.is_active === false) return false;
      const fish = seafoodPriceFor(p);
      if (fish !== undefined) return fish !== null;
      return p.show_in_order_form !== false;
    });

  // Fetch categories for custom item
  const { data: categories } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('categories')
        .select('*')
        .eq('is_active', true)
        .order('name');
      if (error) throw error;
      return data;
    }
  });

  const prefillApplied = useRef<unknown>(null);
  // Prefill from a "Repeat Order" action — only applies when the dialog opens with data
  useEffect(() => {
    if (!open) { prefillApplied.current = null; return; }
    if (prefill && prefillApplied.current !== prefill && livePricing.ready && products && categories) {
      prefillApplied.current = prefill; // once per opening, so a background refresh can't wipe edits
      setCustomerEmail(prefill.customerEmail || '');
      setCustomerPhone(prefill.customerPhone || '');
      setBuildingName(prefill.buildingName || '');
      setFlatNumber(prefill.flatNumber || '');
      setShippingAddress(prefill.shippingAddress || '');
      setShippingCity(prefill.shippingCity || '');
      setShippingPostalCode(prefill.shippingPostalCode || '');
      setPlaceOfSupply(prefill.placeOfSupply || '29');
      if (prefill.lineItems && prefill.lineItems.length > 0) {
        setLineItems(repriceRepeatLines(prefill.lineItems));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prefill, livePricing.ready, products, categories]);

  // Fetch business settings
  const { data: businessSettings } = useQuery({
    queryKey: ['business-settings'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('business_settings')
        .select('*')
        .limit(1)
        .single();
      if (error) throw error;
      return data;
    }
  });

  // Fetch vendors
  const { data: vendors } = useQuery({
    queryKey: ['vendors-active'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('vendors')
        .select('*')
        .eq('status', 'active')
        .order('name');
      if (error) throw error;
      return data;
    }
  });

  // Fetch vendor-product mappings for auto-assigning preferred vendor
  const { data: vendorProducts } = useQuery({
    queryKey: ['vendor-products-all'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('vendor_products')
        .select('*')
        .order('is_preferred_vendor', { ascending: false });
      if (error) throw error;
      return data;
    }
  });

  
  const resetForm = () => {
    setCustomerEmail('');
    setCustomerPhone('');
    setBuildingName('');
    setFlatNumber('');
    setShippingAddress('');
    setShippingCity('');
    setShippingPostalCode('');
    setPlaceOfSupply('29');
    setDeliveryDate(istDateString());
    setNotes('');
    setDiscountType('none');
    setDiscountValue('0');
    setShippingCost('0');
    setLineItems([{ product_id: null, product_name: '', quantity: 1, unit_price: 0, vendor_cost: 0, hsn_code: '', gst_type: 'Exempt', gst_rate: 0, vendor_id: null }]);
  };

  const addLineItem = () => {
    setLineItems([...lineItems, { product_id: null, product_name: '', quantity: 1, unit_price: 0, vendor_cost: 0, hsn_code: '', gst_type: 'Exempt', gst_rate: 0, vendor_id: null }]);
  };

  const removeLineItem = (index: number) => {
    if (lineItems.length > 1) {
      setLineItems(lineItems.filter((_, i) => i !== index));
    }
  };

  const updateLineItem = (index: number, field: keyof OrderLineItem, value: any) => {
    const updated = [...lineItems];
    updated[index] = { ...updated[index], [field]: value };
    setLineItems(updated);
  };

  // Repeat Order keeps item names but re-prices M N Broilers live-rate lines from today's rate.
  // With no rate set, those lines are cleared to 0 rather than silently carrying an old price.
  const repriceRepeatLines = (lines: OrderLineItem[]): OrderLineItem[] => {
    let missingRate = false;
    const repriced = lines.map((line0) => {
      // Repeat uses today's selling price and the current category GST, not the old order's.
      const product = line0.product_id ? products?.find((p) => p.id === line0.product_id) : null;
      const line = product
        ? { ...line0, unit_price: Number(product.price) || line0.unit_price, ...resolveGst(product as any, categories as any) }
        : line0;
      const quote = livePricing.priceFor(line.vendor_id, line.product_id);
      if (!quote.hasRule) return line;
      if (quote.price == null) {
        missingRate = true;
        return { ...line, vendor_cost: 0 };
      }
      return { ...line, vendor_cost: quote.price };
    });
    if (missingRate) {
      toast.warning("Today's live rate isn't set, so live-rate buying prices were cleared. Set it under Chicken Rate or Mutton Rate, then repeat the order again.");
    }
    return repriced;
  };

  // Switching a line to a vendor with a live-rate rule re-prices it from today's rate;
  // any other vendor leaves the buying price exactly as entered.
  const changeLineVendor = (index: number, vendorId: string | null) => {
    const updated = [...lineItems];
    const item = updated[index];
    let vendorCost = item.vendor_cost;
    const quote = livePricing.priceFor(vendorId, item.product_id);
    if (quote.price != null) vendorCost = quote.price;
    updated[index] = { ...item, vendor_id: vendorId, vendor_cost: vendorCost };
    setLineItems(updated);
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
    const product = products?.find(p => p.id === productId);
    if (product) {
      // Find preferred vendor for this product
      const preferredVp = vendorProducts?.find(vp => vp.product_id === productId && vp.is_preferred_vendor);
      const anyVp = vendorProducts?.find(vp => vp.product_id === productId);
      const autoVendorId = preferredVp?.vendor_id || anyVp?.vendor_id || null;

      const vendorCost = preferredVp?.cost_price || anyVp?.cost_price || 0;
      const yieldMul = Number((product as any).yield_multiplier) || 1;
      const isProcessed = !!(product as any).is_processed;
      const finalVendorCost = isProcessed ? Number((vendorCost * yieldMul).toFixed(2)) : vendorCost;
      // Live-rate pricing: where the vendor-product has a rule (M N Broilers chicken), the buying
      // price follows today's live rate. It stays editable in the Vendor Cost column.
      let resolvedVendorCost = finalVendorCost;
      const liveQuote = livePricing.priceFor(autoVendorId, productId);
      if (liveQuote.hasRule) {
        if (liveQuote.price != null) resolvedVendorCost = liveQuote.price;
        else toast.warning("Today's live rate isn't set. Enter it under Chicken Rate or Mutton Rate to auto-fill buying prices.");
      }
      const updated = [...lineItems];
      updated[index] = {
        product_id: product.id,
        product_name: product.name,
        // Unit items with a minimum (eggs: 12) start there; any whole number can still be entered.
        quantity: (() => {
          const q = lineItems[index].quantity || 1;
          const unitMin = (product as any).pricing_model === 'unit_based' ? Number((product as any).min_order_qty) || 0 : 0;
          return unitMin > 1 && q <= 1 ? unitMin : q;
        })(),
        // Seafood takes the delivery day's selling price from the sheet.
        unit_price: seafoodPriceFor(product)?.selling ?? product.price,
        vendor_cost: resolvedVendorCost,
        ...resolveGst(product as any, categories as any),
        vendor_id: autoVendorId,
      };
      setLineItems(updated);
    }
  };

  // Custom item handlers
  const openCustomItemDialog = () => {
    setCustomItemData({ ...defaultCustomItem });
    setCustomItemOpen(true);
  };

  const validateCustomItem = (): string | null => {
    if (!customItemData.product_name.trim()) return 'Product name is required';
    if (customItemData.unit_price < 0) return 'Unit price cannot be negative';
    if (customItemData.gst_type === 'Taxable' && (customItemData.gst_rate < 0 || customItemData.gst_rate > 28)) {
      return 'GST rate must be between 0 and 28';
    }
    if (customItemData.save_to_catalog && !customItemData.category) {
      return 'Category is required when saving to catalog';
    }
    return null;
  };

  const addCustomItem = () => {
    const error = validateCustomItem();
    if (error) {
      toast.error(error);
      return;
    }

    const newItem: OrderLineItem = {
      product_id: null,
      product_name: customItemData.product_name.trim(),
      quantity: customItemData.quantity,
      unit_price: customItemData.unit_price,
      vendor_cost: customItemData.vendor_cost,
      hsn_code: customItemData.hsn_code,
      gst_type: customItemData.gst_type,
      gst_rate: customItemData.gst_type === 'Taxable' ? customItemData.gst_rate : 0,
      vendor_id: customItemData.vendor_id,
      is_custom: true,
      unit_type: customItemData.unit_type,
      category: customItemData.category,
      sku: customItemData.sku,
      save_to_catalog: customItemData.save_to_catalog,
    };

    // Replace the first empty line item or append
    const firstEmptyIndex = lineItems.findIndex(li => !li.product_name && !li.product_id);
    if (firstEmptyIndex >= 0) {
      const updated = [...lineItems];
      updated[firstEmptyIndex] = newItem;
      setLineItems(updated);
    } else {
      setLineItems([...lineItems, newItem]);
    }

    setCustomItemOpen(false);
    toast.success('Custom item added');
  };

  // Calculate if IGST applies
  // Karnataka (29) when the business state isn't set, so local orders get CGST + SGST, not IGST.
  const isIGST = (businessSettings?.state_code || BUSINESS_STATE_FALLBACK) !== placeOfSupply;

  // Calculate GST for each line item
  // Rates include GST: the line costs quantity × rate, and the GST is the part of it worked out here.
  const calculateLineGST = (item: OrderLineItem) =>
    splitGstInclusive(item.quantity * item.unit_price, item.gst_type, item.gst_rate, isIGST);

  // Calculate totals
  const orderTotals = lineItems.reduce((acc, item) => {
    const gst = calculateLineGST(item);
    return {
      taxableValue: acc.taxableValue + gst.taxableValue,
      cgst: acc.cgst + gst.cgst,
      sgst: acc.sgst + gst.sgst,
      igst: acc.igst + gst.igst,
      total: acc.total + gst.total
    };
  }, { taxableValue: 0, cgst: 0, sgst: 0, igst: 0, total: 0 });

  // Discount calculation
  const discountAmount = useMemo(() => {
    const val = parseFloat(discountValue) || 0;
    if (discountType === 'percentage') return Math.min((orderTotals.total * val) / 100, orderTotals.total);
    if (discountType === 'flat') return Math.min(val, orderTotals.total);
    return 0;
  }, [discountType, discountValue, orderTotals.total]);

  const finalTotal = orderTotals.total - discountAmount;

  const createOrderMutation = useMutation({
    mutationFn: async () => {
      // Validate
      if (lineItems.every(item => !item.product_name)) {
        throw new Error('Please add at least one item');
      }

      // Save custom items to catalog if requested
      const itemsToSave = lineItems.filter(item => item.is_custom && item.save_to_catalog && item.product_name);
      const gstTypeToDb = (t: string) => t === 'Nil-rated' ? 'nil' : t.toLowerCase();
      for (const item of itemsToSave) {
        const { data: newProduct, error: productError } = await supabase
          .from('products')
          .insert({
            name: item.product_name,
            category: item.category || 'Uncategorized',
            price: item.unit_price,
            unit: item.unit_type === 'unit_based' ? 'piece' : 'kg',
            pricing_model: item.unit_type || 'weight_based',
            hsn_code: item.hsn_code || null,
            gst_type: gstTypeToDb(item.gst_type),
            gst_rate: item.gst_rate,
            sku: item.sku || null,
            is_published: false, // Draft status
            in_stock: true,
          })
          .select()
          .single();

        if (productError) {
          console.error('Failed to save custom item to catalog:', productError);
          toast.error(`Failed to save "${item.product_name}" to catalog`);
        } else if (newProduct) {
          // Link the product_id so order_item references it
          item.product_id = newProduct.id;
        }
      }

      // Create order
      const { data: order, error: orderError } = await supabase
        .from('orders')
        .insert({
          customer_email: customerEmail || null,
          phone: customerPhone || null,
          building_name: buildingName || null,
          flat_number: flatNumber || null,
          shipping_address: shippingAddress || null,
          shipping_city: shippingCity || null,
          shipping_postal_code: shippingPostalCode || null,
          place_of_supply: placeOfSupply,
          is_igst: isIGST,
          delivery_date: deliveryDate || istDateString(),
          is_preorder: !!deliveryDate && deliveryDate > istDateString(),
          notes: notes || null,
          total_amount: Math.round(finalTotal), // whole rupees; the invoice shows the round-off
          status: 'pending',
          discount_type: discountType,
          discount_value: parseFloat(discountValue) || 0,
          discount_amount: discountAmount,
          shipping_cost: parseFloat(shippingCost) || 0,
        })
        .select()
        .single();

      if (orderError) throw orderError;

      // Create order items
      const orderItems = lineItems
        .filter(item => item.product_name)
        .map(item => {
          const gst = calculateLineGST(item);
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
            igst_amount: gst.igst
          };
        });

      const { error: itemsError } = await supabase
        .from('order_items')
        .insert(orderItems);

      if (itemsError) throw itemsError;


      return order;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'purchase-orders'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'purchase-order-stats'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.success('Order created successfully.');
      resetForm();
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error('Failed to create order: ' + error.message);
    }
  });

  const entryGate = useEntryCheckGate('New order');
  const handleSubmit = async () => {
    const ok = await entryGate.confirm(
      lineItems
        .filter((l) => l.product_name && l.quantity > 0)
        .map((l) => ({
          product_name: l.product_name,
          quantity: l.quantity,
          unit_price: l.unit_price,
          unit_cost: l.vendor_cost || null,
          vendor_id: l.vendor_id,
          vendor_name: vendors?.find((v: any) => v.id === l.vendor_id)?.name ?? null,
        })),
      { ref: [flatNumber, buildingName].filter(Boolean).join(' ') || customerPhone || undefined },
    );
    if (!ok) return;
    createOrderMutation.mutate();
  };

  return (
    <>
    <Dialog open={open} onOpenChange={(isOpen) => {
      if (!isOpen) resetForm();
      onOpenChange(isOpen);
    }}>
      <DialogContent className="max-w-[min(96vw,1200px)] max-h-[92dvh] overflow-y-auto gap-3 p-4 sm:p-5">
        <DialogHeader>
          <DialogTitle>Create New Order</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Customer & address: two compact rows instead of five stacked sections */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-3 gap-y-2">
            <div className="space-y-1">
              <Label className="text-xs">Customer Email</Label>
              <Input className="h-9" type="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} placeholder="customer@example.com" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Phone Number</Label>
              <Input className="h-9" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="+91 9876543210" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Building / Apartment</Label>
              <BuildingAutocomplete value={buildingName} onChange={setBuildingName} flatNumber={flatNumber} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Flat / House No.</Label>
              <FlatAutocomplete value={flatNumber} onChange={setFlatNumber} buildingName={buildingName} onBuildingMatch={setBuildingName} />
            </div>
            <div className="space-y-1 col-span-2 lg:col-span-1">
              <Label className="text-xs">Street / Area</Label>
              <Input className="h-9" value={shippingAddress} onChange={(e) => setShippingAddress(e.target.value)} placeholder="Street address, area" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">City</Label>
              <Input className="h-9" value={shippingCity} onChange={(e) => setShippingCity(e.target.value)} placeholder="City" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Postal Code</Label>
              <Input className="h-9" value={shippingPostalCode} onChange={(e) => setShippingPostalCode(e.target.value)} placeholder="560001" />
            </div>
            <div className="space-y-1 col-span-2 lg:col-span-1">
              <Label className="text-xs">Place of Supply (State)</Label>
              <Select value={placeOfSupply} onValueChange={setPlaceOfSupply}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {INDIAN_STATES.map((state) => (
                    <SelectItem key={state.code} value={state.code}>
                      {state.code} - {state.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Delivery date</Label>
              <Input className="h-9" type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} />
            </div>
          </div>
          {businessSettings && (
            <p className="text-xs text-muted-foreground -mt-2">
              Business State: {businessSettings.state_code} - {businessSettings.state_name} |
              {isIGST ? ' IGST applicable (Inter-state)' : ' CGST/SGST applicable (Intra-state)'}
            </p>
          )}

          {/* Line Items */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-medium text-sm">Order Items</h3>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={openCustomItemDialog}>
                  <PackagePlus className="h-4 w-4 mr-1" /> Add Custom Item
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={addLineItem}>
                  <Plus className="h-4 w-4 mr-1" /> Add Item
                </Button>
              </div>
            </div>

            <div className="border rounded-lg overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="min-w-[180px]">Product</TableHead>
                    <TableHead className="w-[140px]">Vendor</TableHead>
                    <TableHead className="w-[84px]">Qty</TableHead>
                    <TableHead className="w-[84px]">Sell ₹</TableHead>
                    <TableHead className="w-[84px]">Cost ₹</TableHead>
                    <TableHead className="w-[150px]">GST / HSN</TableHead>
                    <TableHead className="w-[90px] text-right">Total</TableHead>
                    <TableHead className="w-[36px] px-1"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lineItems.map((item, index) => {
                    const lineTotal = calculateLineGST(item).total;
                    const isCustom = item.is_custom;
                    return (
                      <TableRow key={index}>
                        <TableCell>
                          {isCustom ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm truncate max-w-[140px]">{item.product_name}</span>
                              <Badge variant="secondary" className="text-xs shrink-0">Custom</Badge>
                            </div>
                          ) : (
                            <Select
                              value={item.product_id || ''}
                              onValueChange={(value) => selectProduct(index, value)}
                            >
                              <SelectTrigger className="text-xs h-8">
                                <SelectValue placeholder="Select product" />
                              </SelectTrigger>
                              <SelectContent>
                                {orderFormProducts(item.product_id).map((product) => (
                                  <SelectItem key={product.id} value={product.id} className="text-xs">
                                    {product.name} - ₹{seafoodPriceFor(product)?.selling ?? product.price}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                          {!isCustom && item.product_id && (() => {
                            const p = products?.find((x) => x.id === item.product_id);
                            return p && seafoodPriceFor(p) === null ? (
                              <p className="text-[10px] text-amber-700 mt-0.5">No seafood price for {deliveryDate}</p>
                            ) : null;
                          })()}
                          {/* A customer's cut carries over on Repeat Order; it isn't entered here */}
                          {item.cut_note && (
                            <p className="mt-1 text-xs font-medium text-primary">{item.cut_note}</p>
                          )}
                        </TableCell>
                        <TableCell>
                          <Select
                            value={item.vendor_id || 'none'}
                            onValueChange={(value) => changeLineVendor(index, value === 'none' ? null : value)}
                          >
                            <SelectTrigger className="text-xs h-8">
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
                          {(() => {
                            const isUnitBased = isCustom
                              ? item.unit_type === 'unit_based'
                              : products?.find(p => p.id === item.product_id)?.pricing_model === 'unit_based';
                            return (
                              <QuantityInput
                                unitBased={!!isUnitBased}
                                value={item.quantity}
                                onChange={(q) => updateLineItem(index, 'quantity', q)}
                                className="w-20 h-8 text-xs"
                              />
                            );
                          })()}
                        </TableCell>
                        <TableCell>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.unit_price}
                            onChange={(e) => updateLineItem(index, 'unit_price', parseFloat(e.target.value) || 0)}
                            className="w-20 h-8 text-xs"
                          />
                        </TableCell>
                        <TableCell>
                          {(() => {
                            const prod = products?.find(p => p.id === item.product_id) as any;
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
                                  min="0"
                                  step="0.01"
                                  value={item.vendor_cost}
                                  onChange={(e) => updateLineItem(index, 'vendor_cost', parseFloat(e.target.value) || 0)}
                                  className="w-20 h-8 text-xs font-semibold"
                                />
                                {isProcessed && rawCost > 0 && (
                                  <TooltipProvider delayDuration={150}>
                                    <Tooltip>
                                      <TooltipTrigger asChild>
                                        <button
                                          type="button"
                                          onClick={() => updateLineItem(index, 'vendor_cost', suggested)}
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
                          <div className="flex items-center gap-1">
                            <Select
                              value={item.gst_type}
                              onValueChange={(value) => updateLineItem(index, 'gst_type', value)}
                            >
                              <SelectTrigger className="w-[88px] h-8 text-xs px-2">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="Exempt">Exempt</SelectItem>
                                <SelectItem value="Nil-rated">Nil-rated</SelectItem>
                                <SelectItem value="Taxable">Taxable</SelectItem>
                              </SelectContent>
                            </Select>
                            <Input
                              type="number"
                              min="0"
                              max="28"
                              value={item.gst_rate}
                              onChange={(e) => updateLineItem(index, 'gst_rate', parseFloat(e.target.value) || 0)}
                              className="w-12 h-8 text-xs px-1.5"
                              disabled={item.gst_type !== 'Taxable'}
                              title="GST %"
                            />
                          </div>
                          <Input
                            value={item.hsn_code}
                            onChange={(e) => updateLineItem(index, 'hsn_code', e.target.value)}
                            className="mt-1 h-7 w-[140px] text-[11px] px-2"
                            placeholder="HSN"
                          />
                        </TableCell>
                        <TableCell className="text-right font-medium text-sm">
                          ₹{lineTotal.toFixed(2)}
                        </TableCell>
                        <TableCell className="px-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 w-8 p-0"
                            onClick={() => removeLineItem(index)}
                            disabled={lineItems.length === 1}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            <div className="grid gap-3 md:grid-cols-[1fr_18rem]">
              <div className="p-3 bg-muted/30 rounded-lg space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Label className="text-xs font-medium w-24">Discount</Label>
                  <Select value={discountType} onValueChange={(v: any) => setDiscountType(v)}>
                    <SelectTrigger className="w-[150px] h-8 text-xs">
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
                        className="w-24 h-8"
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
                <div className="flex flex-wrap items-center gap-2">
                  <Label className="text-xs font-medium w-24">Shipping cost ₹</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={shippingCost}
                    onChange={(e) => setShippingCost(e.target.value)}
                    className="w-28 h-8"
                    placeholder="0"
                  />
                  <Truck className="h-4 w-4 text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Internal only — not shown on invoice</span>
                </div>
                <Textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Notes (optional): special instructions..."
                  rows={2}
                  className="text-sm"
                />
              </div>
              <div className="space-y-1.5 text-sm self-start">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Taxable Value:</span>
                  <span>₹{orderTotals.taxableValue.toFixed(2)}</span>
                </div>
                {isIGST ? (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">IGST:</span>
                    <span>₹{orderTotals.igst.toFixed(2)}</span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">CGST:</span>
                      <span>₹{orderTotals.cgst.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">SGST:</span>
                      <span>₹{orderTotals.sgst.toFixed(2)}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal:</span>
                  <span>₹{orderTotals.total.toFixed(2)}</span>
                </div>
                {discountAmount > 0 && (
                  <div className="flex justify-between text-destructive">
                    <span>Discount{discountType === 'percentage' ? ` (${discountValue}%)` : ''}:</span>
                    <span>−₹{discountAmount.toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between font-bold border-t pt-2 text-base">
                  <span>Total:</span>
                  <span>₹{finalTotal.toFixed(2)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Actions stay in view at the bottom of the dialog */}
          <div className="sticky -bottom-4 sm:-bottom-5 -mx-4 sm:-mx-5 px-4 sm:px-5 py-3 bg-background border-t flex items-center justify-end gap-2">
            <span className="mr-auto text-sm font-semibold">Total ₹{finalTotal.toFixed(2)}</span>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={createOrderMutation.isPending || entryGate.checking}
            >
              {(createOrderMutation.isPending || entryGate.checking) && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Create Order
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>

    {/* Custom Item Dialog */}
    <Dialog open={customItemOpen} onOpenChange={setCustomItemOpen}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add Custom Item</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Product Name *</Label>
            <Input
              value={customItemData.product_name}
              onChange={(e) => setCustomItemData({ ...customItemData, product_name: e.target.value })}
              placeholder="Enter product name"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Unit Type</Label>
              <Select
                value={customItemData.unit_type || 'weight_based'}
                onValueChange={(value: 'weight_based' | 'unit_based') => setCustomItemData({ ...customItemData, unit_type: value, quantity: value === 'unit_based' ? 1 : customItemData.quantity })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="weight_based">Weight Based (per kg)</SelectItem>
                  <SelectItem value="unit_based">Unit Based (per piece)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Unit Price (₹) *</Label>
              <Input
                type="number"
                min="0"
                step="0.01"
                value={customItemData.unit_price}
                onChange={(e) => setCustomItemData({ ...customItemData, unit_price: parseFloat(e.target.value) || 0 })}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Quantity</Label>
              <QuantityInput
                unitBased={customItemData.unit_type === 'unit_based'}
                value={customItemData.quantity}
                onChange={(q) => setCustomItemData({ ...customItemData, quantity: q })}
              />
            </div>
            <div className="space-y-2">
              <Label>HSN Code</Label>
              <Input
                value={customItemData.hsn_code}
                onChange={(e) => setCustomItemData({ ...customItemData, hsn_code: e.target.value })}
                placeholder="e.g. 0201"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>GST Type</Label>
              <Select
                value={customItemData.gst_type}
                onValueChange={(value) => setCustomItemData({ ...customItemData, gst_type: value, gst_rate: value === 'Taxable' ? customItemData.gst_rate : 0 })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Exempt">Exempt</SelectItem>
                  <SelectItem value="Nil-rated">Nil-rated</SelectItem>
                  <SelectItem value="Taxable">Taxable</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>GST Rate (%)</Label>
              <Input
                type="number"
                min="0"
                max="28"
                value={customItemData.gst_rate}
                onChange={(e) => setCustomItemData({ ...customItemData, gst_rate: parseFloat(e.target.value) || 0 })}
                disabled={customItemData.gst_type !== 'Taxable'}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Category</Label>
              <Select
                value={customItemData.category || ''}
                onValueChange={(value) => setCustomItemData({ ...customItemData, category: value })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select category" />
                </SelectTrigger>
                <SelectContent>
                  {categories?.map((cat) => (
                    <SelectItem key={cat.id} value={cat.name}>
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>SKU (Optional)</Label>
              <Input
                value={customItemData.sku || ''}
                onChange={(e) => setCustomItemData({ ...customItemData, sku: e.target.value })}
                placeholder="e.g. CUST-001"
              />
            </div>
          </div>

          <div className="flex items-center space-x-2 pt-2 border-t">
            <Checkbox
              id="save-to-catalog"
              checked={customItemData.save_to_catalog || false}
              onCheckedChange={(checked) => setCustomItemData({ ...customItemData, save_to_catalog: !!checked })}
            />
            <Label htmlFor="save-to-catalog" className="text-sm font-normal cursor-pointer">
              Save to Catalog (creates a draft product for future reuse)
            </Label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCustomItemOpen(false)}>Cancel</Button>
            <Button onClick={addCustomItem}>
              <PackagePlus className="h-4 w-4 mr-1" /> Add to Order
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    {entryGate.element}
    </>
  );
}

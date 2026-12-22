import { gstTypeToDb } from '@/lib/gst-ui';
import { GST_RATES } from '@/types/gst';
import { isSeafood, useSeafoodDayPrices } from '@/lib/seafood-availability';
import { istDateString } from '@/lib/live-rate';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useState, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { PageFrame, StickyTop } from '@/components/admin/TabbedAdminPage';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import { quantityRules, formatWeight } from '@/lib/weight-utils';
import { Plus, Pencil, Trash2, Loader2, Upload, Image as ImageIcon, X, Search, RotateCcw, ExternalLink, Minimize2 } from 'lucide-react';
import { uploadProductImage, optimiseExistingImages } from '@/lib/image-optimize';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/skeleton';
import { Category } from '@/types/category';
interface ProductForm {
  name: string;
  description: string;
  price: string;
  category: string;
  unit: string;
  in_stock: boolean;
  stock_quantity: string;
  image_url: string;
  hsn_code: string;
  // GST: rates include it. Taxable products keep their own rate; otherwise the category's GST applies.
  gst_type: 'exempt' | 'nil' | 'taxable';
  gst_rate: string;
  is_processed: boolean;
  yield_multiplier: string;
  purchase_price: string;
  // Product Master switches: each independent of the others.
  is_active: boolean;
  is_published: boolean;
  is_orderable: boolean;
  preorder_enabled: boolean;
  show_in_order_form: boolean;
  // Sold by weight (per kg, 500 g steps) or by the unit (eggs), with the storefront's minimum and steps.
  pricing_model: 'weight_based' | 'unit_based';
  min_order_qty: string;
  order_step: string;
  // How customers can ask for it to be cut: the choices (comma-separated) and a "describe your
  // own cut" box.
  cut_options: string;
  custom_cut: boolean;
}

// Which Rate Management tab prices a category.
const rateTabFor = (slug: string | null | undefined) =>
  slug === 'poultry' ? 'chicken' : slug === 'lamb' ? 'mutton' : slug === 'seafood' ? 'seafood' : 'other';

type SwitchField = 'is_published' | 'in_stock' | 'is_orderable' | 'preorder_enabled' | 'show_in_order_form';
const SWITCHES: { field: SwitchField; label: string; short: string }[] = [
  { field: 'is_published', label: 'Show on storefront', short: 'Storefront' },
  { field: 'in_stock', label: 'In stock', short: 'In stock' },
  { field: 'is_orderable', label: 'Available for ordering', short: 'Orderable' },
  { field: 'preorder_enabled', label: 'Accept pre-orders', short: 'Pre-order' },
  { field: 'show_in_order_form', label: 'Show in New Order dropdown', short: 'Order form' },
];

const FILTERS: Record<string, { label: string; test: (p: any) => boolean }> = {
  active: { label: 'Active products', test: (p) => p.is_active !== false },
  hidden: { label: 'Hidden from storefront', test: (p) => p.is_active !== false && !p.is_published },
  out: { label: 'Out of stock', test: (p) => p.is_active !== false && p.in_stock === false },
  notorderable: { label: 'Not orderable', test: (p) => p.is_active !== false && p.is_orderable === false },
  preorder: { label: 'Pre-orders on', test: (p) => p.is_active !== false && p.preorder_enabled },
  // Seafood: whether today's sheet prices it (worked out on screen as p.orderFormToday).
  notinform: { label: 'Not in order form', test: (p) => p.is_active !== false && (p.orderFormToday ?? p.show_in_order_form) === false },
  hsn: { label: 'HSN to check', test: (p) => p.is_active !== false && p.hsn_auto_filled },
  inactive: { label: 'Inactive', test: (p) => p.is_active === false },
  all: { label: 'All products', test: () => true },
};

// Unit items keep their minimum and steps; weight items have none (500 g steps).
const wholeOrNull = (v: string) => {
  const n = Math.floor(Number(v));
  return v.trim() !== '' && n > 0 ? n : null;
};
const cutList = (v: string) => [...new Set(v.split(',').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 8);
// Minimum and steps: grams for weight items (empty = from 1 kg in 50 g steps), a count for unit
// items (empty = 1).
const quantityFields = (data: ProductForm) => ({
  pricing_model: data.pricing_model,
  min_order_qty: wholeOrNull(data.min_order_qty),
  order_step: wholeOrNull(data.order_step),
  cut_options: cutList(data.cut_options).length ? cutList(data.cut_options) : null,
  custom_cut: data.custom_cut,
});

// Units a product can be sold in. Items sold by weight use kg; items sold by count use one of the others.
const PRODUCT_UNITS = ['kg', 'piece', 'box', 'pack', 'dozen', 'tray', 'rack'];

const defaultForm: ProductForm = {
  name: '',
  description: '',
  price: '',
  category: 'lamb',
  unit: 'kg',
  in_stock: true,
  stock_quantity: '0',
  image_url: '',
  hsn_code: '',
  gst_type: 'exempt',
  gst_rate: '0',
  is_processed: false,
  yield_multiplier: '1.0',
  purchase_price: '',
  is_active: true,
  is_published: false,
  is_orderable: true,
  preorder_enabled: false,
  show_in_order_form: true,
  pricing_model: 'weight_based',
  min_order_qty: '',
  order_step: '',
  cut_options: '',
  custom_cut: false,
};

export default function ProductsAdmin({ embedded = false }: { embedded?: boolean } = {}) {
  const queryClient = useQueryClient();
  const [isOpen, setIsOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ProductForm>(defaultForm);
  const [isUploading, setIsUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('active');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [optimising, setOptimising] = useState<string | null>(null);
  const optimiseImages = async () => {
    const list = (products || []).map((p: any) => ({ id: p.id, name: p.name, image_url: p.image_url }));
    setOptimising('Starting…');
    try {
      const r = await optimiseExistingImages(list, (n, total) => setOptimising(`${n} of ${total}`));
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      const saved = r.savedKb > 1024 ? `${(r.savedKb / 1024).toFixed(1)} MB` : `${r.savedKb} KB`;
      toast.success(`Optimised ${r.done} photo(s), saving ${saved}. ${r.skipped} already small.`);
      if (r.failed.length) {
        console.warn('Photos not optimised:', r.failed);
        toast.error(`${r.failed.length} photo(s) couldn't be optimised: ${r.failed.slice(0, 3).map((f) => f.name).join(', ')}${r.failed.length > 3 ? '…' : ''}`);
      }
    } catch (e: any) {
      toast.error('Optimising stopped: ' + (e?.message || e));
    } finally {
      setOptimising(null);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Validate file type
    if (!file.type.startsWith('image/')) {
      toast.error('Please select an image file');
      return;
    }

    // Photos are shrunk before upload, so larger originals are fine.
    if (file.size > 20 * 1024 * 1024) {
      toast.error('Image size must be less than 20MB');
      return;
    }

    setIsUploading(true);
    try {
      // Resized to 1000 px and saved as WebP so the storefront loads quickly.
      const publicUrl = await uploadProductImage(file, form.name || 'product');

      setForm({ ...form, image_url: publicUrl });
      toast.success('Image uploaded successfully');
    } catch (error: any) {
      console.error('Upload error:', error);
      toast.error('Failed to upload image: ' + error.message);
    } finally {
      setIsUploading(false);
      // Reset file input
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const clearImage = () => {
    setForm({ ...form, image_url: '' });
  };
  const { data: products, isLoading } = useQuery({
    queryKey: ['admin', 'products'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('products')
        .select('*')
        .order('name');
      if (error) throw error;
      return data;
    }
  });

  // Fetch categories from database
  const { data: categories } = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('categories')
        .select('*')
        .eq('is_active', true)
        .order('sort_order');
      if (error) throw error;
      return data as Category[];
    }
  });

  const categoryIdFor = (slug: string) => categories?.find((c) => c.slug === slug)?.id ?? null;

  const createMutation = useMutation({
    mutationFn: async (data: ProductForm) => {
      // Prices are set in Rate Management; until then the product shows as "No price yet" and
      // stays off the storefront.
      const { error } = await supabase.from('products').insert({
        name: data.name,
        description: data.description || null,
        price: 0,
        awaiting_daily_price: true,
        category: data.category,
        category_id: categoryIdFor(data.category),
        is_active: data.is_active,
        is_published: data.is_published,
        is_orderable: data.is_orderable,
        preorder_enabled: data.preorder_enabled,
        show_in_order_form: data.show_in_order_form,
        unit: data.unit,
        in_stock: data.in_stock,
        stock_quantity: parseInt(data.stock_quantity) || 0,
        image_url: data.image_url || null,
        hsn_code: data.hsn_code || null,
        gst_type: data.gst_type,
        gst_rate: data.gst_type === 'taxable' ? (parseFloat(data.gst_rate) || 0) : 0,
        is_processed: data.is_processed,
        yield_multiplier: parseFloat(data.yield_multiplier) || 1.0,
        ...quantityFields(data),
      } as any);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.success('Product created. Set its prices in Rate Management.');
      resetForm();
    },
    onError: (error) => {
      toast.error('Failed to create product: ' + error.message);
    }
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: ProductForm }) => {
      // Price is not edited here: it comes from Rate Management.
      const { error } = await supabase.from('products').update({
        name: data.name,
        description: data.description || null,
        category: data.category,
        category_id: categoryIdFor(data.category),
        is_active: data.is_active,
        is_published: data.is_published,
        is_orderable: data.is_orderable,
        preorder_enabled: data.preorder_enabled,
        show_in_order_form: data.show_in_order_form,
        unit: data.unit,
        in_stock: data.in_stock,
        stock_quantity: parseInt(data.stock_quantity) || 0,
        image_url: data.image_url || null,
        hsn_code: data.hsn_code || null,
        gst_type: data.gst_type,
        gst_rate: data.gst_type === 'taxable' ? (parseFloat(data.gst_rate) || 0) : 0,
        is_processed: data.is_processed,
        yield_multiplier: parseFloat(data.yield_multiplier) || 1.0,
        ...quantityFields(data),
      } as any).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      // Rate Management's chicken columns show product names
      queryClient.invalidateQueries({ queryKey: ['chicken-cuts'] });
      toast.success('Product updated successfully');
      resetForm();
    },
    onError: (error) => {
      toast.error('Failed to update product: ' + error.message);
    }
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      // Products are deactivated, never deleted: orders and price history point to them.
      const { error } = await supabase.from('products')
        .update({ is_active: false, is_published: false, show_in_order_form: false } as any).eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.success('Product deactivated. Its orders and price history are kept.');
    },
    onError: (error) => {
      toast.error('Failed to delete product: ' + error.message);
    }
  });

  // One switch on one product; the row updates at once and is checked against the database after.
  const toggleMutation = useMutation({
    mutationFn: async ({ id, field, value }: { id: string; field: SwitchField | 'is_active'; value: boolean }) => {
      const { error } = await supabase.from('products').update({ [field]: value } as any).eq('id', id);
      if (error) throw error;
    },
    onMutate: ({ id, field, value }) => {
      queryClient.setQueryData(['admin', 'products'], (old: any[] | undefined) =>
        old?.map((p) => (p.id === id ? { ...p, [field]: value } : p)));
    },
    onError: (e: Error) => toast.error('Not saved: ' + e.message),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
    },
  });

  // Turn one switch on or off for every product currently listed (after search and filters).
  // Seafood's Order form follows the day's prices, so it's left out of that column.
  const bulkToggle = useMutation({
    mutationFn: async ({ field, value, ids }: { field: SwitchField; value: boolean; ids: string[] }) => {
      for (let i = 0; i < ids.length; i += 200) {
        const { error } = await supabase.from('products').update({ [field]: value } as any).in('id', ids.slice(i, i + 200));
        if (error) throw error;
      }
      return ids.length;
    },
    onSuccess: (n, { field, value }) => {
      toast.success(`${SWITCHES.find((x) => x.field === field)?.short} turned ${value ? 'on' : 'off'} for ${n} product${n === 1 ? '' : 's'}`);
    },
    onError: (e: Error) => toast.error('Not saved: ' + e.message),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
    },
  });
  const bulkTargets = (field: SwitchField) => (visibleProducts as any[])
    .filter((p) => !(field === 'show_in_order_form' && p.orderFormToday !== undefined))
    .map((p) => p.id as string);

  const slugOf = (p: any) => {
    const text = String(p.category || '').toLowerCase();
    return categories?.find((c) => c.id === p.category_id)?.slug
      ?? categories?.find((c) => c.slug.toLowerCase() === text || c.name.toLowerCase() === text)?.slug
      ?? null;
  };
  // Seafood's order-form status follows today's sheet prices rather than the switch.
  const { data: seafoodToday } = useSeafoodDayPrices(istDateString());
  const withOrderForm = useMemo(() => (products || []).map((p: any) =>
    isSeafood(p, categories as any) ? { ...p, orderFormToday: !!seafoodToday?.has(p.id) } : p),
  [products, categories, seafoodToday]);
  const visibleProducts = useMemo(() => withOrderForm.filter((p: any) =>
    FILTERS[statusFilter].test(p)
    && (categoryFilter === 'all' || slugOf(p) === categoryFilter)
    && (!search.trim() || p.name.toLowerCase().includes(search.trim().toLowerCase()))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [withOrderForm, categories, statusFilter, categoryFilter, search]);

  const resetForm = () => {
    setForm(defaultForm);
    setEditingId(null);
    setIsOpen(false);
  };

  const handleEdit = (product: any) => {
    setForm({
      name: product.name,
      description: product.description || '',
      price: product.price.toString(),
      category: slugOf(product) || product.category,
      unit: product.unit,
      in_stock: product.in_stock,
      stock_quantity: (product.stock_quantity || 0).toString(),
      image_url: product.image_url || '',
      hsn_code: product.hsn_code || '',
      gst_type: gstTypeToDb(product.gst_type),
      gst_rate: String(Number(product.gst_rate) || 0),
      is_processed: product.is_processed ?? false,
      yield_multiplier: (product.yield_multiplier ?? 1.0).toString(),
      purchase_price: '',
      is_active: product.is_active ?? true,
      is_published: !!product.is_published,
      is_orderable: product.is_orderable ?? true,
      preorder_enabled: !!product.preorder_enabled,
      show_in_order_form: product.show_in_order_form ?? true,
      pricing_model: product.pricing_model === 'unit_based' ? 'unit_based' : 'weight_based',
      min_order_qty: product.min_order_qty != null ? String(product.min_order_qty) : '',
      order_step: product.order_step != null ? String(product.order_step) : '',
      cut_options: Array.isArray(product.cut_options) ? product.cut_options.join(', ') : '',
      custom_cut: !!product.custom_cut,
    });
    setEditingId(product.id);
    setIsOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name) {
      toast.error('Name is required');
      return;
    }
    {
      const min = wholeOrNull(form.min_order_qty);
      const step = wholeOrNull(form.order_step);
      if ((form.min_order_qty.trim() && !min) || (form.order_step.trim() && !step)) {
        toast.error('Minimum order and steps must be whole numbers above 0');
        return;
      }
      if (min && step && min < step) {
        toast.error(`Minimum order can't be below one step (${form.pricing_model === 'unit_based' ? step : `${step} g`})`);
        return;
      }
    }

    if (editingId) {
      updateMutation.mutate({ id: editingId, data: form });
    } else {
      createMutation.mutate(form);
    }
  };

  const isSubmitting = createMutation.isPending || updateMutation.isPending;

  return (
    <PageFrame embedded={embedded}>
      <div className="space-y-4">
        <StickyTop>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-heading text-3xl font-bold text-foreground">Products</h1>
            <p className="font-body text-muted-foreground">Product details and availability. Prices are set in Rate Management.</p>
          </div>
          <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={optimiseImages}
            disabled={!!optimising || !products?.length}
            title="Shrink every product photo so the storefront loads faster (one-time; new uploads are shrunk automatically)"
          >
            {optimising ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Minimize2 className="h-4 w-4 mr-2" />}
            {optimising ? `Optimising ${optimising}` : 'Optimise photos'}
          </Button>
          <Dialog open={isOpen} onOpenChange={(open) => {
            setIsOpen(open);
            if (!open) resetForm();
          }}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="h-4 w-4 mr-2" />
                Add Product
              </Button>
            </DialogTrigger>
            {/* Header and footer stay put; only the fields scroll, so Save is always in reach */}
            <DialogContent className="max-w-xl max-h-[90dvh] flex flex-col gap-0 p-0 overflow-hidden">
              <DialogHeader className="px-5 pt-5 pb-3 border-b">
                <DialogTitle>{editingId ? 'Edit Product' : 'Add New Product'}</DialogTitle>
              </DialogHeader>
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
                <form id="product-form" onSubmit={handleSubmit} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="name">Name *</Label>
                    <Input
                      id="name"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      required
                    />
                  </div>
                <div className="space-y-2">
                  <Label htmlFor="description">Description</Label>
                  <Textarea
                    id="description"
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    rows={3}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Prices</Label>
                    <div className="flex h-10 items-center text-sm">
                      <Link to={`/admin/rates?tab=${rateTabFor(form.category)}`} className="text-xs text-primary inline-flex items-center gap-1 hover:underline">
                        {editingId ? 'Set in Rate Management' : 'Set in Rate Management after saving'} <ExternalLink className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="unit">Unit</Label>
                    <Select value={form.unit} onValueChange={(v) => setForm({ ...form, unit: v })}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {PRODUCT_UNITS.map((u) => (
                          <SelectItem key={u} value={u}>{u}</SelectItem>
                        ))}
                        {form.unit && !PRODUCT_UNITS.includes(form.unit) && (
                          <SelectItem value={form.unit}>{form.unit} (old)</SelectItem>
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label>Sold by</Label>
                    <Select
                      value={form.pricing_model}
                      onValueChange={(v: 'weight_based' | 'unit_based') =>
                        // grams and counts don't carry over between the two
                        setForm({
                          ...form, pricing_model: v,
                          ...(v !== form.pricing_model ? { min_order_qty: '', order_step: '' } : {}),
                          // keep the unit in step: weight is always kg; switching to count starts at piece
                          ...(v === 'weight_based' ? { unit: 'kg' } : form.unit === 'kg' ? { unit: 'piece' } : {}),
                        })}
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="weight_based">Weight (per kg)</SelectItem>
                        <SelectItem value="unit_based">Unit (per piece)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  {(
                    <>
                      <div className="space-y-2">
                        <Label htmlFor="min_order_qty">Minimum order{form.pricing_model === 'unit_based' ? '' : ' (g)'}</Label>
                        <Input
                          id="min_order_qty"
                          type="number"
                          min="1"
                          step="1"
                          inputMode="numeric"
                          placeholder={form.pricing_model === 'unit_based' ? '1' : '1000'}
                          value={form.min_order_qty}
                          onChange={(e) => setForm({ ...form, min_order_qty: e.target.value })}
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="order_step">Steps of{form.pricing_model === 'unit_based' ? '' : ' (g)'}</Label>
                        <Input
                          id="order_step"
                          type="number"
                          min="1"
                          step="1"
                          inputMode="numeric"
                          placeholder={form.pricing_model === 'unit_based' ? '1' : '50'}
                          value={form.order_step}
                          onChange={(e) => setForm({ ...form, order_step: e.target.value })}
                        />
                      </div>
                    </>
                  )}
                </div>
                {(() => {
                  const rules = quantityRules({
                    pricingModel: form.pricing_model,
                    minOrderQty: wholeOrNull(form.min_order_qty),
                    orderStep: wholeOrNull(form.order_step),
                  });
                  const show = (q: number) => (rules.weight ? formatWeight(q) : String(q));
                  return (
                    <p className="-mt-2 text-xs text-muted-foreground">
                      Customers can order {[0, 1, 2].map((k) => show(rules.min + k * rules.step)).join(', ')}…
                      {' '}Orders you enter in the admin can be any amount.
                    </p>
                  );
                })()}
                <div className="space-y-2">
                  <Label htmlFor="cut_options">Cut choices for customers</Label>
                  <Input
                    id="cut_options"
                    value={form.cut_options}
                    onChange={(e) => setForm({ ...form, cut_options: e.target.value })}
                    placeholder="e.g. Whole uncut, Biryani cut, Curry cut"
                  />
                  <div className="flex items-center gap-2">
                    <Switch
                      id="custom_cut"
                      checked={form.custom_cut}
                      onCheckedChange={(checked) => setForm({ ...form, custom_cut: checked })}
                    />
                    <Label htmlFor="custom_cut" className="font-normal">Let customers describe their own cut</Label>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Separate choices with commas. Leave empty and switched off for items that aren't cut to order.
                    {cutList(form.cut_options).length > 0 && ` Customers will see: ${cutList(form.cut_options).join(' · ')}${form.custom_cut ? ' · their own description' : ''}.`}
                  </p>
                </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="category">Category</Label>
                      <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                        <SelectTrigger>
                          <SelectValue placeholder="Select category" />
                        </SelectTrigger>
                        <SelectContent>
                          {categories?.map((cat) => (
                            <SelectItem key={cat.id} value={cat.slug}>
                              {cat.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="stock_quantity">Stock Qty</Label>
                      <Input
                        id="stock_quantity"
                        type="number"
                        min="0"
                        value={form.stock_quantity}
                        onChange={(e) => setForm({ ...form, stock_quantity: e.target.value })}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="hsn_code">HSN Code</Label>
                    <Input
                      id="hsn_code"
                      value={form.hsn_code}
                      onChange={(e) => setForm({ ...form, hsn_code: e.target.value })}
                      placeholder="e.g., 0201, 0204, 0303"
                    />
                    <p className="text-xs text-muted-foreground">
                      Harmonized System of Nomenclature code for GST classification
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label>GST type</Label>
                      <Select
                        value={form.gst_type}
                        onValueChange={(v) => setForm({ ...form, gst_type: v as ProductForm['gst_type'], gst_rate: v === 'taxable' ? (Number(form.gst_rate) > 0 ? form.gst_rate : '5') : '0' })}
                      >
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="exempt">Exempt</SelectItem>
                          <SelectItem value="nil">Nil-rated</SelectItem>
                          <SelectItem value="taxable">Taxable</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label>GST rate</Label>
                      <Select
                        value={form.gst_rate}
                        onValueChange={(v) => setForm({ ...form, gst_rate: v })}
                        disabled={form.gst_type !== 'taxable'}
                      >
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {(form.gst_type === 'taxable' ? GST_RATES.filter((r) => r > 0) : [0]).map((r) => (
                            <SelectItem key={r} value={String(r)}>{r}%</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <p className="col-span-2 text-xs text-muted-foreground">
                      Prices include GST. Taxable products use the rate set here; otherwise the category's GST setting applies.
                    </p>
                  </div>
                  <div className="space-y-2">
                    <Label>Product Image</Label>
                    
                    {/* Image Preview */}
                    {form.image_url && (
                      <div className="relative w-full h-32 rounded-lg overflow-hidden border bg-muted">
                        <img 
                          src={form.image_url} 
                          alt="Product preview" 
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            (e.target as HTMLImageElement).src = '/placeholder.svg';
                          }}
                        />
                        <Button
                          type="button"
                          variant="destructive"
                          size="icon"
                          className="absolute top-2 right-2 h-6 w-6"
                          onClick={clearImage}
                        >
                          <X className="h-3 w-3" />
                        </Button>
                      </div>
                    )}
                    
                    {/* Upload Button */}
                    <div className="flex gap-2">
                      <input
                        type="file"
                        ref={fileInputRef}
                        onChange={handleImageUpload}
                        accept="image/*"
                        className="hidden"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        className="flex-1"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isUploading}
                      >
                        {isUploading ? (
                          <>
                            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                            Uploading...
                          </>
                        ) : (
                          <>
                            <Upload className="h-4 w-4 mr-2" />
                            Upload Image
                          </>
                        )}
                      </Button>
                    </div>
                    
                    {/* Or enter URL manually */}
                    <div className="relative">
                      <div className="absolute inset-0 flex items-center">
                        <span className="w-full border-t" />
                      </div>
                      <div className="relative flex justify-center text-xs uppercase">
                        <span className="bg-background px-2 text-muted-foreground">Or enter URL</span>
                      </div>
                    </div>
                    <Input
                      value={form.image_url}
                      onChange={(e) => setForm({ ...form, image_url: e.target.value })}
                      placeholder="https://example.com/image.jpg"
                    />
                    <p className="text-xs text-muted-foreground">
                      <ImageIcon className="h-3 w-3 inline mr-1" />
                      Upload an image or paste a direct image URL (not Google Drive links)
                    </p>
                  </div>
                  <div className="rounded-md border border-border p-3 space-y-2">
                    <p className="text-sm font-medium">Availability</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2">
                      {[{ field: 'is_active', label: 'Active' } as const, ...SWITCHES].map(({ field, label }) => (
                        <label key={field} className="flex items-center gap-2 text-sm">
                          <Switch
                            checked={!!form[field]}
                            onCheckedChange={(checked) => setForm({ ...form, [field]: checked })}
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Each switch is independent. Out of stock with pre-orders on still lets customers pre-order; hiding from the storefront doesn't remove it from the order form.
                    </p>
                  </div>
                  <div className="space-y-3 rounded-md border border-border p-3">
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={form.is_processed}
                        onCheckedChange={(checked) => setForm({ ...form, is_processed: checked })}
                      />
                      <Label>Processed Item (yield loss)</Label>
                    </div>
                    {form.is_processed && (
                      <div className="space-y-2">
                        <Label htmlFor="yield_multiplier">Yield Multiplier</Label>
                        <Input
                          id="yield_multiplier"
                          type="number"
                          step="0.01"
                          min="1"
                          value={form.yield_multiplier}
                          onChange={(e) => setForm({ ...form, yield_multiplier: e.target.value })}
                          placeholder="e.g. 1.3"
                        />
                        <p className="text-xs text-muted-foreground">
                          Raw kg required per 1 kg of finished product. Example: Mutton Mince = 1.3 (1.3 kg bone-in → 1 kg mince).
                        </p>
                      </div>
                    )}
                  </div>
                </form>
              </div>
              <div className="flex gap-2 px-5 py-3 border-t bg-background">
                <Button type="button" variant="outline" onClick={resetForm} className="flex-1">
                  Cancel
                </Button>
                <Button type="submit" form="product-form" disabled={isSubmitting} className="flex-1">
                  {isSubmitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  {editingId ? 'Update' : 'Create'}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input className="h-9 w-56 pl-8" placeholder="Search products" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="h-9 w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All categories</SelectItem>
              {categories?.map((c) => <SelectItem key={c.id} value={c.slug}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="h-9 w-52"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(FILTERS).map(([k, f]) => <SelectItem key={k} value={k}>{f.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">{visibleProducts.length} shown</span>
        </div>

        </StickyTop>

        {/* Products Table */}
        <div className="bg-card border border-border rounded-lg overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Category</TableHead>
                {SWITCHES.map((sw) => (
                  <TableHead key={sw.field} className="text-center text-xs whitespace-nowrap px-2">
                    <div>{sw.short}</div>
                    <Popover>
                      <PopoverTrigger asChild>
                        <button type="button" className="text-[10px] font-normal text-primary hover:underline">All on / off</button>
                      </PopoverTrigger>
                      <PopoverContent className="w-56 p-3 text-left" align="center">
                        <p className="text-xs text-muted-foreground mb-2">
                          {sw.short} for the {bulkTargets(sw.field).length} product{bulkTargets(sw.field).length === 1 ? '' : 's'} listed
                          {sw.field === 'show_in_order_form' ? ' (seafood follows its daily price)' : ''}:
                        </p>
                        <div className="flex gap-2">
                          <Button size="sm" className="flex-1" disabled={bulkToggle.isPending || bulkTargets(sw.field).length === 0}
                            onClick={() => bulkToggle.mutate({ field: sw.field, value: true, ids: bulkTargets(sw.field) })}>All on</Button>
                          <Button size="sm" variant="outline" className="flex-1" disabled={bulkToggle.isPending || bulkTargets(sw.field).length === 0}
                            onClick={() => bulkToggle.mutate({ field: sw.field, value: false, ids: bulkTargets(sw.field) })}>All off</Button>
                        </div>
                      </PopoverContent>
                    </Popover>
                  </TableHead>
                ))}
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                [...Array(5)].map((_, i) => (
                  <TableRow key={i}>
                    <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                    <TableCell colSpan={SWITCHES.length}><Skeleton className="h-6 w-full" /></TableCell>
                    <TableCell><Skeleton className="h-8 w-20 ml-auto" /></TableCell>
                  </TableRow>
                ))
              ) : visibleProducts.length > 0 ? (
                visibleProducts.map((product: any) => {
                  const slug = slugOf(product);
                  const inactive = product.is_active === false;
                  return (
                  <TableRow key={product.id} className={inactive ? 'opacity-60' : ''}>
                    <TableCell className="font-medium">
                      {product.name}
                      {inactive && <Badge variant="outline" className="ml-2 text-[10px]">Inactive</Badge>}
                      {product.awaiting_daily_price && <Badge variant="outline" className="ml-2 text-[10px] text-amber-700">No price yet</Badge>}
                      {gstTypeToDb(product.gst_type) === 'taxable' && Number(product.gst_rate) > 0 && <Badge variant="outline" className="ml-2 text-[10px]">GST {Number(product.gst_rate)}%</Badge>}
                      {product.hsn_auto_filled && <Badge variant="outline" className="ml-2 text-[10px] text-amber-700" title="HSN filled automatically; please check">HSN {product.hsn_code}?</Badge>}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {categories?.find((c) => c.slug === slug)?.name || product.category}
                    </TableCell>
                    {SWITCHES.map((sw) => (
                      <TableCell key={sw.field} className="text-center px-2">
                        {sw.field === 'show_in_order_form' && product.orderFormToday !== undefined ? (
                          <span
                            className={`text-[10px] font-medium ${product.orderFormToday ? 'text-green-700' : 'text-muted-foreground'}`}
                            title="Seafood: in the order form on days the seafood sheet prices it"
                          >
                            Auto · {product.orderFormToday ? 'On' : 'Off'}
                          </span>
                        ) : (
                        <Switch
                          checked={!!product[sw.field]}
                          disabled={inactive}
                          aria-label={`${sw.label}: ${product.name}`}
                          onCheckedChange={(checked) => toggleMutation.mutate({ id: product.id, field: sw.field, value: checked })}
                        />
                        )}
                      </TableCell>
                    ))}
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => handleEdit(product)} title="Edit">
                          <Pencil className="h-4 w-4" />
                        </Button>
                        {inactive ? (
                          <Button size="icon" variant="ghost" className="h-8 w-8" title="Reactivate"
                            onClick={() => toggleMutation.mutate({ id: product.id, field: 'is_active', value: true })}>
                            <RotateCcw className="h-4 w-4" />
                          </Button>
                        ) : (
                          <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive hover:text-destructive" title="Deactivate"
                            onClick={() => {
                              if (confirm('Deactivate this product? It disappears from the storefront and order form; its orders and price history are kept.')) {
                                deleteMutation.mutate(product.id);
                              }
                            }}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                  );
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={4 + SWITCHES.length} className="text-center py-8 text-muted-foreground">
                    No products match these filters.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </div>
    </PageFrame>
  );
}

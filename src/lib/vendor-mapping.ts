import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

// Which vendors to offer for a product:
// 1. if any vendor is linked to the product's category (Vendors > Edit > Supplies), only those;
// 2. otherwise those linked to this exact product (Vendors > Products);
// 3. otherwise every vendor, so entry is never blocked.
// The line's current vendor is always kept in the list, so existing lines still show it.

export type CategoryLite = { id: string; name: string };

export function useCategoriesLite() {
  return useQuery({
    queryKey: ['categories-lite'],
    queryFn: async () => {
      const { data, error } = await supabase.from('categories').select('id, name').order('sort_order').order('name');
      if (error) throw error;
      return (data || []) as CategoryLite[];
    },
    staleTime: 10 * 60 * 1000,
  });
}

export function productCategoryId(
  product: { category_id?: string | null; category?: string | null } | null | undefined,
  categories: CategoryLite[] | undefined,
): string | null {
  if (!product) return null;
  if (product.category_id) return product.category_id;
  const name = (product.category || '').trim().toLowerCase();
  if (!name) return null;
  return categories?.find((c) => c.name.trim().toLowerCase() === name)?.id ?? null;
}

export function vendorsForProduct<V extends { id: string; category_ids?: string[] | null }>(opts: {
  productId: string | null | undefined;
  product?: { category_id?: string | null; category?: string | null } | null;
  vendors: V[] | undefined;
  vendorProducts?: { product_id: string; vendor_id: string }[] | null;
  categories?: CategoryLite[];
  currentVendorId?: string | null;
}): V[] {
  const all = opts.vendors || [];
  if (!opts.productId) return all;
  const keepCurrent = (list: V[]) => {
    if (!opts.currentVendorId || list.some((v) => v.id === opts.currentVendorId)) return list;
    const cur = all.find((v) => v.id === opts.currentVendorId);
    return cur ? [...list, cur] : list;
  };

  const catId = productCategoryId(opts.product, opts.categories);
  if (catId) {
    const byCategory = all.filter((v) => (v.category_ids || []).includes(catId));
    if (byCategory.length) return keepCurrent(byCategory);
  }
  const linked = new Set((opts.vendorProducts || []).filter((vp) => vp.product_id === opts.productId).map((vp) => vp.vendor_id));
  const byProduct = all.filter((v) => linked.has(v.id));
  if (byProduct.length) return keepCurrent(byProduct);
  return all;
}

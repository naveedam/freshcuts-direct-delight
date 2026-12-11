import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { mapDbProduct } from '@/hooks/useProducts';
import { Product, CartItem } from '@/types/product';
import { toast } from 'sonner';
import { calculatePrice, quantityRules, snapQuantity, addMoreAmount } from '@/lib/weight-utils';
import { useSeafoodStorefront } from '@/lib/seafood-rate';

interface CartContextType {
  items: CartItem[];
  // Items cut to order (chicken) get their cut in the basket. Adding one again goes onto a line
  // still waiting for its cut, or starts a new line, so several cuts can be ordered, each with
  // its own weight (1.5 kg biryani cut, 500 g curry cut).
  addToCart: (product: Product, quantity?: number) => void;
  removeFromCart: (lineId: string) => void;
  updateQuantity: (lineId: string, quantity: number) => void;
  // The cut for a line ("Curry cut", or "Other" with the cut described in the note).
  setCut: (lineId: string, cut: string | null) => void;
  // Another line of the same item, for a second cut.
  addAnotherCut: (lineId: string) => void;
  setNote: (lineId: string, note: string) => void;
  clearCart: () => void;
  totalItems: number;
  // Total of items whose price is shown right now (excludes seafood while its price is hidden).
  totalPrice: number;
  // Total including hidden seafood at its last known price: stored on the order as an estimate.
  provisionalTotalPrice: number;
  // True when some cart items are seafood whose price is confirmed the next morning.
  hasUnpricedItems: boolean;
  // Lines that can't go to checkout yet: no cut chosen, or "Other" with no description.
  linesNeedingCut: CartItem[];
}

/** The option that means "I'll describe the cut in the note". */
export const OTHER_CUT = 'Other';

/** Items the customer must choose a cut for. */
export const needsCut = (p: Pick<Product, 'cutOptions' | 'customCut'>) => !!(p.cutOptions?.length || p.customCut);

/** A line is ready when it has a cut (and "Other" comes with a description). */
export const lineCutReady = (item: CartItem) =>
  !needsCut(item.product) || (!!item.cut && (item.cut !== OTHER_CUT || !!item.note?.trim()));

/** Kept for callers that identify a basket line. */
export const cartLineKey = (item: { lineId: string }) => item.lineId;

let seq = 0;
const newLineId = () => `l${Date.now().toString(36)}${(seq++).toString(36)}`;

const CartContext = createContext<CartContextType | undefined>(undefined);

// The basket is kept in this browser, so it survives a refresh, a new tab or a typed link, until the
// order is placed or the basket is cleared. A basket untouched for 3 days starts empty. Prices change
// daily, so each saved item is refreshed from the product list when the site opens.
const BASKET_KEY = 'fc-basket-v1';
const BASKET_MAX_AGE = 3 * 24 * 60 * 60 * 1000;

function readBasket(): CartItem[] {
  try {
    const raw = localStorage.getItem(BASKET_KEY);
    if (!raw) return [];
    const saved = JSON.parse(raw);
    if (!saved || !Array.isArray(saved.items) || Date.now() - Number(saved.savedAt) > BASKET_MAX_AGE) {
      localStorage.removeItem(BASKET_KEY);
      return [];
    }
    return saved.items.filter((i: any) => i && i.lineId && i.product?.id && Number(i.quantity) > 0);
  } catch {
    return [];
  }
}

function writeBasket(items: CartItem[]) {
  try {
    if (items.length) localStorage.setItem(BASKET_KEY, JSON.stringify({ savedAt: Date.now(), items }));
    else localStorage.removeItem(BASKET_KEY);
  } catch { /* storage unavailable (private mode): the basket still works until the page closes */ }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>(readBasket);
  const fromOtherTab = useRef(false);

  // Save every change; skip echoing back a change that came from another tab.
  useEffect(() => {
    if (fromOtherTab.current) { fromOtherTab.current = false; return; }
    writeBasket(items);
  }, [items]);

  // Keep open tabs in step.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== BASKET_KEY) return;
      fromOtherTab.current = true;
      setItems(readBasket());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Refresh saved items from the product list: today's price, rules and availability.
  useEffect(() => {
    const saved = readBasket();
    const ids = [...new Set(saved.map((i) => i.product.id))];
    if (!ids.length) return;
    let cancelled = false;
    (async () => {
      const { data, error } = await supabase.from('products').select('*').in('id', ids);
      if (error || cancelled) return;
      const fresh = new Map((data || []).map((p: any) => [p.id, p]));
      setItems((current) => {
        const gone = new Set<string>();
        const next = current.flatMap((item) => {
          const db: any = fresh.get(item.product.id);
          if (!db || db.is_active === false || db.is_published === false) {
            gone.add(item.product.name);
            return [];
          }
          const product = mapDbProduct(db);
          return [{ ...item, product, quantity: snapQuantity(item.quantity, quantityRules(product)) }];
        });
        if (gone.size) toast.info(`${[...gone].join(', ')} ${gone.size === 1 ? 'is' : 'are'} no longer available and ${gone.size === 1 ? 'was' : 'were'} removed from your basket`);
        return next;
      });
    })();
    return () => { cancelled = true; };
  }, []);
  const seafood = useSeafoodStorefront();

  // No quantity given: a new item starts at its minimum (1 kg, or 12 eggs) and "add more" adds
  // 500 g (or one step for unit items). Weight quantities are in grams.
  const addToCart = useCallback((product: Product, quantity?: number) => {
    const rules = quantityRules(product);
    setItems(currentItems => {
      // Cut-to-order items add onto a line still waiting for its cut; others onto their one line.
      const existing = needsCut(product)
        ? currentItems.find(item => item.product.id === product.id && !item.cut)
        : currentItems.find(item => item.product.id === product.id);
      if (existing) {
        toast.success(`Updated ${product.name} in your basket`);
        return currentItems.map(item =>
          item.lineId === existing.lineId
            ? { ...item, product, quantity: snapQuantity(item.quantity + (quantity ?? addMoreAmount(rules)), rules) }
            : item
        );
      }
      toast.success(needsCut(product)
        ? `${product.name} added. Choose how to cut it in your basket.`
        : `${product.name} added to your basket`);
      return [...currentItems, { lineId: newLineId(), product, quantity: snapQuantity(quantity ?? rules.min, rules), cut: null }];
    });
  }, []);

  const removeFromCart = useCallback((lineId: string) => {
    setItems(currentItems => {
      const item = currentItems.find(i => i.lineId === lineId);
      if (item) {
        toast.info(`${item.product.name}${item.cut ? ` (${item.cut})` : ''} removed from your basket`);
      }
      return currentItems.filter(i => i.lineId !== lineId);
    });
  }, []);

  // Going below an item's minimum removes it.
  const updateQuantity = useCallback((lineId: string, quantity: number) => {
    const current = items.find((i) => i.lineId === lineId);
    const rules = current ? quantityRules(current.product) : { min: 1, step: 1, weight: false };
    if (quantity <= 0 || quantity < rules.min) {
      removeFromCart(lineId);
      return;
    }
    setItems(currentItems =>
      currentItems.map(item =>
        item.lineId === lineId
          ? { ...item, quantity: snapQuantity(quantity, quantityRules(item.product)) }
          : item
      )
    );
  }, [items, removeFromCart]);

  // Choosing a cut another line of the same item already has joins the two lines.
  const setCut = useCallback((lineId: string, cut: string | null) => {
    setItems(current => {
      const line = current.find(i => i.lineId === lineId);
      if (!line) return current;
      const twin = cut && cut !== OTHER_CUT
        ? current.find(i => i.lineId !== lineId && i.product.id === line.product.id && i.cut === cut)
        : undefined;
      if (twin) {
        toast.info(`Added to your ${cut} ${line.product.name}`);
        const rules = quantityRules(line.product);
        const note = [twin.note?.trim(), line.note?.trim()].filter(Boolean).join('; ').slice(0, 120);
        return current
          .filter(i => i.lineId !== lineId)
          .map(i => i.lineId === twin.lineId ? { ...i, quantity: snapQuantity(i.quantity + line.quantity, rules), note } : i);
      }
      return current.map(i => (i.lineId === lineId ? { ...i, cut } : i));
    });
  }, []);

  const addAnotherCut = useCallback((lineId: string) => {
    setItems(current => {
      const i = current.findIndex(x => x.lineId === lineId);
      if (i < 0) return current;
      const line = current[i];
      const next = [...current];
      next.splice(i + 1, 0, { lineId: newLineId(), product: line.product, quantity: quantityRules(line.product).min, cut: null });
      return next;
    });
  }, []);

  const setNote = useCallback((lineId: string, note: string) => {
    setItems((current) => current.map((item) =>
      item.lineId === lineId ? { ...item, note: note.slice(0, 120) } : item));
  }, []);

  const clearCart = useCallback(() => {
    setItems([]);
    toast.info('Cart cleared');
  }, []);

  // Basket badge: number of lines (12 eggs is one item, not twelve).
  const totalItems = items.length;
  const lineTotal = (item: CartItem) => {
    const basePrice = calculatePrice(item.product.price, item.quantity, item.product.pricingModel || 'weight_based');
    const gstRate = item.product.gstRate || 0;
    const gstType = item.product.gstType || 'Exempt';
    const gst = (gstType === 'Taxable' && gstRate > 0) ? (basePrice * gstRate) / 100 : 0;
    return basePrice + gst;
  };
  const totalPrice = items.reduce(
    (sum, item) => sum + (seafood.isHidden(item.product.category) ? 0 : lineTotal(item)), 0,
  );
  const provisionalTotalPrice = items.reduce((sum, item) => sum + lineTotal(item), 0);
  const hasUnpricedItems = items.some((item) => seafood.isHidden(item.product.category));
  const linesNeedingCut = items.filter((item) => !lineCutReady(item));

  return (
    <CartContext.Provider value={{
      items,
      addToCart,
      removeFromCart,
      updateQuantity,
      setCut,
      addAnotherCut,
      setNote,
      clearCart,
      totalItems,
      totalPrice,
      provisionalTotalPrice,
      hasUnpricedItems,
      linesNeedingCut,
    }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (context === undefined) {
    throw new Error('useCart must be used within a CartProvider');
  }
  return context;
}

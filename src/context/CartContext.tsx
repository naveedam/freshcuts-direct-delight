import React, { createContext, useContext, useState, useCallback } from 'react';
import { Product, CartItem } from '@/types/product';
import { toast } from 'sonner';
import { calculatePrice, quantityRules, snapQuantity } from '@/lib/weight-utils';
import { useSeafoodStorefront } from '@/lib/seafood-rate';

interface CartContextType {
  items: CartItem[];
  // cut: how the customer wants it cut ("Curry cut", "Fillets - with skin"). The same product with
  // different cuts makes separate basket lines (1.5 kg biryani cut and 500 g curry cut).
  addToCart: (product: Product, quantity?: number, cut?: string | null) => void;
  // A basket line is identified by cartLineKey(item): product plus cut.
  removeFromCart: (lineKey: string) => void;
  updateQuantity: (lineKey: string, quantity: number) => void;
  clearCart: () => void;
  totalItems: number;
  // Total of items whose price is shown right now (excludes seafood while its price is hidden).
  totalPrice: number;
  // Total including hidden seafood at its last known price: stored on the order as an estimate.
  provisionalTotalPrice: number;
  // True when some cart items are seafood whose price is confirmed the next morning.
  hasUnpricedItems: boolean;
}

const cleanCut = (cut?: string | null) => (cut || '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
export const cartLineKey = (item: { product: { id: string }; cut?: string | null }) =>
  `${item.product.id}|${(item.cut || '').toLowerCase()}`;

const CartContext = createContext<CartContextType | undefined>(undefined);

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([]);
  const seafood = useSeafoodStorefront();

  // No quantity given: a new item starts at its minimum (eggs: 12) and "add more" adds one step.
  // Quantities always land on an allowed amount (minimum, then whole steps).
  const addToCart = useCallback((product: Product, quantity?: number, cut?: string | null) => {
    const rules = quantityRules(product);
    const c = cleanCut(cut);
    const key = cartLineKey({ product, cut: c });
    const label = c ? `${product.name} (${c})` : product.name;
    setItems(currentItems => {
      const existingItem = currentItems.find(item => cartLineKey(item) === key);
      
      if (existingItem) {
        toast.success(`Updated ${label} in your basket`);
        return currentItems.map(item =>
          cartLineKey(item) === key
            ? { ...item, product, quantity: snapQuantity(item.quantity + (quantity ?? rules.step), rules) }
            : item
        );
      }
      
      toast.success(`${label} added to your basket`);
      return [...currentItems, { product, quantity: snapQuantity(quantity ?? rules.min, rules), cut: c }];
    });
  }, []);

  const removeFromCart = useCallback((lineKey: string) => {
    setItems(currentItems => {
      const item = currentItems.find(i => cartLineKey(i) === lineKey);
      if (item) {
        toast.info(`${item.product.name}${item.cut ? ` (${item.cut})` : ''} removed from your basket`);
      }
      return currentItems.filter(i => cartLineKey(i) !== lineKey);
    });
  }, []);

  // Going below an item's minimum removes it.
  const updateQuantity = useCallback((lineKey: string, quantity: number) => {
    const current = items.find((i) => cartLineKey(i) === lineKey);
    const rules = current ? quantityRules(current.product) : { min: 1, step: 1 };
    if (quantity <= 0 || quantity < rules.min) {
      removeFromCart(lineKey);
      return;
    }
    
    setItems(currentItems =>
      currentItems.map(item =>
        cartLineKey(item) === lineKey
          ? { ...item, quantity: snapQuantity(quantity, quantityRules(item.product)) }
          : item
      )
    );
  }, [items, removeFromCart]);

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

  return (
    <CartContext.Provider value={{
      items,
      addToCart,
      removeFromCart,
      updateQuantity,
      clearCart,
      totalItems,
      totalPrice,
      provisionalTotalPrice,
      hasUnpricedItems,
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

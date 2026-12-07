import { Link } from 'react-router-dom';
import { Layout } from '@/components/layout/Layout';
import { Button } from '@/components/ui/button';
import { useCart } from '@/context/CartContext';
import { Minus, Plus, Trash2, ShoppingBag, ArrowRight } from 'lucide-react';
import { formatQuantityDisplay, getPriceUnitLabel, calculatePrice, isWeightBased, quantityRules, quantityRulesNote } from '@/lib/weight-utils';
import { formatRate } from '@/lib/currency';
import { needsCut, lineCutReady, OTHER_CUT } from '@/context/CartContext';
import { QuantityStepper } from '@/components/products/QuantityStepper';
import { useSeafoodStorefront } from '@/lib/seafood-rate';
import { SeafoodPriceNote } from '@/components/products/SeafoodPriceNote';

const CartPage = () => {
  const { items, updateQuantity, removeFromCart, setNote, setCut, addAnotherCut, totalPrice, clearCart, hasUnpricedItems, linesNeedingCut } = useCart();
  const seafood = useSeafoodStorefront();
  const shippingThreshold = 2000;
  const hasFreeShipping = totalPrice >= shippingThreshold;
  const shippingCost = hasFreeShipping ? 0 : 99;
  const orderTotal = totalPrice + shippingCost;

  if (items.length === 0) {
    return (
      <Layout>
        <div className="container mx-auto px-4 py-20 text-center">
          <div className="max-w-md mx-auto">
            <div className="w-20 h-20 bg-muted rounded-full flex items-center justify-center mx-auto mb-6">
              <ShoppingBag className="h-10 w-10 text-muted-foreground" />
            </div>
            <h1 className="font-heading text-3xl font-bold text-foreground mb-4">
              Your Cart is Empty
            </h1>
            <p className="font-body text-muted-foreground mb-8">
              Looks like you haven't added any products yet. Start exploring our premium selection!
            </p>
            <Link to="/">
              <Button variant="hero" size="lg">
                Start Shopping
                <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            </Link>
          </div>
        </div>
      </Layout>
    );
  }


  return (
    <Layout>
      <div className="container mx-auto px-4 py-8 md:py-12">
        <h1 className="font-heading text-3xl md:text-4xl font-bold text-foreground mb-8">
          Shopping Cart
        </h1>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Cart Items */}
          <div className="lg:col-span-2 space-y-4">
            {/* Items */}
            {items.map((line) => {
              const { lineId, product, quantity, cut, note } = line;
              const cutting = needsCut(product);
              const missing = cutting && !lineCutReady(line);
              const other = cut === OTHER_CUT;
              return (
              <div 
                key={lineId}
                id={`line-${lineId}`}
                className={`flex flex-wrap gap-4 p-4 bg-card rounded-xl border ${missing ? 'border-primary' : 'border-border'}`}
              >
                {/* Image */}
                <div className="w-24 h-24 rounded-lg bg-muted overflow-hidden shrink-0">
                  {product.image ? (
                    <img src={product.image} alt={product.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-4xl">
                      {product.category === 'lamb' && '🥩'}
                      {product.category === 'poultry' && '🍗'}
                      {product.category === 'seafood' && '🐟'}
                    </div>
                  )}
                </div>

                {/* Details */}
                <div className="flex-1 min-w-0">
                  <Link to={`/product/${product.id}`}>
                    <h3 className="font-heading text-lg font-semibold text-foreground hover:text-primary transition-colors line-clamp-1">
                      {product.name}
                    </h3>
                  </Link>
                  {!cutting && (
                    <p className="font-body text-sm text-muted-foreground capitalize">
                      {product.subCategory || product.category}
                    </p>
                  )}
                  {seafood.isHidden(product.category) ? (
                    <>
                      <p className="font-heading text-lg font-bold text-foreground mt-1">
                        {formatQuantityDisplay(quantity, product.pricingModel || 'weight_based')}
                      </p>
                      <SeafoodPriceNote message={seafood.message} />
                    </>
                  ) : (
                    <>
                      <p className="font-body text-sm text-muted-foreground mt-1">
                        {formatRate(product.price)} {getPriceUnitLabel(product.pricingModel || 'weight_based')}
                        {quantityRulesNote(quantityRules(product)) && ` · ${quantityRulesNote(quantityRules(product))}`}
                      </p>
                      <p className="font-heading text-lg font-bold text-primary mt-1">
                        {formatQuantityDisplay(quantity, product.pricingModel || 'weight_based')}: ₹{calculatePrice(product.price, quantity, product.pricingModel || 'weight_based').toFixed(0)}
                      </p>
                    </>
                  )}
                </div>

                {/* Quantity & Actions */}
                <div className="flex flex-col items-end justify-between">
                  <Button 
                    variant="ghost" 
                    size="icon"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => removeFromCart(lineId)}
                    aria-label={`Remove ${product.name}${cut ? ` (${cut})` : ''}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>

                  <QuantityStepper
                    value={quantity}
                    rules={quantityRules(product)}
                    onChange={(q) => updateQuantity(lineId, q)}
                    onBelowMinimum={() => removeFromCart(lineId)}
                    label={product.name}
                    size="sm"
                  />
                </div>

                {/* How to cut it (chicken): required before checkout */}
                {cutting && (
                  <fieldset className="basis-full">
                    <legend className="mb-1.5 font-body text-sm font-medium text-foreground">
                      How should we cut it?{' '}
                      {missing && !other && <span className="font-normal text-primary">Please choose one</span>}
                    </legend>
                    <div className="flex flex-wrap gap-2">
                      {[...(product.cutOptions || []), ...(product.customCut ? [OTHER_CUT] : [])].map((o) => {
                        const on = cut === o;
                        return (
                          <button
                            key={o}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setCut(lineId, on ? null : o)}
                            className={`rounded-md border px-3 py-1.5 font-body text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card text-foreground hover:border-foreground'
                            }`}
                          >
                            {o === OTHER_CUT ? 'Other cut' : o}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={() => addAnotherCut(lineId)}
                      className="mt-2 inline-flex items-center gap-1 font-body text-sm font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add another cut of {product.name}
                    </button>
                  </fieldset>
                )}

                {/* The customer's note for this line, sent to us with the order. With "Other cut", it
                    describes the cut and is required. */}
                <div className="basis-full">
                  <label
                    htmlFor={`note-${lineId}`}
                    className="mb-1 block font-body text-sm font-medium text-foreground"
                  >
                    {other
                      ? <>Describe the cut you want {missing && <span className="font-normal text-primary">(needed)</span>}</>
                      : <>Note for this item <span className="font-normal text-muted-foreground">(optional)</span></>}
                  </label>
                  <input
                    id={`note-${lineId}`}
                    type="text"
                    maxLength={120}
                    value={note || ''}
                    onChange={(e) => setNote(lineId, e.target.value)}
                    placeholder={other
                      ? 'e.g. 8 pieces, keep the bone in'
                      : cutting
                        ? 'e.g. small pieces, remove the fat'
                        : 'Anything we should know about this item'}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 font-body text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                </div>
              </div>
              );
            })}

            {/* Clear Cart */}
            <div className="pt-4">
              <Button 
                variant="ghost" 
                className="text-muted-foreground hover:text-destructive"
                onClick={clearCart}
              >
                <Trash2 className="h-4 w-4 mr-2" />
                Clear Cart
              </Button>
            </div>
          </div>

          {/* Order Summary */}
          <div className="lg:col-span-1">
            <div className="bg-card rounded-xl border border-border p-6 sticky top-24">
              <h2 className="font-heading text-xl font-bold text-foreground mb-6">
                Order Summary
              </h2>

              <div className="space-y-4 mb-6">
                <div className="flex justify-between font-body">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="font-medium text-foreground">₹{totalPrice.toFixed(0)}</span>
                </div>
                <div className="flex justify-between font-body">
                  <span className="text-muted-foreground">Shipping</span>
                  <span className={`font-medium ${hasFreeShipping ? 'text-green-600' : 'text-foreground'}`}>
                    {hasFreeShipping ? 'FREE' : `₹${shippingCost}`}
                  </span>
                </div>
                <div className="border-t border-border pt-4 flex justify-between">
                  <span className="font-heading font-bold text-foreground">Total</span>
                  <span className="font-heading text-xl font-bold text-primary">₹{orderTotal.toFixed(0)}</span>
                </div>
                {hasUnpricedItems && (
                  <p className="font-body text-xs text-muted-foreground">
                    Seafood isn't included in this total. Its price is confirmed tomorrow morning and added when your order is weighed.
                  </p>
                )}
              </div>

              {linesNeedingCut.length > 0 ? (
                <>
                  <p className="mb-2 font-body text-sm text-foreground" role="status">
                    Choose how to cut {[...new Set(linesNeedingCut.map((l) => l.product.name))].join(', ')} to continue.
                  </p>
                  <Button
                    variant="hero"
                    size="lg"
                    className="w-full mb-4"
                    onClick={() => document.getElementById(`line-${linesNeedingCut[0].lineId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                  >
                    Choose cuts
                  </Button>
                </>
              ) : (
                <Link to="/checkout">
                  <Button variant="hero" size="lg" className="w-full mb-4">
                    Proceed to Checkout
                    <ArrowRight className="h-4 w-4 ml-2" />
                  </Button>
                </Link>
              )}

              <Link to="/">
                <Button variant="outline" className="w-full">
                  Continue Shopping
                </Button>
              </Link>

              <p className="font-body text-xs text-muted-foreground text-center mt-4">
                Secure checkout powered by industry-standard encryption
              </p>
            </div>
          </div>
        </div>
      </div>
    </Layout>
  );
};

export default CartPage;

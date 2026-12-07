import type { Product } from '@/types/product';
import { useParams, Link } from 'react-router-dom';
import { Layout } from '@/components/layout/Layout';
import { useProduct, useProductsByCategory } from '@/hooks/useProducts';
import { Button } from '@/components/ui/button';
import { useCart } from '@/context/CartContext';
import { ShoppingCart, Minus, Plus, ArrowLeft, Shield, Clock } from 'lucide-react';
import { useState } from 'react';
import { ProductCard } from '@/components/products/ProductCard';
import { groupBySize, sizeSiblings, splitSize } from '@/lib/size-groups';
import { Skeleton } from '@/components/ui/skeleton';
import { formatWeight, formatQuantityDisplay, getPriceUnitLabel, calculatePrice, isWeightBased, quantityRules, quantityRulesNote } from '@/lib/weight-utils';
import { formatRate } from '@/lib/currency';
import { CutPicker, cutText, emptyCut, hasCutChoice, type CutChoice } from '@/components/products/CutPicker';
import { useSeafoodStorefront } from '@/lib/seafood-rate';
import { availabilityOf, canAddToCart, AVAILABILITY_LABEL, deliveryPlan, fmtDeliveryDate, useBusinessHours } from '@/lib/availability';
import { SeafoodPriceNote } from '@/components/products/SeafoodPriceNote';

const ProductPage = () => {
  const { productId } = useParams<{ productId: string }>();
  const { data: product, isLoading } = useProduct(productId || '');
  const { data: relatedProductsData } = useProductsByCategory(product?.category || '');
  // null = the item's minimum (500 g, or 12 eggs)
  const [picked, setPicked] = useState<number | null>(null);
  const [cut, setCut] = useState<CutChoice>(emptyCut);
  const { addToCart } = useCart();
  const seafood = useSeafoodStorefront();
  const { data: hours } = useBusinessHours();

  if (isLoading) {
    return (
      <Layout>
        <div className="container mx-auto px-4 py-8 md:py-12">
          <Skeleton className="h-4 w-48 mb-8" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 md:gap-12">
            <Skeleton className="aspect-square rounded-md" />
            <div className="space-y-4">
              <Skeleton className="h-6 w-32" />
              <Skeleton className="h-10 w-3/4" />
              <Skeleton className="h-8 w-24" />
              <Skeleton className="h-20 w-full" />
            </div>
          </div>
        </div>
      </Layout>
    );
  }

  // A daily-priced item whose first price hasn't been entered isn't sold yet.
  if (!product || product.awaitingPrice || product.isActive === false) {
    return (
      <Layout>
        <div className="container mx-auto px-4 py-20 text-center">
          <h1 className="font-heading text-4xl font-bold text-foreground mb-4">
            {product ? 'Not Available Yet' : 'Product Not Found'}
          </h1>
          <p className="font-body text-muted-foreground mb-6">
            {product
              ? "This item's price hasn't been set yet. Please check back soon."
              : "The product you're looking for doesn't exist."}
          </p>
          <Link to="/">
            <Button variant="default">
              <ArrowLeft className="h-4 w-4 mr-2" />
              Back to Home
            </Button>
          </Link>
        </div>
      </Layout>
    );
  }

  const rules = quantityRules(product);
  const quantity = picked ?? rules.min;
  const rulesNote = quantityRulesNote(rules);
  const cutting = hasCutChoice(product);
  const cutNow = cutting ? cutText(cut) : null;
  const availability = availabilityOf(product);
  const plan = deliveryPlan(hours, availability === 'preorder');

  // Other sizes of this item ("Black Pomfret - Small / Big") are offered as size buttons here,
  // so they're left out of "You might also like".
  const sizes = sizeSiblings(product, relatedProductsData || []);
  const sizeIds = new Set(sizes.map((s) => s.product.id));
  const relatedProducts = relatedProductsData
    ?.filter(p => p.id !== product.id && !sizeIds.has(p.id))
    .slice(0, 4) || [];

  const handleAddToCart = () => {
    addToCart(product, quantity, cutNow);
    setPicked(null);
  };

  return (
    <Layout>
      <div className="container mx-auto px-4 py-8 md:py-12">
        {/* Breadcrumb */}
        <nav className="flex items-center gap-2 mb-8 font-body text-sm text-muted-foreground">
          <Link to="/" className="hover:text-primary transition-colors">Home</Link>
          <span>/</span>
          <Link to={`/category/${product.category}`} className="hover:text-primary transition-colors capitalize">
            {product.category}
          </Link>
          <span>/</span>
          <span className="text-foreground">{product.name}</span>
        </nav>

        {/* Product Details */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 md:gap-12 mb-16">
          {/* Image */}
          <div className="aspect-square rounded-md bg-muted overflow-hidden">
            {product.image ? (
              <img 
                src={product.image} 
                alt={product.name}
                decoding="async"
                fetchPriority="high"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-9xl">
                {product.category === 'lamb' && '🥩'}
                {product.category === 'poultry' && '🍗'}
                {product.category === 'seafood' && '🐟'}
              </div>
            )}
          </div>

          {/* Info */}
          <div className="flex flex-col justify-center">
            {/* Category & Featured Badge */}
            <div className="flex items-center gap-3 mb-4">
              <span className="text-sm text-muted-foreground">
                {product.subCategory || product.category}
              </span>
              {product.featured && (
                <span className="bg-gold text-accent-foreground text-xs font-semibold px-3 py-1 rounded-full font-body">
                  Featured
                </span>
              )}
            </div>

            {/* Name */}
            <h1 className="text-4xl md:text-6xl font-extrabold leading-[0.95] text-foreground mb-4">
              {sizes.length ? splitSize(product.name)!.base : product.name}
            </h1>

            {/* Sizes: each opens that size; several sizes can go into one order. */}
            {sizes.length > 0 && (
              <div className="mb-5">
                <p className="font-body text-sm text-muted-foreground mb-2">Size</p>
                <div className="flex flex-wrap gap-2">
                  {sizes.map((s) => {
                    const on = s.product.id === product.id;
                    return (
                      <Link
                        key={s.product.id}
                        to={`/product/${s.product.id}`}
                        replace
                        aria-current={on ? 'true' : undefined}
                        className={`rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${
                          on
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-foreground hover:border-primary'
                        } ${canAddToCart(availabilityOf(s.product)) ? '' : 'opacity-50 line-through'}`}
                      >
                        {s.size}
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Price */}
            {seafood.isHidden(product.category) ? (
              <div className="mb-6">
                <SeafoodPriceNote message={seafood.message} className="text-base" />
                <p className="font-body text-sm text-muted-foreground mt-1">
                  You can still order now. Your order is billed at the morning's rate.
                </p>
              </div>
            ) : (
              <div className="mb-6">
                <div className="flex items-baseline gap-2">
                  <span className="sf-display sf-num text-4xl font-extrabold text-primary">
                    {formatRate(product.price)}
                  </span>
                  <span className="font-body text-muted-foreground">
                    {getPriceUnitLabel(product.pricingModel || 'weight_based')}
                  </span>
                </div>
              </div>
            )}

            {/* Description */}
            <p className="font-body text-muted-foreground text-lg leading-relaxed mb-8">
              {product.description}
            </p>

            {/* Stock Status */}
            <div className="mb-6">
              {availability === 'order' ? (
                <span className="inline-flex items-center gap-2 font-body text-sm text-green-600">
                  <span className="w-2 h-2 bg-green-600 rounded-full" />
                  In Stock
                </span>
              ) : availability === 'preorder' ? (
                <span className="inline-flex items-center gap-2 font-body text-sm text-amber-700">
                  <span className="w-2 h-2 bg-amber-600 rounded-full" />
                  Out of stock today · pre-order for delivery on {fmtDeliveryDate(plan.date)}
                </span>
              ) : (
                <span className="inline-flex items-center gap-2 font-body text-sm text-destructive">
                  <span className="w-2 h-2 bg-destructive rounded-full" />
                  {AVAILABILITY_LABEL[availability]}
                </span>
              )}
              {availability === 'order' && plan.afterHours && (
                <p className="font-body text-xs text-muted-foreground mt-1">
                  Orders placed now are delivered on {fmtDeliveryDate(plan.date)}.
                </p>
              )}
            </div>

            {/* How to cut it (chicken): pick a cut, add, then pick the next cut for another line */}
            {cutting && (
              <div className="mb-6 max-w-md">
                <p className="font-body font-medium text-foreground mb-2">How should we cut it?</p>
                <CutPicker product={product} value={cut} onChange={setCut} />
                <p className="font-body text-xs text-muted-foreground mt-2">
                  Want more than one cut? Add each cut with its own weight.
                </p>
              </div>
            )}

            {/* Quantity Selector */}
            <div className="flex items-center gap-4 mb-6">
              <span className="font-body font-medium text-foreground">
                {isWeightBased(product.pricingModel || 'weight_based') ? 'Weight:' : 'Quantity:'}
              </span>
              <div className="flex items-center border border-border rounded-lg">
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setPicked(Math.max(rules.min, quantity - rules.step))}
                  disabled={quantity <= rules.min}
                >
                  <Minus className="h-4 w-4" />
                </Button>
                <span className="font-body font-medium w-16 text-center">
                  {formatQuantityDisplay(quantity, product.pricingModel || 'weight_based')}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setPicked(quantity + rules.step)}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
              {isWeightBased(product.pricingModel || 'weight_based') && (
                <span className="font-body text-sm text-muted-foreground">
                  (multiples of 500g)
                </span>
              )}
              {rulesNote && (
                <span className="font-body text-sm text-muted-foreground">({rulesNote})</span>
              )}
            </div>

            {/* Add to Cart */}
            <Button 
              variant="hero" 
              size="xl" 
              className="w-full md:w-auto mb-8"
              onClick={handleAddToCart}
              disabled={!canAddToCart(availability) || (cutting && !cutNow)}
            >
              <ShoppingCart className="h-5 w-5" />
              {cutting && !cutNow
                ? 'Choose a cut'
                : `${availability === 'preorder' ? 'Pre-order' : 'Add to Cart'} - ₹${calculatePrice(product.price, quantity, product.pricingModel || 'weight_based').toFixed(0)}`}
            </Button>

            {/* Features */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-6 border-t border-border">
              <div className="flex items-center gap-3">
                <Clock className="h-5 w-5 text-primary" />
                <span className="font-body text-sm text-muted-foreground">Same day delivery</span>
              </div>
              <div className="flex items-center gap-3">
                <Shield className="h-5 w-5 text-primary" />
                <span className="font-body text-sm text-muted-foreground">Quality guaranteed</span>
              </div>
            </div>
          </div>
        </div>

        {/* Related Products */}
        {relatedProducts.length > 0 && (
          <section>
            <h2 className="font-heading text-2xl font-bold text-foreground mb-8">
              You Might Also Like
            </h2>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6">
              {groupBySize<Product>(relatedProducts).map((g) => (
                <ProductCard key={g.variants.map((v) => v.product.id).join('|')} group={g} />
              ))}
            </div>
          </section>
        )}
      </div>
    </Layout>
  );
};

export default ProductPage;

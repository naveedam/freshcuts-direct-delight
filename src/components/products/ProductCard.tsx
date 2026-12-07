import { useState } from 'react';
import { Product } from '@/types/product';
import { Button } from '@/components/ui/button';
import { useCart } from '@/context/CartContext';
import { Plus, Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatRate } from '@/lib/currency';
import { getPriceUnitLabel, quantityRules, quantityRulesNote } from '@/lib/weight-utils';
import { availabilityOf, canAddToCart, AVAILABILITY_LABEL } from '@/lib/availability';
import { useSeafoodStorefront } from '@/lib/seafood-rate';
import { SeafoodPriceNote } from '@/components/products/SeafoodPriceNote';
import type { SizedItem } from '@/lib/size-groups';
import { CutPicker, cutText, emptyCut, hasCutChoice, type CutChoice } from '@/components/products/CutPicker';
import { cartLineKey } from '@/context/CartContext';

interface ProductCardProps {
  /** A single product… */
  product?: Product;
  /** …or the sizes of one item ("Bangda - Small / Medium / Big"), shown as one card. */
  group?: SizedItem<Product>;
  /** Load the photo straight away (first row on the page). */
  eager?: boolean;
}

const hasImage = (p: Product) => !!p.image && p.image !== '/placeholder.svg';

// The one product card used on every storefront page. Items sold in sizes get size buttons;
// each size is its own product, so a customer can add, say, 1 kg Big and 500 g Small.
export function ProductCard({ product: single, group, eager = false }: ProductCardProps) {
  const { addToCart, items } = useCart();
  const variants = group?.variants ?? (single ? [{ size: null, product: single }] : []);
  const sized = variants.length > 1;
  const [pickedId, setPickedId] = useState<string | undefined>(
    () => (variants.find((v) => canAddToCart(availabilityOf(v.product))) || variants[0])?.product.id,
  );
  const [cut, setCut] = useState<CutChoice>(emptyCut);
  const seafood = useSeafoodStorefront();
  if (!variants.length) return null;

  const product = (variants.find((v) => v.product.id === pickedId) || variants[0]).product;
  const name = group?.base ?? product.name;
  const image = hasImage(product) ? product.image : variants.map((v) => v.product).find(hasImage)?.image;
  const availability = availabilityOf(product);
  const priceHidden = seafood.isHidden(product.category);
  const inCartIds = new Set(items.map((i) => i.product.id));
  // Products cut to order (chicken): each cut is its own basket line.
  const cutting = hasCutChoice(product);
  const cutNow = cutting ? cutText(cut) : null;
  const pickedInCart = cutting
    ? items.some((i) => cartLineKey(i) === cartLineKey({ product, cut: cutNow }))
    : inCartIds.has(product.id);
  const cutsInCart = cutting ? items.filter((i) => i.product.id === product.id && i.cut).map((i) => i.cut as string) : [];
  const description = product.description || variants.map((v) => v.product.description).find(Boolean);

  const weighed = (product.pricingModel || 'weight_based') === 'weight_based';
  const orderable = canAddToCart(availability);
  const sizeLabel = sized ? `${variants.find((v) => v.product.id === product.id)?.size}: ` : '';

  return (
    <article className="group flex h-full flex-col bg-card rounded-md border border-border overflow-hidden transition-colors hover:border-foreground/30">
      <Link
        to={`/product/${product.id}`}
        className="block relative aspect-square overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {image ? (
          <img
            src={image}
            alt={name}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={eager ? 'high' : 'auto'}
            className={`w-full h-full object-cover ${orderable ? '' : 'grayscale opacity-60'}`}
          />
        ) : (
          <div className="absolute inset-0 flex items-end p-3">
            <span className="sf-display text-2xl font-extrabold leading-none text-foreground/15">{name}</span>
          </div>
        )}

        {(availability === 'out' || availability === 'unavailable') && (
          <span className="absolute left-0 bottom-3 bg-foreground text-background text-xs font-semibold px-2.5 py-1">
            {sizeLabel}{AVAILABILITY_LABEL[availability]}
          </span>
        )}
        {availability === 'preorder' && (
          <span className="absolute left-0 bottom-3 bg-marigold text-foreground text-xs font-semibold px-2.5 py-1">
            Pre-order
          </span>
        )}
      </Link>

      <div className="flex flex-1 flex-col px-3 pt-3 pb-3 md:px-4">
        <Link to={`/product/${product.id}`} className="focus-visible:outline-none focus-visible:underline">
          <h3 className="text-lg md:text-xl font-bold leading-tight text-foreground line-clamp-2 group-hover:text-primary">
            {name}
          </h3>
        </Link>

        {/* Sizes: each is its own product, so several can go into one order. */}
        {sized && (
          <div className="mt-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label={`${name} size`}>
            {variants.map((v) => {
              const on = v.product.id === product.id;
              const vOrderable = canAddToCart(availabilityOf(v.product));
              const inCart = inCartIds.has(v.product.id);
              return (
                <button
                  key={v.product.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setPickedId(v.product.id)}
                  title={inCart ? `${v.size} is in your basket` : undefined}
                  className={`inline-flex items-center gap-1 rounded-sm border px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    on
                      ? 'border-foreground bg-foreground text-background'
                      : 'border-input bg-card text-foreground hover:border-foreground'
                  } ${vOrderable ? '' : 'opacity-50 line-through'}`}
                >
                  {inCart && <Check className="h-3 w-3" />}
                  {v.size}
                </button>
              );
            })}
          </div>
        )}

        {description && (
          <p className="mt-2 text-sm leading-snug text-muted-foreground line-clamp-2">{description}</p>
        )}

        <div className="mt-auto pt-3">
          {priceHidden ? (
            <SeafoodPriceNote message={seafood.message} className="text-sm" />
          ) : (
            <p className="flex items-baseline gap-1.5">
              <span className="sf-display sf-num text-2xl md:text-[1.7rem] font-extrabold leading-none text-primary">
                {formatRate(product.price)}
              </span>
              <span className="text-sm text-muted-foreground">{getPriceUnitLabel(product.pricingModel || 'weight_based')}</span>
            </p>
          )}
          {weighed
            ? <p className="mt-1 text-xs text-muted-foreground">Sold in 500 g steps</p>
            : quantityRulesNote(quantityRules(product)) && (
              <p className="mt-1 text-xs text-muted-foreground">{quantityRulesNote(quantityRules(product))}</p>
            )}

          {cutting && orderable && <CutPicker product={product} value={cut} onChange={setCut} compact />}
          {cutsInCart.length > 0 && (
            <p className="mt-1.5 text-xs text-muted-foreground">In your basket: {cutsInCart.join(', ')}</p>
          )}

          <Button
            variant={pickedInCart ? 'outline' : 'default'}
            className="mt-3 w-full h-10 font-semibold"
            onClick={() => addToCart(product, undefined, cutNow)}
            disabled={!orderable || (cutting && !cutNow)}
            aria-label={`Add ${product.name} to basket`}
          >
            {pickedInCart ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {!orderable
              ? AVAILABILITY_LABEL[availability]
              : cutting && !cutNow
                ? 'Choose a cut'
              : availability === 'preorder'
                ? 'Reserve yours'
                : pickedInCart ? 'Add more' : 'Add to basket'}
          </Button>
        </div>
      </div>
    </article>
  );
}

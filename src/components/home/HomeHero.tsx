import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { formatRate } from '@/lib/currency';
import { useCategories } from '@/hooks/useCategories';
import { useStorefrontProducts, type StorefrontProduct } from '@/hooks/useProducts';
import { useServedCommunities } from '@/hooks/useCommunities';
import { availabilityOf, canAddToCart } from '@/lib/availability';
import { groupBySize } from '@/lib/size-groups';
import { useSeafoodStorefront } from '@/lib/seafood-rate';

// The home page opens with the shop's rate board: today's per-kg rates for each fresh section,
// the way a meat shop chalks them up every morning. Each rate links to the item.

const ROWS_PER_SECTION = 4;

const todayLabel = () =>
  new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

// Rates are shown exactly as set (₹9.50 stays ₹9.50), never rounded.
const rupees = (n: number) => formatRate(n);

type BoardRow = { id: string; name: string; price: number; from: boolean; unit: string };
type BoardSection = { id: string; slug: string; name: string; rows: BoardRow[]; more: number; hidden: boolean };

function RateBoard() {
  const { data: categories } = useCategories();
  const { data: products, isLoading } = useStorefrontProducts();
  const seafood = useSeafoodStorefront();

  const sections = useMemo<BoardSection[]>(() => {
    const fresh = (categories || []).filter((c) => c.categoryType === 'fresh');
    return fresh.map((c) => {
      const list = (products || []).filter((p) => p.categoryId === c.id && canAddToCart(availabilityOf(p)));
      const groups = groupBySize<StorefrontProduct>(list)
        .map((g) => {
          const prices = g.variants.map((v) => v.product.price).filter((n) => n > 0);
          const first = g.variants[0].product;
          return {
            id: first.id,
            name: g.base,
            price: prices.length ? Math.min(...prices) : first.price,
            from: new Set(prices).size > 1,
            unit: (first.pricingModel || 'weight_based') === 'unit_based' ? 'each' : 'kg',
          };
        })
        .filter((r) => r.price > 0)
        .sort((a, b) => a.name.localeCompare(b.name));
      return {
        id: c.id,
        slug: c.slug,
        name: c.name,
        rows: groups.slice(0, ROWS_PER_SECTION),
        more: Math.max(0, groups.length - ROWS_PER_SECTION),
        hidden: list.length > 0 && seafood.isHidden(list[0].category),
      };
    }).filter((s) => s.rows.length > 0);
  }, [categories, products, seafood]);

  return (
    <div className="relative bg-board text-chalk rounded-md px-5 py-5 md:px-7 md:py-6 shadow-[inset_0_0_0_6px_hsl(157_18%_10%)]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-3 mb-4 border-b border-chalk/20">
        <h2 className="sf-display text-2xl md:text-3xl font-extrabold">Today's rates</h2>
        <p className="text-sm text-chalk/70">
          <span className="border-b-2 border-marigold pb-0.5 text-chalk">{todayLabel()}</span>
        </p>
      </div>

      {isLoading ? (
        <div className="space-y-3" aria-hidden>
          {[...Array(6)].map((_, i) => <div key={i} className="h-4 rounded bg-chalk/10" />)}
        </div>
      ) : sections.length === 0 ? (
        <p className="text-chalk/80">Today's rates are being set. Check back shortly.</p>
      ) : (
        <div className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
          {sections.map((s) => (
            <section key={s.id} aria-labelledby={`board-${s.id}`}>
              <h3 id={`board-${s.id}`} className="sf-display text-lg font-bold text-chalk mb-1.5">
                <Link to={`/category/${s.slug}`} className="hover:underline underline-offset-4 decoration-marigold">
                  {s.name}
                </Link>
              </h3>
              {s.hidden ? (
                <p className="text-sm text-chalk/70">{seafood.message}</p>
              ) : (
                <ul className="space-y-1">
                  {s.rows.map((r) => (
                    <li key={r.id}>
                      <Link
                        to={`/product/${r.id}`}
                        className="group flex items-baseline gap-2 text-[15px] leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marigold rounded-sm"
                      >
                        <span className="truncate group-hover:underline underline-offset-4 decoration-chalk/50">{r.name}</span>
                        <span aria-hidden className="flex-1 min-w-4 border-b border-dotted border-chalk/30 translate-y-[-3px]" />
                        <span className="sf-num shrink-0 font-semibold text-chalk">
                          {r.from && <span className="font-normal text-chalk/60 text-xs mr-1">from</span>}
                          {rupees(r.price)}
                          <span className="font-normal text-chalk/60 text-xs">/{r.unit}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {s.more > 0 && !s.hidden && (
                <Link to={`/category/${s.slug}`} className="inline-block mt-1.5 text-xs text-chalk/70 hover:text-chalk underline underline-offset-4">
                  {s.more} more in {s.name}
                </Link>
              )}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export function HomeHero() {
  const { data: communities } = useServedCommunities();
  const count = communities?.length || 0;

  return (
    <section className="border-b border-border">
      <div className="container mx-auto px-4 py-8 md:py-12 grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12 items-start">
        <div className="max-w-xl lg:pt-4">
          <h1 className="sf-display text-[2.6rem] leading-[0.95] md:text-6xl md:leading-[0.92] font-extrabold text-foreground">
            Fresh chicken, mutton and fish for your apartment
          </h1>
          <p className="mt-5 text-base md:text-lg leading-relaxed text-muted-foreground max-w-[34rem]">
            Rates are set every morning. Meat and fish are sold in 500 g steps, and you pay for what they actually weigh.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
            <a
              href="#menu"
              className="inline-flex h-11 items-center whitespace-nowrap rounded-md bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              Start your order
            </a>
            {count > 0 && (
              <a href="#communities" className="text-sm font-medium text-foreground underline underline-offset-4 decoration-border hover:decoration-primary">
                We deliver to {count} apartment communities
              </a>
            )}
          </div>
        </div>
        <RateBoard />
      </div>
    </section>
  );
}

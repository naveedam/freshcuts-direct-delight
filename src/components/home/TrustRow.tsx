import { Star } from 'lucide-react';
import { useGoogleRating, type GoogleReviewsContent } from '@/hooks/usePageContent';

const REVIEWS_URL = 'https://share.google/YgAiKvO7dRTtaVLq9';

const fallback: GoogleReviewsContent = { overallRating: 5.0, totalReviews: 61, reviews: [] };

function Stars({ value, size = 'h-4 w-4' }: { value: number; size?: string }) {
  return (
    <span className="inline-flex gap-0.5" aria-label={`${value} out of 5`}>
      {Array.from({ length: 5 }, (_, i) => (
        <Star key={i} className={`${size} ${i < Math.round(value) ? 'fill-marigold text-marigold' : 'text-border'}`} />
      ))}
    </span>
  );
}

export function TrustRow() {
  const c = useGoogleRating(fallback);
  const reviews = (c.reviews || []).slice(0, 3);
  const rating = Number(c.overallRating);
  return (
    <section className="py-12 md:py-16 border-t border-border">
      <div className="container mx-auto px-4">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <h2 className="text-3xl md:text-4xl font-extrabold text-foreground leading-none max-w-xl">
            What neighbours say about us on Google
          </h2>
          <p className="flex items-center gap-2 text-sm text-foreground">
            <Stars value={rating} />
            <span><span className="font-semibold">{rating.toFixed(1)}</span> from {c.totalReviews} reviews</span>
            <a href={REVIEWS_URL} target="_blank" rel="noopener noreferrer"
              className="ml-2 font-medium text-primary underline underline-offset-4 hover:no-underline">
              Read them on Google
            </a>
          </p>
        </div>
        {reviews.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
            {reviews.map((r, i) => (
              <figure key={i} className="border-l-2 border-primary pl-4">
                <Stars value={r.rating} size="h-3.5 w-3.5" />
                <blockquote className="mt-2 text-[15px] leading-relaxed text-foreground">{r.text}</blockquote>
                <figcaption className="mt-3 text-sm text-muted-foreground">
                  <span className="font-semibold text-foreground">{r.author}</span>, {r.date}
                </figcaption>
              </figure>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

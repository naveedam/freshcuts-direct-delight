import { useId } from 'react';
import type { Product } from '@/types/product';

export interface CutChoice { choice: string | null; note: string }
export const emptyCut: CutChoice = { choice: null, note: '' };

/** Products where the customer says how it should be cut. */
export const hasCutChoice = (p: Pick<Product, 'cutOptions' | 'customCut'>) =>
  !!(p.cutOptions?.length || p.customCut);

/** What goes on the order line: "Curry cut", "Fillets - with skin", or just the note. */
export function cutText({ choice, note }: CutChoice): string | null {
  const n = note.replace(/\s+/g, ' ').trim();
  if (choice && n) return `${choice} - ${n}`;
  return choice || n || null;
}

// How the customer wants it cut: one of the product's cuts, and/or a short description.
// Each cut is its own basket line, so 1.5 kg biryani cut and 1.2 kg whole uncut can be ordered
// together by picking a cut and adding, then picking the next.
export function CutPicker({ product, value, onChange, compact = false }: {
  product: Pick<Product, 'name' | 'cutOptions' | 'customCut'>;
  value: CutChoice;
  onChange: (v: CutChoice) => void;
  compact?: boolean;
}) {
  const noteId = useId();
  const options = product.cutOptions || [];
  return (
    <div className={compact ? 'mt-2 space-y-1.5' : 'space-y-2'}>
      {options.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`How should we cut the ${product.name}?`}>
          {options.map((o) => {
            const on = value.choice === o;
            return (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => onChange({ ...value, choice: on ? null : o })}
                className={`rounded-sm border px-2.5 py-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card text-foreground hover:border-foreground'
                }`}
              >
                {o}
              </button>
            );
          })}
        </div>
      )}
      {product.customCut && (
        <div>
          <label htmlFor={noteId} className="sr-only">Describe the cut you want</label>
          <input
            id={noteId}
            type="text"
            maxLength={80}
            value={value.note}
            onChange={(e) => onChange({ ...value, note: e.target.value })}
            placeholder={options.length ? 'Another cut, or a note (e.g. with skin)' : 'Describe the cut you want'}
            className="h-8 w-full rounded-sm border border-input bg-card px-2.5 text-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      )}
    </div>
  );
}

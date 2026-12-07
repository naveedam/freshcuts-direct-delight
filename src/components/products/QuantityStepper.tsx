import { useEffect, useId, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { snapQuantity, type QuantityRules } from '@/lib/weight-utils';

// − [amount] + with the amount typed in directly: kilograms for weight items (1.85), a count for
// unit items (18). Typed amounts settle on the nearest allowed amount above them (from the
// minimum, in the product's steps) when the field is left or Enter is pressed.
export function QuantityStepper({ value, rules, onChange, onBelowMinimum, label, size = 'md' }: {
  value: number;
  rules: QuantityRules;
  onChange: (q: number) => void;
  /** − pressed at the minimum (the basket removes the line); without it, − stops at the minimum. */
  onBelowMinimum?: () => void;
  label: string;
  size?: 'sm' | 'md';
}) {
  const id = useId();
  const shown = (q: number) => (rules.weight ? String(Number((q / 1000).toFixed(3))) : String(q));
  const [text, setText] = useState(shown(value));
  useEffect(() => setText(shown(value)), [value, rules.weight]); // eslint-disable-line react-hooks/exhaustive-deps

  const commit = () => {
    const n = Number(text.replace(',', '.'));
    if (!Number.isFinite(n) || n <= 0) { setText(shown(value)); return; }
    const q = snapQuantity(rules.weight ? Math.round(n * 1000) : Math.round(n), rules);
    setText(shown(q));
    if (q !== value) onChange(q);
  };

  const btn = size === 'sm' ? 'h-8 w-8' : 'h-10 w-10';
  const atMin = value <= rules.min;
  return (
    <div className="inline-flex items-center rounded-md border border-border bg-card">
      <button
        type="button"
        onClick={() => (atMin ? onBelowMinimum?.() : onChange(Math.max(rules.min, value - rules.step)))}
        disabled={atMin && !onBelowMinimum}
        aria-label={atMin && onBelowMinimum ? `Remove ${label}` : `Less ${label}`}
        className={`${btn} inline-flex items-center justify-center rounded-l-md text-foreground hover:bg-muted disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <label htmlFor={id} className="sr-only">{rules.weight ? `${label} weight in kg` : `${label} quantity`}</label>
      <input
        id={id}
        inputMode="decimal"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
        className={`${size === 'sm' ? 'w-12 text-sm' : 'w-16'} bg-transparent text-center font-medium tabular-nums focus-visible:outline-none`}
      />
      {rules.weight && <span className="pr-1 text-xs text-muted-foreground">kg</span>}
      <button
        type="button"
        onClick={() => onChange(value + rules.step)}
        aria-label={`More ${label}`}
        className={`${btn} inline-flex items-center justify-center rounded-r-md text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

import { useCallback, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { checkEntryLines, EntryLine, EntryWarning, PriceStats } from '@/lib/entry-checks';

// Usage:
//   const gate = useEntryCheckGate('New order');
//   const ok = await gate.confirm(lines, { ref: 'C202 Karle Zenith' });
//   if (!ok) return;   // the user chose to go back and fix it
//   ...save...
//   {gate.element}     // render once inside the component
// If the check itself fails (offline, etc.), saving is never blocked.

interface Pending {
  warnings: EntryWarning[];
  ref?: string;
  resolve: (ok: boolean) => void;
}

export function useEntryCheckGate(screen: string) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const pendingRef = useRef<Pending | null>(null);

  const confirm = useCallback(
    async (lines: EntryLine[], opts: { ref?: string; isPurchase?: boolean } = {}): Promise<boolean> => {
      const names = [...new Set(lines.map((l) => l.product_name?.trim()).filter(Boolean))] as string[];
      if (!names.length) return true;
      let stats: PriceStats[] = [];
      setChecking(true);
      try {
        const { data, error } = await supabase.rpc('entry_price_stats' as any, { p_names: names });
        if (error) throw error;
        stats = ((data as any[]) || []).map((r) => ({
          ...r,
          sale_median: r.sale_median == null ? null : Number(r.sale_median),
          cost_median: r.cost_median == null ? null : Number(r.cost_median),
          qty_median: r.qty_median == null ? null : Number(r.qty_median),
          vendor_share: r.vendor_share == null ? null : Number(r.vendor_share),
          sale_n: Number(r.sale_n) || 0,
          cost_n: Number(r.cost_n) || 0,
          vendor_n: Number(r.vendor_n) || 0,
        }));
      } catch {
        return true;
      } finally {
        setChecking(false);
      }
      const warnings = checkEntryLines(lines, stats, { isPurchase: opts.isPurchase });
      if (!warnings.length) return true;
      return new Promise<boolean>((resolve) => {
        const p = { warnings, ref: opts.ref, resolve };
        pendingRef.current = p;
        setReason('');
        setPending(p);
      });
    },
    [],
  );

  const finish = (ok: boolean) => {
    pendingRef.current?.resolve(ok);
    pendingRef.current = null;
    setPending(null);
  };

  const saveAnyway = async () => {
    if (!pending) return;
    setSaving(true);
    try {
      await supabase.from('entry_check_overrides' as any).insert({
        screen,
        ref: pending.ref ?? null,
        warnings: pending.warnings.flatMap((w) => w.messages.map((m) => `${w.product_name}: ${m}`)),
        reason: reason.trim(),
      });
    } catch {
      // logging must never stop the save
    } finally {
      setSaving(false);
    }
    finish(true);
  };

  const element = (
    <AlertDialog open={!!pending} onOpenChange={(o) => { if (!o) finish(false); }}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-600" /> Please check before saving
          </AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-sm text-foreground">
              {pending?.warnings.map((w, i) => (
                <div key={i}>
                  <div className="font-medium">{w.product_name}</div>
                  {w.messages.map((m) => (
                    <div key={m} className="text-amber-800">{m}</div>
                  ))}
                </div>
              ))}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1">
          <Label htmlFor="entry-check-reason" className="text-xs">If it's correct, say why (kept with the order)</Label>
          <Textarea
            id="entry-check-reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Complimentary, price went up today, customer asked for 5 kg"
          />
        </div>
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => finish(false)}>Go back and fix</Button>
          <Button onClick={saveAnyway} disabled={saving || reason.trim().length < 3}>Save anyway</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { confirm, element, checking };
}

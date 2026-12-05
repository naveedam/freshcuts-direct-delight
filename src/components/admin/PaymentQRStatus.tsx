import { Button } from '@/components/ui/button';
import { QrCode } from 'lucide-react';

// One look for "can we pay them by QR?" on the Vendors list and the Payees tab:
// - a green QR tag (or a lighter UPI tag when only a UPI ID is saved) beside the name;
// - a green "Pay" button when a QR or UPI ID is saved, an outlined "Add QR" button when not;
// - a count line ("QR saved for 6 of 9 · Show missing").

export const hasQR = (r: { payment_qr_path?: string | null }) => !!r.payment_qr_path;
export const hasPayDetails = (r: { payment_qr_path?: string | null; upi_id?: string | null }) =>
  !!r.payment_qr_path || !!(r.upi_id && r.upi_id.trim());

export function QRTag({ row }: { row: { payment_qr_path?: string | null; upi_id?: string | null } }) {
  if (row.payment_qr_path) {
    return (
      <span className="inline-flex items-center gap-0.5 rounded px-1.5 py-0 text-[10px] font-semibold bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300"
        title="Payment QR code saved">
        <QrCode className="h-3 w-3" /> QR
      </span>
    );
  }
  if (row.upi_id && row.upi_id.trim()) {
    return (
      <span className="inline-flex items-center rounded px-1.5 py-0 text-[10px] font-semibold bg-green-50 text-green-700 border border-green-200 dark:bg-transparent dark:text-green-300 dark:border-green-800"
        title={`UPI ID saved: ${row.upi_id}`}>
        UPI
      </span>
    );
  }
  return null;
}

export function QRButton({ row, onClick }: {
  row: { payment_qr_path?: string | null; upi_id?: string | null };
  onClick: () => void;
}) {
  return hasPayDetails(row) ? (
    <Button size="sm" className="h-7 px-2 text-xs gap-1 bg-green-600 hover:bg-green-700 text-white" title="Scan and pay"
      onClick={onClick}>
      <QrCode className="h-3.5 w-3.5" /> Pay
    </Button>
  ) : (
    <Button size="sm" variant="outline" className="h-7 px-2 text-xs gap-1 text-muted-foreground" title="Add their QR code or UPI ID"
      onClick={onClick}>
      <QrCode className="h-3.5 w-3.5" /> Add QR
    </Button>
  );
}

export function QRCountLine({ total, withQR, missingOnly, onToggle, noun }: {
  total: number; withQR: number; missingOnly: boolean; onToggle: () => void; noun: string;
}) {
  if (total === 0) return null;
  const missing = total - withQR;
  return (
    <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-1.5">
      <QrCode className="h-3.5 w-3.5" />
      QR or UPI saved for <span className="font-medium text-foreground">{withQR} of {total}</span> {noun}
      {(missing > 0 || missingOnly) && (
        <>
          <span>·</span>
          <button type="button" className="underline underline-offset-2 hover:text-foreground" onClick={onToggle}>
            {missingOnly ? 'Show all' : `Show the ${missing} missing`}
          </button>
        </>
      )}
    </p>
  );
}

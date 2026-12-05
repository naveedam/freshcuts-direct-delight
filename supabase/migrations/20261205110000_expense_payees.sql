-- Expense payees: suppliers and services paid through Expenses (labels, boxes, printing, ice, ...),
-- kept apart from the stock vendors. Each can have a phone, UPI ID and a payment QR image, like
-- vendors. Delivery partners get a UPI ID and QR too. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.expense_payees (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  payee_type TEXT NOT NULL DEFAULT 'supplier' CHECK (payee_type IN ('supplier', 'service', 'other')),
  default_category TEXT,
  phone TEXT,
  upi_id TEXT,
  payment_qr_path TEXT,
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS expense_payees_name_key ON public.expense_payees (lower(trim(name)));

ALTER TABLE public.expense_payees ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins manage expense payees" ON public.expense_payees;
CREATE POLICY "Admins manage expense payees" ON public.expense_payees FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));

ALTER TABLE public.delivery_partners ADD COLUMN IF NOT EXISTS upi_id TEXT;
ALTER TABLE public.delivery_partners ADD COLUMN IF NOT EXISTS payment_qr_path TEXT;

-- Start the list from the payees already on expenses (except delivery partners, who have their
-- own list). Each takes the category it was most often paid under. Remove or deactivate any you
-- don't need under Expenses > Payees.
INSERT INTO public.expense_payees (name, default_category)
SELECT DISTINCT ON (e.k) e.name, e.category
FROM (
  SELECT lower(trim(payee)) AS k, min(trim(payee)) AS name, category, count(*) AS n
  FROM public.expenses
  WHERE nullif(trim(payee), '') IS NOT NULL
  GROUP BY lower(trim(payee)), category
) e
WHERE NOT EXISTS (SELECT 1 FROM public.delivery_partners d WHERE lower(trim(d.name)) = e.k)
ORDER BY e.k, e.n DESC
ON CONFLICT DO NOTHING;

-- Check: payees with what has been paid to each
SELECT p.name, p.default_category, count(e.id) AS expenses, coalesce(sum(e.amount), 0) AS paid
FROM public.expense_payees p
LEFT JOIN public.expenses e ON lower(trim(e.payee)) = lower(trim(p.name))
GROUP BY p.id
ORDER BY paid DESC;

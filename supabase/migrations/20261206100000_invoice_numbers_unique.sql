-- Fresh Cuts Daily: invoice numbers that can never repeat. Run once in the Supabase SQL editor.
-- Safe to re-run.
--
-- Until now converting an order to a sale took "highest invoice number + 1" in one step and saved it
-- in another, so two conversions a moment apart could get the same number (INV-2026-02949 twice),
-- and nothing in the database stopped it.
--
-- 1. assign_invoice_number(order): picks the next number and saves it on the order in one locked
--    step, so two conversions can't collide; converting an order twice keeps its first number.
-- 2. One-off clean-up: in each set of orders sharing a number, the order converted first keeps it;
--    each other order gets the next free number. Every change is logged in invoice_number_changes.
-- 3. A unique rule on orders.invoice_number, so a duplicate is refused from now on.
-- The last result lists what changed and any gaps or other oddities in the numbering.

CREATE TABLE IF NOT EXISTS public.invoice_number_changes (
  id bigserial PRIMARY KEY,
  changed_at timestamptz NOT NULL DEFAULT now(),
  order_id uuid NOT NULL,
  old_number text,
  new_number text NOT NULL,
  reason text NOT NULL
);
ALTER TABLE public.invoice_number_changes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read invoice number changes" ON public.invoice_number_changes;
CREATE POLICY "Admins read invoice number changes" ON public.invoice_number_changes
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- The number part of INV-YYYY-NNNNN (null for anything else)
CREATE OR REPLACE FUNCTION public.invoice_seq(p_number text)
RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT ((regexp_match(p_number, '^INV-\d{4}-(\d+)$'))[1])::integer
$$;

-- Next free number for a year, looking at orders and sales. Callers hold the lock below.
CREATE OR REPLACE FUNCTION public.next_invoice_number(p_year text)
RETURNS text LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT 'INV-' || p_year || '-' || lpad((coalesce(max(n), 0) + 1)::text, 5, '0')
  FROM (
    SELECT invoice_seq(invoice_number) AS n FROM orders WHERE invoice_number LIKE 'INV-' || p_year || '-%'
    UNION ALL
    SELECT invoice_seq(invoice_number) FROM sales WHERE invoice_number LIKE 'INV-' || p_year || '-%'
  ) x
$$;

-- Give an order its invoice number (once) and record the sale, in one locked step.
CREATE OR REPLACE FUNCTION public.assign_invoice_number(p_order_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing text;
  v_number text;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only admins can invoice orders' USING ERRCODE = '42501';
  END IF;
  -- One invoice number at a time, across every device
  PERFORM pg_advisory_xact_lock(hashtext('fc_invoice_number'));

  SELECT invoice_number INTO v_existing FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;

  v_number := coalesce(nullif(v_existing, ''),
                       next_invoice_number(to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY')));
  UPDATE orders
  SET invoice_number = v_number,
      converted_to_sale = true,
      sale_converted_at = coalesce(sale_converted_at, now())
  WHERE id = p_order_id;

  INSERT INTO sales (order_id, invoice_number, payment_status)
  SELECT p_order_id, v_number, 'confirmed'
  WHERE NOT EXISTS (SELECT 1 FROM sales WHERE order_id = p_order_id)
  ON CONFLICT DO NOTHING;

  RETURN v_number;
END
$$;
REVOKE EXECUTE ON FUNCTION public.assign_invoice_number(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_invoice_number(uuid) TO authenticated;

-- The old function stays for anything still calling it, now under the same lock.
CREATE OR REPLACE FUNCTION public.generate_invoice_number()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fc_invoice_number'));
  RETURN next_invoice_number(to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY'));
END
$$;

-- ---------------------------------------------------------------------------------------------
-- One-off clean-up of duplicates
DO $$
DECLARE
  d RECORD;
  v_new text;
  v_year text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fc_invoice_number'));
  FOR d IN
    SELECT o.id, o.invoice_number,
           row_number() OVER (
             PARTITION BY o.invoice_number
             -- keep it on the order the sales record belongs to, else the one converted first
             ORDER BY (s.order_id IS NULL), coalesce(o.sale_converted_at, o.created_at), o.created_at, o.id
           ) AS rn
    FROM orders o
    LEFT JOIN sales s ON s.order_id = o.id AND s.invoice_number = o.invoice_number
    WHERE o.invoice_number IN (
      SELECT invoice_number FROM orders WHERE invoice_number IS NOT NULL
      GROUP BY invoice_number HAVING count(*) > 1
    )
    ORDER BY coalesce(o.sale_converted_at, o.created_at), o.created_at
  LOOP
    CONTINUE WHEN d.rn = 1;
    v_year := coalesce(substring(d.invoice_number FROM '^INV-(\d{4})-'), to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY'));
    v_new := next_invoice_number(v_year);
    UPDATE orders SET invoice_number = v_new WHERE id = d.id;
    UPDATE sales SET invoice_number = v_new WHERE order_id = d.id;
    INSERT INTO sales (order_id, invoice_number, payment_status)
    SELECT d.id, v_new, 'confirmed' WHERE NOT EXISTS (SELECT 1 FROM sales WHERE order_id = d.id);
    INSERT INTO invoice_number_changes (order_id, old_number, new_number, reason)
    VALUES (d.id, d.invoice_number, v_new, 'Duplicate number: this order was converted second');
  END LOOP;
END $$;

-- Converted orders whose sales record is missing (the duplicate's sale insert used to fail)
INSERT INTO sales (order_id, invoice_number, payment_status)
SELECT o.id, o.invoice_number, 'confirmed'
FROM orders o
WHERE o.converted_to_sale AND o.invoice_number IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.order_id = o.id)
  AND NOT EXISTS (SELECT 1 FROM sales s WHERE s.invoice_number = o.invoice_number);

-- From now on a number can be on only one order
CREATE UNIQUE INDEX IF NOT EXISTS orders_invoice_number_unique
  ON public.orders (invoice_number) WHERE invoice_number IS NOT NULL;

-- ---------------------------------------------------------------------------------------------
-- Report (one table): what changed, and anything else odd in the numbering
WITH nums AS (
  SELECT substring(invoice_number FROM '^INV-(\d{4})-') AS yr, invoice_seq(invoice_number) AS n
  FROM orders WHERE invoice_seq(invoice_number) IS NOT NULL
), bounds AS (
  SELECT yr, min(n) AS lo, max(n) AS hi, count(*) AS used FROM nums GROUP BY yr
), gaps AS (
  SELECT b.yr, g AS n
  FROM bounds b CROSS JOIN LATERAL generate_series(b.lo, b.hi) g
  WHERE NOT EXISTS (SELECT 1 FROM nums x WHERE x.yr = b.yr AND x.n = g)
)
SELECT 1 AS sort, 'Renumbered (duplicates)' AS check_name,
       count(*)::text AS how_many,
       coalesce(string_agg(c.old_number || ' -> ' || c.new_number || ' (' || coalesce(o.building_name, '') || ' ' || coalesce(o.flat_number, '') || ')', '; ' ORDER BY c.id), '') AS details
FROM invoice_number_changes c LEFT JOIN orders o ON o.id = c.order_id
WHERE c.changed_at > now() - interval '10 minutes'
UNION ALL
SELECT 2, 'Duplicate numbers left', count(*)::text, coalesce(string_agg(invoice_number, ', '), '')
FROM (SELECT invoice_number FROM orders WHERE invoice_number IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d
UNION ALL
SELECT 3, 'Invoices per year (first to last)', count(*)::text,
       coalesce(string_agg(yr || ': ' || lo || ' to ' || hi || ', ' || used || ' used', '; ' ORDER BY yr), '')
FROM bounds
UNION ALL
SELECT 4, 'Missing numbers (gaps)', count(*)::text,
       coalesce(string_agg('INV-' || yr || '-' || lpad(n::text, 5, '0'), ', ' ORDER BY yr, n), '')
FROM gaps
UNION ALL
SELECT 5, 'Converted to sale but no invoice number', count(*)::text,
       coalesce(string_agg(coalesce(building_name, '') || ' ' || coalesce(flat_number, '') || ' ' || to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'DD-Mon'), '; '), '')
FROM orders WHERE converted_to_sale AND nullif(invoice_number, '') IS NULL
UNION ALL
SELECT 6, 'Invoice numbers not in INV-YYYY-NNNNN form', count(*)::text, coalesce(string_agg(invoice_number, ', '), '')
FROM orders WHERE invoice_number IS NOT NULL AND invoice_seq(invoice_number) IS NULL
ORDER BY 1;

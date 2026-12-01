-- FreshCuts Daily: customer payments always sit on the invoices they pay. Run once in the Supabase SQL
-- editor. Safe to re-run.
--
-- Until now a payment stayed on whichever invoice it was recorded against, even when it was more than
-- that invoice (₹15,000 recorded on an ₹898 invoice), and "credit" was applied on later invoices by
-- editing their balance fields without moving any money. The screens pooled everything per customer,
-- so totals were right, but each invoice's own paid / balance / status was not, and every fix was a
-- one-off trim.
--
-- From now on the database does it, whichever screen records the payment or changes the order:
-- 1. Order totals are always whole rupees.
-- 2. Whenever a customer's payments or invoices change, money beyond an invoice's total (or paid on a
--    cancelled order) moves to that customer's unpaid invoices, oldest first. A payment is split
--    when needed (the parts keep its date, method and reference). Anything left over stays as credit
--    and is used automatically by the customer's next order.
--    A round-off settlement is never moved onto another invoice: if it is no longer needed, it shrinks.
-- 3. An invoice's paid, balance and status always match the payments on it.
-- 4. One-off clean-up of existing data: paise left over from rounding removed, every customer's
--    payments re-spread, and every invoice's figures recomputed. Every change is logged in
--    public.customer_payment_moves.
--
-- A customer is the same as on the Orders screen: by phone; else building + flat; else email.

ALTER TABLE public.customer_payments ADD COLUMN IF NOT EXISTS payment_batch_id uuid;
ALTER TABLE public.customer_payments ADD COLUMN IF NOT EXISTS is_adjustment boolean NOT NULL DEFAULT false;

-- ---------------------------------------------------------------------------------------------
-- Log of every change made by the allocator or the clean-up
CREATE TABLE IF NOT EXISTS public.customer_payment_moves (
  id bigserial PRIMARY KEY,
  moved_at timestamptz NOT NULL DEFAULT now(),
  party_key text,
  action text NOT NULL,            -- moved | split | settlement_reduced | paise_trimmed | paise_settled
  payment_id uuid,
  new_payment_id uuid,
  from_order_id uuid,
  to_order_id uuid,
  amount numeric NOT NULL
);
ALTER TABLE public.customer_payment_moves ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read payment moves" ON public.customer_payment_moves;
CREATE POLICY "Admins read payment moves" ON public.customer_payment_moves
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- ---------------------------------------------------------------------------------------------
-- Who the customer is (mirrors partyKey() in src/lib/party-dues.ts)
CREATE OR REPLACE FUNCTION public.customer_party_key(p_phone text, p_building text, p_flat text, p_email text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN nullif(trim(coalesce(p_phone, '')), '') IS NOT NULL THEN 'phone:' || lower(trim(p_phone))
    WHEN nullif(trim(coalesce(p_flat, '')), '') IS NOT NULL
      THEN 'flat:' || lower(trim(coalesce(p_building, ''))) || '|' || lower(trim(p_flat))
    WHEN nullif(trim(coalesce(p_email, '')), '') IS NOT NULL THEN 'email:' || lower(trim(p_email))
  END
$$;

CREATE INDEX IF NOT EXISTS orders_party_key_idx
  ON public.orders (public.customer_party_key(phone, building_name, flat_number, customer_email));

-- ---------------------------------------------------------------------------------------------
-- An invoice's own figures from its own payments (now also when no payment is left on it)
CREATE OR REPLACE FUNCTION public.recompute_order_payment(p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_paid NUMERIC;
  o RECORD;
  v_cancel BOOLEAN;
  v_due NUMERIC;
  v_status TEXT;
BEGIN
  PERFORM public.require_internal_or_admin();
  SELECT id, total_amount, invoice_cancelled, status, payment_status INTO o FROM orders WHERE id = p_order_id;
  IF NOT FOUND THEN RETURN; END IF;
  v_cancel := coalesce(o.invoice_cancelled, false) OR o.status = 'cancelled';
  SELECT coalesce(sum(amount), 0) INTO v_paid FROM customer_payments WHERE order_id = p_order_id;
  v_due := CASE WHEN v_cancel THEN 0 ELSE coalesce(o.total_amount, 0) - v_paid END;
  v_status := CASE
    WHEN v_cancel THEN o.payment_status
    WHEN coalesce(o.total_amount, 0) > 0 AND v_paid >= o.total_amount - 0.99 THEN 'paid'   -- under ₹1 left counts as paid
    WHEN coalesce(o.total_amount, 0) <= 0 THEN 'paid'
    WHEN v_paid > 0 THEN 'partial'
    ELSE 'unpaid' END;
  UPDATE orders SET amount_paid = v_paid, balance_due = v_due, payment_status = v_status
  WHERE id = p_order_id
    AND (amount_paid IS DISTINCT FROM v_paid OR balance_due IS DISTINCT FROM v_due
         OR payment_status IS DISTINCT FROM v_status);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.recompute_order_payment(UUID) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- The allocator: spread one customer's money over their invoices, oldest unpaid first.
CREATE OR REPLACE FUNCTION public.reallocate_customer_payments(p_key text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_moves integer := 0;
  t RECORD;
  s RECORD;
  p RECORD;
  v_need numeric;
  v_excess numeric;
  v_mv numeric;
  v_new uuid;
  v_guard integer := 0;
BEGIN
  PERFORM public.require_internal_or_admin();
  IF p_key IS NULL OR coalesce(current_setting('fc.realloc_running', true), '') = '1' THEN RETURN 0; END IF;
  PERFORM set_config('fc.realloc_running', '1', true);

  IF to_regclass('pg_temp._party_orders') IS NULL THEN
    CREATE TEMP TABLE _party_orders (id uuid PRIMARY KEY, created_at timestamptz, owed numeric) ON COMMIT DROP;
  ELSE
    TRUNCATE _party_orders;
  END IF;
  INSERT INTO _party_orders
  SELECT o.id, o.created_at,
         CASE WHEN coalesce(o.invoice_cancelled, false) OR o.status = 'cancelled' THEN 0 ELSE coalesce(o.total_amount, 0) END
  FROM orders o
  WHERE public.customer_party_key(o.phone, o.building_name, o.flat_number, o.customer_email) = p_key;

  -- 1. A round-off settlement on an invoice that is now over-paid is no longer needed: shrink it.
  FOR s IN
    SELECT po.id, sum(cp.amount) - po.owed AS excess
    FROM _party_orders po JOIN customer_payments cp ON cp.order_id = po.id
    GROUP BY po.id, po.owed
    HAVING sum(cp.amount) - po.owed >= 0.01
       AND bool_or(coalesce(cp.is_adjustment, false))
  LOOP
    v_excess := s.excess;
    FOR p IN SELECT id, amount FROM customer_payments
             WHERE order_id = s.id AND coalesce(is_adjustment, false) AND amount > 0
             ORDER BY payment_date DESC, id
    LOOP
      EXIT WHEN v_excess < 0.01;
      v_mv := least(v_excess, p.amount);
      IF v_mv >= p.amount - 0.001 THEN
        DELETE FROM customer_payments WHERE id = p.id;
      ELSE
        UPDATE customer_payments SET amount = round(amount - v_mv, 2) WHERE id = p.id;
      END IF;
      INSERT INTO customer_payment_moves (party_key, action, payment_id, from_order_id, amount)
      VALUES (p_key, 'settlement_reduced', p.id, s.id, v_mv);
      v_excess := v_excess - v_mv;
      v_moves := v_moves + 1;
    END LOOP;
  END LOOP;

  -- 2. Money beyond an invoice (or on a cancelled order) pays the oldest unpaid invoices.
  FOR t IN
    SELECT po.id, po.owed - coalesce((SELECT sum(amount) FROM customer_payments WHERE order_id = po.id), 0) AS short
    FROM _party_orders po
    WHERE po.owed > 0
    ORDER BY po.created_at, po.id
  LOOP
    v_need := t.short;
    WHILE v_need >= 0.01 LOOP
      v_guard := v_guard + 1;
      IF v_guard > 5000 THEN RAISE EXCEPTION 'reallocate_customer_payments: too many steps for %', p_key; END IF;
      -- the oldest invoice holding more than it owes, and its newest money payment
      SELECT po.id AS order_id, x.paid - po.owed AS excess INTO s
      FROM _party_orders po
      JOIN LATERAL (SELECT sum(amount) AS paid FROM customer_payments WHERE order_id = po.id) x ON true
      WHERE po.id <> t.id AND x.paid - po.owed >= 0.01
      ORDER BY po.created_at, po.id
      LIMIT 1;
      EXIT WHEN NOT FOUND;
      SELECT id, amount INTO p FROM customer_payments
      WHERE order_id = s.order_id AND NOT coalesce(is_adjustment, false) AND amount >= 0.01
      ORDER BY payment_date DESC, id
      LIMIT 1;
      IF NOT FOUND THEN
        -- only settlements left there (already reduced in step 1); nothing movable
        UPDATE _party_orders SET owed = owed + s.excess WHERE id = s.order_id; -- treat as used up
        CONTINUE;
      END IF;
      v_mv := round(least(v_need, s.excess, p.amount), 2);
      IF v_mv < 0.01 THEN EXIT; END IF;
      IF v_mv >= p.amount - 0.001 THEN
        UPDATE customer_payments SET order_id = t.id WHERE id = p.id;
        INSERT INTO customer_payment_moves (party_key, action, payment_id, from_order_id, to_order_id, amount)
        VALUES (p_key, 'moved', p.id, s.order_id, t.id, v_mv);
      ELSE
        UPDATE customer_payments SET amount = round(amount - v_mv, 2) WHERE id = p.id;
        INSERT INTO customer_payments (order_id, amount, payment_method, payment_date, reference_number, notes,
                                       recorded_by, is_adjustment, payment_batch_id)
        SELECT t.id, v_mv, payment_method, payment_date, reference_number, notes,
               recorded_by, false, coalesce(payment_batch_id, id)
        FROM customer_payments WHERE id = p.id
        RETURNING id INTO v_new;
        UPDATE customer_payments SET payment_batch_id = coalesce(payment_batch_id, id) WHERE id = p.id;
        INSERT INTO customer_payment_moves (party_key, action, payment_id, new_payment_id, from_order_id, to_order_id, amount)
        VALUES (p_key, 'split', p.id, v_new, s.order_id, t.id, v_mv);
      END IF;
      v_need := v_need - v_mv;
      v_moves := v_moves + 1;
    END LOOP;
  END LOOP;

  PERFORM set_config('fc.realloc_running', '', true);
  RETURN v_moves;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.reallocate_customer_payments(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reallocate_customer_payments(text) TO authenticated;  -- admin check inside

-- ---------------------------------------------------------------------------------------------
-- Triggers: run the allocator whenever a customer's payments or invoices change
CREATE OR REPLACE FUNCTION public.trg_realloc_on_payment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k1 text; k2 text;
BEGIN
  IF coalesce(current_setting('fc.realloc_running', true), '') = '1'
     OR coalesce(current_setting('fc.realloc_skip', true), '') = '1' THEN RETURN NULL; END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT customer_party_key(phone, building_name, flat_number, customer_email) INTO k1 FROM orders WHERE id = NEW.order_id;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    SELECT customer_party_key(phone, building_name, flat_number, customer_email) INTO k2 FROM orders WHERE id = OLD.order_id;
  END IF;
  PERFORM reallocate_customer_payments(k1);
  IF k2 IS DISTINCT FROM k1 THEN PERFORM reallocate_customer_payments(k2); END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS zz_realloc_on_payment ON public.customer_payments;
CREATE TRIGGER zz_realloc_on_payment AFTER INSERT OR UPDATE OF amount, order_id OR DELETE ON public.customer_payments
  FOR EACH ROW EXECUTE FUNCTION public.trg_realloc_on_payment();

CREATE OR REPLACE FUNCTION public.trg_realloc_on_order()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE k1 text; k2 text;
BEGIN
  IF coalesce(current_setting('fc.realloc_running', true), '') = '1'
     OR coalesce(current_setting('fc.realloc_skip', true), '') = '1' THEN RETURN NULL; END IF;
  k1 := customer_party_key(NEW.phone, NEW.building_name, NEW.flat_number, NEW.customer_email);
  IF TG_OP = 'UPDATE' THEN
    k2 := customer_party_key(OLD.phone, OLD.building_name, OLD.flat_number, OLD.customer_email);
  END IF;
  -- Nothing to spread for a customer without any payments: skip the work.
  IF EXISTS (SELECT 1 FROM customer_payments cp JOIN orders o ON o.id = cp.order_id
             WHERE customer_party_key(o.phone, o.building_name, o.flat_number, o.customer_email) = k1) THEN
    PERFORM reallocate_customer_payments(k1);
  END IF;
  IF k2 IS DISTINCT FROM k1 AND k2 IS NOT NULL THEN PERFORM reallocate_customer_payments(k2); END IF;
  IF TG_OP = 'UPDATE' THEN PERFORM recompute_order_payment(NEW.id); END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS zz_realloc_on_order ON public.orders;
CREATE TRIGGER zz_realloc_on_order
  AFTER INSERT OR UPDATE OF total_amount, invoice_cancelled, status, phone, building_name, flat_number, customer_email
  ON public.orders FOR EACH ROW EXECUTE FUNCTION public.trg_realloc_on_order();

-- Order totals are always whole rupees (each line keeps its paise; the invoice shows a Round off line)
CREATE OR REPLACE FUNCTION public.trg_order_total_whole_rupees()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.total_amount IS NOT NULL THEN NEW.total_amount := round(NEW.total_amount); END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS order_total_whole_rupees ON public.orders;
CREATE TRIGGER order_total_whole_rupees BEFORE INSERT OR UPDATE OF total_amount ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.trg_order_total_whole_rupees();

-- ---------------------------------------------------------------------------------------------
-- One-off clean-up of existing data
SELECT set_config('fc.realloc_skip', '1', true);

-- a. Whole-rupee totals everywhere
UPDATE orders SET total_amount = round(total_amount) WHERE total_amount <> round(total_amount);

-- b. Paise over-payments from rounding (under ₹1 over on a live invoice): trim them
CREATE TEMP TABLE _trim ON COMMIT DROP AS
SELECT DISTINCT ON (x.order_id) cp.id AS payment_id, x.order_id, x.key, round(x.over, 2) AS over
FROM (
  SELECT o.id AS order_id, customer_party_key(o.phone, o.building_name, o.flat_number, o.customer_email) AS key,
         sum(cp.amount) - o.total_amount AS over
  FROM orders o JOIN customer_payments cp ON cp.order_id = o.id
  WHERE NOT (coalesce(o.invoice_cancelled, false) OR o.status = 'cancelled')
  GROUP BY o.id
  HAVING sum(cp.amount) - o.total_amount >= 0.005 AND sum(cp.amount) - o.total_amount < 1
) x
JOIN customer_payments cp ON cp.order_id = x.order_id AND cp.amount >= x.over - 0.001
ORDER BY x.order_id, coalesce(cp.is_adjustment, false) DESC, cp.payment_date DESC;
UPDATE customer_payments cp SET amount = round(cp.amount - t.over, 2) FROM _trim t WHERE cp.id = t.payment_id;
INSERT INTO customer_payment_moves (party_key, action, payment_id, from_order_id, amount)
SELECT key, 'paise_trimmed', payment_id, order_id, over FROM _trim;
DELETE FROM customer_payments cp USING _trim t WHERE cp.id = t.payment_id AND cp.amount = 0;

-- c. Re-spread every customer's payments (skip flag off so the allocator runs; its own changes
--    don't re-trigger it)
SELECT set_config('fc.realloc_skip', '', true);
SELECT count(*) AS customers, sum(public.reallocate_customer_payments(k)) AS payment_moves
FROM (SELECT DISTINCT customer_party_key(o.phone, o.building_name, o.flat_number, o.customer_email) AS k
      FROM orders o WHERE EXISTS (SELECT 1 FROM customer_payments cp WHERE cp.order_id = o.id)) ks
WHERE k IS NOT NULL;
SELECT set_config('fc.realloc_skip', '1', true);

-- d. Paise still owed on an invoice that has been paid (paid amounts with paise): settle as round-off
INSERT INTO customer_payments (order_id, amount, payment_method, is_adjustment, notes)
SELECT o.id, round(o.total_amount - x.paid, 2), 'settlement', true, 'Paise round-off (payments clean-up)'
FROM orders o
JOIN (SELECT order_id, sum(amount) AS paid FROM customer_payments GROUP BY order_id) x ON x.order_id = o.id
WHERE NOT (coalesce(o.invoice_cancelled, false) OR o.status = 'cancelled')
  AND o.total_amount - x.paid >= 0.005 AND o.total_amount - x.paid < 1;
INSERT INTO customer_payment_moves (party_key, action, payment_id, from_order_id, amount)
SELECT customer_party_key(o.phone, o.building_name, o.flat_number, o.customer_email), 'paise_settled', cp.id, o.id, cp.amount
FROM customer_payments cp JOIN orders o ON o.id = cp.order_id
WHERE cp.notes = 'Paise round-off (payments clean-up)' AND cp.payment_date > now() - interval '10 minutes'
  AND NOT EXISTS (SELECT 1 FROM customer_payment_moves m WHERE m.payment_id = cp.id AND m.action = 'paise_settled');

-- e. Every invoice's own paid / balance / status from its own payments
SELECT count(*) AS invoices_recomputed FROM (
  SELECT public.recompute_order_payment(o.id) FROM orders o
  WHERE EXISTS (SELECT 1 FROM customer_payments cp WHERE cp.order_id = o.id)
     OR o.payment_status IS DISTINCT FROM 'unpaid' OR o.amount_paid IS DISTINCT FROM 0
) r;
SELECT set_config('fc.realloc_skip', '', true);

-- ---------------------------------------------------------------------------------------------
-- Result
SELECT action, count(*) AS changes, round(sum(amount), 2) AS amount
FROM customer_payment_moves WHERE moved_at > now() - interval '10 minutes'
GROUP BY action
UNION ALL
SELECT 'B2901 balance now', NULL,
  (SELECT round(sum(CASE WHEN coalesce(o.invoice_cancelled, false) OR o.status = 'cancelled' THEN 0 ELSE o.total_amount END)
               - coalesce(sum(p.paid), 0), 2)
   FROM orders o LEFT JOIN (SELECT order_id, sum(amount) AS paid FROM customer_payments GROUP BY order_id) p ON p.order_id = o.id
   WHERE o.building_name ILIKE 'Zenith Residences' AND o.flat_number ILIKE 'B2901')
UNION ALL
SELECT 'Invoices with money over their total (should be credit only)', count(*), round(sum(over), 2)
FROM (SELECT o.id, sum(cp.amount) - CASE WHEN coalesce(o.invoice_cancelled, false) OR o.status = 'cancelled' THEN 0 ELSE o.total_amount END AS over
      FROM orders o JOIN customer_payments cp ON cp.order_id = o.id GROUP BY o.id) z
WHERE over >= 0.01;

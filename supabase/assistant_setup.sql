-- FreshCuts Daily: Assistant sandbox. Run once in the Supabase SQL editor (new project).
-- Safe to re-run. Then run supabase/migrations/20261130100000_assistant_v2.sql, which replaces the
-- views and the query runner below with the current versions.

-- 1. Sandbox schema and a read-only role that can see only the analytics views
CREATE SCHEMA IF NOT EXISTS analytics;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'analytics_ro') THEN
    CREATE ROLE analytics_ro NOLOGIN;
  END IF;
END $$;
GRANT analytics_ro TO postgres;
REVOKE ALL ON SCHEMA analytics FROM PUBLIC;
GRANT USAGE ON SCHEMA analytics TO analytics_ro;

-- 2. The views (no phone, email, address, notes, customer names or stored paid/due columns)
CREATE OR REPLACE VIEW analytics.orders AS
SELECT o.id AS order_id,
       (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS order_date,
       o.invoice_number, o.building_name, o.flat_number, o.status, o.order_source,
       o.total_amount, COALESCE(o.shipping_cost, 0) AS shipping_cost,
       COALESCE(o.discount_amount, 0) AS discount_amount, o.weight_finalized
FROM public.orders o
WHERE o.invoice_cancelled = false AND o.status <> 'cancelled';

CREATE OR REPLACE VIEW analytics.order_items AS
SELECT oi.id AS item_id, oi.order_id, ao.order_date, ao.building_name, ao.flat_number,
       oi.product_name, c.name AS category_name, oi.quantity, oi.unit_price, oi.total_price,
       oi.vendor_cost, v.name AS vendor_name, oi.actual_weight
FROM public.order_items oi
JOIN analytics.orders ao ON ao.order_id = oi.order_id
LEFT JOIN public.products p ON p.id = oi.product_id
LEFT JOIN public.categories c ON c.id = p.category_id
LEFT JOIN public.vendors v ON v.id = oi.vendor_id;

CREATE OR REPLACE VIEW analytics.payments AS
SELECT cp.id AS payment_id, (cp.payment_date AT TIME ZONE 'Asia/Kolkata')::date AS payment_date,
       cp.amount, cp.payment_method, o.building_name, o.flat_number, o.invoice_number
FROM public.customer_payments cp
JOIN public.orders o ON o.id = cp.order_id;

CREATE OR REPLACE VIEW analytics.purchase_orders AS
SELECT po.id AS po_id, po.po_number, v.name AS vendor_name,
       (po.order_date AT TIME ZONE 'Asia/Kolkata')::date AS po_date,
       po.status, po.subtotal, po.tax_amount, po.total_amount
FROM public.purchase_orders po
JOIN public.vendors v ON v.id = po.vendor_id
WHERE po.status <> 'cancelled';

CREATE OR REPLACE VIEW analytics.purchase_items AS
SELECT poi.id AS line_id, ap.vendor_name, ap.po_date, ap.po_number, poi.product_name,
       poi.quantity, poi.unit_cost, poi.total_cost
FROM public.purchase_order_items poi
JOIN analytics.purchase_orders ap ON ap.po_id = poi.purchase_order_id;

CREATE OR REPLACE VIEW analytics.vendor_payments AS
SELECT vp.id AS payment_id, v.name AS vendor_name,
       (vp.payment_date AT TIME ZONE 'Asia/Kolkata')::date AS payment_date,
       vp.amount, vp.payment_method
FROM public.vendor_payments vp
JOIN public.vendors v ON v.id = vp.vendor_id;

CREATE OR REPLACE VIEW analytics.expenses AS
SELECT e.id AS expense_id, e.expense_date, e.category, e.sub_category, e.amount, e.paid_by
FROM public.expenses e;

CREATE OR REPLACE VIEW analytics.products AS
SELECT p.id AS product_id, p.name AS product_name, c.name AS category_name,
       p.price, p.unit, p.is_published, p.in_stock
FROM public.products p
LEFT JOIN public.categories c ON c.id = p.category_id;

CREATE OR REPLACE VIEW analytics.live_chicken_rates AS
SELECT rate_date, rate FROM public.live_chicken_rates;

REVOKE ALL ON ALL TABLES IN SCHEMA analytics FROM PUBLIC, anon, authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO analytics_ro;

-- 3. The query runner. It is OWNED by the read-only role, so everything it executes
--    runs with that role's limited rights, whatever SQL it is given.
CREATE OR REPLACE FUNCTION analytics.run_readonly(p_query text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = analytics, pg_catalog
AS $$
DECLARE
  q text := btrim(p_query);
  result json;
BEGIN
  q := regexp_replace(q, ';\s*$', '');
  IF q !~* '^(select|with)\s' THEN
    RAISE EXCEPTION 'Only SELECT queries are allowed';
  END IF;
  IF position(';' IN q) > 0 OR position('--' IN q) > 0 OR position('/*' IN q) > 0 THEN
    RAISE EXCEPTION 'One statement only, without comments';
  END IF;
  EXECUTE 'SELECT COALESCE(json_agg(row_to_json(t)), ''[]''::json) FROM (SELECT * FROM (' || q || ') AS sub LIMIT 500) AS t' INTO result;
  RETURN result;
END
$$;
GRANT CREATE ON SCHEMA analytics TO analytics_ro;
ALTER FUNCTION analytics.run_readonly(text) OWNER TO analytics_ro;
REVOKE CREATE ON SCHEMA analytics FROM analytics_ro;
REVOKE EXECUTE ON FUNCTION analytics.run_readonly(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION analytics.run_readonly(text) TO postgres;

-- 4. Public entry point: admins only
CREATE OR REPLACE FUNCTION public.assistant_query(p_query text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'permission denied: admin role required';
  END IF;
  RETURN analytics.run_readonly(p_query);
END
$$;
REVOKE EXECUTE ON FUNCTION public.assistant_query(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assistant_query(text) TO authenticated;

-- 5. Audit log (admins can read it; only the edge function writes to it)
CREATE TABLE IF NOT EXISTS public.assistant_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  question text NOT NULL,
  answer text,
  queries jsonb NOT NULL DEFAULT '[]'::jsonb,
  model text,
  input_tokens int,
  output_tokens int,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.assistant_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read assistant log" ON public.assistant_log;
CREATE POLICY "Admins read assistant log" ON public.assistant_log
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role));

-- 6. Check: the 'authenticated' row should list a statement_timeout
SELECT rolname, rolconfig FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role');

-- Optional checks (run each line on its own):
--   SELECT public.assistant_query('select 1 as x');   -- must fail: permission denied: admin role required
--   SET ROLE analytics_ro;
--   SELECT COUNT(*) FROM analytics.orders;            -- works
--   SELECT COUNT(*) FROM public.orders;               -- must fail: permission denied
--   RESET ROLE;

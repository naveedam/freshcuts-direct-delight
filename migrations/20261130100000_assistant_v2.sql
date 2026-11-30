-- FreshCuts Daily: Assistant v2. Run once in the Supabase SQL editor, after assistant_setup.sql.
-- Safe to re-run.
--
-- 1. The sandbox becomes truly read-only: every query runs in a read-only transaction, so even a
--    SELECT that calls an app function cannot change data. Queries may not reach other schemas
--    (public, auth, storage ...) or change settings.
-- 2. The views now follow the same rules as the app screens:
--    - sales are invoiced orders; collections leave out settlements and credit adjustments
--    - line margins use the customer's actual weight and the vendor weight x vendor rate
--    - removed (zeroed) order lines are left out
--    - purchase orders carry paid, payment status and outstanding; reconciliation lines are flagged
--    - expenses carry their type and spread dates; capital is left out of daily expenses
-- 3. New summary views (daily, monthly, vendor balances, flat balances), so most questions need
--    one query instead of four or five.

-- Views are dropped and recreated because their columns change.
DROP VIEW IF EXISTS analytics.monthly_summary, analytics.daily_summary, analytics.expense_daily,
  analytics.vendor_balances, analytics.flat_balances, analytics.purchase_items,
  analytics.purchase_orders, analytics.vendor_payments, analytics.payments, analytics.order_items,
  analytics.orders, analytics.expenses, analytics.products, analytics.live_chicken_rates CASCADE;

-- Orders: every non-cancelled order. invoiced = billed to the customer (counts as a sale).
CREATE VIEW analytics.orders AS
SELECT o.id AS order_id,
       (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS order_date,
       o.invoice_number, o.building_name, o.flat_number, o.status, o.order_source,
       COALESCE(o.converted_to_sale, false) AS invoiced,
       o.total_amount, COALESCE(o.shipping_cost, 0) AS shipping_cost,
       COALESCE(o.discount_amount, 0) AS discount_amount, o.weight_finalized
FROM public.orders o
WHERE COALESCE(o.invoice_cancelled, false) = false AND o.status IS DISTINCT FROM 'cancelled';

-- Order lines. billed_qty is what the customer is charged for (actual weight when weighed);
-- vendor_qty is what the vendor is paid for (vendor weight, else actual, else ordered).
CREATE VIEW analytics.order_items AS
SELECT oi.id AS item_id, oi.order_id, ao.order_date, ao.invoiced, ao.invoice_number,
       ao.building_name, ao.flat_number,
       oi.product_name, c.name AS category_name,
       CASE WHEN p.pricing_model = 'unit_based' THEN 'piece' ELSE 'kg' END AS sold_by,
       oi.quantity AS ordered_qty,
       COALESCE(NULLIF(oi.actual_weight, 0), oi.quantity) AS billed_qty,
       oi.unit_price, oi.total_price,
       v.name AS vendor_name, oi.vendor_cost,
       COALESCE(NULLIF(oi.vendor_supplied_weight, 0), NULLIF(oi.actual_weight, 0), oi.quantity) AS vendor_qty,
       round(COALESCE(NULLIF(oi.vendor_supplied_weight, 0), NULLIF(oi.actual_weight, 0), oi.quantity)
             * COALESCE(oi.vendor_cost, 0), 2) AS line_cost,
       (oi.vendor_cost IS NULL OR oi.vendor_cost = 0) AS cost_missing
FROM public.order_items oi
JOIN analytics.orders ao ON ao.order_id = oi.order_id
LEFT JOIN public.products p ON p.id = oi.product_id
LEFT JOIN public.categories c ON c.id = p.category_id
LEFT JOIN public.vendors v ON v.id = oi.vendor_id
WHERE COALESCE(oi.quantity, 0) > 0 OR COALESCE(oi.total_price, 0) > 0;

-- Customer payments. is_adjustment = a settlement or credit adjustment, not money received.
CREATE VIEW analytics.payments AS
SELECT cp.id AS payment_id, cp.order_id,
       (cp.payment_date AT TIME ZONE 'Asia/Kolkata')::date AS payment_date,
       cp.amount, cp.payment_method, COALESCE(cp.is_adjustment, false) AS is_adjustment,
       o.building_name, o.flat_number, o.invoice_number
FROM public.customer_payments cp
JOIN public.orders o ON o.id = cp.order_id;

-- Purchase orders, with what has been paid and what is still owed on each.
CREATE VIEW analytics.purchase_orders AS
SELECT po.id AS po_id, po.po_number, v.name AS vendor_name,
       (po.order_date AT TIME ZONE 'Asia/Kolkata')::date AS po_date,
       po.status, po.subtotal, po.tax_amount, po.total_amount,
       COALESCE(po.paid_amount, 0) AS paid_amount,
       CASE WHEN po.total_amount <= 0 THEN 'paid' ELSE po.payment_status END AS payment_status,
       greatest(0, po.total_amount - least(COALESCE(po.paid_amount, 0), po.total_amount)) AS outstanding,
       COALESCE(r.amount, 0) AS reconciliation_amount,
       (r.amount IS NOT NULL OR COALESCE(po.notes, '') ILIKE 'Vendor reconciliation%') AS is_reconciliation
FROM public.purchase_orders po
JOIN public.vendors v ON v.id = po.vendor_id
LEFT JOIN LATERAL (
  SELECT sum(COALESCE(i.total_cost, 0) + COALESCE(i.tax_amount, 0)) AS amount
  FROM public.purchase_order_items i
  WHERE i.purchase_order_id = po.id AND i.product_name ILIKE 'Reconciliation%'
  HAVING count(*) > 0
) r ON true
WHERE po.status IS DISTINCT FROM 'cancelled';

-- Purchase order lines, with the customer invoice and flat each line was bought for.
CREATE VIEW analytics.purchase_items AS
SELECT poi.id AS line_id, ap.po_id, ap.po_number, ap.vendor_name, ap.po_date, ap.status,
       poi.product_name, poi.quantity, poi.unit_cost, poi.total_cost,
       COALESCE(poi.tax_amount, 0) AS tax_amount,
       (poi.product_name ILIKE 'Reconciliation%') AS is_reconciliation,
       o.invoice_number, o.building_name, o.flat_number
FROM public.purchase_order_items poi
JOIN analytics.purchase_orders ap ON ap.po_id = poi.purchase_order_id
LEFT JOIN public.orders o ON o.id = poi.order_id
WHERE COALESCE(poi.quantity, 0) > 0 OR COALESCE(poi.total_cost, 0) > 0;

CREATE VIEW analytics.vendor_payments AS
SELECT vp.id AS payment_id, v.name AS vendor_name,
       (vp.payment_date AT TIME ZONE 'Asia/Kolkata')::date AS payment_date,
       vp.amount, vp.payment_method, po.po_number
FROM public.vendor_payments vp
JOIN public.vendors v ON v.id = vp.vendor_id
LEFT JOIN public.purchase_orders po ON po.id = vp.purchase_order_id;

-- What each vendor is owed: the same figures as the Vendors, Ledger and Statements tabs.
CREATE VIEW analytics.vendor_balances AS
WITH po AS (
  SELECT vendor_name, count(*) AS po_count, sum(total_amount) AS purchases,
         sum(least(paid_amount, total_amount)) AS applied, sum(outstanding) AS outstanding,
         max(po_date) AS last_po_date
  FROM analytics.purchase_orders GROUP BY vendor_name
), pay AS (
  SELECT vendor_name, sum(amount) AS paid, max(payment_date) AS last_payment_date
  FROM analytics.vendor_payments GROUP BY vendor_name
)
SELECT COALESCE(po.vendor_name, pay.vendor_name) AS vendor_name,
       COALESCE(po.po_count, 0) AS po_count,
       round(COALESCE(po.purchases, 0), 2) AS purchases,
       round(COALESCE(pay.paid, 0), 2) AS paid,
       round(COALESCE(po.outstanding, 0), 2) AS outstanding,
       round(greatest(0, COALESCE(pay.paid, 0) - COALESCE(po.applied, 0)), 2) AS advance,
       po.last_po_date, pay.last_payment_date
FROM po FULL JOIN pay ON pay.vendor_name = po.vendor_name;

-- What each flat owes: billed (non-cancelled orders) minus everything received or settled.
-- Under 1 rupee counts as settled. A negative balance is credit (paid in advance).
CREATE VIEW analytics.flat_balances AS
WITH billed AS (
  SELECT building_name, flat_number, sum(total_amount) AS billed, count(*) AS orders,
         max(order_date) AS last_order_date
  FROM analytics.orders GROUP BY 1, 2
), recv AS (
  SELECT building_name, flat_number, sum(amount) AS received,
         sum(amount) FILTER (WHERE NOT is_adjustment) AS cash_received,
         max(payment_date) FILTER (WHERE NOT is_adjustment) AS last_payment_date
  FROM analytics.payments GROUP BY 1, 2
)
SELECT COALESCE(b.building_name, r.building_name) AS building_name,
       COALESCE(b.flat_number, r.flat_number) AS flat_number,
       COALESCE(b.orders, 0) AS orders,
       round(COALESCE(b.billed, 0), 2) AS billed,
       round(COALESCE(r.cash_received, 0), 2) AS cash_received,
       round(COALESCE(r.received, 0), 2) AS received_incl_adjustments,
       CASE WHEN abs(COALESCE(b.billed, 0) - COALESCE(r.received, 0)) < 1 THEN 0
            ELSE round(COALESCE(b.billed, 0) - COALESCE(r.received, 0), 2) END AS balance,
       b.last_order_date, r.last_payment_date
FROM billed b
FULL JOIN recv r ON COALESCE(r.building_name, '') = COALESCE(b.building_name, '')
                AND COALESCE(r.flat_number, '') = COALESCE(b.flat_number, '');

CREATE VIEW analytics.expenses AS
SELECT e.id AS expense_id, e.expense_date, e.category, e.sub_category, e.amount, e.paid_by,
       COALESCE(e.expense_type, 'daily') AS expense_type, e.spread_from, e.spread_to
FROM public.expenses e;

-- Running expenses per day, as the Exec Dashboard counts them: capital left out; an overhead with
-- spread dates shared out evenly over each day of its span.
CREATE VIEW analytics.expense_daily AS
SELECT e.expense_date AS day, e.category, e.amount::numeric AS amount
FROM analytics.expenses e
WHERE e.expense_type <> 'capital' AND e.spread_from IS NULL
UNION ALL
SELECT d::date AS day, e.category,
       e.amount::numeric / ((e.spread_to - e.spread_from) + 1) AS amount
FROM analytics.expenses e
CROSS JOIN LATERAL generate_series(e.spread_from, e.spread_to, interval '1 day') d
WHERE e.expense_type <> 'capital' AND e.spread_from IS NOT NULL AND e.spread_to >= e.spread_from;

-- One row per day: the Exec Dashboard figures.
CREATE VIEW analytics.daily_summary AS
WITH f AS (
  SELECT order_date AS day, count(*) AS orders, sum(total_amount) AS sales,
         count(DISTINCT (building_name, flat_number)) AS active_flats,
         0::numeric AS collections, 0::numeric AS purchases, 0::numeric AS reconciliation, 0::numeric AS expenses
  FROM analytics.orders WHERE invoiced GROUP BY 1
  UNION ALL
  SELECT payment_date, 0, 0, 0, sum(amount), 0, 0, 0
  FROM analytics.payments WHERE NOT is_adjustment GROUP BY 1
  UNION ALL
  SELECT po_date, 0, 0, 0, 0, sum(total_amount), sum(reconciliation_amount), 0
  FROM analytics.purchase_orders GROUP BY 1
  UNION ALL
  SELECT day, 0, 0, 0, 0, 0, 0, sum(amount) FROM analytics.expense_daily GROUP BY 1
)
SELECT day,
       sum(orders)::int AS orders, round(sum(sales), 2) AS sales, sum(active_flats)::int AS active_flats,
       round(sum(collections), 2) AS collections,
       round(sum(purchases), 2) AS purchases, round(sum(reconciliation), 2) AS reconciliation_purchases,
       round(sum(expenses), 2) AS expenses,
       round(sum(sales) - sum(purchases), 2) AS gross_profit,
       round(sum(sales) - sum(purchases) - sum(expenses), 2) AS net_profit
FROM f GROUP BY day;

-- One row per month (active_flats is distinct across the whole month).
CREATE VIEW analytics.monthly_summary AS
WITH f AS (
  SELECT date_trunc('month', order_date)::date AS month, count(*) AS orders, sum(total_amount) AS sales,
         count(DISTINCT (building_name, flat_number)) AS active_flats,
         0::numeric AS collections, 0::numeric AS purchases, 0::numeric AS reconciliation, 0::numeric AS expenses
  FROM analytics.orders WHERE invoiced GROUP BY 1
  UNION ALL
  SELECT date_trunc('month', payment_date)::date, 0, 0, 0, sum(amount), 0, 0, 0
  FROM analytics.payments WHERE NOT is_adjustment GROUP BY 1
  UNION ALL
  SELECT date_trunc('month', po_date)::date, 0, 0, 0, 0, sum(total_amount), sum(reconciliation_amount), 0
  FROM analytics.purchase_orders GROUP BY 1
  UNION ALL
  SELECT date_trunc('month', day)::date, 0, 0, 0, 0, 0, 0, sum(amount) FROM analytics.expense_daily GROUP BY 1
)
SELECT month,
       sum(orders)::int AS orders, round(sum(sales), 2) AS sales, sum(active_flats)::int AS active_flats,
       round(sum(sales) / NULLIF(sum(orders), 0), 2) AS avg_order_value,
       round(sum(collections), 2) AS collections,
       round(sum(purchases), 2) AS purchases, round(sum(reconciliation), 2) AS reconciliation_purchases,
       round(sum(expenses), 2) AS expenses,
       round(sum(sales) - sum(purchases), 2) AS gross_profit,
       round(sum(sales) - sum(purchases) - sum(expenses), 2) AS net_profit
FROM f GROUP BY month;

CREATE VIEW analytics.products AS
SELECT p.id AS product_id, p.name AS product_name, c.name AS category_name,
       p.price, p.unit, p.is_published, p.in_stock
FROM public.products p
LEFT JOIN public.categories c ON c.id = p.category_id;

CREATE VIEW analytics.live_chicken_rates AS
SELECT rate_date, rate FROM public.live_chicken_rates;

REVOKE ALL ON ALL TABLES IN SCHEMA analytics FROM PUBLIC, anon, authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA analytics TO analytics_ro;

-- The query runner, hardened.
CREATE OR REPLACE FUNCTION analytics.run_readonly(p_query text)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = analytics, pg_catalog
AS $$
DECLARE
  q text := btrim(p_query);
  plain text;
  result json;
BEGIN
  -- Nothing after this line can write, whatever functions the query calls.
  SET LOCAL transaction_read_only = on;

  q := regexp_replace(q, ';\s*$', '');
  IF q !~* '^(select|with)\s' THEN
    RAISE EXCEPTION 'Only SELECT queries are allowed';
  END IF;
  IF position(';' IN q) > 0 OR position('--' IN q) > 0 OR position('/*' IN q) > 0 THEN
    RAISE EXCEPTION 'One statement only, without comments';
  END IF;
  -- Only the analytics views: no other schemas, settings or server functions.
  plain := lower(replace(q, '"', ''));
  IF plain ~ '\m(public|auth|storage|extensions|vault|graphql|graphql_public|realtime|net|cron|supabase_functions|supabase_migrations|pgsodium|pgsodium_masks|pgbouncer|information_schema|pg_temp\w*|pg_toast)\s*\.'
     OR plain ~ '\m(set_config|pg_sleep\w*|pg_read\w*|pg_ls\w*|pg_stat_file|lo_\w+|dblink\w*|pg_terminate_backend|pg_cancel_backend|pg_advisory\w*|txid_\w+|pg_notify|query_to_xml\w*|table_to_xml\w*|cursor_to_xml\w*|database_to_xml\w*|schema_to_xml\w*)\s*\(' THEN
    RAISE EXCEPTION 'Only the analytics views can be queried';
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

-- Each admin's recent questions, for the 'Recent' list on the Assistant page.
CREATE INDEX IF NOT EXISTS assistant_log_user_created_idx ON public.assistant_log (user_id, created_at DESC);

-- Checks: the first two should each return one row; the last two must fail.
SELECT 'monthly_summary' AS view, count(*) AS months FROM analytics.monthly_summary;
SELECT rolname, rolconfig FROM pg_roles WHERE rolname = 'authenticated';  -- should list a statement_timeout
--   SELECT analytics.run_readonly('select public.allocate_all_vendor_payments()');  -- must fail
--   SELECT analytics.run_readonly('select pg_sleep(1)');                          -- must fail

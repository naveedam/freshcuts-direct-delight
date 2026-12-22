-- Daily checks: catch data-entry mistakes on the day they happen.
--
-- 1. entry_price_stats(names): for each product, the usual selling price, buying cost, quantity and
--    vendor over the last 60 days. The order and PO screens use it to warn about unusual entries
--    before saving (₹62 instead of ₹620, wrong vendor, 10 kg instead of 1 kg, ₹0 lines).
-- 2. entry_check_overrides: every "Save anyway", with the warnings shown and the reason given.
-- 3. vendor_day_confirmations: each vendor's day, confirmed with the vendor (or the vendor's own
--    figure, when it differs). The app is the only record, so the vendor confirming is the check.
-- 4. day_checks(date): everything wrong or unusual on a day. day_check_oks: an item marked OK, with a reason.
-- 5. close_day / reopen_day / days_to_close: a day can be closed only when every item is fixed or OK'd.
--    Checks start from 22 Dec 2026, so older days don't need closing.
-- Admins only. Safe to re-run.

-- ---------- tables ----------
CREATE TABLE IF NOT EXISTS public.entry_check_overrides (
  id bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid DEFAULT auth.uid(),
  screen text NOT NULL,
  ref text,
  warnings text[] NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500)
);

CREATE TABLE IF NOT EXISTS public.vendor_day_confirmations (
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  day date NOT NULL,
  app_amount numeric(12,2) NOT NULL,           -- the app's total when it was confirmed
  vendor_amount numeric(12,2),                 -- the vendor's figure, only when it differs
  note text CHECK (length(note) <= 500),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  confirmed_by uuid DEFAULT auth.uid(),
  PRIMARY KEY (vendor_id, day)
);

CREATE TABLE IF NOT EXISTS public.day_check_oks (
  day date NOT NULL,
  check_key text NOT NULL,
  ref text NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid DEFAULT auth.uid(),
  PRIMARY KEY (day, check_key, ref)
);

CREATE TABLE IF NOT EXISTS public.day_closes (
  day date PRIMARY KEY,
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid DEFAULT auth.uid(),
  note text CHECK (length(note) <= 500)
);

CREATE TABLE IF NOT EXISTS public.day_close_log (
  id bigserial PRIMARY KEY,
  day date NOT NULL,
  action text NOT NULL CHECK (action IN ('closed', 'reopened')),
  reason text,
  at timestamptz NOT NULL DEFAULT now(),
  by_user uuid DEFAULT auth.uid()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['entry_check_overrides', 'vendor_day_confirmations', 'day_check_oks', 'day_closes', 'day_close_log'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "Admins manage %s" ON public.%I', t, t);
    EXECUTE format('CREATE POLICY "Admins manage %s" ON public.%I FOR ALL TO authenticated
                    USING (public.has_role(auth.uid(), ''admin'')) WITH CHECK (public.has_role(auth.uid(), ''admin''))', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS order_items_name_idx ON public.order_items (lower(btrim(product_name)));
CREATE INDEX IF NOT EXISTS po_items_order_item_idx ON public.purchase_order_items (order_item_id);

-- ---------- usual prices, quantities and vendor per product ----------
DROP FUNCTION IF EXISTS public.entry_price_stats(text[], date);
CREATE FUNCTION public.entry_price_stats(p_names text[], p_before date DEFAULT NULL)
RETURNS TABLE (
  product_name text,
  sale_median numeric, sale_n bigint,
  cost_median numeric, cost_n bigint,
  qty_median numeric,
  usual_vendor_id uuid, usual_vendor_name text, vendor_share numeric, vendor_n bigint
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_to date := coalesce(p_before, (now() AT TIME ZONE 'Asia/Kolkata')::date + 1);
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH names AS (SELECT DISTINCT lower(btrim(n)) AS k FROM unnest(p_names) n WHERE btrim(coalesce(n, '')) <> ''),
  sold AS (
    SELECT lower(btrim(oi.product_name)) AS k, oi.unit_price, oi.quantity, oi.vendor_id
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE lower(btrim(oi.product_name)) IN (SELECT k FROM names)
      AND o.status <> 'cancelled' AND NOT coalesce(o.invoice_cancelled, false)
      AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date >= v_to - 60
      AND (o.created_at AT TIME ZONE 'Asia/Kolkata')::date < v_to
      AND coalesce(oi.total_price, 0) >= 1 AND oi.unit_price > 0
  ),
  bought AS (
    SELECT lower(btrim(pl.product_name)) AS k, pl.unit_cost
    FROM purchase_order_items pl JOIN purchase_orders x ON x.id = pl.purchase_order_id
    WHERE lower(btrim(pl.product_name)) IN (SELECT k FROM names)
      AND coalesce(x.status, '') <> 'cancelled'
      AND (x.order_date AT TIME ZONE 'Asia/Kolkata')::date >= v_to - 60
      AND (x.order_date AT TIME ZONE 'Asia/Kolkata')::date < v_to
      AND pl.unit_cost > 1
  ),
  s AS (
    SELECT k, percentile_cont(0.5) WITHIN GROUP (ORDER BY unit_price)::numeric AS med, count(*) AS n,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY quantity)::numeric AS qmed
    FROM sold GROUP BY k
  ),
  c AS (
    SELECT k, percentile_cont(0.5) WITHIN GROUP (ORDER BY unit_cost)::numeric AS med, count(*) AS n
    FROM bought GROUP BY k
  ),
  v AS (
    SELECT DISTINCT ON (k) k, vendor_id, cnt, sum(cnt) OVER (PARTITION BY k) AS total
    FROM (SELECT k, vendor_id, count(*) AS cnt FROM sold WHERE vendor_id IS NOT NULL GROUP BY k, vendor_id) z
    ORDER BY k, cnt DESC
  )
  SELECT names.k, round(s.med, 2), coalesce(s.n, 0), round(c.med, 2), coalesce(c.n, 0), round(s.qmed, 3),
         v.vendor_id, vd.name, round(v.cnt / nullif(v.total, 0), 2), coalesce(v.total, 0)::bigint
  FROM names
  LEFT JOIN s ON s.k = names.k
  LEFT JOIN c ON c.k = names.k
  LEFT JOIN v ON v.k = names.k
  LEFT JOIN vendors vd ON vd.id = v.vendor_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.entry_price_stats(text[], date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.entry_price_stats(text[], date) TO authenticated;

-- ---------- everything to look at for one day ----------
-- severity: 'error' must be fixed or OK'd; 'warning' likewise, but is usually fine once explained.
-- Each row has check_key + ref (what to OK), and ok_reason when someone has already OK'd it.
DROP FUNCTION IF EXISTS public.day_checks(date);
CREATE FUNCTION public.day_checks(p_day date)
RETURNS TABLE (
  check_key text, severity text, ref text, title text, detail text, amount numeric,
  order_id uuid, po_number text, vendor_id uuid, ok_reason text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH
  ord AS (
    SELECT o.* FROM orders o
    WHERE (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_day
      AND o.status <> 'cancelled' AND NOT coalesce(o.invoice_cancelled, false)
  ),
  itm AS (
    SELECT oi.*, ord.invoice_number, coalesce(ord.invoice_number, 'Order ' || left(ord.id::text, 8)) AS inv
    FROM order_items oi JOIN ord ON ord.id = oi.order_id
    WHERE coalesce(oi.quantity, 0) > 0
  ),
  po AS (
    SELECT x.* FROM purchase_orders x
    WHERE (x.order_date AT TIME ZONE 'Asia/Kolkata')::date = p_day AND coalesce(x.status, '') <> 'cancelled'
  ),
  pol AS (
    SELECT pl.*, po.vendor_id AS po_vendor, po.po_number
    FROM purchase_order_items pl JOIN po ON po.id = pl.purchase_order_id
  ),
  -- usual figures from the 60 days before this day
  hist_s AS (
    SELECT lower(btrim(oi.product_name)) AS k,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY oi.unit_price)::numeric AS med,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY oi.quantity)::numeric AS qmed,
           count(*) AS n
    FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE (o.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_day - 60 AND p_day - 1
      AND o.status <> 'cancelled' AND NOT coalesce(o.invoice_cancelled, false)
      AND coalesce(oi.total_price, 0) >= 1 AND oi.unit_price > 0
      AND lower(btrim(oi.product_name)) IN (SELECT lower(btrim(product_name)) FROM itm)
    GROUP BY 1
  ),
  hist_c AS (
    SELECT lower(btrim(pl.product_name)) AS k,
           percentile_cont(0.5) WITHIN GROUP (ORDER BY pl.unit_cost)::numeric AS med, count(*) AS n
    FROM purchase_order_items pl JOIN purchase_orders x ON x.id = pl.purchase_order_id
    WHERE (x.order_date AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_day - 60 AND p_day - 1
      AND coalesce(x.status, '') <> 'cancelled' AND pl.unit_cost > 1
      AND lower(btrim(pl.product_name)) IN (SELECT lower(btrim(product_name)) FROM pol)
    GROUP BY 1
  ),
  hist_v AS (
    SELECT DISTINCT ON (k) k, vid, cnt, sum(cnt) OVER (PARTITION BY k) AS total
    FROM (
      SELECT lower(btrim(oi.product_name)) AS k, oi.vendor_id AS vid, count(*) AS cnt
      FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE (o.created_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN p_day - 60 AND p_day - 1
        AND o.status <> 'cancelled' AND oi.vendor_id IS NOT NULL
        AND lower(btrim(oi.product_name)) IN (SELECT lower(btrim(product_name)) FROM itm)
      GROUP BY 1, 2
    ) z ORDER BY k, cnt DESC
  ),
  vday AS (
    SELECT po.vendor_id AS vid, round(sum(po.total_amount), 2) AS app_amount, count(*) AS n_po
    FROM po GROUP BY po.vendor_id
  ),
  found AS (
    -- 1. vendor's day not yet confirmed, or the vendor's figure differs
    SELECT 'vendor_unconfirmed'::text AS k, 'error'::text AS sev, vday.vid::text AS r,
           vn.name || ': not yet confirmed with the vendor' AS t,
           'App total ' || to_char(vday.app_amount, 'FM99,99,990.00') || ' on ' || vday.n_po || ' PO(s). Send the list to the vendor and mark it confirmed.' AS d,
           vday.app_amount AS amt, NULL::uuid AS oid, NULL::text AS pid, vday.vid AS vid
    FROM vday JOIN vendors vn ON vn.id = vday.vid
    LEFT JOIN vendor_day_confirmations vc ON vc.vendor_id = vday.vid AND vc.day = p_day
    WHERE vc.vendor_id IS NULL AND vday.app_amount <> 0
    UNION ALL
    SELECT 'vendor_changed', 'error', vday.vid::text,
           vn.name || ': changed after the vendor confirmed',
           'Confirmed at ' || to_char(vc.app_amount, 'FM99,99,990.00') || ', app now ' || to_char(vday.app_amount, 'FM99,99,990.00') || '. Check the change and confirm again.',
           vday.app_amount - vc.app_amount, NULL, NULL, vday.vid
    FROM vday JOIN vendors vn ON vn.id = vday.vid
    JOIN vendor_day_confirmations vc ON vc.vendor_id = vday.vid AND vc.day = p_day
    WHERE abs(vc.app_amount - vday.app_amount) >= 1 AND vc.vendor_amount IS NULL
    UNION ALL
    SELECT 'vendor_disputed', 'error', vday.vid::text,
           vn.name || ': vendor''s figure differs from the app',
           'Vendor says ' || to_char(vc.vendor_amount, 'FM99,99,990.00') || ', app has ' || to_char(vday.app_amount, 'FM99,99,990.00') || '. Correct the wrong line(s); this clears when they match.',
           vc.vendor_amount - vday.app_amount, NULL, NULL, vday.vid
    FROM vday JOIN vendors vn ON vn.id = vday.vid
    JOIN vendor_day_confirmations vc ON vc.vendor_id = vday.vid AND vc.day = p_day
    WHERE vc.vendor_amount IS NOT NULL AND abs(vc.vendor_amount - vday.app_amount) >= 1
    UNION ALL
    -- 2. sold, but nothing bought for it
    SELECT 'no_purchase', 'error', itm.id::text,
           itm.inv || ': ' || itm.product_name || ' has no purchase',
           'Sold for ' || to_char(itm.total_price, 'FM99,99,990.00') || CASE WHEN itm.vendor_id IS NULL THEN ', and no vendor is selected' ELSE ', but no PO line' END
             || '. Pick the vendor on the order, or OK it if it came from stock or was free.',
           itm.total_price, itm.order_id, NULL, itm.vendor_id
    FROM itm
    WHERE NOT EXISTS (SELECT 1 FROM purchase_order_items pl JOIN purchase_orders x ON x.id = pl.purchase_order_id
                      WHERE pl.order_item_id = itm.id AND coalesce(x.status, '') <> 'cancelled')
    UNION ALL
    -- 3. the same order line bought twice
    SELECT 'duplicate_purchase', 'error', itm.id::text,
           itm.inv || ': ' || itm.product_name || ' is on ' || count(pl.id) || ' PO lines',
           'POs ' || string_agg(DISTINCT x.po_number, ', ') || '. Keep one and delete the copy.',
           sum(pl.total_cost) - min(pl.total_cost), itm.order_id, min(x.po_number), NULL
    FROM itm JOIN purchase_order_items pl ON pl.order_item_id = itm.id
    JOIN purchase_orders x ON x.id = pl.purchase_order_id AND coalesce(x.status, '') <> 'cancelled'
    GROUP BY itm.id, itm.inv, itm.product_name, itm.order_id
    HAVING count(pl.id) > 1
    UNION ALL
    -- 4. bought from a different vendor than the one on the order
    SELECT 'po_vendor_differs', 'error', pol.id::text,
           pol.po_number || ': ' || pol.product_name || ' is on a different vendor''s PO',
           'Order ' || itm.inv || ' says ' || coalesce(v1.name, '?') || ', PO is ' || coalesce(v2.name, '?') || '. Fix whichever is wrong.',
           pol.total_cost, itm.order_id, pol.po_number, pol.po_vendor
    FROM pol JOIN itm ON itm.id = pol.order_item_id
    LEFT JOIN vendors v1 ON v1.id = itm.vendor_id LEFT JOIN vendors v2 ON v2.id = pol.po_vendor
    WHERE itm.vendor_id IS NOT NULL AND itm.vendor_id <> pol.po_vendor
    UNION ALL
    -- 5. ₹0 / near-₹0 lines
    SELECT 'zero_price', 'warning', itm.id::text,
           itm.inv || ': ' || itm.product_name || ' sold for ' || to_char(coalesce(itm.total_price, 0), 'FM99,990.00'),
           'If it was complimentary or free, OK it with that reason. Otherwise enter the price.',
           itm.total_price, itm.order_id, NULL, itm.vendor_id
    FROM itm WHERE coalesce(itm.total_price, 0) < 1
    UNION ALL
    -- 6. selling rate far from usual
    SELECT 'unusual_price', 'warning', itm.id::text,
           itm.inv || ': ' || itm.product_name || ' at ' || to_char(itm.unit_price, 'FM99,990.00') || ', usually ' || to_char(h.med, 'FM99,990.00'),
           CASE WHEN itm.unit_price / h.med BETWEEN 8 AND 12 OR itm.unit_price / h.med BETWEEN 0.08 AND 0.125
                THEN 'Looks like a missing or extra zero. '
                ELSE round(abs(itm.unit_price / h.med - 1) * 100) || '% ' || CASE WHEN itm.unit_price > h.med THEN 'higher' ELSE 'lower' END || ' than the usual rate (last 60 days). ' END
             || 'Fix it on the order, or OK it with the reason.',
           itm.total_price, itm.order_id, NULL, itm.vendor_id
    FROM itm JOIN hist_s h ON h.k = lower(btrim(itm.product_name))
    WHERE h.n >= 3 AND h.med > 0 AND itm.unit_price > 0
      AND greatest(itm.unit_price / h.med, h.med / itm.unit_price) >= 1.25
    UNION ALL
    -- 7. quantity far from usual (only large slips: 10 kg instead of 1 kg)
    SELECT 'unusual_quantity', 'warning', itm.id::text,
           itm.inv || ': ' || itm.product_name || ' quantity ' || trim(to_char(itm.quantity, 'FM9990.999')) || ', usually ' || trim(to_char(h.qmed, 'FM9990.999')),
           'Check the quantity on the order.',
           itm.total_price, itm.order_id, NULL, itm.vendor_id
    FROM itm JOIN hist_s h ON h.k = lower(btrim(itm.product_name))
    WHERE h.n >= 5 AND h.qmed > 0 AND itm.quantity >= h.qmed * 4 AND itm.quantity - h.qmed >= 2
    UNION ALL
    -- 8. buying rate far from usual
    SELECT 'unusual_cost', 'warning', pol.id::text,
           pol.po_number || ': ' || pol.product_name || ' bought at ' || to_char(pol.unit_cost, 'FM99,990.00') || ', usually ' || to_char(h.med, 'FM99,990.00'),
           CASE WHEN pol.unit_cost / h.med BETWEEN 8 AND 12 OR pol.unit_cost / h.med BETWEEN 0.08 AND 0.125
                THEN 'Looks like a missing or extra zero. '
                ELSE round(abs(pol.unit_cost / h.med - 1) * 100) || '% ' || CASE WHEN pol.unit_cost > h.med THEN 'higher' ELSE 'lower' END || ' than usual. ' END
             || 'Fix it, or OK it with the reason.',
           pol.total_cost, NULL, pol.po_number, pol.po_vendor
    FROM pol JOIN hist_c h ON h.k = lower(btrim(pol.product_name))
    WHERE h.n >= 3 AND h.med > 0 AND pol.unit_cost > 1
      AND greatest(pol.unit_cost / h.med, h.med / pol.unit_cost) >= 1.25
    UNION ALL
    -- 9. costs more than it sold for
    SELECT 'loss_line', 'warning', pol.id::text,
           itm.inv || ': ' || itm.product_name || ' cost more than it sold for',
           'Bought for ' || to_char(coalesce(pol.total_cost, 0), 'FM99,990.00') || ', sold for ' || to_char(itm.total_price, 'FM99,990.00') || '. Check the weights and rates.',
           coalesce(pol.total_cost, 0) - itm.total_price, itm.order_id, pol.po_number, pol.po_vendor
    FROM pol JOIN itm ON itm.id = pol.order_item_id
    WHERE coalesce(itm.total_price, 0) >= 1 AND coalesce(pol.total_cost, 0) > itm.total_price * 1.02
    UNION ALL
    -- 10. not the usual vendor for this product
    SELECT 'unusual_vendor', 'warning', itm.id::text,
           itm.inv || ': ' || itm.product_name || ' from ' || coalesce(v1.name, '?') || ', usually ' || coalesce(v2.name, '?'),
           'Bought from ' || coalesce(v2.name, '?') || ' ' || round(hv.cnt * 100.0 / hv.total) || '% of the time in the last 60 days. Change the vendor if it was a mistake.',
           itm.total_price, itm.order_id, NULL, itm.vendor_id
    FROM itm JOIN hist_v hv ON hv.k = lower(btrim(itm.product_name))
    LEFT JOIN vendors v1 ON v1.id = itm.vendor_id LEFT JOIN vendors v2 ON v2.id = hv.vid
    WHERE itm.vendor_id IS NOT NULL AND itm.vendor_id <> hv.vid AND hv.total >= 5 AND hv.cnt >= hv.total * 0.7
    UNION ALL
    -- 11. PO lines with no customer order (bought, not sold)
    SELECT 'unlinked_purchase', 'warning', pol.id::text,
           pol.po_number || ': ' || pol.product_name || ' is not linked to any order',
           to_char(coalesce(pol.total_cost, 0), 'FM99,990.00') || ' bought but not sold. Link it, delete it if it''s a copy, or OK it (stock, wastage, loss).',
           pol.total_cost, NULL, pol.po_number, pol.po_vendor
    FROM pol
    WHERE pol.order_item_id IS NULL AND coalesce(pol.total_cost, 0) <> 0
    UNION ALL
    -- 12. part-paid invoices
    SELECT 'part_paid', 'warning', ord.id::text,
           coalesce(ord.invoice_number, 'Order ' || left(ord.id::text, 8)) || ': part-paid',
           'Paid ' || to_char(coalesce(ord.amount_paid, 0), 'FM99,990.00') || ' of ' || to_char(ord.total_amount, 'FM99,990.00') || '. OK it if the customer really paid part.',
           ord.balance_due, ord.id, NULL, NULL
    FROM ord WHERE ord.payment_status = 'partial'
    UNION ALL
    -- 13. money the app moved between a customer's invoices on this day
    SELECT 'payment_moved', 'warning', m.id::text,
           'Credit of ' || to_char(m.amount, 'FM99,990.00') || ' moved to ' || coalesce(t.invoice_number, '?'),
           'Moved automatically from ' || coalesce(f.invoice_number, '?') || ' because it was paid more than its total. OK it if the customer really paid extra; otherwise the earlier invoice''s total or payment is wrong.',
           m.amount, m.to_order_id, NULL, NULL
    FROM customer_payment_moves m
    LEFT JOIN orders f ON f.id = m.from_order_id LEFT JOIN orders t ON t.id = m.to_order_id
    WHERE (m.moved_at AT TIME ZONE 'Asia/Kolkata')::date = p_day AND m.action IN ('moved', 'split')
  )
  SELECT f.k, f.sev, f.r, f.t, f.d, round(f.amt, 2), f.oid, f.pid, f.vid, ok.reason
  FROM found f
  LEFT JOIN day_check_oks ok ON ok.day = p_day AND ok.check_key = f.k AND ok.ref = f.r
  ORDER BY (ok.reason IS NOT NULL), CASE f.sev WHEN 'error' THEN 0 ELSE 1 END, f.k, f.t;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.day_checks(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.day_checks(date) TO authenticated;

-- ---------- one vendor's day, for sending to the vendor ----------
DROP FUNCTION IF EXISTS public.vendor_day_lines(uuid, date);
CREATE FUNCTION public.vendor_day_lines(p_vendor uuid, p_day date)
RETURNS TABLE (po_number text, product_name text, weight numeric, unit_cost numeric, total numeric, customer text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT x.po_number, pl.product_name,
         round(coalesce(nullif(pl.actual_received_weight, 0), pl.quantity), 3),
         pl.unit_cost, round(coalesce(pl.total_cost, 0), 2),
         nullif(btrim(coalesce(o.flat_number, '') || ' ' || coalesce(o.building_name, '')), '')
  FROM purchase_orders x
  JOIN purchase_order_items pl ON pl.purchase_order_id = x.id
  LEFT JOIN order_items oi ON oi.id = pl.order_item_id
  LEFT JOIN orders o ON o.id = oi.order_id
  WHERE x.vendor_id = p_vendor AND coalesce(x.status, '') <> 'cancelled'
    AND (x.order_date AT TIME ZONE 'Asia/Kolkata')::date = p_day
  ORDER BY x.po_number, pl.created_at, pl.id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.vendor_day_lines(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_day_lines(uuid, date) TO authenticated;

-- ---------- confirm a vendor's day ----------
DROP FUNCTION IF EXISTS public.confirm_vendor_day(uuid, date, numeric, text);
CREATE FUNCTION public.confirm_vendor_day(p_vendor uuid, p_day date, p_vendor_amount numeric DEFAULT NULL, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_app numeric;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  SELECT round(coalesce(sum(total_amount), 0), 2) INTO v_app FROM purchase_orders
  WHERE vendor_id = p_vendor AND coalesce(status, '') <> 'cancelled' AND (order_date AT TIME ZONE 'Asia/Kolkata')::date = p_day;
  INSERT INTO vendor_day_confirmations (vendor_id, day, app_amount, vendor_amount, note)
  VALUES (p_vendor, p_day, v_app, CASE WHEN abs(coalesce(p_vendor_amount, v_app) - v_app) >= 1 THEN round(p_vendor_amount, 2) END, nullif(btrim(p_note), ''))
  ON CONFLICT (vendor_id, day) DO UPDATE
    SET app_amount = EXCLUDED.app_amount, vendor_amount = EXCLUDED.vendor_amount, note = EXCLUDED.note,
        confirmed_at = now(), confirmed_by = auth.uid();
END;
$$;
REVOKE EXECUTE ON FUNCTION public.confirm_vendor_day(uuid, date, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_vendor_day(uuid, date, numeric, text) TO authenticated;

-- ---------- close / reopen ----------
DROP FUNCTION IF EXISTS public.close_day(date, text);
CREATE FUNCTION public.close_day(p_day date, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_open int;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  IF p_day >= (now() AT TIME ZONE 'Asia/Kolkata')::date + 1 THEN
    RAISE EXCEPTION 'You can''t close a day in the future';
  END IF;
  SELECT count(*) INTO v_open FROM public.day_checks(p_day) WHERE ok_reason IS NULL;
  IF v_open > 0 THEN
    RAISE EXCEPTION '% item(s) still need fixing or an OK before % can be closed', v_open, to_char(p_day, 'DD Mon');
  END IF;
  INSERT INTO day_closes (day, note) VALUES (p_day, nullif(btrim(p_note), ''))
  ON CONFLICT (day) DO UPDATE SET closed_at = now(), closed_by = auth.uid(), note = EXCLUDED.note;
  INSERT INTO day_close_log (day, action, reason) VALUES (p_day, 'closed', nullif(btrim(p_note), ''));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.close_day(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_day(date, text) TO authenticated;

DROP FUNCTION IF EXISTS public.reopen_day(date, text);
CREATE FUNCTION public.reopen_day(p_day date, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Please give a reason for reopening';
  END IF;
  DELETE FROM day_closes WHERE day = p_day;
  INSERT INTO day_close_log (day, action, reason) VALUES (p_day, 'reopened', btrim(p_reason));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.reopen_day(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reopen_day(date, text) TO authenticated;

-- Days that need attention: days with orders or POs (from 22 Dec 2026, up to yesterday) that are not
-- closed, and closed days that have new problems since (something was changed after closing).
DROP FUNCTION IF EXISTS public.days_to_close();
CREATE FUNCTION public.days_to_close()
RETURNS TABLE (day date, closed boolean, open_items bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE d date; v_open bigint; v_closed boolean;
  v_start constant date := date '2026-12-22';
  v_today date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  FOR d IN
    SELECT DISTINCT a.dd FROM (
      SELECT (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS dd FROM orders o
      WHERE o.created_at >= (v_start::timestamp AT TIME ZONE 'Asia/Kolkata') AND o.status <> 'cancelled'
      UNION
      SELECT (x.order_date AT TIME ZONE 'Asia/Kolkata')::date FROM purchase_orders x
      WHERE x.order_date >= (v_start::timestamp AT TIME ZONE 'Asia/Kolkata') AND coalesce(x.status, '') <> 'cancelled'
    ) a WHERE a.dd < v_today ORDER BY 1
  LOOP
    v_closed := EXISTS (SELECT 1 FROM day_closes c WHERE c.day = d);
    SELECT count(*) INTO v_open FROM public.day_checks(d) k WHERE k.ok_reason IS NULL;
    IF NOT v_closed OR v_open > 0 THEN
      day := d; closed := v_closed; open_items := v_open;
      RETURN NEXT;
    END IF;
  END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.days_to_close() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.days_to_close() TO authenticated;

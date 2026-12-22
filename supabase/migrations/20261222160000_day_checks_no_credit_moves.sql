-- Close the Day: stop listing automatic credit moves.
-- Moving a customer's credit to their next invoice is normal (e.g. a customer who keeps a credit
-- balance), so it no longer needs an OK every day. A wrong move still shows up, because the invoice
-- it lands on turns "part-paid", and part-paid invoices are still listed for that day.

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
    -- 12. part-paid invoices: this day's, plus older ones that became part-paid because the app
    --     moved credit onto them this day (that is how a wrong move shows up)
    SELECT 'part_paid', 'warning', o.id::text,
           coalesce(o.invoice_number, 'Order ' || left(o.id::text, 8)) || ': part-paid'
             || CASE WHEN (o.created_at AT TIME ZONE 'Asia/Kolkata')::date <> p_day
                     THEN ' (' || to_char(o.created_at AT TIME ZONE 'Asia/Kolkata', 'DD Mon') || ', credit moved onto it today)' ELSE '' END,
           'Paid ' || to_char(coalesce(o.amount_paid, 0), 'FM99,990.00') || ' of ' || to_char(o.total_amount, 'FM99,990.00')
             || '. OK it if the customer really paid part.',
           o.balance_due, o.id, NULL, NULL
    FROM orders o
    WHERE o.payment_status = 'partial' AND o.status <> 'cancelled' AND NOT coalesce(o.invoice_cancelled, false)
      AND ((o.created_at AT TIME ZONE 'Asia/Kolkata')::date = p_day
           OR EXISTS (SELECT 1 FROM customer_payment_moves m
                      WHERE m.to_order_id = o.id AND m.action IN ('moved', 'split')
                        AND (m.moved_at AT TIME ZONE 'Asia/Kolkata')::date = p_day))
  )
  SELECT f.k, f.sev, f.r, f.t, f.d, round(f.amt, 2), f.oid, f.pid, f.vid, ok.reason
  FROM found f
  LEFT JOIN day_check_oks ok ON ok.day = p_day AND ok.check_key = f.k AND ok.ref = f.r
  ORDER BY (ok.reason IS NOT NULL), CASE f.sev WHEN 'error' THEN 0 ELSE 1 END, f.k, f.t;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.day_checks(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.day_checks(date) TO authenticated;

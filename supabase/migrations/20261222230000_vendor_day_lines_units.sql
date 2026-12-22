-- Close the Day: each line carries its product's selling unit (kg, piece, box, pack, …), so the
-- screen and the WhatsApp list show "3 pcs", "2 boxes" or "1.25 kg" as the product is sold.

DROP FUNCTION IF EXISTS public.vendor_day_lines(uuid, date);
CREATE FUNCTION public.vendor_day_lines(p_vendor uuid, p_day date)
RETURNS TABLE (
  po_number text, product_name text, weight numeric, unit_cost numeric, total numeric, customer text,
  invoice_number text, order_id uuid, sold_weight numeric, sale_rate numeric, sale_total numeric,
  is_unit boolean, unit text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT x.po_number, pl.product_name,
         round(coalesce(nullif(pl.actual_received_weight, 0), pl.quantity), 3),
         pl.unit_cost, round(coalesce(pl.total_cost, 0) + coalesce(pl.tax_amount, 0), 2),
         nullif(btrim(coalesce(o.flat_number, '') || ' ' || coalesce(o.building_name, '')), ''),
         o.invoice_number, o.id,
         round(coalesce(nullif(oi.billed_weight, 0), nullif(oi.actual_weight, 0), oi.quantity), 3),
         oi.unit_price, round(oi.total_price, 2),
         coalesce(pr.pricing_model, pn.pricing_model) = 'unit_based',
         coalesce(pr.unit, pn.unit)
  FROM purchase_orders x
  JOIN purchase_order_items pl ON pl.purchase_order_id = x.id
  LEFT JOIN order_items oi ON oi.id = pl.order_item_id
  LEFT JOIN orders o ON o.id = oi.order_id
  LEFT JOIN products pr ON pr.id = oi.product_id
  LEFT JOIN LATERAL (SELECT p2.pricing_model, p2.unit FROM products p2
                     WHERE lower(btrim(p2.name)) = lower(btrim(coalesce(oi.product_name, pl.product_name)))
                     ORDER BY p2.created_at DESC NULLS LAST LIMIT 1) pn ON true
  WHERE x.vendor_id = p_vendor AND coalesce(x.status, '') <> 'cancelled'
    AND (x.order_date AT TIME ZONE 'Asia/Kolkata')::date = p_day
  ORDER BY x.po_number, pl.created_at, pl.id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.vendor_day_lines(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_day_lines(uuid, date) TO authenticated;

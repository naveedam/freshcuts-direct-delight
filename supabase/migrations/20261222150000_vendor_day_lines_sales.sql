-- Close the Day: each vendor line also shows the customer invoice it was bought for,
-- the weight sold and the selling price, so purchase and sale sit side by side.
-- (The WhatsApp list sent to the vendor still shows only the vendor's own lines.)

DROP FUNCTION IF EXISTS public.vendor_day_lines(uuid, date);
CREATE FUNCTION public.vendor_day_lines(p_vendor uuid, p_day date)
RETURNS TABLE (
  po_number text, product_name text, weight numeric, unit_cost numeric, total numeric, customer text,
  invoice_number text, order_id uuid, sold_weight numeric, sale_rate numeric, sale_total numeric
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
         oi.unit_price, round(oi.total_price, 2)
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

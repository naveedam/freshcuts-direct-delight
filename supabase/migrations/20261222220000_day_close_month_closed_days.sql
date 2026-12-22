-- Month list: a day closed before 22 Dec now shows as Closed (it showed "Before daily checks").
-- Close the Day: a month at a glance. One row per day with its orders, sales, purchases,
-- vendors confirmed, items still to fix or OK, and whether the day is closed.
-- Days before 22 Dec 2026 (when the daily checks started) are shown without checks, unless closed.

DROP FUNCTION IF EXISTS public.day_close_month(date);
CREATE FUNCTION public.day_close_month(p_month date)
RETURNS TABLE (
  day date, orders bigint, sales numeric, purchases numeric,
  vendors bigint, vendors_confirmed bigint, open_items bigint, ok_items bigint,
  checks_apply boolean, closed boolean, closed_at timestamptz
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_start constant date := date '2026-12-22';
  v_first date := date_trunc('month', p_month)::date;
  v_last date := least((date_trunc('month', p_month) + interval '1 month - 1 day')::date,
                       (now() AT TIME ZONE 'Asia/Kolkata')::date);
  d date;
  v_open bigint; v_ok bigint;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  d := v_last;
  WHILE d >= v_first LOOP
    day := d;
    SELECT count(*), coalesce(round(sum(o.total_amount), 2), 0) INTO orders, sales
    FROM orders o
    WHERE (o.created_at AT TIME ZONE 'Asia/Kolkata')::date = d
      AND o.status <> 'cancelled' AND NOT coalesce(o.invoice_cancelled, false);

    SELECT coalesce(round(sum(x.total_amount), 2), 0), count(DISTINCT x.vendor_id) INTO purchases, vendors
    FROM purchase_orders x
    WHERE (x.order_date AT TIME ZONE 'Asia/Kolkata')::date = d AND coalesce(x.status, '') <> 'cancelled';

    SELECT count(*) INTO vendors_confirmed FROM vendor_day_confirmations c WHERE c.day = d;

    SELECT true, c.closed_at INTO closed, closed_at FROM day_closes c WHERE c.day = d;
    closed := coalesce(closed, false);
    -- checks apply from 22 Dec, and to any earlier day that has been closed
    checks_apply := d >= v_start OR closed;
    IF checks_apply AND (orders > 0 OR vendors > 0) THEN
      SELECT count(*) FILTER (WHERE k.ok_reason IS NULL), count(*) FILTER (WHERE k.ok_reason IS NOT NULL)
      INTO v_open, v_ok FROM public.day_checks(d) k;
    ELSE
      v_open := 0; v_ok := 0;
    END IF;
    open_items := v_open; ok_items := v_ok;

    RETURN NEXT;
    closed := NULL; closed_at := NULL;
    d := d - 1;
  END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.day_close_month(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.day_close_month(date) TO authenticated;

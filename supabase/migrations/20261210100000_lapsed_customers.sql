-- Customers who haven't ordered for a while, and a log of follow-ups with them.
--
-- 1. lapsed_customers(days, min_orders): everyone whose last order is at least `days` days old and
--    who has ordered at least `min_orders` times, with their name, phone, flat, last order, usual gap
--    between orders, spend, what they last bought, and the latest follow-up.
-- 2. customer_followups: each time you contact a customer, what they said (reason) and a note.
-- A customer is identified the same way as for payments: phone, else apartment + flat, else e-mail.
-- Cancelled orders don't count. Admins only. Safe to re-run.

CREATE TABLE IF NOT EXISTS public.customer_followups (
  id bigserial PRIMARY KEY,
  party_key text NOT NULL,
  contacted_at timestamptz NOT NULL DEFAULT now(),
  channel text NOT NULL DEFAULT 'whatsapp' CHECK (channel IN ('whatsapp', 'call', 'in person', 'other')),
  reason text,
  note text CHECK (length(note) <= 500),
  created_by uuid DEFAULT auth.uid()
);
CREATE INDEX IF NOT EXISTS customer_followups_party_idx ON public.customer_followups (party_key, contacted_at DESC);
ALTER TABLE public.customer_followups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins manage follow-ups" ON public.customer_followups;
CREATE POLICY "Admins manage follow-ups" ON public.customer_followups
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.customer_followups FROM anon;

DROP FUNCTION IF EXISTS public.lapsed_customers(integer, integer);
CREATE FUNCTION public.lapsed_customers(p_days integer DEFAULT 15, p_min_orders integer DEFAULT 1)
RETURNS TABLE (
  party_key text,
  customer_name text,
  phone text,
  building_name text,
  flat_number text,
  first_order date,
  last_order date,
  days_since integer,
  orders bigint,
  total_spent numeric,
  avg_order numeric,
  usual_gap_days numeric,
  last_items text,
  last_contacted timestamptz,
  last_reason text,
  last_note text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH o AS (
    SELECT o.*, (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
           public.customer_party_key(o.phone, o.building_name, o.flat_number, o.customer_email) AS pk
    FROM orders o
    WHERE o.status <> 'cancelled' AND NOT coalesce(o.invoice_cancelled, false)
  ),
  per AS (
    SELECT o.pk,
           min(o.day) AS first_day, max(o.day) AS last_day,
           count(*) AS n, sum(o.total_amount) AS spent,
           count(DISTINCT o.day) AS days_ordered
    FROM o WHERE o.pk IS NOT NULL
    GROUP BY o.pk
  ),
  latest AS (
    SELECT DISTINCT ON (o.pk) o.pk, o.id, o.user_id, o.phone, o.building_name, o.flat_number
    FROM o WHERE o.pk IS NOT NULL
    ORDER BY o.pk, o.created_at DESC
  )
  SELECT p.pk,
         coalesce(
           (SELECT nullif(btrim(pr.full_name), '') FROM profiles pr WHERE pr.id = l.user_id),
           (SELECT nullif(btrim(d.customer_name), '') FROM documents d
             WHERE lower(btrim(d.flat_number)) = lower(btrim(l.flat_number))
               AND lower(btrim(coalesce(d.building_name, ''))) = lower(btrim(coalesce(l.building_name, '')))
               AND nullif(btrim(d.customer_name), '') IS NOT NULL
             ORDER BY d.created_at DESC LIMIT 1)
         ) AS customer_name,
         l.phone, l.building_name, l.flat_number,
         p.first_day, p.last_day,
         ((now() AT TIME ZONE 'Asia/Kolkata')::date - p.last_day)::integer,
         p.n, round(p.spent), round(p.spent / p.n),
         CASE WHEN p.days_ordered > 1
              THEN round((p.last_day - p.first_day)::numeric / (p.days_ordered - 1), 1) END,
         (SELECT string_agg(oi.product_name, ', ' ORDER BY oi.product_name) FROM order_items oi WHERE oi.order_id = l.id),
         f.contacted_at, f.reason, f.note
  FROM per p
  JOIN latest l ON l.pk = p.pk
  LEFT JOIN LATERAL (
    SELECT cf.contacted_at, cf.reason, cf.note FROM customer_followups cf
    WHERE cf.party_key = p.pk ORDER BY cf.contacted_at DESC LIMIT 1
  ) f ON true
  WHERE ((now() AT TIME ZONE 'Asia/Kolkata')::date - p.last_day) >= greatest(coalesce(p_days, 15), 1)
    AND p.n >= greatest(coalesce(p_min_orders, 1), 1)
  ORDER BY p.n DESC, p.last_day DESC;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.lapsed_customers(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lapsed_customers(integer, integer) TO authenticated;

-- Check: how many customers haven't ordered for 15, 30 and 60 days (regulars = 3+ orders)
WITH per AS (
  SELECT count(*) AS n,
         (now() AT TIME ZONE 'Asia/Kolkata')::date - max((o.created_at AT TIME ZONE 'Asia/Kolkata')::date) AS gap
  FROM orders o
  WHERE o.status <> 'cancelled' AND NOT coalesce(o.invoice_cancelled, false)
    AND public.customer_party_key(o.phone, o.building_name, o.flat_number, o.customer_email) IS NOT NULL
  GROUP BY public.customer_party_key(o.phone, o.building_name, o.flat_number, o.customer_email)
)
SELECT v.d AS not_ordered_for_days,
       (SELECT count(*) FROM per WHERE gap >= v.d) AS customers,
       (SELECT count(*) FROM per WHERE gap >= v.d AND n >= 3) AS regulars_3plus_orders
FROM (VALUES (15), (30), (60)) v(d)
ORDER BY v.d;

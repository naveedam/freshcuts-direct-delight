-- Edit or remove a recorded customer payment, from the order's Payments window.
-- Used when a payment was entered for the wrong amount (e.g. ₹3,943 recorded but ₹2,943 received):
-- lowering it turns the invoice back to Part-paid with the rest due. Every change keeps the old and
-- new amount and the reason in customer_payment_edits. Admins only.

CREATE TABLE IF NOT EXISTS public.customer_payment_edits (
  id bigserial PRIMARY KEY,
  payment_id uuid NOT NULL,
  order_id uuid,
  old_amount numeric(12,2) NOT NULL,
  new_amount numeric(12,2) NOT NULL,          -- 0 = removed
  payment_method text,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  edited_at timestamptz NOT NULL DEFAULT now(),
  edited_by uuid DEFAULT auth.uid()
);
ALTER TABLE public.customer_payment_edits ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read customer_payment_edits" ON public.customer_payment_edits;
CREATE POLICY "Admins read customer_payment_edits" ON public.customer_payment_edits FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.customer_payment_edits FROM anon;

DROP FUNCTION IF EXISTS public.edit_customer_payment(uuid, numeric, text);
CREATE FUNCTION public.edit_customer_payment(p_payment_id uuid, p_new_amount numeric, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p RECORD;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Please give a reason';
  END IF;
  IF p_new_amount IS NULL OR p_new_amount < 0 THEN
    RAISE EXCEPTION 'The amount can''t be negative';
  END IF;
  SELECT * INTO p FROM customer_payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment not found'; END IF;
  IF round(p_new_amount, 2) = round(p.amount, 2) THEN RETURN; END IF;

  INSERT INTO customer_payment_edits (payment_id, order_id, old_amount, new_amount, payment_method, reason)
  VALUES (p.id, p.order_id, p.amount, round(p_new_amount, 2), p.payment_method, btrim(p_reason));

  IF p_new_amount < 0.01 THEN
    DELETE FROM customer_payments WHERE id = p.id;
  ELSE
    UPDATE customer_payments SET amount = round(p_new_amount, 2) WHERE id = p.id;
  END IF;
  -- the payment triggers re-work paid / balance / status for this customer's invoices
  IF p.order_id IS NOT NULL THEN PERFORM public.recompute_order_payment(p.order_id); END IF;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.edit_customer_payment(uuid, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_customer_payment(uuid, numeric, text) TO authenticated;

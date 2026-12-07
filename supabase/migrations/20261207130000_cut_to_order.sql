-- Cut to order: customers say how they want chicken cut.
--
-- 1. Products get "cut choices" (e.g. Whole uncut, Biryani cut, Curry cut) and a switch that lets
--    customers describe a cut of their own. Both are set in Products (edit a product).
-- 2. Each order line keeps the customer's cut (cut_note). The same product can be ordered in several
--    cuts, each its own line with its own weight (1.5 kg biryani cut, 1.2 kg whole uncut, 500 g
--    curry cut).
-- 3. The cut is copied onto the vendor's PO line, and follows if it's changed on the order.
-- 4. Chicken cut choices:
--      Chicken With Skin, Chicken Skin Out ............ Whole uncut, Biryani cut, Curry cut + own
--      Drumstick, Wings, Leg & Thigh (both skins) ..... Whole, Cut into 2 + own
--      Chicken Breast Boneless, Chicken Thigh Boneless  Cubes, Fillets + own
--      Chicken Lollipop ............................... none
-- 5. Chicken Boneless With Skin is switched off (kept for past orders, no longer offered).
-- Run after eggs_by_unit.sql. Safe to re-run.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS cut_options text[],
  ADD COLUMN IF NOT EXISTS custom_cut boolean NOT NULL DEFAULT false;
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS cut_note text;
ALTER TABLE public.purchase_order_items ADD COLUMN IF NOT EXISTS cut_note text;
DO $$ BEGIN
  ALTER TABLE public.order_items ADD CONSTRAINT order_items_cut_note_length CHECK (length(cut_note) <= 200);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- PO lines carry the order line's cut
CREATE OR REPLACE FUNCTION public.po_line_takes_cut()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.order_item_id IS NOT NULL THEN
    SELECT cut_note INTO NEW.cut_note FROM order_items WHERE id = NEW.order_item_id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS po_line_takes_cut ON public.purchase_order_items;
CREATE TRIGGER po_line_takes_cut BEFORE INSERT OR UPDATE OF order_item_id ON public.purchase_order_items
  FOR EACH ROW EXECUTE FUNCTION public.po_line_takes_cut();

CREATE OR REPLACE FUNCTION public.order_line_cut_to_po()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE purchase_order_items SET cut_note = NEW.cut_note
  WHERE order_item_id = NEW.id AND cut_note IS DISTINCT FROM NEW.cut_note;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS order_line_cut_to_po ON public.order_items;
CREATE TRIGGER order_line_cut_to_po AFTER UPDATE OF cut_note ON public.order_items
  FOR EACH ROW WHEN (NEW.cut_note IS DISTINCT FROM OLD.cut_note)
  EXECUTE FUNCTION public.order_line_cut_to_po();
REVOKE EXECUTE ON FUNCTION public.po_line_takes_cut(), public.order_line_cut_to_po() FROM PUBLIC, anon, authenticated;

-- Chicken cut choices (only where none are set yet, so your own edits are kept on a re-run)
UPDATE products SET cut_options = ARRAY['Whole uncut', 'Biryani cut', 'Curry cut'], custom_cut = true
WHERE lower(btrim(name)) IN ('chicken with skin', 'chicken skin out') AND cut_options IS NULL;

UPDATE products SET cut_options = ARRAY['Whole', 'Cut into 2'], custom_cut = true
WHERE lower(btrim(name)) IN ('chicken drumstick skin out', 'chicken drumstick with skin',
                             'chicken wings skin out', 'chicken wings with skin',
                             'chicken leg & thigh skin out', 'chicken leg & thigh with skin')
  AND cut_options IS NULL;

UPDATE products SET cut_options = ARRAY['Cubes', 'Fillets'], custom_cut = true
WHERE lower(btrim(name)) IN ('chicken breast boneless', 'chicken thigh boneless') AND cut_options IS NULL;

-- No longer offered: covered by Breast or Thigh Boneless with "with skin" in the cut box
UPDATE products SET is_active = false, is_published = false, is_orderable = false, show_in_order_form = false
WHERE lower(btrim(name)) = 'chicken boneless with skin';

-- WhatsApp orders from the website: the cut for each line, and the same product in several cuts
CREATE OR REPLACE FUNCTION public.create_whatsapp_order(
  p_customer_name TEXT,
  p_phone TEXT,
  p_location TEXT,
  p_delivery_date DATE,
  p_delivery_slot TEXT,
  p_notes TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name TEXT := btrim(coalesce(p_customer_name, ''));
  v_phone TEXT := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_location TEXT := btrim(coalesce(p_location, ''));
  v_slot TEXT := btrim(coalesce(p_delivery_slot, ''));
  v_notes TEXT := left(btrim(coalesce(p_notes, '')), 500);
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_order_id UUID;
  v_total NUMERIC := 0;
  v_item JSONB;
  v_qty NUMERIC;
  v_product RECORD;
  v_seen TEXT[] := '{}';
  v_cut TEXT;
  v_preorder BOOLEAN := false;
BEGIN
  IF length(v_name) < 2 OR length(v_name) > 100 THEN
    RAISE EXCEPTION 'Please enter your name' USING ERRCODE = '22023';
  END IF;
  IF length(v_phone) = 12 AND left(v_phone, 2) = '91' THEN
    v_phone := right(v_phone, 10);
  END IF;
  IF v_phone !~ '^[6-9][0-9]{9}$' THEN
    RAISE EXCEPTION 'Please enter a valid 10-digit mobile number' USING ERRCODE = '22023';
  END IF;
  IF length(v_location) < 1 OR length(v_location) > 200 THEN
    RAISE EXCEPTION 'Please enter your location' USING ERRCODE = '22023';
  END IF;
  IF p_delivery_date IS NULL OR p_delivery_date < v_today OR p_delivery_date > v_today + 30 THEN
    RAISE EXCEPTION 'Please pick a delivery date within the next 30 days' USING ERRCODE = '22023';
  END IF;
  IF length(v_slot) < 1 OR length(v_slot) > 50 THEN
    RAISE EXCEPTION 'Please pick a delivery slot' USING ERRCODE = '22023';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 30 THEN
    RAISE EXCEPTION 'Please add between 1 and 30 products' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM orders
      WHERE order_source = 'whatsapp-website' AND phone = v_phone
        AND created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'Too many orders from this number. Please message us on WhatsApp directly.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO orders (user_id, status, order_source, total_amount, shipping_address, phone, notes, delivery_date)
  VALUES (
    auth.uid(), 'pending', 'whatsapp-website', 0, v_location, v_phone,
    'WhatsApp Order - ' || v_name || E'\n' ||
    'Delivery: ' || to_char(p_delivery_date, 'DD Mon YYYY') || ' - ' || v_slot ||
    CASE WHEN v_notes <> '' THEN E'\n' || v_notes ELSE '' END,
    p_delivery_date
  )
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    BEGIN
      v_qty := (v_item->>'quantity')::NUMERIC;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'Invalid quantity' USING ERRCODE = '22023';
    END;
    -- kg items up to 50; items sold by the unit (eggs) up to 500
    IF v_qty IS NULL OR v_qty <= 0 OR v_qty > (CASE WHEN (SELECT pricing_model FROM products
                                                          WHERE id = (v_item->>'product_id')::UUID) = 'unit_based'
                                                     THEN 500 ELSE 50 END) THEN
      RAISE EXCEPTION 'Quantity too large for one order' USING ERRCODE = '22023';
    END IF;

    SELECT id, name, price, hsn_code, gst_type, gst_rate, in_stock INTO v_product
    FROM products
    WHERE id = (v_item->>'product_id')::UUID
      AND is_published = true
      AND coalesce(is_active, true)
      AND coalesce(is_orderable, true)
      AND (coalesce(in_stock, true) OR coalesce(preorder_enabled, false))
      AND awaiting_daily_price = false;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'One of the products is no longer available. Please refresh and try again.' USING ERRCODE = '22023';
    END IF;
    -- The same product may come more than once with different cuts (1.5 kg biryani cut, 500 g curry cut)
    v_cut := nullif(left(btrim(regexp_replace(coalesce(v_item->>'cut', ''), '\s+', ' ', 'g')), 200), '');
    IF (v_product.id::text || '|' || lower(coalesce(v_cut, ''))) = ANY (v_seen) THEN
      RAISE EXCEPTION 'A product is listed twice' USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || (v_product.id::text || '|' || lower(coalesce(v_cut, '')));

    INSERT INTO order_items (
      order_id, product_id, product_name, quantity, unit_price, total_price,
      hsn_code, gst_type, gst_rate, cut_note
    ) VALUES (
      v_order_id, v_product.id, v_product.name, v_qty, v_product.price, round(v_product.price * v_qty, 2),
      v_product.hsn_code, coalesce(v_product.gst_type, 'Exempt'), coalesce(v_product.gst_rate, 0), v_cut
    );
    v_total := v_total + round(v_product.price * v_qty, 2);
    IF NOT coalesce(v_product.in_stock, true) THEN v_preorder := true; END IF;
  END LOOP;

  UPDATE orders SET total_amount = v_total, is_preorder = v_preorder WHERE id = v_order_id;

  RETURN jsonb_build_object('id', v_order_id, 'reference', upper(left(v_order_id::text, 8)));
END;
$$;

-- Result: chicken products and how they're offered
SELECT btrim(name) AS product,
       CASE WHEN is_active IS FALSE THEN 'switched off'
            WHEN is_published THEN 'on store' ELSE 'hidden' END AS status,
       coalesce(array_to_string(cut_options, ', '), '-') AS cut_choices,
       CASE WHEN custom_cut THEN 'yes' ELSE '-' END AS own_cut_box
FROM products
WHERE name ILIKE 'chicken%'
ORDER BY (cut_options IS NULL), 1;

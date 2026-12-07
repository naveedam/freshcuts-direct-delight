-- Weights on the storefront: from 1 kg, in 50 g steps (650 g, 800 g, 1.85 kg…).
--
-- Applies to everything sold by weight (chicken, mutton, beef, seafood) unless the product has its
-- own minimum and step, set in Products (Minimum order (g), Steps of (g)). Website and WhatsApp
-- orders are held to this; orders entered in the admin aren't.
-- Run after eggs_by_unit.sql and chicken_cut_to_order.sql. Safe to re-run.

CREATE OR REPLACE FUNCTION public.check_item_orderable()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE p RECORD; v_min numeric; v_step numeric; v_grams numeric;
BEGIN
  -- Only requests from the website (anonymous or logged-in customers) are checked; admins, and
  -- server-side code using the service key or the SQL editor, are not.
  IF NEW.product_id IS NULL
     OR coalesce(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'role', '') NOT IN ('anon', 'authenticated')
     OR (auth.uid() IS NOT NULL AND has_role(auth.uid(), 'admin')) THEN
    RETURN NEW;
  END IF;
  SELECT name, is_active, is_published, is_orderable, in_stock, preorder_enabled, awaiting_daily_price,
         pricing_model, min_order_qty, order_step
  INTO p FROM products WHERE id = NEW.product_id;
  IF NOT FOUND OR NOT coalesce(p.is_active, true) OR NOT coalesce(p.is_published, false)
     OR NOT coalesce(p.is_orderable, true) OR coalesce(p.awaiting_daily_price, false)
     OR NOT (coalesce(p.in_stock, true) OR coalesce(p.preorder_enabled, false)) THEN
    RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: % is not available to order right now', coalesce(p.name, 'A product')
      USING ERRCODE = '22023';
  END IF;
  -- Items sold by the unit (eggs): from the minimum, in whole steps (12, 18, 24…).
  IF p.pricing_model = 'unit_based' AND (p.min_order_qty IS NOT NULL OR p.order_step IS NOT NULL) THEN
    v_step := greatest(1, coalesce(p.order_step, 1));
    v_min := greatest(v_step, coalesce(p.min_order_qty, v_step));
    IF NEW.quantity < v_min OR NEW.quantity <> trunc(NEW.quantity) OR mod(NEW.quantity - v_min, v_step) <> 0 THEN
      RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: % is sold from % in steps of %', p.name, v_min, v_step
        USING ERRCODE = '22023';
    END IF;
  -- Items sold by weight (quantity in kg): from the minimum in grams, in gram steps.
  -- Without their own settings: from 1 kg, in 50 g steps.
  ELSIF coalesce(p.pricing_model, 'weight_based') <> 'unit_based' THEN
    v_step := greatest(1, coalesce(p.order_step, 50));
    v_min := greatest(v_step, coalesce(p.min_order_qty, 1000));
    v_grams := round(NEW.quantity * 1000);
    IF v_grams < v_min OR abs(NEW.quantity * 1000 - v_grams) > 0.001 OR mod(v_grams - v_min, v_step) <> 0 THEN
      RAISE EXCEPTION 'PRODUCT_UNAVAILABLE: % is sold from % g in steps of % g', p.name, v_min, v_step
        USING ERRCODE = '22023';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS check_item_orderable ON public.order_items;
CREATE TRIGGER check_item_orderable BEFORE INSERT ON public.order_items
  FOR EACH ROW EXECUTE FUNCTION public.check_item_orderable();

-- Result: weight items with their own setting (everything else: from 1 kg, in 50 g steps)
SELECT btrim(name) AS product, min_order_qty AS min_grams, order_step AS step_grams
FROM products
WHERE coalesce(pricing_model, 'weight_based') <> 'unit_based' AND (min_order_qty IS NOT NULL OR order_step IS NOT NULL)
  AND coalesce(is_active, true)
UNION ALL
SELECT '(all other weight items)', 1000, 50
ORDER BY 1;

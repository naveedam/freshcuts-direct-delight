-- Rate Management's chicken columns use the product names.
--
-- 1. Each live-rate chicken cut takes its product's current name now.
-- 2. From now on, renaming a product in Products renames its cut too (the screen also reads the
--    product name directly, so it always matches).
-- Safe to re-run.

-- Before: cuts whose name differs from their product
CREATE TEMP TABLE _cut_names AS
SELECT c.id, c.name AS old_name, btrim(p.name) AS new_name
FROM chicken_cuts c JOIN products p ON p.id = c.product_id
WHERE nullif(btrim(p.name), '') IS NOT NULL AND c.name IS DISTINCT FROM btrim(p.name);

UPDATE chicken_cuts c SET name = n.new_name FROM _cut_names n WHERE n.id = c.id;

CREATE OR REPLACE FUNCTION public.sync_product_name_to_cuts()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF nullif(btrim(NEW.name), '') IS NOT NULL THEN
    UPDATE chicken_cuts SET name = btrim(NEW.name)
    WHERE product_id = NEW.id AND name IS DISTINCT FROM btrim(NEW.name);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.sync_product_name_to_cuts() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_product_name_to_cuts ON public.products;
CREATE TRIGGER sync_product_name_to_cuts
  AFTER UPDATE OF name ON public.products
  FOR EACH ROW WHEN (NEW.name IS DISTINCT FROM OLD.name)
  EXECUTE FUNCTION public.sync_product_name_to_cuts();

-- Result: every chicken cut, its product, and whether they match
SELECT c.name AS rate_screen_name, btrim(p.name) AS product_name,
       CASE WHEN p.id IS NULL THEN 'not linked to a product'
            WHEN c.name = btrim(p.name) THEN 'matches' ELSE 'differs' END AS check_,
       (SELECT old_name FROM _cut_names n WHERE n.id = c.id) AS renamed_from
FROM chicken_cuts c LEFT JOIN products p ON p.id = c.product_id
ORDER BY c.sort_order;

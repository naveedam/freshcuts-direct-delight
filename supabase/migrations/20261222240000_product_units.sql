-- Product units: kg, piece, box, pack, dozen, tray, rack.
-- Old values are renamed: "per lb" → kg (everything is sold in kg), "each" → piece,
-- "per pack" → pack, "per rack" → rack. Shows the products changed.

CREATE TABLE IF NOT EXISTS public.backup_product_units AS SELECT now() AS backed_up_at, id, name, unit FROM public.products WHERE false;
ALTER TABLE public.backup_product_units ENABLE ROW LEVEL SECURITY;
INSERT INTO public.backup_product_units
SELECT now(), id, name, unit FROM public.products
WHERE lower(btrim(coalesce(unit, ''))) IN ('per lb', 'lb', 'each', 'per pack', 'per rack', 'per kg', 'pcs', 'pc', 'pieces', '');

UPDATE public.products SET unit = CASE lower(btrim(coalesce(unit, '')))
    WHEN 'per lb' THEN 'kg' WHEN 'lb' THEN 'kg' WHEN 'per kg' THEN 'kg'
    WHEN 'each' THEN 'piece' WHEN 'pcs' THEN 'piece' WHEN 'pc' THEN 'piece' WHEN 'pieces' THEN 'piece'
    WHEN 'per pack' THEN 'pack' WHEN 'per rack' THEN 'rack'
    WHEN '' THEN CASE WHEN pricing_model = 'unit_based' THEN 'piece' ELSE 'kg' END
  END
WHERE lower(btrim(coalesce(unit, ''))) IN ('per lb', 'lb', 'each', 'per pack', 'per rack', 'per kg', 'pcs', 'pc', 'pieces', '');

-- Products sold by count that still say kg: worth a look (set box / pack / piece as appropriate)
SELECT p.name, p.pricing_model, p.unit,
       CASE WHEN p.pricing_model = 'unit_based' AND p.unit = 'kg' THEN 'Sold by count but unit is kg: please set the right unit'
            WHEN p.pricing_model <> 'unit_based' AND p.unit <> 'kg' THEN 'Sold by weight but unit is ' || p.unit || ': please check'
            ELSE 'OK' END AS note
FROM public.products p
ORDER BY (CASE WHEN (p.pricing_model = 'unit_based') = (p.unit = 'kg') THEN 0 ELSE 1 END), p.name;

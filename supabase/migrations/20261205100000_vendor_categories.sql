-- Vendors can be linked to the product categories they supply (Mutton -> Aqsa, Crown; Chicken ->
-- Bismillah, M N Broilers; Seafood -> Mangaluru, Feroz). Order and invoice vendor lists then show
-- only those vendors for a product in that category. Safe to re-run.
ALTER TABLE public.vendors ADD COLUMN IF NOT EXISTS category_ids uuid[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS vendors_category_ids_idx ON public.vendors USING gin (category_ids);

-- Starting links, as asked: Mutton -> Aqsa, Crown; Chicken -> Bismillah, M N Broilers;
-- Seafood/Fish -> Mangaluru, Feroz. Adds to any links already set; change them any time under
-- Vendors > Edit > Supplies.
WITH links(vendor_like, category_like) AS (VALUES
  ('%aqsa%', '%mutton%'), ('%crown%', '%mutton%'),
  ('%bismillah%', '%chicken%'), ('%broiler%', '%chicken%'),
  ('%mangalur%', '%sea%food%'), ('%mangalur%', '%fish%'),
  ('%feroz%', '%sea%food%'), ('%feroz%', '%fish%')
), wanted AS (
  SELECT v.id AS vendor_id, array_agg(DISTINCT c.id) AS cats
  FROM links l
  JOIN public.vendors v ON v.name ILIKE l.vendor_like
  JOIN public.categories c ON c.name ILIKE l.category_like
  GROUP BY v.id
)
UPDATE public.vendors v
SET category_ids = (SELECT array_agg(DISTINCT x) FROM unnest(v.category_ids || w.cats) x)
FROM wanted w
WHERE v.id = w.vendor_id;

-- Check: categories and the vendors linked to each (empty until set on the Vendors screen)
SELECT c.name AS category, string_agg(v.name, ', ' ORDER BY v.name) AS vendors
FROM public.categories c
LEFT JOIN public.vendors v ON c.id = ANY (v.category_ids)
GROUP BY c.name, c.sort_order
ORDER BY c.sort_order NULLS LAST, c.name;

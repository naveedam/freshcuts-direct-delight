// Order of items within a storefront category: chicken first, then the rest, with all the eggs
// together at the end (so "Brown Eggs" doesn't sort ahead of chicken).
export function storefrontRank(name: string): number {
  const n = name.trim().toLowerCase();
  if (/^chicken\b/.test(n)) return 0;
  if (/\beggs?\b/.test(n)) return 2;
  return 1;
}

export function byStorefrontOrder<T extends { name: string }>(a: T, b: T): number {
  return storefrontRank(a.name) - storefrontRank(b.name) || a.name.localeCompare(b.name);
}

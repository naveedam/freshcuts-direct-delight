// Category is now dynamic from database - using string type
export type Category = string;

export type PricingModel = 'weight_based' | 'unit_based';

export interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  category: Category;
  subCategory?: string;
  image: string;
  unit: string;
  inStock: boolean;
  featured?: boolean;
  pricingModel?: PricingModel;
  gstRate?: number;
  gstType?: string;
  // Daily-priced item (chicken/mutton/seafood) whose first price hasn't been entered yet.
  awaitingPrice?: boolean;
  // Product Master switches (default: orderable, no pre-orders).
  isOrderable?: boolean;
  preorderEnabled?: boolean;
  isActive?: boolean;
  // Items sold by the unit (eggs): smallest quantity a customer can order, and the steps above it
  // (eggs: 12, then 18, 24…). Not set: 1 and 1.
  minOrderQty?: number | null;
  orderStep?: number | null;
  // How the customer can ask for it to be cut (chicken: "Whole uncut", "Biryani cut", "Curry cut"),
  // and whether they can describe a cut of their own.
  cutOptions?: string[] | null;
  customCut?: boolean;
}

export interface CartItem {
  // Each basket line has its own id: the same chicken can be on several lines, one per cut.
  lineId: string;
  product: Product;
  quantity: number;
  // Chosen in the basket for items cut to order ("Curry cut", or "Other" described in the note).
  cut?: string | null;
  // The customer's note for this line ("small pieces, no liver"), written in the basket.
  note?: string;
}

export interface CategoryInfo {
  id: Category;
  name: string;
  description: string;
  image: string;
  subCategories?: string[];
}

import type { Product } from '@/types/product';
import { useParams } from 'react-router-dom';
import { Layout } from '@/components/layout/Layout';
import { ProductCard } from '@/components/products/ProductCard';
import { groupBySize } from '@/lib/size-groups';
import { useProductsByCategory } from '@/hooks/useProducts';
import { useCategory } from '@/hooks/useCategories';
import { Skeleton } from '@/components/ui/skeleton';

const CategoryPage = () => {
  const { categoryId } = useParams<{ categoryId: string }>();
  const { data: category, isLoading: categoryLoading } = useCategory(categoryId || '');
  const { data: products, isLoading: productsLoading } = useProductsByCategory(categoryId || '');

  const isLoading = categoryLoading || productsLoading;

  if (categoryLoading) {
    return (
      <Layout>
        <section className="border-b border-border py-8 md:py-10">
          <div className="container mx-auto px-4">
            <Skeleton className="h-10 w-64 mb-3" />
            <Skeleton className="h-5 w-96 max-w-full" />
          </div>
        </section>
      </Layout>
    );
  }

  if (!category) {
    return (
      <Layout>
        <div className="container mx-auto px-4 py-20 text-center">
          <h1 className="font-heading text-4xl font-bold text-foreground mb-4">
            We couldn't find that section
          </h1>
          <p className="font-body text-muted-foreground">
            It may have been renamed. Pick a section from the menu above.
          </p>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <section className="border-b border-border py-8 md:py-10">
        <div className="container mx-auto px-4">
          <h1 className="text-4xl md:text-6xl font-extrabold leading-[0.95] text-foreground">
            {category.name}
          </h1>
          {category.description && (
            <p className="text-base md:text-lg text-muted-foreground max-w-2xl mt-3 leading-relaxed">
              {category.description}
            </p>
          )}
        </div>
      </section>

      {/* Products */}
      <section className="py-8 md:py-12 bg-background">
        <div className="container mx-auto px-4">
          {/* Products Count */}
          <p className="text-sm text-muted-foreground mb-6">
            {productsLoading ? (
              <Skeleton className="h-4 w-32 inline-block" />
            ) : (
              `Showing ${groupBySize(products || []).length} item${groupBySize(products || []).length !== 1 ? 's' : ''}`
            )}
          </p>

          {/* Products Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-8 md:gap-x-6">
            {productsLoading ? (
              [...Array(8)].map((_, i) => (
                <div key={i} className="bg-card rounded-md border border-border p-4">
                  <Skeleton className="aspect-square rounded-lg mb-4" />
                  <Skeleton className="h-4 w-3/4 mb-2" />
                  <Skeleton className="h-4 w-1/2" />
                </div>
              ))
            ) : products && products.length > 0 ? (
              groupBySize<Product>(products).map((g, index) => (
                <ProductCard key={g.variants.map((v) => v.product.id).join('|')} group={g} eager={index < 4} />
              ))
            ) : (
              <div className="col-span-full text-center py-12">
                <p className="font-body text-muted-foreground">
                  No products found in this category.
                </p>
              </div>
            )}
          </div>
        </div>
      </section>
    </Layout>
  );
};

export default CategoryPage;

import { Layout } from '@/components/layout/Layout';
import { HomeHero } from '@/components/home/HomeHero';
import { TodaysCatchStrip } from '@/components/TodaysCatchStrip';
import { ProductBrowser } from '@/components/home/ProductBrowser';
import { TrustRow } from '@/components/home/TrustRow';
import { CommunitiesServed } from '@/components/home/CommunitiesServed';

const Index = () => {
  return (
    <Layout>
      <HomeHero />
      <TodaysCatchStrip />
      <ProductBrowser />
      <TrustRow />
      <CommunitiesServed />
    </Layout>
  );
};

export default Index;

import { useEffect } from 'react';
import { Header } from './Header';
import { Footer } from './Footer';
import { WhatsAppButton } from '@/components/whatsapp/WhatsAppButton';

interface LayoutProps {
  children: React.ReactNode;
}

export function Layout({ children }: LayoutProps) {
  // The storefront's look (index.css, .storefront) also goes on <body> while a storefront page is
  // open, so dialogs, menus and toasts that open outside this layout match it.
  useEffect(() => {
    document.body.classList.add('storefront');
    return () => document.body.classList.remove('storefront');
  }, []);

  return (
    <div className="storefront min-h-screen flex flex-col bg-background text-foreground">
      <Header />
      {/* Bottom room so the WhatsApp button never covers the last row of products. */}
      <main className="flex-1 pb-20">
        {children}
      </main>
      <Footer />
      <WhatsAppButton />
    </div>
  );
}

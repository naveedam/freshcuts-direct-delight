import logoLight from '@/assets/fresh-cuts-daily-logo-light.svg';
import { Link } from 'react-router-dom';
import { Phone, Mail, Clock } from 'lucide-react';
import { usePageContent, FooterContent } from '@/hooks/usePageContent';
import { istParts } from '@/lib/ist';

const defaultContent: FooterContent = {
  companyName: 'FreshCuts',
  tagline: 'Premium quality meats delivered fresh to your doorstep. Sourced from trusted farms, cut with precision, delivered with care.',
  phone: '+91 98765 43210',
  email: 'support@freshmeat.com',
  address: '123 Market Street, Mumbai, Maharashtra 400001',
  workingHours: 'Mon-Sat: 8AM - 8PM',
};

export function Footer() {
  const { data: content } = usePageContent<FooterContent>('footer');
  const c = content || defaultContent;
  // The CMS name may or may not already end in "Daily"; strip it so it is never doubled.
  const brandName = (c.companyName || 'Fresh Cuts').replace(/[,\s]*daily\s*$/i, '').trim() || 'Fresh Cuts';

  return (
    <footer className="bg-board text-chalk">
      <div className="container mx-auto px-4 py-12 md:py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 md:gap-12">
          {/* Brand */}
          <div className="space-y-4">
            {/* The logo in white on the dark footer. */}
            <img src={logoLight} alt={`${brandName} Daily`} className="h-24 w-auto" />
            <p className="font-body text-sm text-chalk/75 leading-relaxed">
              {c.tagline}
            </p>
          </div>

          {/* Shop */}
          <div className="space-y-4">
            <h4 className="sf-display text-lg font-bold text-chalk">Shop</h4>
            <ul className="space-y-2">
              <li>
                <Link to="/category/lamb" className="font-body text-sm text-chalk/75 hover:text-chalk hover:underline underline-offset-4 transition-colors">
                  Lamb & Mutton
                </Link>
              </li>
              <li>
                <Link to="/category/poultry" className="font-body text-sm text-chalk/75 hover:text-chalk hover:underline underline-offset-4 transition-colors">
                  Poultry
                </Link>
              </li>
              <li>
                <Link to="/category/seafood" className="font-body text-sm text-chalk/75 hover:text-chalk hover:underline underline-offset-4 transition-colors">
                  Seafood & Fish
                </Link>
              </li>
              <li>
                <Link to="/cart" className="font-body text-sm text-chalk/75 hover:text-chalk hover:underline underline-offset-4 transition-colors">
                  Your basket
                </Link>
              </li>
            </ul>
          </div>

          {/* Contact Info */}
          <div className="space-y-4">
            <h4 className="sf-display text-lg font-bold text-chalk">Talk to us</h4>
            <ul className="space-y-3">
              <li className="flex items-center gap-3">
                <Phone className="h-4 w-4 text-marigold" />
                <span className="font-body text-sm text-chalk/75">{c.phone}</span>
              </li>
              <li className="flex items-center gap-3">
                <Mail className="h-4 w-4 text-marigold" />
                <span className="font-body text-sm text-chalk/75">{c.email}</span>
              </li>
            </ul>
          </div>

          {/* Hours */}
          <div className="space-y-4">
            <h4 className="sf-display text-lg font-bold text-chalk">Delivery hours</h4>
            <ul className="space-y-3">
              <li className="flex items-center gap-3">
                <Clock className="h-4 w-4 text-marigold" />
                <div className="font-body text-sm text-chalk/75">
                  <p>{c.workingHours}</p>
                </div>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t border-chalk/15 mt-12 pt-8">
          <div className="flex flex-col md:flex-row justify-between items-center gap-4">
            <p className="font-body text-sm text-chalk/55">
              © {istParts().year} {brandName} Daily. All rights reserved.
            </p>
            <div className="flex gap-6">
              <Link to="#" className="font-body text-xs text-chalk/55 hover:text-chalk hover:underline underline-offset-4 transition-colors">
                Privacy policy
              </Link>
              <Link to="#" className="font-body text-xs text-chalk/55 hover:text-chalk hover:underline underline-offset-4 transition-colors">
                Terms of service
              </Link>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}

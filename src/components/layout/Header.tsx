import { Link } from 'react-router-dom';
import { ShoppingCart, User, Menu, X, LogOut, Settings, Package, Shield, LayoutDashboard } from 'lucide-react';
import logo from '@/assets/fresh-cuts-daily-logo.svg';
import { Button } from '@/components/ui/button';
import { useCart } from '@/context/CartContext';
import { useAuth } from '@/context/AuthContext';
import { useState } from 'react';
import { useCategories } from '@/hooks/useCategories';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';

// Plain menu links on one line each; the current hover gets an oxblood underline.
const NAV_LINK =
  "whitespace-nowrap text-sm font-semibold text-foreground hover:text-primary underline-offset-[6px] decoration-2 " +
  "decoration-primary hover:underline focus-visible:outline-none focus-visible:underline";
const MOBILE_LINK = "text-base font-semibold text-foreground hover:text-primary";

export function Header() {
  const { totalItems } = useCart();
  const { user, signOut, isAdmin } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { data: categories, isLoading: categoriesLoading } = useCategories();

  const navCategories = categories || [];

  return (
    <header className="sticky top-0 z-50 bg-card border-b border-border">
      <div className="container mx-auto px-4">
        <div className="flex items-center justify-between h-16 md:h-20">
          {/* Logo */}
          <Link to="/" className="flex shrink-0 items-center group" aria-label="Fresh Cuts Daily home">
            {/* Sharp at any size; as tall as the bar allows, with a slight lift on hover. */}
            <img
              src={logo}
              alt="Fresh Cuts Daily"
              className="h-14 md:h-[4.5rem] w-auto"
            />
          </Link>

          {/* Desktop Navigation */}
          <nav className="hidden md:flex min-w-0 flex-1 items-center justify-start gap-4 xl:gap-6 overflow-x-auto px-4 py-2 [scrollbar-width:none] [&>:first-child]:ml-auto [&>:last-child]:mr-auto">
            <Link to="/" className={NAV_LINK}>
              Home
            </Link>
            {categoriesLoading ? (
              <>
                <Skeleton className="h-4 w-20" />
                <Skeleton className="h-4 w-16" />
                <Skeleton className="h-4 w-24" />
              </>
            ) : (
              navCategories.map(cat => (
                <Link
                  key={cat.id}
                  to={`/category/${cat.slug}`}
                  className={NAV_LINK}
                >
                  {cat.name}
                </Link>
              ))
            )}
          </nav>

          {/* Actions */}
          <div className="flex items-center gap-2 md:gap-4">
            <Link to="/cart">
              <Button variant="ghost" size="icon" className="relative" aria-label={totalItems > 0 ? `Basket, ${totalItems} items` : 'Basket'}>
                <ShoppingCart className="h-5 w-5" />
                {totalItems > 0 && (
                  <span className="absolute -top-1 -right-1 bg-primary text-primary-foreground text-[11px] font-bold rounded-full min-w-5 h-5 px-1 flex items-center justify-center tabular-nums">
                    {totalItems}
                  </span>
                )}
              </Button>
            </Link>
            
            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="gap-2 hidden md:flex">
                    <User className="h-4 w-4" />
                    Account
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <div className="px-2 py-1.5">
                    <p className="text-sm font-medium truncate">{user.email}</p>
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link to="/account" className="cursor-pointer">
                      <LayoutDashboard className="h-4 w-4 mr-2" />
                      Dashboard
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/account/orders" className="cursor-pointer">
                      <Package className="h-4 w-4 mr-2" />
                      Order history
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/account/profile" className="cursor-pointer">
                      <Settings className="h-4 w-4 mr-2" />
                      Profile settings
                    </Link>
                  </DropdownMenuItem>
                  {isAdmin && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem asChild>
                        <Link to="/admin" className="cursor-pointer text-primary">
                          <Shield className="h-4 w-4 mr-2" />
                          Admin panel
                        </Link>
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={signOut} className="cursor-pointer text-destructive">
                    <LogOut className="h-4 w-4 mr-2" />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Link to="/auth" className="hidden md:block">
                <Button variant="outline" size="sm" className="gap-2">
                  <User className="h-4 w-4" />
                  Sign in
                </Button>
              </Link>
            )}
            
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </Button>
          </div>
        </div>

        {/* Mobile Menu */}
        {mobileMenuOpen && (
          <nav className="md:hidden py-4 border-t border-border animate-fade-in">
            <div className="flex flex-col gap-4">
              <Link 
                to="/" 
                className={MOBILE_LINK}
                onClick={() => setMobileMenuOpen(false)}
              >
                Home
              </Link>
              {navCategories.map(cat => (
                <Link
                  key={cat.id}
                  to={`/category/${cat.slug}`}
                  className={MOBILE_LINK}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  {cat.name}
                </Link>
              ))}
              
              {user ? (
                <>
                  <div className="border-t border-border pt-4 mt-2">
                    <p className="text-xs text-muted-foreground mb-2">{user.email}</p>
                    <div className="flex flex-col gap-2">
                      <Link to="/account" onClick={() => setMobileMenuOpen(false)}>
                        <Button variant="ghost" size="sm" className="w-full justify-start gap-2">
                          <LayoutDashboard className="h-4 w-4" />
                          Dashboard
                        </Button>
                      </Link>
                      <Link to="/account/orders" onClick={() => setMobileMenuOpen(false)}>
                        <Button variant="ghost" size="sm" className="w-full justify-start gap-2">
                          <Package className="h-4 w-4" />
                          Order history
                        </Button>
                      </Link>
                      <Link to="/account/profile" onClick={() => setMobileMenuOpen(false)}>
                        <Button variant="ghost" size="sm" className="w-full justify-start gap-2">
                          <Settings className="h-4 w-4" />
                          Profile settings
                        </Button>
                      </Link>
                      {isAdmin && (
                        <Link to="/admin" onClick={() => setMobileMenuOpen(false)}>
                          <Button variant="ghost" size="sm" className="w-full justify-start gap-2 text-primary">
                            <Shield className="h-4 w-4" />
                            Admin panel
                          </Button>
                        </Link>
                      )}
                      <Button 
                        variant="ghost" 
                        size="sm" 
                        className="w-full justify-start gap-2 text-destructive"
                        onClick={() => {
                          signOut();
                          setMobileMenuOpen(false);
                        }}
                      >
                        <LogOut className="h-4 w-4" />
                        Sign out
                      </Button>
                    </div>
                  </div>
                </>
              ) : (
                <Link 
                  to="/auth"
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <Button variant="outline" size="sm" className="gap-2 w-full">
                    <User className="h-4 w-4" />
                    Sign in
                  </Button>
                </Link>
              )}
            </div>
          </nav>
        )}
      </div>
    </header>
  );
}

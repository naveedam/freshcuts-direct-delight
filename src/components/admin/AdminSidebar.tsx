import brandLogo from '@/assets/fresh-cuts-daily-logo-light.svg';
import brandIcon from '@/assets/fresh-cuts-daily-icon.svg';
import { LayoutDashboard, Package, ShoppingCart, FileText, LogOut, Home, Building2, Truck, Receipt, BarChart3, Users, Upload, CalendarDays, Route, Tags, MessageSquare, UserX, ClipboardCheck } from 'lucide-react';
import { NavLink } from '@/components/NavLink';
import { useLocation, Link } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { Button } from '@/components/ui/button';
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
  useSidebar,
} from '@/components/ui/sidebar';

const menuItems = [
  { title: 'Dashboard', url: '/admin', icon: LayoutDashboard },
  { title: 'Assistant', url: '/admin/assistant', icon: MessageSquare },
  { title: 'Product Management', url: '/admin/products', icon: Package },
  { title: "Rate Management", url: '/admin/rates', icon: Tags },
  { title: 'Bulk Upload', url: '/admin/products/bulk-upload', icon: Upload },
  { title: 'Orders', url: '/admin/orders', icon: ShoppingCart },
  { title: 'Close the Day', url: '/admin/day-close', icon: ClipboardCheck },
  { title: 'Customers Not Ordering', url: '/admin/customers-not-ordering', icon: UserX },
  { title: 'Vendor Management', url: '/admin/vendors', icon: Users },
  { title: 'Shipping', url: '/admin/shipping', icon: Truck },
  { title: 'Delivery Runs', url: '/admin/delivery-runs', icon: Route },
  { title: 'GST Config', url: '/admin/gst', icon: Receipt },
  { title: 'GST Reports', url: '/admin/gst-reports', icon: BarChart3 },
  { title: 'Expenses', url: '/admin/expenses', icon: Receipt },
  { title: 'Page Content', url: '/admin/content', icon: FileText },
  { title: 'Business Settings', url: '/admin/settings', icon: Building2 },
  { title: 'Financial Years', url: '/admin/financial-years', icon: CalendarDays },
];

export function AdminSidebar() {
  const { state } = useSidebar();
  const collapsed = state === 'collapsed';
  const location = useLocation();
  const { signOut, user } = useAuth();

  const isActive = (path: string) => {
    if (path === '/admin') {
      return location.pathname === '/admin';
    }
    return location.pathname.startsWith(path);
  };

  return (
    <Sidebar
      className={collapsed ? 'w-14' : 'w-60'}
      collapsible="icon"
    >
      <SidebarContent>
        {/* Logo */}
        <div className={`p-4 ${collapsed ? 'px-2' : ''}`}>
          <Link to="/admin" className="flex items-center gap-2" aria-label="Fresh Cuts Daily admin">
            {collapsed ? (
              <img src={brandIcon} alt="Fresh Cuts Daily" className="h-9 w-9 brightness-0 invert" />
            ) : (
              <>
                <img src={brandLogo} alt="Fresh Cuts Daily" className="h-14 w-auto" />
                <span className="text-xs font-semibold bg-sidebar-primary text-sidebar-primary-foreground px-2 py-0.5 rounded-sm">Admin</span>
              </>
            )}
          </Link>
        </div>

        <SidebarGroup>
          <SidebarGroupLabel>{collapsed ? '' : 'Management'}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {menuItems.map((item) => (
                <SidebarMenuItem key={item.title}>
                  <SidebarMenuButton asChild isActive={isActive(item.url)}>
                    <NavLink 
                      to={item.url} 
                      end={item.url === '/admin'}
                      className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex items-center gap-3"
                      activeClassName="bg-sidebar-accent text-sidebar-accent-foreground font-semibold shadow-[inset_3px_0_0_hsl(var(--sidebar-primary))]"
                    >
                      <item.icon className="h-4 w-4 shrink-0" />
                      {!collapsed && <span>{item.title}</span>}
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        <SidebarGroup>
          <SidebarGroupLabel>{collapsed ? '' : 'Quick links'}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton asChild>
                  <Link to="/" className="hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex items-center gap-3">
                    <Home className="h-4 w-4 shrink-0" />
                    {!collapsed && <span>View store</span>}
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="p-4">
        {!collapsed && user && (
          <p className="text-xs text-sidebar-foreground/60 mb-2 truncate">
            {user.email}
          </p>
        )}
        <Button 
          variant="ghost" 
          size={collapsed ? 'icon' : 'sm'}
          className="w-full justify-start gap-2 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          onClick={signOut}
        >
          <LogOut className="h-4 w-4" />
          {!collapsed && 'Sign out'}
        </Button>
      </SidebarFooter>
    </Sidebar>
  );
}

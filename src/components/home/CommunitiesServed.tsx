import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { useServedCommunities } from '@/hooks/useCommunities';

const COLLAPSED = 24;

export function CommunitiesServed() {
  const { data: names } = useServedCommunities();
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const list = useMemo(() => [...(names || [])].sort((a, b) => a.localeCompare(b)), [names]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? list.filter((n) => n.toLowerCase().includes(s)) : list;
  }, [list, q]);

  if (list.length === 0) return null;
  const visible = q.trim() || showAll ? filtered : filtered.slice(0, COLLAPSED);

  return (
    <section id="communities" className="py-12 md:py-16 bg-card border-t border-border scroll-mt-20">
      <div className="container mx-auto px-4">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:gap-12">
          <div>
            <h2 className="text-3xl md:text-4xl font-extrabold text-foreground leading-none">
              Where we deliver
            </h2>
            <p className="mt-3 text-muted-foreground leading-relaxed max-w-sm">
              {list.length} apartment communities in Bangalore. Look for yours before you order.
            </p>
            <div className="relative mt-5 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find your apartment" aria-label="Find your apartment" className="pl-9 h-11" />
            </div>
          </div>
          <div>
            {filtered.length === 0 ? (
              <p className="text-foreground">
                We don't deliver to "{q.trim()}" yet. Message us on WhatsApp and we'll tell you if we can.
              </p>
            ) : (
              <ul className="columns-1 sm:columns-2 xl:columns-3 gap-8 text-[15px] leading-relaxed">
                {visible.map((n) => (
                  <li key={n} className="break-inside-avoid py-1 border-b border-border/70">{n}</li>
                ))}
              </ul>
            )}
            {!q.trim() && list.length > COLLAPSED && (
              <Button variant="outline" className="mt-5" onClick={() => setShowAll(!showAll)}>
                {showAll ? 'Show fewer' : `Show all ${list.length}`}
              </Button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

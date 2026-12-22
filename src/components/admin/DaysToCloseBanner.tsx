import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ClipboardCheck } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';

// Shown on the dashboard when earlier days haven't been closed yet, or a closed day was changed.
export function DaysToCloseBanner() {
  const { data } = useQuery({
    queryKey: ['day-close', 'list'],
    staleTime: 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('days_to_close' as any);
      if (error) return [];
      return (data as any[]) as { day: string; closed: boolean; open_items: number }[];
    },
  });
  if (!data?.length) return null;
  const changed = data.filter((d) => d.closed).length;
  const fmt = (d: string) =>
    new Date(`${d}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
      <ClipboardCheck className="h-5 w-5 text-amber-700" />
      <span>
        <span className="font-medium">
          {data.length} day{data.length === 1 ? '' : 's'} to close
        </span>
        {' '}({data.map((d) => fmt(d.day)).join(', ')})
        {changed > 0 && <>, {changed} changed after closing</>}
      </span>
      <Button asChild size="sm" className="ml-auto">
        <Link to={`/admin/day-close?day=${data[0].day}`}>Close the day</Link>
      </Button>
    </div>
  );
}

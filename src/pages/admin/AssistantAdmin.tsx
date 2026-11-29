import { useState, useRef, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from 'sonner';
import { Loader2, MessageSquare, Copy } from 'lucide-react';

type Step = { purpose?: string; sql: string; columns: string[]; rows: any[]; rowCount: number; error?: string };
type Msg = { id: number; role: 'user' | 'assistant'; text: string; steps?: Step[] };

const SUGGESTIONS = [
  'Sales, orders and active flats by month this year',
  'Which buildings ordered less this month than last month?',
  'Top 10 flats by sales in the last 90 days',
  'What does each building owe us right now?',
  'Vendor purchases by vendor this month',
  'Gross profit by category last month',
  'Total shipping charged to L&T Raintree Boulevard',
];

function fmt(v: any): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return Math.abs(v) >= 10000 ? v.toLocaleString('en-IN') : String(v);
    return v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function Results({ step }: { step: Step }) {
  if (step.error) return <p className="text-xs text-destructive mt-2">Error: {step.error}</p>;
  if (step.rows.length === 0) return <p className="text-xs text-muted-foreground mt-2">No rows.</p>;
  const shown = step.rows.slice(0, 20);
  return (
    <div className="mt-2 overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {step.columns.map((c) => (
              <TableHead key={c} className="text-xs whitespace-nowrap">{c}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((r, i) => (
            <TableRow key={i}>
              {step.columns.map((c) => (
                <TableCell key={c} className="text-xs whitespace-nowrap">{fmt(r[c])}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {step.rowCount > shown.length && (
        <p className="text-xs text-muted-foreground mt-1">Showing {shown.length} of {step.rowCount} rows</p>
      )}
    </div>
  );
}

export default function AssistantAdmin() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || loading) return;
    setInput('');
    const history = messages.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    setMessages((m) => [...m, { id: Date.now(), role: 'user', text: question }]);
    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke('assistant', { body: { question, history } });
      if (error) {
        let message = 'The assistant could not answer. Try again in a moment.';
        try {
          const detail = await (error as any)?.context?.json?.();
          if (detail?.error) message = detail.error;
        } catch { /* keep the default message */ }
        throw new Error(message);
      }
      setMessages((m) => [
        ...m,
        { id: Date.now() + 1, role: 'assistant', text: data?.answer || '(no answer)', steps: data?.steps || [] },
      ]);
    } catch (e: any) {
      toast.error(e.message);
      setMessages((m) => [...m, { id: Date.now() + 1, role: 'assistant', text: 'That failed: ' + e.message }]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <AdminLayout>
      <div className="p-6 max-w-5xl mx-auto flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <MessageSquare className="h-6 w-6" /> Assistant
          </h1>
          <p className="text-sm text-muted-foreground">
            Ask about sales, collections, dues, vendors and expenses. It only reads your data, and it shows every query it ran.
          </p>
        </div>

        {messages.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.map((s) => (
              <Button key={s} variant="outline" size="sm" onClick={() => ask(s)} disabled={loading}>
                {s}
              </Button>
            ))}
          </div>
        )}

        <div className="space-y-4">
          {messages.map((m) =>
            m.role === 'user' ? (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-xl bg-primary text-primary-foreground px-4 py-2 whitespace-pre-wrap">
                  {m.text}
                </div>
              </div>
            ) : (
              <div key={m.id} className="max-w-[95%] space-y-2">
                <Card>
                  <CardContent className="p-4 whitespace-pre-wrap text-sm leading-relaxed">{m.text}</CardContent>
                </Card>
                {m.steps && m.steps.length > 0 && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-muted-foreground">Queries run ({m.steps.length})</summary>
                    <div className="space-y-4 mt-2">
                      {m.steps.map((s, i) => (
                        <div key={i} className="rounded-lg border border-border p-3">
                          {s.purpose && <p className="text-xs font-medium mb-1">{s.purpose}</p>}
                          <pre className="bg-muted rounded p-2 overflow-x-auto text-xs whitespace-pre-wrap">{s.sql}</pre>
                          <Button
                            variant="ghost" size="sm" className="mt-1 h-7 gap-1 text-xs"
                            onClick={() => { navigator.clipboard.writeText(s.sql); toast.success('SQL copied'); }}
                          >
                            <Copy className="h-3 w-3" /> Copy SQL
                          </Button>
                          <Results step={s} />
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            ),
          )}
          {loading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Working on it. "Why" questions can take up to a minute.
            </div>
          )}
          <div ref={endRef} />
        </div>

        <div className="flex gap-2 items-end sticky bottom-0 bg-background pt-2">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                ask(input);
              }
            }}
            placeholder="Ask a question about the business. Enter sends, Shift+Enter adds a line."
            rows={2}
            maxLength={1000}
          />
          <Button onClick={() => ask(input)} disabled={loading || !input.trim()}>Ask</Button>
        </div>
      </div>
    </AdminLayout>
  );
}

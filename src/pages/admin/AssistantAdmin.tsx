import { useState, useRef, useEffect, useMemo } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { AssistantMarkdown } from '@/components/admin/AssistantMarkdown';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from 'sonner';
import { Loader2, MessageSquare, Copy, Download, BarChart3, Table2, Plus, Square, Check, AlertCircle } from 'lucide-react';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid,
} from 'recharts';

type Step = { purpose?: string; sql: string; columns: string[]; rows: any[]; rowCount: number; error?: string; ms?: number };
type Msg = { id: number; role: 'user' | 'assistant'; text: string; steps?: Step[]; failed?: boolean };

const STORE_KEY = 'fc-assistant-chat-v1';
const STORE_ROWS = 200; // rows kept per query when the chat is saved in this browser

const SHORTCUTS: { label: string; q: string }[] = [
  { label: 'Last week', q: "Summarise last week (Monday to Sunday): sales, orders, active flats, collections, purchases, expenses and net profit, compared with the week before." },
  { label: 'This month vs last', q: 'Compare this month so far with the same days of last month: sales, orders, average order value, active flats and gross profit. What changed most?' },
  { label: 'Who owes us', q: 'Which flats owe us more than ₹5,000 right now? Show the building, flat, balance and last payment date.' },
  { label: 'What we owe vendors', q: 'What do we owe each vendor right now, and how much advance is sitting with any vendor?' },
  { label: 'Top products', q: 'Top 10 products by gross margin this month, with sales, cost and margin %. Flag lines with missing vendor cost.' },
  { label: 'Lapsed flats', q: 'Flats that ordered at least 3 times in the last 90 days but have not ordered in the last 21 days.' },
  { label: 'By building', q: 'Sales and active flats by building this month versus last month.' },
  { label: 'Expenses', q: 'Running expenses by category this month and last month (capital excluded).' },
];

// ---------- formatting ----------
function fmt(v: any): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') {
    if (Number.isInteger(v)) return Math.abs(v) >= 10000 ? v.toLocaleString('en-IN') : String(v);
    return v.toLocaleString('en-IN', { maximumFractionDigits: 3 });
  }
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}
const compact = (n: number) =>
  Math.abs(n) >= 1e7 ? `${(n / 1e7).toFixed(1)}Cr` : Math.abs(n) >= 1e5 ? `${(n / 1e5).toFixed(1)}L` : Math.abs(n) >= 1e3 ? `${(n / 1e3).toFixed(0)}k` : String(Math.round(n));

// ---------- charts ----------
const DATE_COL = /(^|_)(date|day|month|week|year|period)$|^(day|month|week|year|period)/i;
const COLORS = ['hsl(142 71% 35%)', 'hsl(217 70% 50%)', 'hsl(32 90% 50%)', 'hsl(0 0% 25%)'];

function chartSpec(step: Step) {
  if (step.error || step.rows.length < 2 || step.rows.length > 120) return null;
  const sample = step.rows[0];
  const numeric = step.columns.filter((c) => step.rows.every((r) => r[c] === null || typeof r[c] === 'number'));
  const x = step.columns.find((c) => DATE_COL.test(c) && !numeric.includes(c))
    ?? step.columns.find((c) => typeof sample[c] === 'string');
  if (!x) return null;
  const ys = numeric.filter((c) => c !== x && !/(_id|^id)$/i.test(c)).slice(0, 4);
  if (!ys.length) return null;
  const isTime = DATE_COL.test(x) || /^\d{4}-\d{2}(-\d{2})?/.test(String(sample[x]));
  if (!isTime && step.rows.length > 25) return null;
  let rows = step.rows.map((r) => ({ ...r, [x]: String(r[x] ?? '') }));
  if (isTime) rows = [...rows].sort((a, b) => (a[x] < b[x] ? -1 : a[x] > b[x] ? 1 : 0));
  return { x, ys, rows, kind: isTime ? 'line' as const : 'bar' as const };
}

function ResultChart({ step }: { step: Step }) {
  const spec = useMemo(() => chartSpec(step), [step]);
  if (!spec) return null;
  const Chart = spec.kind === 'line' ? LineChart : BarChart;
  return (
    <div className="h-64 mt-2">
      <ResponsiveContainer width="100%" height="100%">
        <Chart data={spec.rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey={spec.x} tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} tickFormatter={compact} width={48} />
          <Tooltip formatter={(v: any) => fmt(v)} />
          {spec.ys.length > 1 && <Legend wrapperStyle={{ fontSize: 12 }} />}
          {spec.ys.map((y, i) =>
            spec.kind === 'line'
              ? <Line key={y} dataKey={y} stroke={COLORS[i]} strokeWidth={2} dot={spec.rows.length < 40} type="monotone" />
              : <Bar key={y} dataKey={y} fill={COLORS[i]} radius={[3, 3, 0, 0]} />,
          )}
        </Chart>
      </ResponsiveContainer>
    </div>
  );
}

async function downloadExcel(step: Step, name: string) {
  try {
    const { writeExcelFile } = await import('@/lib/excel-utils');
    const data = step.rows.map((r) => Object.fromEntries(step.columns.map((c) => [c, r[c]])));
    await writeExcelFile(`${name}.xlsx`, [{ name: 'Result', data }]);
  } catch (e: any) {
    toast.error('Download failed: ' + (e?.message || e));
  }
}

function StepCard({ step, index }: { step: Step; index: number }) {
  const canChart = useMemo(() => !!chartSpec(step), [step]);
  const [view, setView] = useState<'table' | 'chart'>('table');
  const shown = step.rows.slice(0, 20);
  const fileName = (step.purpose || `query-${index + 1}`).replace(/[^\w -]+/g, '').trim().slice(0, 60) || `query-${index + 1}`;

  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium">{step.purpose || `Query ${index + 1}`}</p>
        <div className="flex items-center gap-1">
          {canChart && (
            <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => setView(view === 'chart' ? 'table' : 'chart')}>
              {view === 'chart' ? <><Table2 className="h-3 w-3" /> Table</> : <><BarChart3 className="h-3 w-3" /> Chart</>}
            </Button>
          )}
          {!step.error && step.rows.length > 0 && (
            <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={() => downloadExcel(step, fileName)}>
              <Download className="h-3 w-3" /> Excel
            </Button>
          )}
          <Button
            variant="ghost" size="sm" className="h-7 gap-1 text-xs"
            onClick={() => { navigator.clipboard.writeText(step.sql); toast.success('SQL copied'); }}
          >
            <Copy className="h-3 w-3" /> SQL
          </Button>
        </div>
      </div>
      <details className="mt-1">
        <summary className="cursor-pointer text-xs text-muted-foreground">
          Show SQL{step.ms != null ? ` · ${(step.ms / 1000).toFixed(1)}s` : ''}
        </summary>
        <pre className="bg-muted rounded p-2 mt-1 overflow-x-auto text-xs whitespace-pre-wrap">{step.sql}</pre>
      </details>
      {step.error ? (
        <p className="text-xs text-destructive mt-2">Error: {step.error}</p>
      ) : step.rows.length === 0 ? (
        <p className="text-xs text-muted-foreground mt-2">No rows.</p>
      ) : view === 'chart' ? (
        <ResultChart step={step} />
      ) : (
        <div className="mt-2 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {step.columns.map((c) => <TableHead key={c} className="text-xs whitespace-nowrap">{c}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r, i) => (
                <TableRow key={i}>
                  {step.columns.map((c) => (
                    <TableCell key={c} className={`text-xs whitespace-nowrap ${typeof r[c] === 'number' ? 'text-right tabular-nums' : ''}`}>{fmt(r[c])}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {step.rowCount > shown.length && (
            <p className="text-xs text-muted-foreground mt-1">
              Showing {shown.length} of {step.rowCount} rows{step.rows.length < step.rowCount ? '' : ' (Excel has them all)'}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ---------- saved chat ----------
function loadChat(): Msg[] {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
function saveChat(messages: Msg[]) {
  const trim = (rows: number) => messages.slice(-30).map((m) => ({
    ...m, steps: m.steps?.map((s) => ({ ...s, rows: s.rows.slice(0, rows) })),
  }));
  try { localStorage.setItem(STORE_KEY, JSON.stringify(trim(STORE_ROWS))); }
  catch {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(trim(20))); } catch { /* storage full or blocked */ }
  }
}

// ---------- page ----------
export default function AssistantAdmin() {
  const [messages, setMessages] = useState<Msg[]>(loadChat);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [liveSteps, setLiveSteps] = useState<Step[]>([]);
  const [startedAt, setStartedAt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => { if (!loading) saveChat(messages); }, [messages, loading]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, liveSteps.length, loading]);
  useEffect(() => {
    if (!loading) return;
    const t = setInterval(() => setElapsed(Math.round((Date.now() - startedAt) / 1000)), 1000);
    return () => clearInterval(t);
  }, [loading, startedAt]);

  const newChat = () => {
    if (loading) return;
    setMessages([]);
    try { localStorage.removeItem(STORE_KEY); } catch { /* ignore */ }
  };

  const stop = () => abortRef.current?.abort();

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || loading) return;
    setInput('');
    // The last three exchanges go with the question; assistant turns carry the queries they used.
    const history = messages.filter((m) => !m.failed).slice(-6).map((m) => ({
      role: m.role,
      text: m.text,
      ...(m.role === 'assistant' && m.steps?.length
        ? { queries: m.steps.filter((s) => !s.error).map((s) => ({ purpose: s.purpose, sql: s.sql })) }
        : {}),
    }));
    setMessages((m) => [...m, { id: Date.now(), role: 'user', text: question }]);
    setLoading(true);
    setStatus('Starting');
    setLiveSteps([]);
    setStartedAt(Date.now());
    setElapsed(0);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const collected: Step[] = [];

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Please sign in again.');
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/assistant`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
          apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
        },
        body: JSON.stringify({ question, history, stream: true }),
      });
      if (!res.ok || !res.body) {
        let message = 'The assistant could not answer. Try again in a moment.';
        try { const d = await res.json(); if (d?.error) message = d.error; } catch { /* keep default */ }
        throw new Error(message);
      }

      // Read the stream: one JSON event per line.
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let final: any = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let ev: any;
          try { ev = JSON.parse(line); } catch { continue; }
          if (ev.type === 'status') setStatus(ev.text);
          else if (ev.type === 'step') { collected.push(ev.step); setLiveSteps([...collected]); }
          else if (ev.type === 'done') final = ev;
          else if (ev.type === 'error') throw new Error(ev.error);
        }
      }
      if (!final) throw new Error('The connection closed before the answer arrived. Try again.');
      setMessages((m) => [
        ...m,
        { id: Date.now() + 1, role: 'assistant', text: final.answer || '(no answer)', steps: final.steps || collected },
      ]);
    } catch (e: any) {
      const aborted = e?.name === 'AbortError';
      const message = aborted ? 'Stopped.' : (e?.message || 'Something went wrong.');
      if (!aborted) toast.error(message);
      setMessages((m) => [...m, { id: Date.now() + 1, role: 'assistant', text: message, steps: collected, failed: true }]);
    } finally {
      abortRef.current = null;
      setLoading(false);
      setStatus('');
      setLiveSteps([]);
    }
  };

  return (
    <AdminLayout>
      <div className="p-4 sm:p-6 max-w-5xl mx-auto flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <MessageSquare className="h-6 w-6" /> Assistant
            </h1>
            <p className="text-sm text-muted-foreground">
              Ask about sales, collections, dues, vendors and expenses. It only reads your data, and it shows every query it ran.
            </p>
          </div>
          {messages.length > 0 && (
            <Button variant="outline" size="sm" className="gap-1 shrink-0" onClick={newChat} disabled={loading}>
              <Plus className="h-4 w-4" /> New chat
            </Button>
          )}
        </div>

        <div className="space-y-4">
          {messages.map((m) =>
            m.role === 'user' ? (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-xl bg-primary text-primary-foreground px-4 py-2 whitespace-pre-wrap text-sm">
                  {m.text}
                </div>
              </div>
            ) : (
              <div key={m.id} className="max-w-[95%] space-y-2">
                <Card className={m.failed ? 'border-destructive/40' : undefined}>
                  <CardContent className="p-4">
                    {m.failed
                      ? <p className="text-sm text-muted-foreground flex items-center gap-2"><AlertCircle className="h-4 w-4" /> {m.text}</p>
                      : <AssistantMarkdown text={m.text} />}
                  </CardContent>
                </Card>
                {m.steps && m.steps.length > 0 && (
                  <details className="text-sm">
                    <summary className="cursor-pointer text-muted-foreground">
                      Queries and results ({m.steps.length})
                    </summary>
                    <div className="space-y-3 mt-2">
                      {m.steps.map((s, i) => <StepCard key={i} step={s} index={i} />)}
                    </div>
                  </details>
                )}
              </div>
            ),
          )}

          {loading && (
            <div className="rounded-lg border border-dashed border-border p-3 space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> {status || 'Working'}… <span className="tabular-nums">{elapsed}s</span>
                </span>
                <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs" onClick={stop}>
                  <Square className="h-3 w-3" /> Stop
                </Button>
              </div>
              {liveSteps.map((s, i) => (
                <p key={i} className="flex items-center gap-2 text-xs text-muted-foreground">
                  {s.error ? <AlertCircle className="h-3 w-3 text-destructive" /> : <Check className="h-3 w-3 text-green-600" />}
                  {s.purpose || `Query ${i + 1}`}
                  {!s.error && <span>· {s.rowCount} row{s.rowCount === 1 ? '' : 's'}</span>}
                </p>
              ))}
            </div>
          )}
          <div ref={endRef} />
        </div>

        <div className="sticky bottom-0 bg-background pt-2 space-y-2">
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {SHORTCUTS.map((s) => (
              <Button
                key={s.label} variant="outline" size="sm" className="h-7 text-xs shrink-0"
                onClick={() => ask(s.q)} disabled={loading} title={s.q}
              >
                {s.label}
              </Button>
            ))}
          </div>
          <div className="flex gap-2 items-end">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  ask(input);
                }
              }}
              placeholder={messages.length ? 'Ask a follow-up, or a new question.' : 'Ask a question about the business. Enter sends, Shift+Enter adds a line.'}
              rows={2}
              maxLength={1000}
            />
            <Button onClick={() => ask(input)} disabled={loading || !input.trim()}>Ask</Button>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}

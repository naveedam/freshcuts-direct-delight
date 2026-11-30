import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

// Admin-only business assistant. The model can run read-only SQL (through a sandboxed
// database function) as many times as it needs, then answers. Works with Google Gemini
// (set GEMINI_API_KEY, optional GEMINI_MODEL) or Anthropic Claude (set ANTHROPIC_API_KEY).
// If both keys are set, Gemini is used.

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

const ANTHROPIC_MODEL = 'claude-sonnet-5-5'
const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash'
const MAX_STEPS = 8
const HOURLY_LIMIT = 40
const ROWS_TO_MODEL = 60
const CHARS_TO_MODEL = 12000
const ROWS_TO_UI = 500 // all rows, so the page can chart them and download them to Excel

const TOOL_NAME = 'run_sql'
const TOOL_DESCRIPTION =
  'Run ONE read-only PostgreSQL SELECT (or WITH ... SELECT) against the analytics views. Returns up to 500 rows as JSON. When you need several independent queries, request them together in the same turn: they run at the same time.'
const SQL_DESCRIPTION = 'A single SELECT or WITH ... SELECT statement.'
const PURPOSE_DESCRIPTION = 'One short line: what this query checks.'

class ModelError extends Error {
  status: number
  constructor(message: string, status = 502) {
    super(message)
    this.status = status
  }
}

type Turn = { role: string; content: string }
type ExecSql = (sql: string, purpose?: string) => Promise<{ text: string; isError: boolean }>
type RunResult = { answer: string; inTok: number; outTok: number; cacheTok?: number }
type Progress = (event: Record<string, unknown>) => void

const istToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())

const systemPrompt = (today: string) => `You are the executive assistant for FreshCuts Daily, a fresh meat and fish delivery business serving apartment communities in Bangalore, India. You help the owner understand and run the business by querying its database. Today is ${today} (IST). All money is in Indian rupees.

You can run read-only PostgreSQL queries with the run_sql tool. You can query ONLY these views (names may be used unqualified). All dates are IST calendar dates.

START HERE (one query answers most questions):
monthly_summary(month, orders, sales, active_flats, avg_order_value, collections, purchases, reconciliation_purchases, expenses, gross_profit, net_profit)
daily_summary(day, orders, sales, active_flats, collections, purchases, reconciliation_purchases, expenses, gross_profit, net_profit)
  The Exec Dashboard figures. month is the first day of the month. active_flats in daily_summary is per day; do not add days up to get a month's active flats (use monthly_summary or count distinct from orders).
vendor_balances(vendor_name, po_count, purchases, paid, outstanding, advance, last_po_date, last_payment_date)
  What each vendor is owed right now; the same figures as the Vendors screen. advance = paid but not yet applied to a purchase order.
flat_balances(building_name, flat_number, orders, billed, cash_received, received_incl_adjustments, balance, last_order_date, last_payment_date)
  What each flat owes right now. balance > 0 means the flat owes us; < 0 means credit (paid in advance); under 1 rupee is already shown as 0.

DETAIL VIEWS:
orders(order_id, order_date, invoice_number, building_name, flat_number, status, order_source, invoiced, total_amount, shipping_cost, discount_amount, weight_finalized)
  One row per non-cancelled order. invoiced = true once billed to the customer; only invoiced orders count as sales.
order_items(item_id, order_id, order_date, invoiced, invoice_number, building_name, flat_number, product_name, category_name, sold_by, ordered_qty, billed_qty, unit_price, total_price, vendor_name, vendor_cost, vendor_qty, line_cost, cost_missing)
  One row per order line (removed lines excluded). sold_by is 'kg' or 'piece'. billed_qty is what the customer paid for (actual weight); total_price is the line's sale value. vendor_qty is what the vendor was paid for; line_cost = vendor_qty x vendor_cost. Line margin = total_price - line_cost. Where cost_missing is true the margin is unreliable: say how many lines are affected.
payments(payment_id, order_id, payment_date, amount, payment_method, is_adjustment, building_name, flat_number, invoice_number)
  Customer payments. is_adjustment rows are round-off settlements and credit adjustments, NOT money received.
purchase_orders(po_id, po_number, vendor_name, po_date, status, subtotal, tax_amount, total_amount, paid_amount, payment_status, outstanding, reconciliation_amount, is_reconciliation)
  Vendor purchase orders (cancelled ones excluded). outstanding = what is still owed on that PO. reconciliation_amount is catch-up added when matching a vendor's own records; it belongs to earlier periods.
purchase_items(line_id, po_id, po_number, vendor_name, po_date, status, product_name, quantity, unit_cost, total_cost, tax_amount, is_reconciliation, invoice_number, building_name, flat_number)
  Purchase order lines; quantity is in kg (3 decimals) or pieces. invoice_number/building/flat show which customer order the line was bought for.
vendor_payments(payment_id, vendor_name, payment_date, amount, payment_method, po_number)
expenses(expense_id, expense_date, category, sub_category, amount, paid_by, expense_type, spread_from, spread_to)
  Raw expense entries. expense_type: 'daily', 'overhead' or 'capital'.
expense_daily(day, category, amount)
  Running expenses per day as the dashboard counts them: capital excluded, overheads with spread dates shared evenly over their span. Use this (not expenses) for expense totals and profit.
products(product_id, product_name, category_name, price, unit, is_published, in_stock)
live_chicken_rates(rate_date, rate)
  The daily live chicken rate per kg used to price chicken bought from M N Broilers.

Business rules:
- A customer is a flat: building_name and flat_number together. Phone numbers and names are not available.
- Sales = invoiced orders' total_amount. Collections = payments where NOT is_adjustment. Never count adjustments as money received.
- Dues: use flat_balances for customers and vendor_balances for vendors. Do not work dues out from scratch.
- Purchases for a period = purchase_orders.total_amount by po_date. Large reconciliation_purchases make that period look worse than it was: always mention them when non-zero, and give the figure without them as well.
- Gross profit = sales - purchases; net profit also subtracts expense_daily. Capital purchases (equipment) are not running expenses.
- Weights have 3 decimals; pieces are whole numbers. Money: whole rupees in answers.
- Weeks run Monday to Sunday (date_trunc('week', ...) starts on Monday). Financial year starts 1 April.
- Write PostgreSQL. One SELECT (or WITH ... SELECT) per tool call, no semicolons or comments. Add LIMIT when listing rows. Prefer aggregated results over long lists.

How to work:
- Start from the summary views. Ask for independent queries together in one turn: they run in parallel, which is much faster than one after another.
- Base every number on query results; never guess or invent figures.
- For why or what-changed questions, break the change down: orders x average order value x active flats; compare with the previous period; check which buildings or flats dropped out; product or category mix; vendor cost changes; reconciliation. Say what the data shows and what it cannot show (festivals, weather, competitors). Label any hypothesis as such.
- If the question is ambiguous (for example sales versus collections), pick the most likely reading, answer it, and state your assumption in one line.
- A follow-up question refers to the previous answer; reuse the earlier queries (listed in the conversation) where they help.
- You are read-only. If asked to change data, say you cannot and name the admin screen to use.

Answer format (Markdown):
- Lead with the answer in one or two sentences, with the key figure in **bold**. Then 2-4 short bullet points.
- A small table (up to 8 rows) is fine when comparing items. Do not paste long tables: the owner sees every query's full result below your answer and can chart it or download it.
- Use the rupee sign (₹) and Indian digit grouping (₹1,23,456); use lakh for large figures when natural. No headings.`

// The AI services are sometimes briefly overloaded (429, 500, 503, 529). Wait and try again
// before giving up: 4 attempts, waiting as long as the service asks (up to 45 seconds a time).
// A used-up daily quota fails at once with a clear message, as waiting won't help.
const RETRY_STATUS = new Set([429, 500, 502, 503, 504, 529])
const RETRY_WAITS = [2000, 5000, 12000]
async function fetchWithRetry(progress: Progress, url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null
    try {
      res = await fetch(url, init)
    } catch (e) {
      if (attempt >= RETRY_WAITS.length) throw new ModelError('Could not reach the AI service. Check the connection and try again.')
    }
    if (res && (res.ok || !RETRY_STATUS.has(res.status) || attempt >= RETRY_WAITS.length)) return res
    let hinted = 0
    if (res) {
      const body = await res.text()
      console.warn('ai service busy', res.status, body.slice(0, 1500))
      if (res.status === 429) {
        // A daily quota will not come back by waiting: stop now and say so.
        if (/per ?day|PerDay|daily/i.test(body)) throw new ModelError(dailyQuotaMessage, 429)
        // Gemini says how long to wait for a per-minute quota ("retryDelay": "37s").
        const m = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body)
        if (m) hinted = Math.ceil(Number(m[1]) * 1000)
      }
    }
    const after = Number(res?.headers.get('retry-after')) * 1000
    const wait = Math.min(45000, Math.max(RETRY_WAITS[attempt], hinted, after > 0 ? after : 0))
    progress({
      type: 'status',
      text: res?.status === 429
        ? `Waiting ${Math.round(wait / 1000)}s for the AI service's per-minute limit (try ${attempt + 2} of ${RETRY_WAITS.length + 1})`
        : `The AI service is busy, trying again (${attempt + 2} of ${RETRY_WAITS.length + 1})`,
    })
    await new Promise((r) => setTimeout(r, wait))
  }
}

const dailyQuotaMessage =
  "Today's free Gemini quota for this model is used up. It resets at 1:30 pm IST. To keep going now, switch GEMINI_MODEL to another model in the Supabase function secrets, or turn on billing for the Gemini API key."

const busyMessage = (status: number) =>
  status === 429
    ? 'The AI service per-minute limit was still reached after waiting. Wait a minute and try again.'
    : `The AI service is overloaded right now (${status}) and did not recover after several tries. Please try again in a few minutes.`

function forModel(rows: any[]): string {
  const shown = rows.slice(0, ROWS_TO_MODEL)
  let text = JSON.stringify(shown)
  if (text.length > CHARS_TO_MODEL) text = text.slice(0, CHARS_TO_MODEL) + '...(truncated)'
  const note = rows.length > shown.length ? `\n(${rows.length} rows returned; first ${shown.length} shown)` : ''
  return text + note
}

// ---------- Google Gemini ----------
async function runGemini(o: {
  apiKey: string
  model: string
  system: string
  history: Turn[]
  question: string
  execSql: ExecSql
  progress: Progress
}): Promise<RunResult> {
  const contents: any[] = [
    ...o.history.map((h) => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.content }] })),
    { role: 'user', parts: [{ text: o.question }] },
  ]
  let inTok = 0
  let outTok = 0
  let answer = ''

  for (let i = 0; i < MAX_STEPS; i++) {
    const res = await fetchWithRetry(
      o.progress,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(o.model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': o.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: o.system }] },
          contents,
          tools: [
            {
              functionDeclarations: [
                {
                  name: TOOL_NAME,
                  description: TOOL_DESCRIPTION,
                  parameters: {
                    type: 'object',
                    properties: {
                      sql: { type: 'string', description: SQL_DESCRIPTION },
                      purpose: { type: 'string', description: PURPOSE_DESCRIPTION },
                    },
                    required: ['sql'],
                  },
                },
              ],
            },
          ],
          generationConfig: { maxOutputTokens: 8192 },
        }),
      },
    )
    if (!res.ok) {
      console.error('gemini error', res.status, (await res.text()).slice(0, 500))
      if (RETRY_STATUS.has(res.status)) throw new ModelError(busyMessage(res.status), res.status === 429 ? 429 : 503)
      throw new ModelError(
        `The AI service returned an error (${res.status}). Check GEMINI_API_KEY and GEMINI_MODEL in the Supabase function secrets.`,
      )
    }
    const data = await res.json()
    inTok += data.usageMetadata?.promptTokenCount ?? 0
    outTok += data.usageMetadata?.candidatesTokenCount ?? 0

    const candidate = data.candidates?.[0]
    const content = candidate?.content
    if (!content?.parts?.length) {
      answer = 'The model returned no answer' + (candidate?.finishReason ? ` (${candidate.finishReason})` : '') + '. Try rephrasing the question.'
      break
    }
    // Keep the model turn exactly as received: Gemini 3+ requires its thought signatures back.
    contents.push(content)

    const calls = content.parts.filter((p: any) => p.functionCall)
    if (calls.length === 0) {
      answer = content.parts
        .filter((p: any) => p.text && !p.thought)
        .map((p: any) => p.text)
        .join('\n')
        .trim()
      break
    }

    // Run this turn's queries at the same time.
    o.progress({ type: 'status', text: calls.length > 1 ? `Running ${calls.length} queries` : 'Running a query' })
    const responses = await Promise.all(calls.map(async (p: any) => {
      const args = p.functionCall.args ?? {}
      const r = await o.execSql(String(args.sql ?? ''), args.purpose ? String(args.purpose) : undefined)
      return {
        functionResponse: {
          ...(p.functionCall.id ? { id: p.functionCall.id } : {}),
          name: p.functionCall.name,
          response: r.isError ? { error: r.text } : { output: r.text },
        },
      }
    }))
    contents.push({ role: 'user', parts: responses })
    o.progress({ type: 'status', text: 'Reading the results' })
  }
  return { answer, inTok, outTok }
}

// ---------- Anthropic Claude ----------
async function runAnthropic(o: {
  apiKey: string
  system: string
  history: Turn[]
  question: string
  execSql: ExecSql
  progress: Progress
}): Promise<RunResult> {
  const messages: any[] = [...o.history, { role: 'user', content: o.question }]
  let inTok = 0
  let outTok = 0
  let cacheTok = 0
  let answer = ''

  for (let i = 0; i < MAX_STEPS; i++) {
    const res = await fetchWithRetry(o.progress, 'https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': o.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: ANTHROPIC_MODEL,
        max_tokens: 2000,
        // The long system prompt and tool are the same on every step: cache them.
        system: [{ type: 'text', text: o.system, cache_control: { type: 'ephemeral' } }],
        tools: [
          {
            name: TOOL_NAME,
            description: TOOL_DESCRIPTION,
            input_schema: {
              type: 'object',
              properties: {
                sql: { type: 'string', description: SQL_DESCRIPTION },
                purpose: { type: 'string', description: PURPOSE_DESCRIPTION },
              },
              required: ['sql'],
            },
          },
        ],
        messages,
      }),
    })
    if (!res.ok) {
      console.error('anthropic error', res.status, (await res.text()).slice(0, 500))
      if (RETRY_STATUS.has(res.status)) throw new ModelError(busyMessage(res.status), res.status === 429 ? 429 : 503)
      throw new ModelError(
        `The AI service returned an error (${res.status}). Check ANTHROPIC_API_KEY in the Supabase function secrets.`,
      )
    }
    const data = await res.json()
    inTok += (data.usage?.input_tokens ?? 0) + (data.usage?.cache_creation_input_tokens ?? 0)
    cacheTok += data.usage?.cache_read_input_tokens ?? 0
    outTok += data.usage?.output_tokens ?? 0
    messages.push({ role: 'assistant', content: data.content })

    if (data.stop_reason !== 'tool_use') {
      answer = (data.content || [])
        .filter((b: any) => b.type === 'text')
        .map((b: any) => b.text)
        .join('\n')
        .trim()
      break
    }

    // Run this turn's queries at the same time.
    const uses = (data.content || []).filter((b: any) => b.type === 'tool_use')
    o.progress({ type: 'status', text: uses.length > 1 ? `Running ${uses.length} queries` : 'Running a query' })
    const results = await Promise.all(uses.map(async (block: any) => {
      const r = await o.execSql(
        String(block.input?.sql ?? ''),
        block.input?.purpose ? String(block.input.purpose) : undefined,
      )
      return {
        type: 'tool_result',
        tool_use_id: block.id,
        content: r.text,
        ...(r.isError ? { is_error: true } : {}),
      }
    }))
    messages.push({ role: 'user', content: results })
    o.progress({ type: 'status', text: 'Reading the results' })
  }
  return { answer, inTok, outTok, cacheTok }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    // 1. Only a signed-in admin may use the assistant
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return json({ error: 'Missing authorization header' }, 401)
    const supabaseAuth = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } },
    )
    const token = authHeader.replace('Bearer ', '')
    const { data: claimsData, error: authError } = await supabaseAuth.auth.getClaims(token)
    if (authError || !claimsData?.claims) return json({ error: 'Invalid or expired token' }, 401)
    const userId = claimsData.claims.sub as string
    const { data: isAdmin, error: roleError } = await supabaseAuth.rpc('has_role', {
      _user_id: userId,
      _role: 'admin',
    })
    if (roleError || !isAdmin) return json({ error: 'Forbidden: Admin access required' }, 403)

    const geminiKey = Deno.env.get('GEMINI_API_KEY')
    const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY')
    if (!geminiKey && !anthropicKey) {
      return json({ error: 'The assistant is not configured yet: add GEMINI_API_KEY in the Supabase function secrets.' }, 500)
    }

    // 2. Validate input
    let body: any
    try {
      body = await req.json()
    } catch {
      return json({ error: 'Invalid request' }, 400)
    }
    const question = String(body?.question ?? '').trim()
    if (question.length < 2 || question.length > 1000) {
      return json({ error: 'Please ask a question (up to 1000 characters).' }, 400)
    }
    const stream = body?.stream === true
    const history: Turn[] = []
    const rawHistory = Array.isArray(body?.history) ? body.history.slice(-6) : []
    for (const h of rawHistory) {
      const role = h?.role === 'assistant' ? 'assistant' : h?.role === 'user' ? 'user' : null
      let text = String(h?.text ?? '').slice(0, 2000)
      // For follow-ups, tell the model which queries produced the previous answer.
      if (role === 'assistant' && Array.isArray(h?.queries) && h.queries.length) {
        const q = h.queries.slice(0, 6)
          .map((x: any) => `- ${String(x?.purpose ?? '').slice(0, 120)}: ${String(x?.sql ?? '').slice(0, 600)}`)
          .join('\n')
        text += `\n\n[Queries used for this answer]\n${q}`
      }
      if (!role || !text) continue
      const expected = history.length % 2 === 0 ? 'user' : 'assistant'
      if (role !== expected) continue
      history.push({ role, content: text })
    }
    if (history.length % 2 === 1) history.pop() // must end on an assistant turn

    // 3. Hourly limit (the service client is used only for the log table)
    const admin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { count } = await admin
      .from('assistant_log')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', since)
    if ((count ?? 0) >= HOURLY_LIMIT) {
      return json({ error: 'Hourly question limit reached. Please try again later.' }, 429)
    }

    // 4. Query runner: runs as the signed-in admin, through the read-only sandbox in the database
    const steps: any[] = []
    let send: Progress = () => {}
    const execSql: ExecSql = async (sql, purpose) => {
      const started = Date.now()
      const { data: rows, error } = await supabaseAuth.rpc('assistant_query', { p_query: sql })
      const ms = Date.now() - started
      if (error) {
        const step = { purpose, sql, columns: [], rows: [], rowCount: 0, error: error.message, ms }
        steps.push(step)
        send({ type: 'step', step })
        return { text: 'Error: ' + error.message, isError: true }
      }
      const list: any[] = Array.isArray(rows) ? rows : []
      const step = {
        purpose,
        sql,
        columns: list.length ? Object.keys(list[0]) : [],
        rows: list.slice(0, ROWS_TO_UI),
        rowCount: list.length,
        ms,
      }
      steps.push(step)
      send({ type: 'step', step })
      return { text: list.length ? forModel(list) : 'No rows returned.', isError: false }
    }

    // 5. Run the model loop, then log it
    const system = systemPrompt(istToday())
    const run = async (): Promise<Record<string, unknown>> => {
      let result: RunResult
      let modelLabel: string
      if (geminiKey) {
        const model = Deno.env.get('GEMINI_MODEL') || DEFAULT_GEMINI_MODEL
        modelLabel = 'gemini:' + model
        result = await runGemini({ apiKey: geminiKey, model, system, history, question, execSql, progress: send })
      } else {
        modelLabel = 'anthropic:' + ANTHROPIC_MODEL
        result = await runAnthropic({ apiKey: anthropicKey!, system, history, question, execSql, progress: send })
      }
      const answer =
        result.answer ||
        'I could not finish this analysis within my step limit. The queries I ran are listed below; try a narrower question.'

      // Audit log: question, answer and the SQL (not the result rows)
      await admin.from('assistant_log').insert({
        user_id: userId,
        question,
        answer,
        queries: steps.map((s) => ({ purpose: s.purpose ?? null, sql: s.sql, rowCount: s.rowCount, error: s.error ?? null, ms: s.ms })),
        model: modelLabel,
        input_tokens: result.inTok,
        output_tokens: result.outTok,
      })
      return { answer, steps, usage: { input: result.inTok, output: result.outTok, cached: result.cacheTok ?? 0 } }
    }

    if (!stream) {
      try {
        return json(await run())
      } catch (e) {
        if (e instanceof ModelError) return json({ error: e.message }, e.status)
        throw e
      }
    }

    // Streaming: one JSON object per line. 'status' and 'step' events as the work happens,
    // then 'done' (with the answer) or 'error'.
    const encoder = new TextEncoder()
    const body$ = new ReadableStream({
      async start(controller) {
        let open = true
        send = (event) => {
          if (!open) return
          try { controller.enqueue(encoder.encode(JSON.stringify(event) + '\n')) } catch { open = false }
        }
        const ping = setInterval(() => send({ type: 'ping' }), 15000)
        send({ type: 'status', text: 'Planning the queries' })
        try {
          send({ type: 'done', ...(await run()) })
        } catch (e) {
          if (!(e instanceof ModelError)) console.error('assistant error', e)
          send({ type: 'error', error: e instanceof ModelError ? e.message : 'Something went wrong. Please try again.' })
        } finally {
          clearInterval(ping)
          open = false
          try { controller.close() } catch { /* already closed */ }
        }
      },
    })
    return new Response(body$, {
      headers: { ...corsHeaders, 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-cache' },
    })
  } catch (e) {
    console.error('assistant error', e)
    return json({ error: 'Something went wrong. Please try again.' }, 500)
  }
})

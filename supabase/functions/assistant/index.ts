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
const ROWS_TO_UI = 100

const TOOL_NAME = 'run_sql'
const TOOL_DESCRIPTION =
  'Run ONE read-only PostgreSQL SELECT (or WITH ... SELECT) against the analytics views. Returns up to 500 rows as JSON. Call it as many times as needed, one query per call.'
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
type RunResult = { answer: string; inTok: number; outTok: number }

const istToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date())

const systemPrompt = (today: string) => `You are the executive assistant for FreshCuts Daily, a fresh meat and fish delivery business serving apartment communities in Bangalore, India. You help the owner understand and run the business by querying its database. Today is ${today} (IST). All money is in Indian rupees.

You can run read-only PostgreSQL queries with the run_sql tool. You can query ONLY these views (names may be used unqualified):

orders(order_id, order_date, invoice_number, building_name, flat_number, status, order_source, total_amount, shipping_cost, discount_amount, weight_finalized)
  One row per non-cancelled order. order_date is the IST calendar date. total_amount is what the customer is billed. shipping_cost is the shipping charged on that order.
order_items(item_id, order_id, order_date, building_name, flat_number, product_name, category_name, quantity, unit_price, total_price, vendor_cost, vendor_name, actual_weight)
  One row per order line. unit_price is the selling price per unit (kg or piece); vendor_cost is the buying price per unit. Gross margin of a line is about (unit_price - vendor_cost) * quantity. vendor_cost can be missing or 0 on some lines; say so when it affects an answer.
payments(payment_id, payment_date, amount, payment_method, building_name, flat_number, invoice_number)
  Money received from customers.
purchase_orders(po_id, po_number, vendor_name, po_date, status, subtotal, tax_amount, total_amount)
  Vendor purchase orders (cancelled ones excluded). Vendor cost for a period is the sum of total_amount by po_date.
purchase_items(line_id, vendor_name, po_date, po_number, product_name, quantity, unit_cost, total_cost)
vendor_payments(payment_id, vendor_name, payment_date, amount, payment_method)
expenses(expense_id, expense_date, category, sub_category, amount, paid_by)
products(product_id, product_name, category_name, price, unit, is_published, in_stock)
live_chicken_rates(rate_date, rate)
  The daily live chicken rate per kg used to price chicken bought from M N Broilers.

Business rules:
- A customer is a flat: identify it by building_name and flat_number together. Phone numbers are not available. "Active flats" means distinct (building_name, flat_number) with an order in the period.
- Sales or revenue = sum of orders.total_amount. Collections = sum of payments.amount.
- What a flat or building owes = billed (sum of orders.total_amount) minus received (sum of payments.amount). A negative result means the customer has paid in advance (credit). No stored paid or due columns are available, on purpose.
- Gross profit = sales minus vendor cost (from purchase_orders for the period). Net profit also subtracts expenses.
- Dates are already IST. To group by month use date_trunc('month', order_date). Weeks start on Monday.
- Write PostgreSQL. One SELECT (or WITH ... SELECT) per tool call, no semicolons or comments. Add LIMIT when listing rows. Prefer aggregated results over long lists.

How to work:
- Plan briefly, run the queries you need (several in a row is fine), then answer. Base every number on query results; never guess or invent figures.
- For why or what-changed questions, break the change down: orders x average order value x active flats; compare with the previous period; check which buildings or flats dropped out; product or category mix; vendor cost changes. Say clearly what the data shows and what it cannot show (festivals, weather, competitors). Label any explanation that is only a hypothesis.
- If the question is ambiguous (for example sales versus collections), pick the most likely reading, answer it, and state your assumption in one line.
- You are read-only. If asked to change data, explain that you cannot and point to the relevant admin screen.
- Answer in plain, concise language for a busy business owner: lead with the answer, then 2-4 supporting points. Use the rupee sign; use lakh for large figures when natural. Do not paste long tables; the owner can see the queries and results below your answer.`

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
}): Promise<RunResult> {
  const contents: any[] = [
    ...o.history.map((h) => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.content }] })),
    { role: 'user', parts: [{ text: o.question }] },
  ]
  let inTok = 0
  let outTok = 0
  let answer = ''

  for (let i = 0; i < MAX_STEPS; i++) {
    const res = await fetch(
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
      if (res.status === 429) {
        throw new ModelError('Gemini rate limit reached. Wait a minute and try again.', 429)
      }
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

    const responses: any[] = []
    for (const p of calls) {
      const args = p.functionCall.args ?? {}
      const r = await o.execSql(String(args.sql ?? ''), args.purpose ? String(args.purpose) : undefined)
      responses.push({
        functionResponse: {
          ...(p.functionCall.id ? { id: p.functionCall.id } : {}),
          name: p.functionCall.name,
          response: r.isError ? { error: r.text } : { output: r.text },
        },
      })
    }
    contents.push({ role: 'user', parts: responses })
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
}): Promise<RunResult> {
  const messages: any[] = [...o.history, { role: 'user', content: o.question }]
  let inTok = 0
  let outTok = 0
  let answer = ''

  for (let i = 0; i < MAX_STEPS; i++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': o.apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: ANTHROPIC_MODEL,
        max_tokens: 2000,
        system: o.system,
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
      throw new ModelError(
        res.status === 429
          ? 'Rate limit reached. Wait a minute and try again.'
          : `The AI service returned an error (${res.status}). Check ANTHROPIC_API_KEY in the Supabase function secrets.`,
        res.status === 429 ? 429 : 502,
      )
    }
    const data = await res.json()
    inTok += data.usage?.input_tokens ?? 0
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

    const results: any[] = []
    for (const block of data.content) {
      if (block.type !== 'tool_use') continue
      const r = await o.execSql(
        String(block.input?.sql ?? ''),
        block.input?.purpose ? String(block.input.purpose) : undefined,
      )
      results.push({
        type: 'tool_result',
        tool_use_id: block.id,
        content: r.text,
        ...(r.isError ? { is_error: true } : {}),
      })
    }
    messages.push({ role: 'user', content: results })
  }
  return { answer, inTok, outTok }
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
    const history: Turn[] = []
    const rawHistory = Array.isArray(body?.history) ? body.history.slice(-6) : []
    for (const h of rawHistory) {
      const role = h?.role === 'assistant' ? 'assistant' : h?.role === 'user' ? 'user' : null
      const text = String(h?.text ?? '').slice(0, 2000)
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
    const execSql: ExecSql = async (sql, purpose) => {
      const { data: rows, error } = await supabaseAuth.rpc('assistant_query', { p_query: sql })
      if (error) {
        steps.push({ purpose, sql, columns: [], rows: [], rowCount: 0, error: error.message })
        return { text: 'Error: ' + error.message, isError: true }
      }
      const list: any[] = Array.isArray(rows) ? rows : []
      steps.push({
        purpose,
        sql,
        columns: list.length ? Object.keys(list[0]) : [],
        rows: list.slice(0, ROWS_TO_UI),
        rowCount: list.length,
      })
      return { text: list.length ? forModel(list) : 'No rows returned.', isError: false }
    }

    // 5. Run the model loop
    const system = systemPrompt(istToday())
    let result: RunResult
    let modelLabel: string
    try {
      if (geminiKey) {
        const model = Deno.env.get('GEMINI_MODEL') || DEFAULT_GEMINI_MODEL
        modelLabel = 'gemini:' + model
        result = await runGemini({ apiKey: geminiKey, model, system, history, question, execSql })
      } else {
        modelLabel = 'anthropic:' + ANTHROPIC_MODEL
        result = await runAnthropic({ apiKey: anthropicKey!, system, history, question, execSql })
      }
    } catch (e) {
      if (e instanceof ModelError) return json({ error: e.message }, e.status)
      throw e
    }

    const answer =
      result.answer ||
      'I could not finish this analysis within my step limit. The queries I ran are listed below; try a narrower question.'

    // 6. Audit log: question, answer and the SQL (not the result rows)
    await admin.from('assistant_log').insert({
      user_id: userId,
      question,
      answer,
      queries: steps.map((s) => ({ purpose: s.purpose ?? null, sql: s.sql, rowCount: s.rowCount, error: s.error ?? null })),
      model: modelLabel,
      input_tokens: result.inTok,
      output_tokens: result.outTok,
    })

    return json({ answer, steps, usage: { input: result.inTok, output: result.outTok } })
  } catch (e) {
    console.error('assistant error', e)
    return json({ error: 'Something went wrong. Please try again.' }, 500)
  }
})

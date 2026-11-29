# FreshCuts Daily: Assistant install (browser only, no terminal)

Do the steps in this order.

## 1. Database (Supabase SQL editor)
Open `supabase/assistant_setup.sql`, copy everything, paste it into the Supabase SQL editor
(project jeefsxulmckwhvojnzxq) and run it. The last result lists three roles; the `authenticated`
row should show a statement_timeout.

## 2. Upload the new files to GitHub
In the repo, choose Add file > Upload files, and drag in the two folders from this zip:
`src` and `supabase`. GitHub keeps the folder paths. They only add new files:
- `src/pages/admin/AssistantAdmin.tsx`
- `supabase/functions/assistant/index.ts`
- `supabase/assistant_setup.sql`

Commit to `main`. (Nothing existing is overwritten.)

## 3. Add the page to the app (GitHub web editor)
Open `src/App.tsx`, click the pencil icon, and make two additions:
1. Under the line `import ChickenRateAdmin from "./pages/admin/ChickenRateAdmin";` add:
   `import AssistantAdmin from "./pages/admin/AssistantAdmin";`
2. Under the line containing `path="/admin/chicken-rate"` add:
   `<Route path="/admin/assistant" element={<RequireAdmin><AssistantAdmin /></RequireAdmin>} />`

Commit. Optional: a sidebar entry. In `src/components/admin/AdminSidebar.tsx`:
1. Under the line containing `url: '/admin/chicken-rate'` add:
   `  { title: "Assistant", url: '/admin/assistant', icon: MessageSquare },`
2. Under the existing `from 'lucide-react';` import line add:
   `import { MessageSquare } from 'lucide-react';`

Without the sidebar entry the page still works at /admin/assistant.

## 4. Deploy the function (Supabase dashboard)
Edge Functions > Deploy a new function > Via editor. Name it `assistant`, paste the contents of
`supabase/functions/assistant/index.ts`, leave "Verify JWT" ON, deploy.

## 5. Add the API key (Supabase dashboard)
Edge Functions > Secrets > add:
- `GEMINI_API_KEY` = your key from Google AI Studio
- optional `GEMINI_MODEL` = a model name from the AI Studio model list (default: gemini-3.6-flash)

Never put the key in GitHub or in the code.

## 6. Test
Wait for Vercel to show the deployment as Ready, hard refresh, open Admin > Assistant and ask:
- "Sales in October" (expect 3,84,430)
- "Active flats in August" (expect 154)
- "Orders in September" (expect 270)

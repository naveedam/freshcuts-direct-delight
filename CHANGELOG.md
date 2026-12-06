# Changelog

All notable changes to FreshCuts Daily are documented here.

## 2026-12-06 — Invoice numbers can't repeat

- Converting an order to a sale now gets its invoice number from one locked database step (assign_invoice_number), so two conversions at the same moment can't share a number, and converting the same order twice keeps its first number. Its sales record is saved in the same step. A pending order moves to processing; a delivered one stays delivered.
- The database now refuses a duplicate invoice number on orders.
- One-off clean-up (run `supabase/migrations/20261206100000_invoice_numbers_unique.sql`): in each set of orders sharing a number, the one converted first keeps it and the others get the next free numbers (logged in invoice_number_changes); missing sales records are added; the report lists changes, gaps and converted orders without a number.

## 2026-12-06 — Edit Order fills in live-rate buying prices

- Adding an item in Edit Order, or switching a line's vendor, now fills in the buying price the same way New Order does: from today's live chicken rate for M N Broilers chicken (or the day's rate sheet), otherwise from Vendor Products. Before, live-rate chicken got a vendor cost of 0. If today's live rate isn't set, a message says so. The cost stays editable.

## 2026-12-05 — Sharp vendor statement PDFs

- The statement PDF is now a real PDF instead of a picture of the page: text is crisp, can be selected and searched, and the file is much smaller. Rows never split across pages, the column headings repeat on every page, the totals and ledger stay together, and every page shows "Page x of y". Fira Sans (Latin and the rupee sign only, about 16 KB each, in public/fonts) is embedded so ₹ prints correctly.
- Columns: Date, Apartment, Flat, Item, Quantity (kg or pcs), Vendor rate, Amount, Invoice, Purchase order, Status (unpaid statuses in oxblood); a Vendor column when several vendors are on one statement.

## 2026-12-05 — Dashboard: Procurement required shows only what still needs buying

- Each item is listed under the vendor chosen on its order line (the product's preferred vendor only when a line has none), and lines already on a vendor purchase order are left out. Before, it used the preferred vendor and counted everything on open orders, even items already bought.

## 2026-12-05 — Home page touch-ups

- Menu: when the links don't all fit, they now start from the left and scroll, so "Home" is no longer cut off; they stay centred when they fit.
- Home: the line next to Start your order is back to "The finest cuts and freshest catches, delivered to you"; the "Fish in today" note beside Today's catch is removed.

## 2026-12-05 — Admin takes the storefront's look

- The admin now uses the same look as the storefront: the logo's oxblood on a cool steel-grey page, white panels, Archivo throughout (condensed for headings), and tighter corners without shadows. The sidebar is the rate board's slate with chalk text and the logo in white; the open page is marked with a marigold edge. Figures in every table line up (tabular numbers).
- Older colour names (burgundy, cream, gold) now point to the new colours, so every screen follows without changes. Invoices keep their own layout.

## 2026-12-05 — Storefront: a look of its own

- New storefront look built around how the shop works. The home page opens with **Today's rates**: a slate rate board, like the one outside a meat shop, listing each fresh section's per-kg rates for the day (exact, never rounded), each linking to its item. Next to it: what the shop is and how weighing works.
- One brand colour, the logo's oxblood, on a cool steel-grey page; slate and chalk for the rate board and footer; Archivo (condensed for headings and prices, like shop signage) replaces Playfair and Source Sans on the storefront. The admin keeps its look.
- Product tiles: plain white with the price set large, "Sold in 500 g steps", and a full-width Add to basket button that shows when an item is already in the basket; sizes as compact buttons; out-of-stock items greyed with a label. No hover lift, zoom or reveal.
- Category pages, Today's catch, Google reviews (as quotes) and Where we deliver (a searchable list of apartments) restyled to match; sentence case throughout; the moving Today's catch strip stops for visitors who prefer reduced motion.

## 2026-12-05 — Vendor lists follow the category links

- On New Order, Edit Order and the invoice, a product whose category has linked vendors (Vendors > Edit > Supplies) now offers only those vendors, e.g. Poultry: Bismillah and M N Broilers. Older per-product links (Vendors > Products) no longer add other vendors; they're used only for products whose category has no linked vendors. A line's current vendor still stays in its list.

## 2026-12-05 — See at a glance who can be paid by QR

- Vendors list and Payees tab: a green **QR** tag beside the name when a payment QR is saved (a lighter **UPI** tag when only a UPI ID is). The QR button reads **Pay** (green) when there is one and **Add QR** (outlined) when not. Each list shows "QR or UPI saved for 6 of 9", with **Show the missing** to list only those still to be added. Tags update as soon as a QR is uploaded.

## 2026-12-05 — Delivery sub categories follow the Payees list

- On the expense form, Delivery's Sub Category list was fixed (Aslam, Rapido, Porter, Uber Courier, Uncle Delivery). It now lists the active delivery partners, then the delivery services, from Expenses > Payees, plus Other, so anyone added there appears straight away. Picking one also fills in the Payee.

## 2026-12-05 — Expenses: Payees with payment QR codes

- New **Payees** tab under Expenses: suppliers and services you pay through Expenses (labels, boxes, printing, ...) and delivery partners, kept apart from the stock vendors. Add or edit them there, with phone and notes; each has a QR button to keep their payment QR image and UPI ID (and, on a phone, pay straight from the UPI app). Each shows what has been paid to them this month and in total, and when last paid.
- On the expense form, Payee suggests these names as you type and fills in their usual category; a QR button appears next to a known payee, with the amount entered. The Expense Log can be filtered by payee, with the total shown.
- Run `supabase/migrations/20261205110000_expense_payees.sql` once: it adds the list and starts it from the payees already on your expenses (delivery partners stay on their own list).

## 2026-12-05 — Build fix

- New Order and Edit Order declared `categories` twice after the vendor-categories change, which stopped the build. They now use the categories they already load.

## 2026-12-05 — Vendors linked to the categories they supply

- Vendors > Edit > Basic Info has a new **Supplies** row: tap the categories a vendor supplies. On New Order, Edit Order and the invoice's vendor picker, a product then offers only the vendors linked to its category, plus any linked to that exact product under Vendors > Products. If none are linked, every vendor is offered as before; a line's current vendor always stays in the list. The Vendors list shows each vendor's categories.
- Run `supabase/migrations/20261205100000_vendor_categories.sql` once: it adds the field and sets the starting links (Mutton: Aqsa, Crown; Chicken: Bismillah, M N Broilers; Seafood: Mangaluru, Feroz).

## 2026-12-05 — Rates are never rounded

- Rates show their exact value (₹9.50, not ₹10) on the invoice, purchase orders and Vendor Products. On the invoice, line values, tax and Sub Total also show their paise, so Sub Total + Round off = Total adds up; only the final Total is in whole rupees. Nothing stored changes; this is display only.

## 2026-12-01 — Customer payments always sit on the invoices they pay

- The database now keeps every customer's money on the right invoices, whichever screen records a payment or changes an order: money beyond an invoice's total (or paid on a cancelled order) moves to the customer's oldest unpaid invoices, splitting a payment when needed (the parts keep its date, method and reference); anything left over is credit, used automatically by the next order. A round-off settlement is never moved; it shrinks when no longer needed.
- Every invoice's paid, balance and status now match its own payments, so invoices, the Orders list, the ledger and the Assistant agree without pooling tricks. Converting an order to a sale no longer edits balances to "apply" credit; the payment window and Record Payment no longer write order figures themselves.
- Order totals are always whole rupees.
- One-off clean-up (run `supabase/migrations/20261201120000_customer_payment_allocation.sql` once): paise left over from rounding removed, every customer's payments re-spread, every invoice recomputed. Every change is logged in `customer_payment_moves`.

## 2026-12-01 — Edit Order: changing a vendor moves the purchase order line

- Changing a line's vendor in Edit Order used to leave the line on the old vendor's purchase order (seer fish on INV-2026-02887 stayed on Feroz's PO-2026-02200 after it was moved to Mangaluru). Saving now updates the purchase orders of any order that is already on one: the line moves to the new vendor's PO, and quantity changes and added lines follow too. Picking a new vendor also brings that vendor's rate from Vendor Products, and the change is recorded in the order's edit log.

## 2026-12-01 — Orders: the payment window uses the customer's credit

- Clicking an invoice's Pending badge used to pre-fill that invoice's own balance, ignoring credit the customer already had from an overpaid invoice. Paying each invoice that way recorded the credit amount twice and left a false credit (Zenith B2901: ₹621). The window now pre-fills what is really left to collect (the same figure as Inv Due), says how much is covered by credit, and the Settle option uses the same figure.

## 2026-11-30 — Assistant: safer, matches the app, faster, easier to use

- **Safety:** every Assistant query now runs in a read-only transaction and can only reach the analytics views, so a generated query can no longer call an app function that changes data.
- **Same numbers as the app:** sales count invoiced orders only; collections leave out round-off settlements and credit adjustments; margins use the customer's actual weight and the vendor weight × vendor rate; removed order lines are left out; purchase orders carry paid, payment status and outstanding; reconciliation catch-up is flagged; expenses leave out capital and spread overheads over their dates, as the Exec Dashboard does.
- **Faster:** new daily and monthly summary views and vendor and flat balance views answer most questions in one query; several queries in one step now run at the same time; Claude caches its instructions between steps.
- **Easier to use:** answers are formatted (bold, bullets, small tables); progress shows live, with a Stop button; each result can be shown as a chart or downloaded to Excel; follow-up questions know which queries the last answer used; the chat is kept when you leave the page (New chat clears it); one-tap shortcuts for the weekly questions.
- When the AI service is briefly overloaded (503) or rate-limited, the Assistant waits and tries again up to 3 more times, showing "The AI service is busy, trying again", before giving up with a clear message. For a per-minute limit it waits as long as Gemini asks; a used-up daily quota stops at once and says when it resets.
- Run `supabase/migrations/20261130100000_assistant_v2.sql` once, and redeploy the `assistant` edge function.

## 2026-11-30 — Orders: paise don't make an order "Partial"

- An invoice with less than ₹1 left to pay (paise from rounding) now counts as Paid on the Orders screen; "Inv Due" and "Party Due" only appear from ₹1 up.

## 2026-11-19 — Cancelled orders never count as owed

- Party dues, the Orders totals (Total Outstanding, Overdue), the Dashboard and the party ledger now treat a cancelled order exactly like a cancelled invoice: it isn't billed, and any money paid on it counts as the customer's credit against their other invoices. Before, a cancelled order whose invoice wasn't cancelled could still take up a customer's advance in the calculation.

## 2026-11-30 — PO rate corrections reach the order line

- Changing a cost per unit on a purchase order now also updates the linked order line's vendor rate, so the vendor statement, margins and profitability use the corrected rate and the line no longer shows as differing.

## 2026-11-30 — Open tabs pick up new versions

- The app checks for a new release every 5 minutes and when a tab comes back into view. Admin tabs in the background reload by themselves; a tab in use (or the storefront) shows "A new version of the app is available — Reload". Fixes no longer wait for a manual refresh on a tab that's been left open.

## 2026-11-29 — Invoice totals: whole rupees, clearer payment lines

- Order totals are saved in whole rupees when an order is created, edited, weighed or its invoice edited; line amounts keep their paise and the invoice shows the difference as "Round off". Totals and payments now match exactly, so paise credits no longer build up.
- Invoice: the Total is larger and bolder. Received/Balance lines are gone: unpaid shows just the Total; fully paid shows a PAID mark on the Total; part paid shows "Paid ₹… · Balance due ₹…". Amounts under ₹10 (left-over paise) aren't shown as payments, and "Advance remaining" appears only for ₹10 or more.

## 2026-11-27 — Edit Invoice: change a line's vendor

- In Edit Invoice, each line shows its vendor and, in edit mode, a vendor picker. On Save, the line takes the new vendor (and that vendor's rate for the product from Vendor Products, if set), comes off the old vendor's purchase order and goes onto the new vendor's PO for that day; both POs are recalculated. The customer's invoice amounts don't change.

## 2026-11-27 — Removed order items really go away

- Edit Order zeroed removed items instead of deleting them, so they kept appearing in Adjust Weights, invoices and statements, and could stay on the vendor's PO. Removed items are now deleted and taken off the vendor's PO (whose total is recalculated); if a line can't be deleted it's zeroed as before.
- Zeroed lines are hidden everywhere order items are shown (order details, Adjust Weights, Edit Invoice, invoice view/share, vendor statements) and aren't put on purchase orders.

## 2026-11-25 — Edit Invoice: remove an item (not delivered)

- In Edit Invoice, each line has a remove button. Removed lines are listed with Undo until you save; on Save (after a confirmation) the line comes off the order and invoice, off the vendor's purchase order (whose total and payment status are recalculated), and the invoice total and balance are recalculated. The removal is recorded in the order's edit log. At least one item must remain.

## 2026-11-23 — Statements: filter by item, quantity totals

- Statements & Payments has an item filter above the lines (search, pick one or more items). The table, line count, quantity total and amount total follow the filter; the cards and reconciliation still cover the whole statement.
- The lines table now totals quantity as well as amount (kg and pieces shown separately); piece items show whole numbers.

## 2026-11-23 — Quantities keep 3 decimals everywhere

- Receive Order and New Purchase Order accept weights to 3 decimals (1.497 kg) instead of 2; pieces stay whole numbers.
- Weights are no longer shown rounded to 2 decimals on Receive Order, the vendor daily summary and the dashboard: up to 3 decimals, no trailing zeros (1.497, 1.5, 2); pieces show as whole numbers (12).

## 2026-11-22 — PO lines follow a vendor change

- When an order line's vendor is changed after its purchase order line was made, "Fix purchase orders" (and weight corrections) now move the line to the new vendor's daily PO and recalculate the old vendor's PO. Before, the line stayed on the old vendor's PO and showed "No PO yet" on the new vendor's statement.

## 2026-11-22 — Invoice: advance remaining, piece quantities

- When the customer has money in advance across their orders, the invoice shows "Advance remaining: ₹…" under Balance (Balance itself stays what's owed on this invoice).
- Items sold by the piece (eggs, etc.) show a whole quantity (12), not 12.000; weights keep 3 decimals.

## 2026-11-22 — Invoice uses the same weights as the order total

- The invoice took each line's quantity from billed_weight, which is only set when a purchase order is received and wasn't updated by later weight corrections, so it could disagree with the order total (e.g. invoice ₹1,703 vs order ₹1,708). It now uses the customer's actual weight, as the order total does; Adjust Weights also keeps billed_weight in step.

## 2026-11-22 — Invoice balance matches the printed total

- The invoice worked out Balance from the unrounded amounts (e.g. 1.51 kg × ₹850 = ₹1,283.50), so it could print Total ₹1,284 but Balance ₹1,283. Balance is now Total − Received using the rupee amounts printed on the invoice (image, PDF and share).

## 2026-11-21 — Statements keep vendor weights to 3 decimals

- Statements & Payments rounded each vendor weight to 2 decimals (1.535 kg showed and was priced as 1.54 kg), which made the line ₹5 higher than its purchase order and raised a false "PO line differs" warning. Weights now keep 3 decimals on screen, in the totals, the reconciliation, Excel and PDF.

## 2026-11-20 — Vendor payment QR codes

- Each vendor can have a payment QR code (photo or screenshot) and an optional UPI ID. "Pay QR" shows it large to scan from your phone: on the Vendors list (QR icon), Statements & Payments (with the amount owed) and the purchase order screen (with that PO's balance).
- On a phone, with a UPI ID saved, "Pay in UPI app" opens the UPI app with the vendor and amount filled in.
- Upload, replace or remove the QR from the same dialog. Images are stored privately (admins only). Migration `20261120100000_vendor_payment_qr.sql`.

## 2026-11-20 — Vendor statement weeks run Monday to Sunday

- Statements & Payments: "This week" and "Last week" now cover Monday–Sunday (default: last week, e.g. 9–15 Nov).

## 2026-11-19 — Orders: search includes paid orders

- Typing in the search box (customer, flat, phone, invoice) also finds paid orders, so you can repeat an old order without clicking "Show paid". With the search box empty, paid orders stay archived.

## 2026-11-19 — Orders screen opens instantly on return visits

- The Orders screen keeps the last copy of the order list and payments on the device and shows it straight away; the fresh copy loads in the background ("Updating…") and replaces it. The copy is removed when you sign out.

## 2026-11-19 — Orders: paid orders archived

- The Orders list shows only unpaid (Pending) and part-paid orders by default. Fully paid orders are archived: "Show paid (archived) · N" brings them back, "Hide paid orders" hides them again. Picking a status in the payment filter (e.g. Paid) shows exactly that status.
- Totals at the top (collection, outstanding, overdue) are unchanged and still cover every order.

## 2026-11-19 — Checks on weights and prices when editing

- Adjust Weights & Prices flags numbers that look wrong, under the line as you type: vendor weight far from the actual weight (e.g. 13 kg vs 1.3 kg, "looks like a decimal point slip"), actual weight far from what was ordered, a big change from the saved weight or price on a correction, and vendor cost above the sale on a line.
- Saving with any of these asks for confirmation ("Go back and fix" / "Save anyway"); finalized-order corrections use the same dialog.
- Editing a cost per unit on a purchase order asks for confirmation when it changes by 50% or more.

## 2026-11-19 — Purchase order lines show their own invoice, apartment and flat

- A daily purchase order holds items from several customer orders. Each line now shows its own invoice, apartment and flat, lines are grouped by customer order, and the header lists every order on the PO (the single-order panel is kept when there's only one).

## 2026-11-19 — Purchase orders follow the vendor's weight

- Purchase order lines always use the vendor's weight (Vendor Wt in Adjust Weights). A database trigger (`20261119100000_po_follows_vendor_weight.sql`) updates the PO line, its amount and the PO total whenever that weight changes, from any screen.
- Weights show to 3 decimals where needed (0.525 kg, not 0.53 kg) on the purchase order dialog and vendor statements (screen and PDF).
- The PO sync matches each order line exactly, so two lines of the same product on one order no longer clash.

## 2026-11-17 — Faster Orders screen (especially on mobile)

- Orders list draws 50 rows at a time ("Show 100 more" / "Show all") instead of every order at once; filters and totals still cover all orders.
- Typing or deleting in the search box no longer freezes: the list catches up a moment after the keystroke.
- Orders and customer payments load several pages at once.
- Opening dialogs (payment, settle, edit) is quicker because far fewer rows re-draw behind them.

## 2026-11-17 — Sales, Purchase & Expense on the Exec Dashboard

- New section on Exec Dashboard: Sales, Purchase, Expense, Gross margin and Net profit for a chosen period (this/last month, last 30 days, this/last quarter, this/last financial year, last 12 months, custom dates).
- Chart and table by day (ranges up to 45 days) or by month, plus expenses by category.
- Same basis as the rest of the app: sales = invoiced orders by order date; purchase = purchase orders by PO date; expense = as counted in profit on the Expenses page.
- Vendor reconciliation adjustments in the period are shown, with a switch to leave them out.

## 2026-11-17 — Fix purchase orders leaves paid POs alone

- "Fix purchase orders" no longer changes POs that already have payments (those periods are settled); a checkbox lets you include them if you really want to.
- Reconciliation counts PO/order differences only on POs not yet paid; differences on paid POs are noted as "left as billed".

## 2026-11-17 — Faster Statements & Payments for long date ranges

- Order lines, purchase orders and payments load at the same time, pages are requested several at once, and PO lines are fetched per purchase order (a handful of requests instead of dozens).
- Long statements draw 300 lines first, with "Show 1,000 more" / "Show all"; totals, reconciliation, Excel and PDF still cover every line.
- A statement isn't reloaded when you return to the tab within a minute.
- Migration `20261117110000_vendor_statement_indexes.sql` adds indexes for these queries.

## 2026-11-17 — Whole rupees on vendor screens

- Vendor payments dialog and the Purchase Orders / Vendor Ledger Excel exports show amounts in whole rupees (weights keep their decimals).

## 2026-11-17 — Purchase order statuses follow payments

- A PO's payment status is recalculated whenever its total changes (weights finalised, rates edited, Fix purchase orders), not only when a payment is recorded.
- A fully paid PO that was Received or Payable now moves to Paid (archived), and back to Payable if its total later rises above what was paid. Migration `20261117100000_po_status_sync.sql` also brings existing POs up to date.
- Purchase Orders "Active POs" counts POs still in progress (not paid off or cancelled).

## 2026-11-17 — One outstanding figure on every vendor screen

- Outstanding everywhere (Vendors, Purchase Orders, Vendor Ledger, Statements, vendor dialogs) = for each purchase order, its total less what has been applied to it. Money paid but not yet on a PO is shown separately as "paid in advance".
- Statements & Payments: "Ledger balance" replaced by "Owed overall" (matches the other tabs) with the amount owed on POs up to the To date; Paid/Outstanding cards are labelled "this period". Excel and PDF follow.
- Purchase Orders "Unpaid" no longer skips POs marked paid whose paid amount is short.

## 2026-11-16 — Vendor totals audit

- Vendors, Vendor Ledger, Purchase Orders, Statements and Profitability now read every row (not just the first 1,000), so totals no longer drop rows as payment history grows.
- Outstanding means the same thing everywhere: what is still owed on each purchase order (never reduced by another vendor's advance).
- Vendor Ledger "Open POs" counts POs not yet fully paid.
- A payment that covered several POs shows once (with its full amount) in the vendor ledger and payments list.
- Vendor Profitability costs use the vendor's supplied weight, matching purchase orders and statements.

## 2026-11-16

### Changed
- **Statements & Payments:** the Linked Invoice and Linked PO numbers are links. An invoice opens in a view-only window (with a PDF button); a purchase order opens in the usual PO details window. Closing either returns to the statement, with the same vendor, dates and scroll position.

### Purchase Orders (16 Nov, later)
- **Unpaid** card now shows what's still owed: unpaid and part-paid POs, less what's been paid on them (it used to add up only POs with no payment at all).
- **Paid** card counts fully paid POs (it counted a status that is never set, so always showed 0).
- Recording a vendor payment no longer updates PO paid amounts in the browser: the database applies it (to the chosen PO, or to the oldest unpaid POs) so a payment is never counted twice.

## 2026-11-15

### Added
- **Vendor Management → Statements & Payments** tab:
  - Pick a vendor (or all) and a period (this/last week Sun–Sat, this/last month, or any dates).
  - Every order line the vendor supplied: date, apartment, flat, item, vendor quantity and vendor rate taken from the order (the same figures the invoice and PO use), amount, linked invoice, linked PO and payment status.
  - Totals for the period (statement total, paid, outstanding) and the vendor ledger (opening, POs, payments, closing).
  - Reconciliation checks: lines not on a PO, PO lines that differ from the order, missing vendor rates, PO lines with no order line, and the ledger sum. A **Fix purchase orders** button adds missing PO lines and aligns PO lines to the orders (orders and invoices aren't changed).
  - **Record payment** for the period: shared out over the period's POs, oldest first, so Purchase Orders, Vendor Ledger and the vendor's Payments dialog all show it; anything extra is kept as an advance. Each payment can be undone.
  - Download the statement as **Excel** or **PDF**.
- Database: `vendor_payments` gains `batch_id`, `period_from`, `period_to`; functions `record_vendor_settlement`, `undo_vendor_settlement`, `refresh_po_payment` (migration 20261115100000).

### IST everywhere (15 Nov)
- New `src/lib/ist.ts`: today, day/week/month boundaries and date formatting in India Standard Time, whatever timezone the browser or phone is set to.
- Admin screens show dates in IST (Purchase Orders, Vendor Ledger, Vendor payments/details, Documents, Expenses, Financial Years, Delivery Runs, Orders, Party ledger, Shipments, GST reconciliation) and customer pages (order history, order details, account) show order dates in IST.
- Dashboard "today / this week / this month" and the Orders widgets use IST midnight; GST report months and financial-year defaults use IST months.
- Date filters (Vendor Ledger, Vendor Profitability, Purchase Orders, Documents, vendor daily summary) cover the full IST day.
- New daily purchase orders are dated by the order's IST day (an order at 12:30 AM IST no longer lands on the previous day's PO); existing POs are found as before.
- Server-generated invoice, PO and shipping-label dates use IST.
- Database timezone set to Asia/Kolkata (migration 20261115120000); stored timestamps are unchanged.

## 2026-11-14 (evening)

### Changed
- **One product card everywhere:** the home page now uses the same card as the category pages, featured items and "You might also like", in a matching 2 (phone) / 4 (desktop) grid. Today's Catch is unchanged.
- **Sizes on every screen:** items sold in sizes ("Black Pomfret - Small / Big") show as one card with size buttons on the home page, category pages, featured items and related items. The product page shows the item's other sizes as buttons. Each size is still its own product, so a customer can add several sizes to the same order (e.g. 1 kg Big and 500 g Small); sizes already in the basket show a tick.
- **Free delivery messages removed** from the product page, the cart ("Add ₹… more for free shipping") and the old hero banner. The ₹99 delivery charge below ₹2000 at checkout is unchanged.

## 2026-11-14

### Added
- **Sizes on one card:** products named "<fish> - Small / Medium / Big" (also Baby, Mini, Regular, Large, Jumbo, XL) show on the home page as one card with size buttons. Picking a size changes the price and what the cart button adds. They stay separate products for pricing, stock and invoices. A size that can't be ordered is greyed out.

### Changed
- **Seafood daily sheet** is always listed A–Z by fish name.
- **Products switched on and off from prices:**
  - Seafood: saving today's sheet switches on every fish with a buying and a selling price, and switches off (all five switches) every fish not on the sheet, so it isn't shown as "Out of stock". A fish taken off today's sheet is switched off at once. At 00:10 each night all fish go off until that day's sheet is saved.
  - Mutton and other products: saving a price that's in force today, with both a buying and a selling price, switches the product on. Switches you turn off by hand stay off.

### Storefront (later on 14 Nov)
- Footer no longer shows the street address or "Free delivery on orders over ₹2000".
- **Faster photos:** new product photos are shrunk in the browser to 1000 px WebP (typically 60–150 KB) and cached by browsers for a year. Admin → Products has an **Optimise photos** button that does the same once for every existing photo; the old files are left in storage. Storefront images load lazily below the first row, and the first row loads first.

## 2026-11-10

### Fixed
- **Orders → payment filter** now matches the badge on each row (it was reading a stored status that could be out of date). You can tick more than one, e.g. Unpaid + Partial.

### Added
- **Products:** "All on / off" above the Storefront, In stock, Orderable, Pre-order and Order form columns. It changes only the products currently shown by your filters.
- **Delivery Partner Advances:** delete a partner and their advance entries (asks first; Deactivate still keeps the history).
- **Prices switch products on:** once a product has both a buying and a selling price for today (seafood: both dated today), it's switched on for Storefront, In stock, Orderable and Order form. Pre-order is left as it is. A daily job at 00:10 IST does the same for anything priced in advance. You can still switch things off by hand.
- **Live Google rating:** a `google-rating` function refreshes the star rating and review count from Google every 6 hours once a Places API key and Place ID are set; until then the numbers from Admin → Content are shown.

### Changed
- **Price check** flags only changes of 30% or more, up or down (all categories set to 30%).
- **Expenses:** the "Spread over" dates are gone; packaging and overhead are shared out over the month of the expense date.
- **Storefront:** menu keeps the category names in a plain, compact font on one line each (scrolls sideways if they don't all fit) with a gold underline on hover; product cards are larger, 4 to a row on desktop (2 on phones) with the cart button; Today's Catch cards are larger with the fish photo on the left; the WhatsApp button is a small round button in the corner (label slides out on hover) with room left below the last row.

## 2026-11-09 (Logo)

### Changed
- The Fresh Cuts Daily logo (vector, sharp at any size) is used in the storefront header (larger, with a slight lift on hover), in white in the footer, on the sign-in page, and in the admin sidebar (the cleaver alone when the sidebar is collapsed).
- Browser tab and phone home-screen icons use the cleaver (`public/favicon.svg`, `public/apple-touch-icon.png`).
- **Invoices use the Fresh Cuts Daily colours:** logo brown for the business name, section labels, table headings and rules; a thin gold line under the header; warm cream panels; the website red for the Total band; the website's fonts (Playfair Display for the business name). An unpaid balance stays red.
- **Invoices** (PDF and WhatsApp image) show the logo at the top left, beside the business name and address. It's built into the invoice layout (`src/lib/brand-logo.ts`), so it's always included.

## 2026-11-09 (Party ledger payments)

### Fixed
- **A party payment shows as one line in the party ledger** with the full amount (e.g. ₹12,647 cash), not one line per invoice it settled. It's still applied to the open invoices oldest-first, as before; the line notes how many invoices it settled. Earlier split payments are grouped the same way (records saved together by the same person with the same method, reference and note). Migration `20261109100000_payment_batches.sql` adds `customer_payments.payment_batch_id`.
- **Notes entered with a payment show in the ledger**, under the method and reference.
- A payment that settled several invoices has a **Show the N invoices settled** link that lists each invoice number and the amount applied to it.

### Changed
- The payment method in both payment windows (single order and party) starts on **UPI**.

## 2026-11-09 (Home title bar, Today's Catch roll)

### Changed
- **Home page title bar** now matches the category bars: same height, and it stays in place under the site menu. The search bar stays in place just under it.
- **Today's Catch** never shows a gap: with only a few fish the cards are repeated to fill the width, and the speed stays the same however many there are.
- **Today's Catch** rolling no longer depends on the shared stylesheet, and it rolls on every computer, including ones with the "reduce motion" / "show animations" setting turned off (that setting had stopped it).

## 2026-11-08 (Outstanding figures, fixed screen tops, storefront)

### Fixed
- **Outstanding** in the party bar on Orders (e.g. B2901 Zenith Residences showed -₹687 instead of ₹7,241) and the **Total Outstanding** / **Overdue** cards on Orders and **Customer Outstanding** on the Dashboard now use the same figure as each row's Party Due: billed minus payments received, with advances set against later invoices. They used to add up each order's stored balance, which can be out of date or negative where an advance sits on one order. Shared in `src/lib/party-dues.ts`.

### Changed
- **Admin screens:** on larger screens the top of each list screen (title, totals, filters, and the tab bar on tabbed screens) stays in place while the list below scrolls: Orders, Products, Categories, Vendors, Purchase Orders, Vendor Ledger, Vendor Profitability, Delivery Partner Advances, Documents, Delivery Runs and Rate Management. Phones scroll as before.
- **Storefront home:** heading now "Fresh meat & fish, delivered to your doorstep" with the line "The finest cuts and freshest catches, delivered to you". The category buttons under Today's Catch are removed (the same categories are in the site menu); the home page shows every fresh category, and search still works.
- **Today's Catch** cards roll slowly from right to left and stop while the customer hovers over or touches them (they stay still for visitors who have reduced motion turned on).
- **Category pages:** the coloured bar with the category name is shorter and stays in place under the site menu while the products scroll.

## 2026-11-08 (Chicken tabs alike; suppliers)

### Changed
- **Chicken selling price is one price for all suppliers.** Rate Management → Chicken shows the same **Selling Price** table (by cut and date) under both M N Broilers and Bismillah. Existing selling prices entered against either supplier became the shared price on the same dates (M N Broilers' where both had one).
- **Bismillah Chicken tab laid out like M N Broilers:** a **Purchase Price** table by cut and date, entered by hand, above the shared Selling Price table.
- **Other poultry items** (liver, country chicken, kebabs, eggs) have their own price list under Chicken.
- **Suppliers:** Chicken Kebabs and Mutton Kebabs → Patli Galli; Country Chicken → Al Azeez and A S Chicken; every egg product → A J Eggs (their other supplier links removed).
- **Vendor Management → Manage Products:** tick any number of products, or a whole category, and link them to the vendor in one go.
- Migration `20261108170000_shared_chicken_selling_and_vendors.sql`.

## 2026-11-08 (Security check)

### Security
- Database functions that run with full rights (`refresh_product_price`, `refresh_all_product_prices`, `recompute_order_payment`) can no longer be called from outside; only the database's own triggers and scheduled job use them. Admin-only helpers can't be called by signed-out visitors. Migration `20261108150000_function_access.sql`.
- The access change didn't take effect on the live project, so `20261108160000_function_guards.sql` adds a second lock: each of those functions now checks its caller and answers "Not allowed" to anyone but an admin or the database itself (triggers, the nightly price job). It also repeats the access change.
- `supabase/rls_check.sql`: a check to run in the SQL Editor; it now also calls each function as a signed-out visitor and a customer to confirm they're refused.
- (Earlier version of the check:) a check to run in the SQL Editor. It acts as a signed-out visitor, a signed-in customer and an admin, tries to read and change each table, undoes every change, and lists the results (every row should say OK).

## 2026-11-08 (Invoice share closes on download)

### Fixed
- Closing the invoice windows after a download crashed the Orders screen ("Cannot read properties of null (reading 'invoice_number')"): the preview read the order after the page had already cleared it. The preview now keeps the order until it has closed.
- Downloading the same invoice a second time failed to save its copy (storage refused to replace the file). Migration `20261108140000_invoice_storage_update.sql` lets admins replace invoice files.
- Downloading an invoice as PDF or image from Share now closes the Share and Invoice Preview windows as soon as the file is downloaded, back to the Orders list. Saving a copy to the flat's documents carries on in the background; before, the windows waited for that and stayed open if it was slow or failed.

## 2026-11-08 (Delivery partner advance ledger)

### Added
- **Expenses → Delivery Partner Advances** is now a full ledger per delivery person, kept apart from Expenses (nothing here creates or counts an expense):
  - Entries: Opening advance balance, Additional advance, Amount for delivery (with the days it covers), Amount deducted, Amount paid; each with a date and remarks.
  - Two running balances: **advance held** (opening + additional − deducted) and **owed to partner** (delivery − deducted − paid). Closing balance = advance held − owed.
  - **Settle days** records delivery, deduction and payment together and reminds you to enter the full delivery amount in Expenses.
  - **Ledger** shows every entry with the balances after it for any date range, with **Share via WhatsApp**, **Copy summary** and a downloadable **Statement** (Excel).
  - Entries aren't edited; a wrong one is removed (and kept in the audit log) and entered again.
- The Expenses form reminds you, for Delivery, to enter the full amount for the days.
- Migration `20261108130000_partner_ledger.sql`: the opening balance entry, balances and deduction check updated, and an audit trail for the ledger and partners.

## 2026-11-08 (Seafood in the order form)

### Changed
- **New Order** has a **Delivery date** (today by default). Seafood appears in the product dropdown only if the seafood sheet has a selling price for that date, and a fish line takes that day's selling price. Saving, repeating or removing sheet prices updates the list straight away. Orders for a later date are marked as pre-orders.
- A line that already holds an unpriced fish (e.g. a repeated order) keeps it and shows "No seafood price for <date>".
- **Products** screen: for seafood the Order form column shows **Auto · On/Off** for today, worked out from the sheet, instead of a switch. The "Not in order form" filter uses the same rule. Storefront visibility and stock are unchanged and stay separate.

## 2026-11-08 (Catalogue: chicken, mutton, seafood)

### Changed
- **One chicken list of 14 cuts**, used by both M N Broilers (buying price from the live rate) and Bismillah (prices entered by hand). Duplicate products created from the cut names were merged into the products that hold the order history, which took the cut names. Chicken Breast, Chicken Boneless and Chicken Breast Fillet are now one product, **Chicken Breast Fillet**; the breast cut is renamed to match. Chicken Wings became **Chicken Wings With Skin**. Every cut is now linked to its product, so all 14 get M N Broilers buying prices.
- **Mutton: 17 items** with the agreed names and selling rates from 8 Nov 2026 (Goat Boneless, Goat Spleen, Goat Liver and Goat Head are new). Brain / Bheja is sold per piece at ₹180.
- **Seafood: 55 items** with the agreed names; 12 are new and wait for the daily sheet to price them.
- Switched off (hidden, not deleted): the merged duplicates, a duplicate Tender Lamb Shanks, "Goat - Heart, Liver , Kidney", Salmon, Fresh Sea Bass, Live Maine Lobster and Mussels.
- **Products screen:** the Price column and price fields are removed; prices are set only in Rate Management. A new product shows "No price yet" and stays off the storefront until it is priced.
- Past orders and invoices keep the names and prices they were made with.
- Migration `20261108120000_catalogue.sql` (ends with a list of the catalogue as it now stands).

## 2026-11-08 (M N Broilers selling prices in rupees)

### Changed
- M N Broilers selling prices are now entered as rupee amounts in a **Selling Price** table under the live rate (Rate Management → Chicken → M N Broilers), laid out like the buying-price table: one column per cut, one row per date. A price applies from its date until the next change. "In force today" shows the current price of every cut; "Set new prices" adds a dated row, and Edit corrects one.
- The **Sell ×** row is removed from the multiplier table; multipliers now set the buying price only. Saving a rate or multiplier set no longer changes any selling price.

## 2026-11-08 (Chicken selling price fix)

### Fixed
- **Chicken - Skin out showed a selling price of ₹52,910.** A selling multiplier of 370 (a price typed into "Sell ×") was multiplied by the live rate (143 × 370). Migration `20261108110000_fix_chicken_sell_multiplier.sql` clears multipliers above 10, removes the selling prices worked out from them, and puts the product's price back to the latest correct one. Past orders and invoices are unchanged.

### Added
- Chicken multipliers above 10 are refused, on screen and in the database, with a message that it looks like a price.
- The price check now flags a selling price more than 5 times its cost, and compares a supplier's first selling price with the product's current price (it used to skip that case).

## 2026-11-08 (Screens combined)

### Changed
- **Vendor Management** replaces four menu items: tabs for Vendors, Purchase Orders, Vendor Ledger and Vendor Profitability. Each tab is the existing screen unchanged; old links open the matching tab.
- **Product Management** replaces Products and Categories: one screen with two tabs.
- **Expenses** has a second tab, **Delivery Partner Advances**, in place of the separate Delivery Partners screen.
- Delivery partner advances are now kept apart from Expenses: settling a partner records ledger entries only and no longer adds an expense. Delivery payments are entered in Expenses as before. Delivery companies (Rapido, Porter, Uber Courier, Uncle Delivery) are removed from the partner list where they have no entries.
- Migration `20261108100000_advances_independent.sql`.

### Removed
- The **Link cuts to catalog products** section in Chicken rates. Existing links stay in place and keep pricing; unlinked cuts will be matched to products automatically when the chicken catalogue is standardised.

## 2026-11-08 (Collections fix)

### Fixed
- **Collections Today missed payments received after midnight.** Payment times are stored in UTC, and the Dashboard and Orders cards compared the UTC date with today's IST date, so a payment at 12:01 AM IST counted towards the previous day. Both cards now take each payment's IST date. The Orders card also leaves out settlement adjustments, matching the Dashboard. No stored data changes.

## 2026-11-07 (Expenses and delivery partners)

### Added
- **Delivery Partners** page (Admin → Delivery Partners): each partner's advance held, amount still owed and the date they're settled up to. **Advance** records cash given in advance (not an expense). **Settle** pays for a run of days: amount for the days, how much comes out of the advance, and what's paid now. It saves everything in one step, adds the cost to Expenses spread over those days, and gives a ready-to-send WhatsApp message (opening advance, amount for N days, deducted, paid, advance left). History shows every entry.
- Partners are started from the delivery names already used in Expenses (Aslam, Rapido, …).
- **Business hours** (opening and closing time, IST) in Business Settings.

### Changed
- **Expense types:** Daily running cost (counted on the day), Packaging stock and Fixed overhead (spread over the period they cover), Capital purchase (left out of daily profit). Packaging and Utilities default to a month-long spread. Electricity, Water and Rent added under Utilities.
- Dashboard **Operating Expenses** and **Net Profit Today** use what's counted for today, so a month's electricity bill or a box order no longer makes one day look like a loss.
- Expenses shows "Paid this month" and "Counted in profit", and the month list always covers the last 12 months. Dates use IST.
- Migration `20261107160000_expenses_partners.sql`: expense type and spread columns, `expense_cost_between()`, `delivery_partners`, `partner_ledger`, `partner_balances`, `settle_delivery_partner()`, and a check that a deduction can't exceed the advance held.

## 2026-11-07 (Storefront)

### Changed
- **Prices show at all hours.** The 6 PM cut-off and the morning publish gate for seafood are gone.
- **Four independent switches decide what customers see and can do:** hidden or inactive products don't appear; in stock + orderable → Add to cart; out of stock + pre-order → "Pre-order" for the next delivery date; out of stock without pre-order → Out of Stock label, no ordering; not orderable → shown with price, "Not available to order".
- **Business hours (default 06:00–18:00 IST) and delivery dates.** Orders before closing are delivered today, after closing the next day; outside hours they are marked pre-orders. Checkout shows the delivery date and stores it on the order (`delivery_date`, `is_preorder`), as does the WhatsApp form.
- Checkout re-checks each item's availability before placing the order.
- Migration `20261107150000_storefront.sql`: `get_business_hours()`, a database check that refuses unavailable items in customer orders (admins and server-side code are not restricted), and the WhatsApp order function updated for pre-orders and delivery date.

## 2026-11-07 (Orders and payments)

### Added
- **Settle remaining balance** in the payment dialog: records an agreed discount or round-off as an adjustment (with reason), so the invoice and Party Due clear. Excluded from cash-received figures.
- New Order and Edit Order list only active products marked "Show in New Order dropdown".

### Changed
- GST on New Order, Repeat Order and Edit Order comes from the product's category (meat and fish: Exempt). Products explicitly marked Taxable keep their own rate.
- Repeat Order applies today's selling price and current GST, not the old order's.
- Migration `20261107140000_orders_payments.sql`: an order's paid amount, balance and payment status are rechecked whenever a payment is added or removed, or its total changes (e.g. at Finalize Weights). Every new order line stores the product's category and unit.

### Fixed
- An order paid in full and then increased at weighing kept saying "Paid" while Party Due showed the difference (the ₹83 case).

## 2026-11-07 (Product Master)

### Changed
- **Products is now the Product Master.** Each product has independent switches, editable in the list and in the Add/Edit dialog: Active, Show on storefront, In stock, Orderable, Pre-order, Show in New Order dropdown.
- Filters by category and status (hidden, out of stock, not orderable, pre-orders on, not in order form, HSN to check, inactive) plus search.
- Price is read-only on Products, with a link to its Rate Management tab. A new product's starting selling (and optional purchase) price becomes its first dated price record.
- Deactivated products can be reactivated; badges flag products with no price yet and automatically filled HSN codes.
- Saving a product also sets its category id, so name/slug mismatches stop.

## 2026-11-07 (Rate Management)

### Added
- **Rate Management** (Admin → Rate Management) with four tabs, each with per-product history:
  - **Chicken:** M N Broilers uses the Chicken Rate screen as it was before 5 November (live rate × multiplier) plus a Sell × row per set; every saved rate, set or link records that day's purchase and selling price. Bismillah Chicken uses fixed, dated prices per product.
  - **Mutton:** the nine mutton products with purchase and selling price, Edit (new dated record), Delete (a wrong record) and History; no live rate.
  - **Seafood:** a daily sheet with Repeat Previous Day and Copy From Date. Saving creates independent records for that date, ticks Today's Catch, and for today marks listed fish In Stock and other seafood Out of Stock.
  - **Other Products:** every other category, with category filter and search.
- Unusual prices (below cost, or beyond the category limit vs the last price) open a prompt: fix them, or an admin gives a reason that is logged.
- Migration `20261107130000_current_product_prices.sql`: `current_product_prices` view, `seafood_sheet` price source.

### Changed
- New Order buying prices come from Rate Management (M N Broilers chicken still from the live rate).
- Finalize Weights no longer re-prices seafood: customers are billed the price shown when they ordered.
- Purchase orders and Bulk Upload use the dated price records.

### Removed
- Chicken Rate, Mutton Rate, Seafood Rate, Price History and Today's Catch screens; their links open the matching tab.

## 2026-11-07

### Fixed
- Invoice Preview now closes after a successful download or share, returning to Orders.
- Typing 0.5 in an order quantity no longer turns into 0.0001 (New Order, custom item, Edit Order).
- Picking a product on New or Edit Order no longer leaves the GST field blank (stored lowercase vs displayed labels).
- Recording a payment refreshes Paid badges, invoice dues and Party Due immediately; status changes show at once.
- Apartment autocomplete shows every matching building again; a typed flat number only sorts matches first.
- Dashboard KPI cards all roll over at 12:00 AM IST (Expenses and Payments Today used the UTC date; the expenses card didn't recompute).
- Add Product dialog scrolls inside, with Save/Cancel fixed at the bottom.
- Footer wordmark reads "Fresh Cuts Daily" without the stray comma; apartment-count claim removed from the home page.

## 2026-11-05 (evening)

### Added
- **Mutton Rate** (Admin → Mutton Rate): works like Chicken Rate. Daily live rate, cuts with buying and selling multipliers, supplier chosen on the page, cuts added on the page.
- **Selling multipliers for chicken and mutton**: website price = latest live rate × the cut's selling multiplier, rounded to the rupee. It updates when a rate, multiplier set or link is saved. A blank selling multiplier leaves the Products price alone.
- **Price History** (Admin → Price History): the price in force each day for chicken, mutton and seafood (up to 92 days), with type filter, search and Excel export.
- **Seafood Rate search** on the fish column.
- New seafood and mutton products stay off the storefront until their first price is entered (`products.awaiting_daily_price`). WhatsApp orders refuse them too.
- Migration `20261105210000_mutton_rate_and_daily_price_visibility.sql` (safe to re-run).

### Changed
- Chicken Rate and Mutton Rate show cuts as rows (no sideways scrolling); the monthly list shows rates only, with per-cut prices on Price History.
- Share Invoice closes after a download or share. The payment dialog opens with the balance filled in and closes once the order is fully paid.
- Less scrolling across admin: tighter table rows and card padding, every dialog fits the screen and scrolls inside, single page padding, New Order fits customer and address on two rows, merges GST/HSN into one column and keeps Create Order in view, Orders list merges order ID, date and source into one column.

## 2026-11-05

### Fixed
- **Order on WhatsApp never worked**: the form inserted into `orders` directly, which the RLS policy rejects for every customer (logged out: no insert permission; logged in: the order wasn't tied to their login). Orders now go through a `create_whatsapp_order` database function (migration `20261105200000_create_whatsapp_order.sql`) that validates input, prices items from the product list, and limits each phone number to 5 WhatsApp orders an hour.
- WhatsApp now opens directly on phones and in the app, and a new tab on desktop, with an **Open WhatsApp** button as a fallback when the browser blocks it.
- The WhatsApp product list now includes products stored under the category name (bulk uploads) and excludes unpublished products.
- The WhatsApp delivery date picker no longer blocks tomorrow.

### Added
- **Seafood Rate** (Admin → Seafood Rate): daily selling price per fish and buying price per fish per supplier, entered around 8:30 AM. Prices carry forward until changed; **Publish** (or "Publish: no change today") makes the day's prices live. Publishing also updates the catalog price and the supplier's standing cost, and can tick fish into Today's Catch. Monthly list of price changes.
- **Storefront seafood price window**: seafood prices show only after the day's prices are published and until 6 PM IST. Otherwise product cards, product pages, Today's Catch, cart, checkout and the WhatsApp order form show "Prices will be updated tomorrow morning at around 8:30 AM" (or "this morning" after midnight). Customers can still order; seafood is left out of the displayed total.
- **Finalize Weights re-pricing**: on first finalization, seafood lines take the selling and buying prices in force that day, with the old price shown. Warns if today's prices aren't published. Correction mode never re-prices.
- New Order buying prices and vendor PO sync use the day's seafood buying price.
- Migration `20261105190000_seafood_rates.sql` (seeds starting prices from current catalog prices and supplier costs).

## 2026-07-28 to 2026-07-30

### Migration
- Completed full migration off Lovable-managed Supabase to a self-owned Supabase project (schema, data, storage, edge functions all migrated and verified live).

### Fixed
- **Duplicate Purchase Order bug**: `NewOrderDialog.tsx` and `EditOrderDialog.tsx` were each creating a redundant one-off PO per vendor, separate from the correct daily-consolidated PO (created by the `sync_vendor_pos_on_finalize` DB trigger). Removed both redundant code paths. Cleaned up 26 duplicate POs created before the fix deployed.
- **Stale `balance_due` on cancelled invoices**: cancelling an invoice never zeroed its `balance_due`, causing incorrect "Outstanding" totals to leak into the Orders page party summary banner (which was also missing a filter to exclude cancelled invoices, unlike other totals on the same page). Fixed both the display calculation and the cancellation flow itself (now zeroes `balance_due` going forward). Cleaned up 17 existing cancelled invoices carrying stale non-zero `balance_due` (confirmed safe — none had payments recorded against them).
- **Auth loading race condition**: `AuthContext.tsx` set `loading = false` before the admin-role check (`checkAdminRole`) resolved, creating a brief window where a real admin could be redirected away from `/admin/*` routes. Fixed so `loading` only clears after the role check completes.
- **Dependency vulnerabilities**: patched `react-router-dom` (XSS via open redirect) and other non-breaking `npm audit fix` updates. Confirmed the open-redirect path isn't reachable in this app (no `navigate()`/`<Link>` calls use user-controlled destinations). Remaining vulnerabilities require breaking major-version bumps (`dompurify`/`jspdf`, `esbuild`/`vite`, `uuid`/`exceljs`) and are deferred as routine maintenance — see `docs/security-audit-2026-07-30.md`.

### Added
- **Delete Cancelled Orders** (Admin → Orders): permanently delete a cancelled order with no invoice generated, with confirmation. Blocked if the order has payment records against it.
- **Repeat Order** (Admin → Orders): one-click button that opens a new order prefilled with a past order's customer details and items, fully editable before submitting.
- **`ErrorBoundary`**: wraps the entire app; an unhandled render error now shows a friendly fallback screen instead of a blank page.

### Security
- Full security audit performed — see `docs/security-audit-2026-07-30.md` for the complete findings.
- Confirmed Lovable is **not** actively connected to the GitHub repo (Lovable's "Connect project" screen shows a "Connect" button, not a connected state) — commit history visible in Lovable is just a read-only display of GitHub activity, not a live two-way sync. No action needed; noting this so it doesn't need re-checking later.

## 2026-07-31

### Fixed
- **Vendor payment duplicates (Aqsa Mutton Stall, Feroz Fish Stall)**: found via user report that vendor ledgers looked messy. Cross-checked `vendor_payments` against real weekly payment records (customer-provided spreadsheet). Removed 7 rows — 3 exact duplicates plus 4 real-but-redundant weekly entries that were superseded by monthly consolidated payment totals for April–June. Inserted Aqsa's missing June consolidated payment (₹73,626), then caught and removed an accidental double-insert of that same row. Final verified totals: Aqsa ₹366,875 (6 payments), Feroz ₹527,448 (7 payments).
- **Weekly vendor payment allocation bug**: `handleWeeklyPayment` (Purchase Orders admin → "Record Payment") recorded one payment amount but then blanket-marked *every* currently-filtered pending PO as fully paid, regardless of whether the amount entered actually covered them. Investigated scope across all vendors — confirmed every vendor's total real payments meet or exceed their total PO-paid amounts, so no PO was left falsely marked paid without money behind it; no further data reconciliation needed. Fixed the function to allocate the entered amount proportionally across outstanding POs (oldest-first, capped at what's actually owed), matching the same lifecycle handling already used by the single-PO payment dialog.

### Added
- **Vendor Ledger quick-view** (Purchase Orders page): clicking a vendor's name opens a running ledger (purchases as debits, payments as credits, live balance) — same pattern as the customer party ledger.

## 2026-08-06 to 2026-08-08

### Fixed
- **Credit badge showing raw overpayment instead of net balance**: the Orders page Credit indicator summed only the negative (overpaid) side of a party's orders in isolation, without netting against that same party's unpaid orders — could show a misleadingly large credit figure (e.g. Villa 10, Aristos 1: showed ₹10,345 when the true net was ₹7,039.20). Fixed to derive Credit from the same netted calculation already used for Party Due, so both figures are always consistent with the true balance.
- **Customer payment overpayment silently discarded**: `PartyBulkPaymentDialog` previously reported any amount exceeding a party's outstanding orders as "not allocated" and took no further action — the excess was never recorded anywhere. Fixed so any leftover is automatically applied as extra payment on the party's most recent order, visibly carried forward as credit (consistent with how existing overpayment cases like Suhail and T4 18B were manually corrected). Live-tested on a real account (Fayaz, Fortune Silverton: ₹10,000 payment against ₹4,033 outstanding, ₹5,967 correctly carried forward, then cleanly reverted).
- **Data corrections**: fixed misallocated/duplicate payment records for Suhail (Elegant Mabel), T25 401 (L&T Raintree Boulevard), 4108 (Casa Paradiso 2), T4 18B (SNN Clermont), and Villa 10 (Aristos 1). T25 401's fix also resolved a shared placeholder phone/email that had been merging ~50 unrelated flats into one incorrect party.
- **Duplicate customer records**: merged Suhail, Fayaz, and Mary's orders — each had been split across an inconsistent placeholder building name ("Bangalore") and their correct building name, making them look like separate customers.

### Added
- **Record Payment for parties** (Orders page, both vendors and customers): a single lump payment now automatically allocates across a party's outstanding orders/invoices oldest-first, instead of requiring separate manual payments per invoice.
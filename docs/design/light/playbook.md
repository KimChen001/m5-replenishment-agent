# Replenish redesign playbook

What four research tracks found when they studied about 70 products, design systems and concept shots, cut down to what Replenish should copy. All screenshots are in
`C:/Users/chinc/AppData/Local/Temp/claude/36d1064cbdb40eba/914ce226-0d4a-4971-8d47-2774d6e9ee28/scratchpad/r81/refs2/` (file names below are relative to that folder; `../refs/` is the earlier Ripple capture). The visual board is `board.html` in the same folder, rendered as `board_1.png` to `board_3.png`.

"Measured" means a researcher read the value from the live page (computed style). "Seen" means read off the screenshot. "Spec" is what Replenish should build.

## The short version

1. **Use the whole screen.** Gray rail, white panel, list on the left and details on the right. No more 880px column.
2. **Sentences before ids.** Every row is an alarm sentence and an action sentence. Ids move to small mono text.
3. **One decision, one button.** Each view has one black primary button. The reasoning is folded away until someone opens it.
4. **Colour means stock risk only.** Red runs out, amber below safety, blue overstocked. Workflow states ("waits for you", "sent") are gray words with a small icon.
5. **Calm type.** Big titles at weight 400-500 with tight tracking, tabular numbers, no bold greetings, no glow.

## The 15 patterns

### 1. Fill the window: rail, panel, list + detail
- **From:** Pallet's real app, Signals > Monitors (`agent_pallet_3.png`); Attio's draft beside its table (`agent_attio_1.png`); Linear's app frame (`agent_linear_4.png`).
- **What it looks like:** Pallet has a light-gray rail with small caps group labels (BUILD / OPERATIONS / CONTEXT). The approval queue is its own item with a count ("Interventions 46"), and Search ⌘K and Settings are pinned at the bottom. Content sits in a white inset panel with one title, one gray subtitle and one black "+ New monitor" button (seen). Linear nav items are 13px / weight 510, 28px tall; group labels are 12px / 510 (measured). Attio keeps the list and the agent's draft side by side.
- **Spec:** Rail 232px wide on `canvas #F4F4F1`. Nav items are 13px/500, 30px rows, radius 8px. The active item is white with a 1px `#E5E4DF` border. Group labels are 11px/500 caps with +0.06em tracking in `#6E6B63`. Only Inbox shows a count, as 12px/500 tabular `#1C1A17` text on `#EEEDE9` in a 20px pill. The content panel is white, inset 8px from the top, right and bottom, with radius 12px, a 1px `#E5E4DF` border and no max-width. From 1280px up, Home and Inbox split into a 440px list and a flexible detail pane (min 560px) with a 1px divider. Below 1024px the list stands alone and the detail opens as its own page.
- **Apply to:** sidebar, page frame, Home, Inbox.

### 2. Alert row: an alarm sentence and an action sentence
- **From:** Lumen alerts, concept (`gallery_lumen_2.png`); Linear Inbox (`agent_linear_3.png`).
- **What it looks like:** In Lumen each alert has a 3px coloured left rule, a mono time in the same colour and a right-aligned caps severity (CRITICAL red, WARNING olive, INFO teal). Then come a dark title sentence and one gray consequence line. Only the critical alert gets a faint pink fill (seen). Linear rows have two lines: a title with a small blue unread dot, then a gray "what happened" line. The right column stacks a status icon over relative time ("1h", "13h"), and read rows fade (seen).
- **Spec:** Rows are 60px tall (12px/16px padding), separated by hairlines `#E5E4DF`. There is no card around each row, no pill and no chevron. On the left, a 3px rule shows severity: `#D92D20` runs out, `#C97A00` below safety, and no rule for the rest. Line 1 is 14px/500 `#1C1A17`: "FOODS_1_045 at WI_1 runs out Tue Dec 1", with the item and store ids in 13px mono. Line 2 is 13px/400 `#5C5953`: "Move 49 units from WI_3 today · $17 transport". The right column is 112px wide, right-aligned, and shows 13px tabular "0.9 days" over 12px `#6E6B63` "Waits for you" with an 8px hollow ring. Hover is `#F7F7F4`. A selected row is `#EEEDE9` with a 2px `#147A4B` bar on its left edge.
- **Apply to:** Home alert list (also the Data drill-down list).

### 3. The agent's brief replaces the greeting
- **From:** Lindy daily brief (`agent_lindy_1.png`); Linear agent run card (`agent_linear_1.png`); Atrium morning brief, concept (`gallery_atrium_1.png`).
- **What it looks like:** Lindy shows a schedule chip ("Daily brief · every weekday, 7:00 AM") and a green pill ("✓ Brief ready · 7:00 AM"). Below them, a light-gray panel lists three checked lines of finished work, and a two-sentence summary closes it. Linear shows a collapsed "Worked for 12 sec ▸", then ONE outcome sentence, then results grouped under headers with counts ("Backlog · 2"). Atrium sets the brief as one large regular-weight sentence.
- **Spec:**
  - Line 1, 12px/500 `#6E6B63`: "✓ Plan ready · Mon Nov 30, 9:12 · runs after each Monday stock count". The check is 12px `#147A4B`.
  - Line 2, 22px/30px weight 400, -0.015em, `#1C1A17`: "14 items will run out this week. I drafted 15 emails to fix them; nothing goes out until you approve." This line replaces "Good afternoon, Olivia".
  - Line 3 is a disclosure, 13px `#5C5953`: "How I worked ▸ 300 positions · 10 stores · 5 suppliers".
  - Then one black pill "Review 15 in Inbox" and a text button "Upload this week's Excel".
  - The list below groups as "Will run out · 14", "Below safety stock · 57" and "Overstocked · 61" (13px/600 plus a gray count). These are collapsible sections, not rows of coloured filter dots.
- **Apply to:** Home header.

### 4. Colour only where a person is needed
- **From:** Afresh DC Order (`ops_afresh_2.png`); Ramp Intelligence (`agent_ramp_1.png`, `agent_ramp_2.png`); Atlassian lozenge guidance (`system_atlassian_1.png`).
- **What it looks like:** Afresh's header reads "✓ 120 Auto-Submitted" in green and "! 3 Need Review" in orange. Review rows get a cream fill and an orange left rule. Auto rows stay white with a small green "Auto-submitted" tag (seen). Ramp's card says "Agent approved ✓ Valid receipt ✓ Under $75 ✓ In-policy". When a person is needed it switches to an orange dot "Flagged for review" with one Summary sentence. Atlassian puts it as a rule: "Don't overuse filled icons as it reduces the impact of critical status indicators."
- **Spec:**
  - Every list has two parts: "Needs you", open by default, and "Sent by your rules", folded into one line: "21 stock moves under $50 went out on their own ▸" (13px `#5C5953`).
  - Rows that need a person look normal. The 3px rule marks stock risk only.
  - Never tint whole rows, except a run-out that has no plan, which gets `#FEF3F2`.
- **Apply to:** Home list grouping, Inbox groups, Data SKU table.

### 5. Alert details: one decision, one button
- **From:** Pallet Atlas "Supply dashboard" (`agent_pallet_1.png`).
- **What it looks like (seen, 2x capture):** The screen is built in this order:
  1. An alert strip with a 3px red left rule, a filled red "!", "Shortage alert: A-220 runs out Nov 10", and "Today, 4:08 PM" right-aligned in gray.
  2. Three equal tiles, each a big regular-weight number over a gray label ("4 days of cover", "3 orders affected", "1,200 units needed").
  3. A "Recommended action" card with "3 options compared" on the right. Inside, a hairline table with small caps gray headers (OPTION / DELIVERY / COST). The chosen row has a light-gray fill, a tiny green check and "Recommended".
  4. "> Rule applied: keep reserved stock" with a green "Passed".
  5. A light-gray footer bar that restates the decision in one dark line plus one gray line, with a single black "Approve" pill.
- **Spec:**
  - **Strip:** 15px/500 "FOODS_1_045 at WI_1 runs out Tue Dec 1", with "Stock count Mon Nov 30" right-aligned in 12px `#6E6B63`. It has a 3px `#D92D20` rule, a 1px `#E5E4DF` border, radius 10px and 14px/16px padding.
  - **Tiles:** three across, each 32px/36px weight 400 tabular over a 13px `#5C5953` label: "0.9 days of stock", "49 units short", "$17 to fix". Tiles have a 1px border, radius 10px and 16px/20px padding.
  - **Options table:** headers 11px/500 caps, +0.06em, `#6E6B63`; rows 52px. The recommended row uses `#FAFAF8` with "✓ Recommended" (12px/500 `#147A4B`) above "Move 49 units from WI_3". The columns are Option / Arrives / Cost.
  - **Rule line:** 13px, folded: "> Rule: other stores first, keep 10 days at the sender ✓ Passed".
  - **Footer bar:** `#FAFAF8`, radius 10px, padding 16px/20px. It reads "Move 49 units from WI_3 today" (15px/500) over "Arrives today · $0.35 a unit against $1.53 to buy" (13px gray). On the right is ONE black pill "Approve" (36px), or "Waits for you in Inbox →" when the email is already drafted.
- **Apply to:** alert details (the click-open of a Home row).

### 6. Two options, two columns, the better cell filled
- **From:** Flieber scenario card (`ops_flieber_1.png`).
- **What it looks like:** A near-black card (`#1B1C1C`, sampled) carries a mono source line and the question as a quote. Below it, exactly two columns have small mono headers ("Run next week" / "Run after the next PO lands"). Row labels sit on the left, and numbers are right-aligned in mono. In each row, the winning cell is filled flat yellow. A "RECOMMENDATION" box (mono caps label) closes the card with one sentence.
- **Spec:** The columns are "Move from WI_3" and "Order from Supplier A", with headers in 12px mono `#6E6B63`. The rows are Arrives (Today / Sat Dec 5), Cost a unit ($0.35 / $1.53), Total for 49 units ($17 / about $75) and Before the run-out (Yes / No, 4 days after). Rows are 40px, numbers are 14px tabular and right-aligned. The better cell gets `#E9F4EE` with `#0F5C39` text. A recommendation line follows in 13px: "Moving is cheaper and arrives before the run-out." This replaces the two side-by-side option cards.
- **Apply to:** alert details, option 1 vs option 2.

### 7. The working as steps you can open
- **From:** Ripple-x.ai, 4-stage module (`../refs/ripple_03600.png`, `../refs/ripple_02700.png`); Attio "2 tools used" (`agent_attio_2.png`); Linear "Worked for 12 sec ▸" (`agent_linear_1.png`); approval-inbox concept "Evidence and what else it considered · 2 sources · 2 options" (`gallery_agentinbox_3.png`).
- **What it looks like:** Ripple uses a square 1px box with four equal tabs. The active tab has a lighter fill and a lavender underline. Each stage is one large sentence plus a gray-label / white-value list, with a footnote line along the bottom (seen; radius 0 measured). Attio shows a collapsed header, one intent sentence and small bordered result chips ("Attributes searched: 19 results", "SQL query executed: 1452 rows in 6.2s"); the raw SQL fades under "Show all".
- **Spec:**
  - A disclosure "How I worked this out ▸ 4 steps" in 13px/500.
  - Opened, a 4-tab strip: Forecast · Days of stock · Gap · Cheapest fix. The strip is 36px tall with a 1px `#E5E4DF` border and radius 8px. The active tab is white with a 2px `#147A4B` underline.
  - Each tab holds one 15px sentence, for example "XGBoost M3 expects 8.1 units a week at WI_1 (1.2 a day)". Below it, a label/value list: 13px labels in `#6E6B63` (140px column), 13px values in `#1C1A17`.
  - Then result chips ("Forecast 1.2 a day", "On hand 1", "Safety stock 49"): 24px tall, 1px `#D3D1CA` border, radius 6px, 12px tabular text.
  - The model comparison and the full arithmetic sit under "Show all".
- **Apply to:** alert details (replaces the four numbered paragraphs), the "why" in Inbox.

### 8. The agent's work as a receipt
- **From:** Pallet order-entry agent (`agent_pallet_2.png`); Ramp checks (`agent_ramp_1.png`); Lindy done list (`agent_lindy_1.png`).
- **What it looks like:** Pallet opens with an ACTIONS / SYSTEM header in small caps gray. Five rows follow, each a filled green check, a short verb phrase ("Read PO attachment", "Check stock", "Enter order", "Book carrier", "Create invoice") and a gray system tag on the right (PDF, WMS, AS/400, TMS, ERP). The reply card ends with "✓ Order saved in ERP". Last comes a folded "> Customer SOPs applied ✓ Passed".
- **Spec:** This goes above the email in Inbox, as four 32px rows:
  - ✓ Read this week's stock count `Excel`
  - ✓ Checked 10 stores for spare stock `Stock`
  - ✓ Compared 5 suppliers `Prices`
  - ✓ Drafted PO-20261130-SUP-C `Email`

  The check is 16px `#147A4B`. The tag is 11px/500 `#5C5953` on `#EEEDE9`, radius 5px, padding 2px/6px. When a rule needs a person, add one amber line: "! Over $1,000: the line manager signs off after you" (13px `#B54708`). This replaces the 3-sentence intro and the "Why it waits for you" box.
- **Apply to:** Inbox email preview; the folded "How I worked" on Home.

### 9. Proposal panel with one action row
- **From:** Attio send-email panel (`agent_attio_1.png`); Agent Approval Inbox, concept (`gallery_agentinbox_2.png`); Superhuman auto draft (`agent_superhuman_2.png`).
- **What it looks like:**
  - **Attio** builds the panel in this order: a tiny gray kind label "Send email"; a 16px/600 title (measured); ONE gray reason line; a bordered email (To chip, subject, body). It ends with one action row: blue "Send email", text "Discard", outlined "Save draft" on the right.
  - **The approval-inbox concept** heads the proposal with "Agent PROPOSES" and states it as a full sentence with the amount. "WHY" follows as two lines with a left rule, then a folded evidence row, then a bottom bar: "Approve A", "Change… E", "Reject… R", and a "J K next / previous" hint.
  - **Superhuman** marks the AI draft with a thin outline and a small label ("Auto Draft to Maria"). The gradient behind it is marketing; skip it.
- **Spec:**
  - **Kind label:** 11px/500 caps `#6E6B63`: "PURCHASE ORDER · SUPPLIER C".
  - **Headline:** 20px/28px weight 500, -0.01em: "Order 714 units from Supplier C · $1,926".
  - **Reason:** one line, 13px `#5C5953`: "Over $1,000, so the line manager signs off after you. Forecasts disagree on 1 line."
  - **Email card:** a 1px `#147A4B` outline at 35% opacity, radius 10px, with the label "Drafted by Replenish" (12px/500 `#147A4B`) on its top edge.
  - **Action bar:** sticky at the bottom with 16px padding. It holds a black pill "Approve and send" (A), a secondary "Edit" (E), a text button "Reject" (R), and a gray "J / K next" hint on the right.
- **Apply to:** Inbox preview and the buttons in it.

### 10. Tabs with counts, one bulk action
- **From:** Linear Inbox pills (`agent_linear_3.png`); Superhuman split inbox (`agent_superhuman_1.png`); Approvly activity filters, concept (`gallery_approvly_2.png`).
- **What it looks like:** Linear uses pill tabs, "Priority 4" and "Other 12", with the count in lighter gray and the active pill filled. Superhuman uses plain text tabs, "Important 7 Calendar 3 Docs 8 Other 1", with no boxes. Its rows are one line each: a fixed sender column, an optional tiny tag, a dark subject and a gray preview. The selected row gets a 2px accent bar and a faint fill.
- **Spec:**
  - **Tabs:** "Orders 3 · Stock moves 10 · Other 2" as 13px/500 text tabs, 32px tall. The active tab is `#1C1A17` on an `#EEEDE9` pill; counts are tabular `#6E6B63`.
  - **Bulk action:** at most one, a text button at the right end of the tab bar, for example "Approve all 10 stock moves". It replaces the stacked group headers, each of which had its own "Approve all".
  - **Rows:** one line each, 44px. A recipient column (120px, 13px: "Supplier C", "WI_3 → WI_1"), a tiny tag only when needed ("over $1,000"), the subject (14px/500: "Order 714 units"), a gray preview, and the amount right-aligned and tabular.
- **Apply to:** Inbox list.

### 11. Status: a dot and words; pills only for exceptions
- **From:** Geist Status Dot (`system_geistui_2.png`); Stockly reorder queue, concept (`gallery_stockly_2.png`); Lindy soft pills (`agent_lindy_2.png`); Atlassian lozenge (`system_atlassian_3.png`); Carbon status (`system_carbon_1.png`).
- **What it looks like:**
  - **Geist** puts a ~10px dot before a plain label ("Queued", "Building", "Error", "Ready").
  - **Stockly** uses an icon plus coloured text with no fill ("Auto Placed", "Awaiting Approval", "Blocked").
  - **Lindy pills** are 12px/600, `#1F6B34` on `#E3F2E5`, padding 4px 10px, fully rounded (measured).
  - **Atlassian:** sentence case, not "Off Track" or "OFF TRACK", and never colour alone.
  - **Carbon** marks status with a shape as well as a colour (dot, triangle).
- **Spec:**
  - **Workflow states are monochrome:** "Waits for you" is an 8px hollow ring `#6E6B63` with 13px `#5C5953` text. "Sent" is an 8px check `#147A4B` with `#5C5953` text. "Line manager next" is a half-filled ring.
  - **Stock states get colour plus a shape:** runs out is a filled dot `#D92D20`; below safety is a filled dot `#C97A00`; overstocked is a hollow ring `#4F72A8`.
  - **Pills:** at most one per row, and only for an exception: "Runs out Tue", 12px/600 `#B42318` on `#FEF3F2`, padding 3px 8px, radius 999px.
- **Apply to:** status on Home, Inbox, Data and Settings.

### 12. 300 positions in one grid
- **From:** Noma "Inventory by floor", concept (`gallery_noma_2.png`); Pallet simulation grid (`agent_pallet_4.png`); Vinestock dot waffle, concept (`gallery_vinestock_1.png`).
- **What it looks like:**
  - **Noma** draws 18 floors × 4 units as flat rectangles: sold light gray, reserved lime, available black, on hold hatched. The selected floor is outlined and its number inverted (a black box with "16"). A one-line key sits below, and a black KPI tile ("68.1%") has a tick-bar.
  - **Pallet** draws "1,240 scenarios · 99.6% passed" as pale squares with a single red one.
  - **Vinestock** writes "Each dot is €250".
- **Spec:**
  - **Grid:** 30 items as rows × 10 stores as columns. Cells are 22×14px with a 2px gap and radius 2px.
  - **Cell colours:** fine `#E5E4DF`; runs out solid `#D92D20`; below safety solid `#C97A00`; overstocked a white cell with a 1px `#4F72A8` border (hollow, like its ring in pattern 11).
  - **Labels:** store codes on top in 11px mono; item ids on the left in 11px mono.
  - **Interaction:** hovering a cell shows "FOODS_1_045 · WI_1 · 0.9 days of stock · runs out Tue Dec 1". Clicking a row outlines it with 1px `#1C1A17` and filters the table below.
  - **Caption:** 13px, "300 positions · 14 run out · 57 below safety · 61 overstocked · each cell is one item in one store".
  - **Replaces:** the stacked colour bars and the 10 coloured store chips in every SKU row.
- **Apply to:** Data, stock health and the SKU table.

### 13. Charts: sentence first, one line, the event marked
- **From:** Sierra Explorer (`agent_sierra_1.png`); Flieber mini charts (`ops_flieber_2.png`); Incubus policy chart, concept (`gallery_incubus_1.png`); Apple HIG charts (`system_apple_2.png`).
- **What it looks like:**
  - **Sierra** puts a "Summary" label and ONE gray sentence before any chart. Its big number is in mono with a green delta, and the plot is one green line over a pale green area with faint vertical gridlines.
  - **Flieber** marks events as flat yellow bands ("PO lands", "promo", "stockout").
  - **Incubus** marks the spike bar, shades its column, and explains it in a gray callout sentence with "Investigate →".
  - **Apple** puts the key value and the date range above the plot and uses no legend box.
- **Spec:**
  - **Header:** a 13px `#6E6B63` label "Projected stock at WI_1", then a 20px/500 tabular value "Runs out Tue Dec 1".
  - **Lines:** actual sales and stock are 1.5px `#1C1A17`. The forecast and the "with this plan" line are 1.5px dashed `#147A4B`, with a fill of `#147A4B` at 6%.
  - **Grid:** faint vertical gridlines `#EFEEEA` and no horizontal grid.
  - **Markers:** "today" is a 1px `#1C1A17` rule. "Order would arrive Sat Dec 5" is a `#EEEDE9` band with an 11px mono label. Safety stock is a 1px dashed `#C97A00` line.
  - **Labels:** no legend box. Each line is labelled at its right end in 11px.
  - **Callout:** one 13px sentence under the plot: "Without a move, WI_1 is empty 4 days before an order could arrive."
- **Apply to:** charts in alert details and Data.

### 14. Light titles, tabular numbers, mono ids
- **From (measured):**
  - **Pallet:** Suisse Intl weight 400, H1 64px / -3.52px, H2 48px / -2.4px, H3 28px / -1.12px; 11px caps eyebrows at +0.55px; ink `#1C1A17`.
  - **Ripple-x.ai:** H1 79px / 500 / -4.36px, H2 44px / 500 / -1.76px, H3 28px / 500 / -0.7px, body 18px / 30.6px.
  - **Linear:** nav 13px / 510, groups 12px / 510.
  - **Attio:** UI text 14px / 500, small titles 16px / 600.
  - **Sierra and Lumen** set numbers, times and labels in mono.
- **What it looks like:** Big text is never bold, and tracking tightens as size grows. Numbers line up in columns. Codes look like codes.
- **Spec:** Use the type scale below. Turn on `font-variant-numeric: tabular-nums` for every number. Set ids (FOODS_1_045, WI_1, PO-20261130-SUP-C) and times in 12-13px mono, so the human sentence leads and the code supports it. No page greeting.
- **Apply to:** every title, number and id.

### 15. Autonomy per rule in Settings
- **From:** Approvly agent settings, concept (`gallery_approvly_1.png`); Lindy "Asks first → Handles it end to end" (`agent_lindy_4.png`); Linear When/Then rules (`agent_linear_5.png`); Ramp suggestion card (`agent_ramp_2.png`).
- **What it looks like:**
  - **Approvly:** a "simulation" bar on top: "If the agent had run in October, 96 of 214 requests would have been approved by the agent". Then "Autonomy by request type" rows, each with an icon, a title, a gray example line, a cap chip ("up to $2,500") and a segmented control Suggest | Ask first | Auto. A coloured dot sits on the active segment: gray, amber, green. Below come one "Always sent to a person" line and notification toggles.
  - **Linear:** each rule is a sentence of chips: "When [Customer name] [includes] [...] Then [Set priority] [Urgent]", with "Updated 6h ago by paul".
- **Spec:**
  - **Layout:** two columns. The left one is 280px: a 15px/600 title and 13px gray help. The right one holds the rows.
  - **Rows:**
    - "Stock moves under $50 · Suggest | Ask first | Auto" (segmented, 32px, white active chip on an `#EEEDE9` track)
    - "Orders to suppliers · Ask first · over $1,000 the line manager signs too"
    - "Overstock moves · Suggest"
  - **"Always sent to a person" line:** "Over $1,000 · New supplier · Forecasts disagree".
  - **Simulation line:** "If these rules had run last week, 21 of 36 emails would have gone out on their own."
  - **Learned suggestions:** one card at a time, for example "Raise WI_3 safety stock to 2 weeks · based on 6 run-outs". It has one "Approve suggestion" button.
- **Apply to:** Settings.

### Also worth taking (small)
- **Ask bar.** Make it a quiet field fixed at the bottom of Home, with 2-3 suggested questions as rows (title plus a gray line) or small chips. Sierra (`agent_sierra_1.png`), Shopify Sidekick (`ops_shopify_2.png`) and Fin Operator (`agent_fin_1.png`) all do this.
- **Undo after approve.** Show a toast: "Sent to Supplier C · Undo (30 s)". From Atrium (`gallery_atrium_1.png`) and the approval-inbox concept's "Undo until Month close".
- **Mini stepper.** Show "Agent drafted → You approve → Line manager → Sent", with the current step filled. From Lindy (`agent_lindy_3.png`); copy the structure only, not the gold fill.
- **One-line activity log.** Close alert details and sent emails with lines like "Agent drafted stock move · 9:02", "Olivia approved · 9:10", "Email sent to WI_3 · 9:10". From Linear (`agent_linear_2.png`) and Approvly (`gallery_approvly_2.png`).
- **Model label on forecast cells.** In the SKU table, mark forecast numbers with a tiny gray "XGBoost M3" tag, since the team's model produced them and the file didn't. From Carbon's AI label (`system_carbon_1.png`).
- **KPI sublines as sentences.** Write a second line like "The oldest is 2 hours old". From Fennel (`gallery_fennel_2.png`).

## Type scale

Font: **Inter** (variable, with the optical-size axis) for everything. **Geist Mono** (Google Fonts) only for ids, store codes and times. Every number uses tabular figures.

| Role | Size / line | Weight | Tracking | Used for |
|---|---|---|---|---|
| Page title | 28 / 34 | 500 | -0.02em | "Stock alerts", "Inbox", "Data", "Settings" |
| Brief sentence | 22 / 30 | 400 | -0.015em | the agent's brief on Home |
| Detail headline | 20 / 28 | 500 | -0.01em | "Order 714 units from Supplier C · $1,926" |
| Section | 15 / 22 | 600 | -0.005em | card and section titles, the alert strip |
| Row title | 14 / 20 | 500 | 0 | alarm sentence, email subject |
| Body | 14 / 21 | 400 | 0 | email body, step sentences |
| Meta | 13 / 18 | 400 | 0 | action line, reasons, captions |
| Label | 11 / 16 | 500, caps | +0.06em | eyebrows, table headers, nav groups |
| Mono | 12 / 16 | 400 | 0 | FOODS_1_045, WI_1, PO-20261130-SUP-C, 09:12 |
| Number | 32 / 36 | 400, tabular | -0.02em | tiles ("0.9", "49", "$17") |
| Nav item | 13 / 18 in a 30px row | 500 | 0 | sidebar |

Spacing uses a 4px grid: 8 / 12 / 16 / 24 / 32 / 48. Page gutters are 32px and panel padding is 24px. Radius is 6px for controls and chips, 10px for cards, tiles and panels, and 999px for pills and buttons. Borders are 1px hairlines with no shadows; only menus and toasts float, at `0 8px 24px rgba(28,26,23,.10)`.

## Colour

One neutral ramp, one accent, three status hues. Colour carries meaning, never decoration.

**Light (default)**, a warm "stone" neutral close to Pallet's ink:

| Token | Hex | Use |
|---|---|---|
| canvas | `#F4F4F1` | rail and app background |
| panel | `#FFFFFF` | content panel, list, email |
| subtle | `#FAFAF8` | table heads, footer bars, chosen option |
| hover | `#F7F7F4` | row hover |
| selected | `#EEEDE9` | selected row, segmented track, tag fill |
| line | `#E5E4DF` | every hairline |
| line-strong | `#D3D1CA` | input and secondary-button borders |
| text-4 | `#A9A69D` | separators "·", disabled; never body text |
| text-3 | `#6E6B63` | labels, meta (5.3:1 on white) |
| text-2 | `#5C5953` | secondary text (7.0:1) |
| ink | `#1C1A17` | text, numbers, primary button (17:1) |
| **accent** | `#147A4B` | Replenish green, one step deeper than today's `#12894A` for 5.4:1. The agent's marks: "Recommended", "Drafted by Replenish", the selected-row bar, focus ring, forecast line, sent checks. Hover `#0F6640`, tint `#E9F4EE`, text on tint `#0F5C39` |
| runs out | `#D92D20` | dot / rule; text `#B42318` on `#FEF3F2` |
| below safety | `#C97A00` | dot / rule; text `#B54708` on `#FFF6E5` |
| overstocked | `#4F72A8` | hollow ring; text `#3D5F91` on `#EEF3FA` |

**Primary button:** an ink pill `#1C1A17` with white 14px/500 text, 36px tall (32px compact), padding 0 16px. Allow ONE per view. The secondary button is white with a 1px `#D3D1CA` border and ink text. Reject is a text button. There are no red buttons.

**Dark (optional)**, built on Ripple-x.ai's measured palette:

| Token | Hex |
|---|---|
| canvas | `#17181C` (Ripple body) |
| panel | `#1D1F24` (Ripple surface) |
| selected | `#25272D` (Ripple surface) |
| line | `#30323A` |
| line-strong | `#3C3F48` |
| text-3 | `#8B8E99` (5.0:1 on panel) |
| text-2 | `#B9BBC5` (Ripple muted) |
| ink | `#F0F0F2` (Ripple text) |
| accent | `#4CC38A` |
| runs out / below safety / overstocked | `#F97066` / `#F5B544` / `#8DA9DB` |

In dark, the primary pill is `#F0F0F2` with `#17181C` text, the way Ripple puts dark text on its flat lavender. If the team wants Ripple's exact flavour, the accent can become Ripple's flat lavender `#C4A3EE` with dark text, but only as flat fills and lines, never as a gradient. Green stays the default because the logo is green and green already reads as "fixed" in a stock tool.

Rules:
- Colour on a screen means stock risk (red, amber, blue) or "the agent did this" (green). Workflow state is gray.
- Never use colour alone; always pair it with a word or a shape.
- At most one pill per row.

## Do not

**The generic AI look**
- No purple or violet gradients, aurora washes, glowing blobs, particle rings or glowing node graphs (`gallery_uitop_1.png`, `agent_avoid-retool_1.png`, `agent_avoid-superhuman_1.png`, `gallery_vortex_1.png`).
- No sparkle or star icons, "AI" badges, robot avatars or mascots, gradient text, gradient borders or emoji. Name the agent's actions in words ("Drafted by Replenish") instead.
- No 3D globes, glowing routes or stock-photo props (`gallery_logisphere_1.png`).
- No chat as the main surface. Replenish is approve / edit / reject on a short list, so Ask stays a quiet bar.

**The ERP look**
- No bordered white card around every row, and no pill on every row ("Waits for approval" ×71) with a chevron on every row.
- No rows of coloured filter dots ("Need action 71 · Will run out 14 …"). No coloured chip for every store in every SKU row.
- No template KPI tiles with icon squares and delta chips, no rainbow multi-series bars, no gray header bands on tables, and no mono everywhere (`gallery_mark_1.png`, `gallery_suiten_1.png`, `system_avoid_2.png`).
- No raw ids as headlines: "FOODS_1_045 at WI_1 runs out Tue Dec 1" leads, the id is small mono.

**Clutter**
- No centered 880px column on a 1440px screen.
- No paragraphs of explanation. Today's Inbox has a 3-sentence intro plus a "Why it waits for you" box; use one sentence and a checklist instead, and fold the reasoning.
- No more than one primary button per view, and no stacked group headers each with its own "Approve all".
- No bold heavy titles or greetings ("Good afternoon, Olivia"), no Title Case or ALL CAPS status labels, and no decorative serif in the working UI.
- No more than three status hues, and do not tint rows except for a real exception.

## Where each pattern lands

| Screen | Patterns |
|---|---|
| Sidebar and frame | 1, 14 |
| Home | 2, 3, 4, 11 (+ ask bar) |
| Alert details | 5, 6, 7, 13 (+ activity log) |
| Inbox | 8, 9, 10, 4, 11 (+ undo, stepper) |
| Data | 12, 13, 4, 11 (+ model label) |
| Settings | 15 |

## Board tiles (crops used on board.html)

`board_assets/b01_ripple.png` … `b15_approvly.png` (references) and `x01_uitop.png` … `x04_mark.png` (what we leave out), cut by `../lead/board_crops.py` from the screenshots named above. Concept shots from Dribbble are labelled "concept" on the board; everything else is a shipped product's public page.

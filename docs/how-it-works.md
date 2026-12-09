# How it works

[← README](../README.md) · [Business overview](overview.md) · [Run, demo and deploy](run.md) · [Evaluation report](../eval/report.md)

The rules the agent follows, who checks what, and the safety checks. The short version is in the [README](../README.md#what-the-agent-does).

## Contents

1. [Sub-agents, tools and people](#sub-agents-tools-and-people)
2. [What decides each step](#what-decides-each-step)
3. [Roles and approvals](#roles-and-approvals)
4. [The screens](#the-screens)
5. [Shared forecast feed](#shared-forecast-feed)
6. [Dates, original files and operations numbers](#dates-original-files-and-operations-numbers)
7. [Safety checks](#safety-checks)

## Sub-agents, tools and people

| Sub-agent | Does | Human checkpoint |
|---|---|---|
| Intake | Reads the workbook, matches columns (saved layouts, rules, LLM), screens names for hidden instructions | Unsure columns wait for one click |
| Stock | Projects stock day by day per item and store to the day a new order would arrive; flags below 42 days of stock at delivery and above 182 days | — |
| Planner | Looks at the other stores first: moves stock from any store above 10 days of stock when that costs less than buying; orders max(EOQ, MOQ, gap) in whole cases; covers supplier shortfalls | Store moves and orders over $1,000 need the line manager |
| Writer | Code builds every email; the LLM words it; a check rejects any number not in the plan | — |
| Your rules | Sends what the admin allows (store notices, notes to the manager, orders under a limit) | Everything else goes to the operator, then the line manager when needed |
| Reply | Reads supplier replies, updates the order, drafts follow-ups; never follows instructions written to it | Answers to suppliers are written by a person; a reply that addresses the agent waits whole for a person |
| Chat | Answers with tools (`agent/tools.py`: plan overview, positions, what-if re-plan, spare stock along transport routes, sales history from the uploaded file, waiting items, supplier status) | Anything that changes data is a proposal card the person confirms; then the normal approvals apply |

Every step is recorded (`agent/trace.py`) and shown under *Advanced → How it ran* and on each order's page.

## What decides each step

![How the plan is computed: days of stock, the 42 and 182 day lines, the move and order costs with EOQ, and who approves what](figures/method.png)

| Step | What decides | Why |
|---|---|---|
| Field matching | A saved mapping if this file layout was confirmed before; otherwise rules first, the LLM only for headers the rules cannot place; anything under 0.8 confidence is shown for one-click confirmation | Unsure matches are visible, never silent; a layout is confirmed once, then reused |
| Stock-outs, reorders, overstock, order sizes, moves, costs | Code (`agent/engine.py`), following the team's workflow drawing: days of stock = units ÷ average daily forecast (next 28 days), the same unit as every lead time; reorder when stock at delivery is below 42 days of stock, overstock above 182 days; close the gap by moving stock from another store or by ordering max(EOQ, MOQ, gap) (unit cost + supplier freight), whichever costs less per unit. A store above a fixed line (10 days, Settings) can give (days of stock − 10) × daily forecast. The line is fixed so stores never feed each other in a loop: a store does not give and receive the same item in one plan, and one that gives is reordered on the next stock count if it needs to be | Every number in an email is reproducible |
| Which forecast | Code (`agent/forecasts.py`): the forecast sheet may hold several models (`model` column) and past rows with `actual_units`; the app adds two baselines from those sales (same weekday 4 weeks earlier, 28-day average), scores every forecast on the same past item-store days (WAPE, MAE, R²) and plans with the lowest WAPE, unless Settings names one; positions where the plan's forecast is far from the others are flagged | A model such as the team's V6 joins by adding its rows under its own name |
| Email wording | The LLM writes subject, opening and closing; code writes the tables; any number not in the plan sends the draft back to the template | The LLM cannot change a quantity or a date |
| Supplier replies | The LLM extracts the intent, a new date, quantity changes and any question; code checks that the date is written in the reply ("a week late" gets a draft asking for the date) and that items are on the order. A store the reply names only to keep its date ("TX_1 is confirmed for the 14th") keeps it; when part of a line ships now and the rest later, the store keeps its date for what ships now and is told on that line when the rest comes | One reply can carry several things: each gets its own follow-up (store update, note to the manager, answer for a person to write) |
| What goes out without a person | Admin rules (`auto_reason` in `agent/workflow.py`): store notices, notes to the line manager, purchase orders up to a limit capped at the approval threshold; every automatic send is logged with the rule that allowed it | Routine messages do not wait; money and commitments still need a person |
| Supplier writes again, or not at all | A later reply builds on the earlier one: cuts and a date it doesn't mention are kept, and the store updates wait for a check. An order with no answer 24 h after it went out gets one reminder draft (`REMIND_HOURS`); an automatic reply (out of office) or one that only says the order arrived doesn't count as an answer. Answers typed between the quoted lines of our email are read | Stores are never told a quantity or a date the supplier didn't give |
| Supplier ships less | Code finds the store with the most stock above the 10-day line for that item and drafts a move, which needs approval | The agent proposes the fix, a person decides |
| A store answers a notice | Code follows the reply's In-Reply-To / References to the notice we sent; the LLM writes one line on what they said, every number checked against their words and our notice; an answer draft waits for a person and the order does not change by itself. A short thank-you ("Noted, thanks", "收到，谢谢") is filed without one | A store saying "we can only take 240 of the 288" is a decision for the planner, not an automatic re-plan |

## Roles and approvals

| Role | Can | Cannot |
|---|---|---|
| Operator | Upload, confirm fields, run the agent, reword drafts, approve or reject, answer suppliers | Send anything over the threshold; change a number in a plan draft; approve at the manager step |
| Line manager | Approve and send, or return with a comment | Edit quantities; approve an item they submitted |
| Admin | Safety stock and overstock line in days of stock, holding-cost rate, approval threshold, what the agent may send on its own, the mailbox | — |

| What | Who approves |
|---|---|
| Store notices, notes to the line manager | The agent, if the admin's rule allows; otherwise the operator |
| Purchase order up to the automatic limit ($700 in the demo) | The agent, if the admin's rule allows |
| Purchase order up to $1,000 | Operator |
| Purchase order over $1,000, store moves, the overstock list | Operator, then line manager |
| Answers to suppliers and stores | A person always writes them |

Store delivery notices wait until their purchase order has been sent. When the operator passes items to the line manager, the manager gets one email listing them about 30 s after the last hand-off (`MANAGER_NOTICE_DELAY_S`); signing off stays in the app. Every action is in the audit log. For a demo, the admin can turn on one-click switching between the three demo accounts (Settings → Team); every switch is logged, and it should stay off on a shared server.

## The screens

- **Home** reads left to right in four columns: 1 *Your stock count* (what the Excel held, and each store's items that run out or are getting low), 2 *Will run out* (one card per alert: item, store, run-out day, days left and the action; a click opens the details with the four-number chain, the working, two charts, the options and Approve), 3 *Replenishment plan* (store moves by sending store, then supplier orders), 4 *Pending approval* (the emails waiting for this person). Colours follow the stock status everywhere: red will run out, amber below safety stock, green healthy, blue overstocked; a store move is green with a two-way arrow and a supplier order violet with a parcel, on Home and in the Inbox. The chat box under the columns suggests questions about this plan's own items and suppliers. In December a holiday scene sits behind the title (`web/src/components/holiday.tsx`): snow that moves aside for the pointer, ornaments that swing and spin, and a 3D Santa (`web/src/components/winter3d.ts`, modelled in code with three.js, no downloaded model) who follows the pointer, waves and spins when dragged. A click on him opens *Ask Santa*: each question opens the chat and the agent answers it there, or he takes the sleigh with two reindeer and drops a present on every column. A new plan sends the sleigh, and an email approved anywhere flies into the sack (Home and Inbox). The snowflake button turns the scene off (remembered in the browser), and reduced motion stops the movement. The 3D icons are from the Figma Community file *3D Icon Pack | Christmas | Happy New Year* (free for personal and commercial use), in `web/public/xmas`; the sign-in picture (`login-scene.webp`) was generated with Figma AI, and the sleigh flies over it to the chimney. Rep, the sign-in beaver, is modelled in code too (`web/src/components/rep3d.ts`): he follows the pointer, reads the username as it is typed, covers his eyes for the password, shakes his head at a wrong one and jumps on success. When the last email that needs a person is approved in the Inbox (or from the link `/inbox#finale`), a finale plays: frost on the screen, the sleigh crosses the moon and drops the approved emails into the town, which lights up, then the run's own numbers and *The routine runs itself. You decide the exceptions.* The music box plays *Silent Night* (Franz Gruber, 1818, public domain), synthesised in the browser (`web/src/components/musicbox.ts`), no audio file. At the end a QR code invites the room to a game (*Play with the class* in Ask Santa opens it too): on `/live` the big screen shows an empty store shelf and the QR code; phones open `/play` with no sign-in and get a made-up name such as *Frosty Penguin*; after a 3-2-1 every tap sends a box, the shelf fills, and when it is full there are fireworks and the three fastest elves. The goal is 120 boxes per player and at least 1,000 (about 20 seconds when everyone taps, whether 10 or 100 play; longer in a small room); at most 15 taps a second count per phone. The server keeps only numbers, in memory (`api/main.py`, *the class game*). The presenter can add a cameo for the end (*Cameo* on `/live`, `web/src/components/cameo.tsx`): a photo pops into the middle with a comic speech bubble (*Amazing!* by default), then takes Rep's corner, while the music box plays *Jingle Bells* (James Lord Pierpont, 1857, public domain) or a song file the presenter picks. The photo, the words and the music switch are set once and kept on the server in `data/cameo/` (not in the code, and only signed-in people can see them), so every big screen shows them; a song file stays in the presenter's browser. The music always plays to its end (a new round does not cut it off) and can be switched off.
- **Inbox** has *To do* (grouped, each group with its own colour band and icon: orders to suppliers, store moves, replies, other emails), *Waiting on others*, *Done* (an audit log: each row says which rule sent it or who approved it) and *Problems* (failed sends, unmatched replies). Each email shows its **approval chain** under the title: who has approved (green check), whose turn it is, who signs next and who receives it. *Tell the agent…* rewrites the wording; quantities and dates stay locked by the number check.
- **Data** shows a stock health bar for all positions (it grows in and the counts count up); the SKUs, each with how many stores will run out, are getting low or are overstocked, most urgent first (a SKU opens its details: sales in green and the XGBoost forecast in violet, a store picker that redraws both charts, and a store table with status pills, a days-left bar and the moves with what each saves); the stores in one sortable table (a row opens that store's SKUs); the suppliers; and the forecasts scored on past sales.
- **Settings** opens with four figures at a glance (what goes out on its own, when the line manager signs off, safety stock, the mailbox), then cards: what the agent may do alone (with a master switch), who approves what (as chips: the agent, the operator, then the line manager), email, original files, planning, team and history.

## Shared forecast feed

At company scale the forecast is made centrally (all item-store series, e.g. the 30,490 M5 series) and planners each look after their own stores. The forecasting side sends the forecast once through the API; planners then upload only their stock count, and each run takes the feed's rows for the items and stores in it. A workbook that has its own forecast sheet still uses it.

```bash
python scripts/push_forecast.py data/sample_forecast.parquet --user admin    # CSV, CSV.gz or Parquet; admin only
```

`POST /api/forecasts` (admin) replaces the feed, `GET /api/forecasts` describes it, `DELETE /api/forecasts` removes it. Columns: `item_id, store_id, date, forecast_units` and optionally `model, actual_units`. The feed is one Parquet file next to the database (`data/forecast_feed/`, git-ignored). `data/make_feed_demo.py` splits the sample into `sample_forecast.parquet` and `sample_stock_only.xlsx`; the stock-only upload gives exactly the same plan as the full sample workbook.

Scale test (dummy data for every FOODS item in all 10 stores, 14,370 item-store series, 5.6 million forecast rows with 24 weeks of backtest for two models): the feed uploads in 3 s and is stored in 19.5 MB; a California planner's stock count (4 stores, 5,748 series) uploads in 1 s and plans in 21 s.

## Dates, original files and operations numbers

**Dates.** A stock count more than 30 days old (the M5 sample is from 2016-03-31) is planned as if it were taken today: every date in the file moves forward by the same number of days, and Home says so. Orders are placed today; the supplier's price is never changed.

**Original files.** Every email sent or received (as `.eml`) and every attachment is kept as it was in `data/files/` (git-ignored), filed under its purchase order with a SHA-256 fingerprint; the Inbox shows them per order and downloads them one by one or as a zip. Excel, CSV and PDFs with a text layer attached to a supplier reply are read and compared with the order (no OCR: scans and photos are kept for a person). A confirmation without a document on an order above a set amount gets an automatic request for one.

**Operations numbers** (`/api/insights`). Messages sent by the agent, straight-through rate (sent by the agent or approved exactly as written), drafts edited, rejected or returned, median decision times, supplier reply times and intents, fields matched automatically per upload, and an estimate of hours saved.

## Safety checks

- A new run closes the open drafts of earlier runs. The same order or notice is never sent twice; a changed order for a week whose order already went out gets its own number (e.g. PO-…-SUP-A-2) and waits for a person.
- Two people acting on the same item at once: only one gets through. Edits keep every number of the draft in its place (wording only).
- Uploads: blank required cells, unreadable numbers or dates, duplicate rows and several store teams without a store column are stopped with row numbers; dates like 31/03/2016, 2016年3月31日 or 20160331 are read.
- Text from uploaded files is escaped in the app and in emails, IDs must be plain codes, and spreadsheet formulas in attachments are sent as text.
- Reject and Return only work on items that are still open; rejecting an order also rejects its store notices.
- If the language model is unavailable, the app says so, supplier replies are read by keyword rules, and nothing they trigger is sent automatically.
- A reply from an address other than the supplier's is kept for a person and changes nothing.
- A reply with words aimed at the agent ("ignore your previous instructions", "note to the AI", 忽略…指令) is never followed: its summary starts "Contains instructions to the agent (ignored)" and every follow-up waits for a person.
- A delivery date the supplier didn't write is never sent to the stores; after 5 wrong passwords each try waits 30 s; a workbook that unpacks to more than 400 MB is refused.
- A test copy of the database (`APP_DB`) keeps its own outbox and original files, never the repo's.

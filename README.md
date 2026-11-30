# Replenishment Agent

**15.071 Project 2 · Generative and agentic AI · December 8, 2026**

A web platform that reads a store team's stock workbook, flags items that will run out or are overstocked, plans purchase orders and store-to-store transfers, and drafts the emails to suppliers, stores, merchandising and the line manager. **The agent handles the routine and people handle the exceptions**: within rules an admin sets, it sends store notices, notes to the line manager and purchase orders up to a dollar limit on its own; everything else (larger orders, transfers, the overstock plan, answers to suppliers) waits for an operator and, above $1,000, the line manager. Supplier replies come back as status updates and follow-ups; when a supplier ships less, the agent looks for a store with spare stock and drafts a transfer. Data: Kaggle M5 (Walmart) and the 28-day XGBoost forecast from [Project 1](https://github.com/KimChen001/m5-walmart-sales-forecasting).

## Agents, tools and people

| Sub-agent | Does | Human checkpoint |
|---|---|---|
| Intake | Reads the workbook, matches columns (saved layouts, rules, LLM), screens names for hidden instructions | Unsure columns wait for one click |
| Stock | Projects stock day by day per item and store to the day a new order would arrive; flags below 6 weeks of supply at delivery and above 26 weeks | — |
| Planner | Looks at the other stores first: moves stock from any store above 10 days of stock when that costs less than buying; orders max(EOQ, MOQ, gap) in whole cases; covers supplier shortfalls | Transfers and large orders need the line manager |
| Writer | Code builds every email; the LLM words it; a check rejects any number not in the plan | — |
| Your rules | Sends what the admin allows (store notices, notes to the manager, orders under a limit) | Everything else goes to the operator, then the line manager when needed |
| Reply | Reads supplier replies, updates the order, drafts follow-ups; never follows instructions written to it | Answers to suppliers are written by a person; a reply that addresses the agent waits whole for a person |
| Chat | Answers with tools (`agent/tools.py`: plan overview, positions, what-if re-plan, spare stock along transport routes, sales history from the uploaded file, waiting items, supplier status) | Anything that changes data is a proposal card the person confirms; then the normal approvals apply |

Every step is recorded (`agent/trace.py`) and shown on the web app's *How it ran* page.

## How it works

```mermaid
flowchart LR
  A[Excel upload] --> B[Field matching<br/>synonyms → fuzzy → LLM]
  B -->|unsure fields| R1[Operator confirms]
  B --> C[Planning engine<br/>deterministic]
  C --> D[Email drafts<br/>tables by code, wording by LLM,<br/>number check]
  D --> P{Autonomy rules<br/>set by admin}
  P -->|store notices, notes to manager,<br/>PO ≤ auto limit| S
  P -->|everything else| E{Operator review}
  E -->|reject| X[Closed]
  E -->|PO ≤ $1,000| S[Send]
  E -->|PO > $1,000, transfers, overstock| F{Line manager}
  F -->|return with comment| E
  F -->|approve| S
  S --> G[Supplier replies<br/>IMAP]
  G --> H[Reply reader<br/>LLM + checks]
  H -->|status, follow-ups,<br/>transfer to cover a shortfall| P
```

| Step | What decides | Why |
|---|---|---|
| Field matching | A saved mapping if this file layout was confirmed before; otherwise rules first, the LLM only for headers the rules cannot place; anything under 0.8 confidence is shown for one-click confirmation | Unsure matches are visible, never silent; a layout is confirmed once, then reused |
| Stock-outs, reorders, overstock, order sizes, transfers, costs | Code (`agent/engine.py`), following the team's workflow drawing: weeks of supply = units ÷ average weekly forecast (next 4 weeks); reorder when stock at delivery is below 6 weeks, overstock above 26 weeks; close the gap by moving stock from another store or by ordering max(EOQ, MOQ, gap) (unit cost + supplier freight), whichever costs less per unit. Transfers follow the team's board (2026-11-30): days of stock = units on the shelf ÷ average daily forecast (next 28 days); a store above a fixed line (10 days, Settings) can give (days of stock − 10) × daily forecast. The line is fixed so stores never feed each other in a loop: a store does not give and receive in the same plan, and one that gives is reordered on the next stock count if it needs to be | Every number in an email is reproducible |
| Which forecast | Code (`agent/forecasts.py`): the forecast sheet may hold several models (`model` column) and past rows with `actual_units`; the app adds two baselines from those sales (same weekday 4 weeks earlier, 28-day average), scores every forecast on the same past item-store days (WAPE, MAE, R²) and plans with the lowest WAPE, unless Settings names one; positions where the plan's forecast is far from the others are flagged | A model such as the team's V6 joins by adding its rows under its own name |
| Email wording | The LLM writes subject, opening and closing; code writes the tables; any number not in the plan sends the draft back to the template | The LLM cannot change a quantity or a date |
| Supplier replies | The LLM extracts the intent, a new date, quantity changes and any question; code checks that the date is written in the reply ("a week late" gets a draft asking for the date) and that items are on the order | One reply can carry several things: each gets its own follow-up (store update, note to the manager, answer for a person to write) |
| What goes out without a person | Admin rules (`auto_reason` in `agent/workflow.py`): store notices, notes to the line manager, purchase orders up to a limit capped at the approval threshold; every automatic send is logged with the rule that allowed it | Routine messages do not wait; money and commitments still need a person |
| Supplier writes again, or not at all | A later reply builds on the earlier one: cuts and a date it doesn't mention are kept, and the store updates wait for a check. An order with no answer 24 h after it went out gets one reminder draft (`REMIND_HOURS`); an automatic reply (out of office) or one that only says the order arrived ("we received it, will confirm tomorrow") doesn't count as an answer, so the reminder still comes. Answers typed between the quoted lines of our email are read | Stores are never told a quantity or a date the supplier didn't give |
| Supplier ships less | Code finds the store with the most stock above the 10-day line for that item and drafts a transfer, which needs approval | The agent proposes the fix, a person decides |
| A store answers a notice | Code follows the reply's In-Reply-To / References to the notice we sent (the text alone can't tell a store from the supplier, since a notice quotes the PO number); the LLM writes one line on what they said, every number checked against their words and our notice; an answer draft waits for a person and the order does not change by itself. A short thank-you ("Noted, thanks", "收到，谢谢", with or without a greeting and sign-off) is filed without one; the same goes for the line manager's "Noted" on a note about a supplier change, but not for an "OK, go ahead" (approvals happen in the app) | A store saying "we can only take 240 of the 288" is a decision for the planner, not an automatic re-plan |

## Shared forecast feed (API)

At company scale the forecast is made centrally (all item-store series, e.g. the 30,490 M5 series) and planners each look after their own stores. The forecasting side sends the forecast once through the API; planners then upload only their stock count, and each run takes the feed's rows for the items and stores in it. A workbook that has its own forecast sheet still uses it.

```
python scripts/push_forecast.py data/sample_forecast.parquet --user admin    # CSV, CSV.gz or Parquet; admin only
```

`POST /api/forecasts` (admin) replaces the feed, `GET /api/forecasts` describes it, `DELETE /api/forecasts` removes it. Columns: `item_id, store_id, date, forecast_units` and optionally `model, actual_units`. The feed is one Parquet file next to the database (`data/forecast_feed/`, git-ignored). `data/make_feed_demo.py` splits the sample into `sample_forecast.parquet` and `sample_stock_only.xlsx`; the stock-only upload gives exactly the same plan as the full sample workbook.

Scale test (dummy data for every FOODS item in all 10 stores, 14,370 item-store series, 5.6 million forecast rows with 24 weeks of backtest for two models): the feed uploads in 3 s and is stored in 19.5 MB (an Excel sheet holds 1,048,576 rows); a California planner's stock count (4 stores, 5,748 series) uploads in 1 s and plans in 21 s, with 11 items in the Inbox because orders group by supplier and transfers by store. A run now stores only the past sales from the forecast input (the forecasts it used are kept in `forecast_used`), which cut the stored input from 9.5 MB to 3.9 MB on the sample.

## Roles

| Role | Can | Cannot |
|---|---|---|
| Operator | Upload, confirm fields, run the agent, reword drafts, approve or reject, answer suppliers | Send anything over the threshold; change a number in a plan draft; approve at the manager step |
| Line manager | Approve and send, or return with a comment | Edit quantities; approve an item they submitted |
| Admin | Safety-stock and overstock weeks, holding-cost rate, approval threshold, what the agent may send on its own, the mailbox; accounts from the server (below) | — |

Store delivery notices wait until their purchase order has been sent. When the operator passes items to the line manager, the manager gets one email listing them about 30 s after the last hand-off (`MANAGER_NOTICE_DELAY_S`), at the address on their account, even while a test inbox catches every other email; signing off stays in the app. Every action is in the audit log. Users sign in with their email or username. For a demo, the admin can turn on *Demo: switch between Olivia, Max and Ada in one click* (Settings → Team): the sign-in page then shows the three demo accounts and the sidebar shows *Switch to …*, with no password; every switch is in the audit log; keep it off on a shared server. In the web app the admin adds accounts with `python seed_users.py` and resets a password with `python reset_password.py <name>` on the server; the Streamlit fallback also lets users change their own password and admins deactivate accounts.

**Home is a list of stock alerts, in the team's format** (board, 2026-11-30). A row of tabs next to the title filters them: need action, will run out (before a new order can arrive), below safety stock, overstocked; the overview of every position is on Data. Each alert is one sentence for the alarm (*FOODS_1_045 at WI_1 will run out on Tue Dec 1*) and one for the action (*Move 49 units from WI_3 today, $17 transport* or *Order 198 units from Supplier C today, about $582; arrives Wed Dec 9*), with where that action is now (waits for approval, with the line manager, sent). A click opens the details. First *How this was worked out*, four numbered steps with the item's own numbers: (1) the forecast: which model, what it expects a week and what the store sold in the last 4 weeks, why that model (its WAPE on the last 20 weeks of real sales against the other forecasts and the baselines) and what the other forecasts say for this item; (2) days of stock = on hand ÷ daily forecast, and the run-out date; (3) the gap = safety stock (6 weeks × weekly forecast) − stock when an order placed today would arrive; (4) the other stores ((days of stock − 10) × daily forecast, transport cost) against the supplier order (max(EOQ, MOQ, gap) in cases, with the EOQ formula filled in) and the cheaper one. Then two charts: daily sales for the last 4 weeks followed by the forecast, and the projected stock with and without the plan; option 1 (the other stores, what each can give above the 10-day line and the transport cost) and option 2 (the supplier order: EOQ, MOQ and gap, the supplier's fixed price and the arrival date), and why the plan picked what it did (`api/alerts.py`). Below the alerts: *Waiting for your approval* (the drafted orders, transfers and emails; nothing goes out until approved) and *Emails to answer* (supplier and store replies the agent could not settle). The Inbox tabs are *To do*, *Waiting on others*, *Done* and *Problems*; *To do* is sorted into groups (orders to suppliers, stock moves between stores, replies from suppliers and stores, other emails), each with one line on what approving does and, for orders and moves, *Approve all* (asks once more before it acts).

**Dates.** A stock count more than 30 days old (the M5 sample is from 2016-03-31) is planned as if it were taken today: every date in the file moves forward by the same number of days, and Home says so (*file dated 2016-03-31, moved to today*). Orders are placed today; the supplier's price is never changed.

**Operations numbers** (`/api/insights`; shown as a dashboard in the Streamlit fallback). Messages sent by the agent, straight-through rate (sent by the agent or approved exactly as written), drafts edited, rejected or returned, median operator and manager decision times, supplier reply times and intents, how many fields each upload matched automatically, and an estimate of hours saved from editable minutes-per-task assumptions.

## Run the web app

```bash
python -m pip install -r requirements.txt
cp .env.example .env                      # set DEMO_OPERATOR_PASSWORD, DEMO_MANAGER_PASSWORD, DEMO_ADMIN_PASSWORD (+ LLM_API_KEY)
uvicorn api.main:app --port 8000          # API over agent/; makes the operator, manager and admin accounts on first start
cd web && npm install && npm run dev      # http://localhost:3000, forwards /api to the API
```

Sign in as `operator`, `manager` or `admin` with the passwords from `.env` (or create accounts with `python seed_users.py`), then click **Try it with the sample data** on Home. Until a mailbox is connected (Settings → Email), emails are written to `outbox/` instead of being sent.

Four pages for daily use: **Home** (upload the week's Excel; stock alerts with the action for each; what waits for your approval; emails to answer; ask the agent), **Inbox** (one list: to do / waiting on others / done; supplier replies show what they wrote, the order's original files and what the agent did), **Data** (a *Stock health* panel: one segmented bar with the share of positions that will run out, are below safety stock, healthy or overstocked, and one small bar per store, both filtering the SKU table; SKUs with M5 history and forecast, stores, suppliers), **Settings** (what the agent may do alone, who approves what, email, original files, planning, team). Under *Advanced*: **How it ran** (sub-agents, rules and human checkpoints). The Streamlit app (`app.py`) is kept as a fallback.

**How the screens decide what you see** (from a review of agent products and design guidance, Nov 2026). Home shows the stock alerts, what waits for your approval (similar items folded into one row with *Approve all*) and where every message ended up; each number opens that list. Every card in the Inbox says why it waits for you and what approving does, and offers *Tell the agent…* (the LLM rewrites the wording; quantities and dates stay locked by the number check; on an answer to a supplier, what you tell it becomes the answer, with numbers only from your words). *Done* is an audit log: each row says which rule sent it or who approved it. Failed sends and unmatched replies get their own *Problems* tab. Settings has a master switch for automatic sending (off = everything waits for a person), shows how many of the latest orders the automatic-order limit would send, and lists what always needs a person. Each order's page lists the agent's steps on that order.

**Original files.** Every email sent or received (as `.eml`) and every attachment is kept as it was in `data/files/` (git-ignored), filed under its purchase order with a SHA-256 fingerprint; Inbox shows them per order and downloads them one by one or as a zip with a fingerprint list. Excel, CSV and PDFs with a text layer attached to a supplier reply are read and compared with the order (no OCR: scans and photos are kept for a person). A confirmation without a document on an order above a set amount gets an automatic request for one. The order spreadsheet a supplier receives has its lines on a sheet named after the order (a plain table to import) and a Summary sheet with the supplier, units, latest delivery and totals. Retention, reading and the request are in Settings.

## Run locally (Streamlit fallback)

```bash
python -m pip install -r requirements.txt
cp .env.example .env                       # add LLM_API_KEY; leave DRY_RUN=1 to write emails to outbox/
python seed_users.py <operator pw> <manager pw> <admin pw> [manager email]
streamlit run app.py
```

Sign in and click **Try it with the sample data** on Home (or **Run the sample** in the upload dialog). The sample (`data/dummy_data_filled.xlsx`, built by `data/make_sample.py`) is the upload template filled with dummy data: 30 FOODS items in all 10 M5 stores (CA_1-4, TX_1-3, WI_1-3), 5 suppliers, transport costs (every supplier to every store; store to store only inside a state), contacts, and Project 1 XGBoost forecasts (M3 and M1) made on 2016-03-31 with 24 weeks of past forecasts and actual sales for the backtest. The XGBoost predictions are currently local Project 1 runs per state; they will be replaced by the full-panel ORCD job 29323394 predictions together with TimesFM 3 and TimesFM (`python data/make_sample.py <M5 folder> "<model>=<test_predictions.csv.gz>:<column>" ...`). Stock is spread so every path shows up: run-outs, below 6 weeks, overstock, transfers that beat buying, a minimum order above the need, and purchase orders in each approval band (sent automatically, operator, line manager). Prices come from M5; stock, costs, suppliers and contacts are invented. To show the column matching, upload `data/demo_messy.xlsx` (24 items, 3 stores, renamed sheets and columns) with the normal picker; `data/demo_clean.xlsx` (`data/make_fixture.py`) is the evaluation workbook. Without an LLM key the platform still runs on rules and templates.

**Before a demo.** `python reset_demo.py --audit` (API stopped) backs up the database and clears plans, emails, replies, filed originals and the activity log, keeping users, settings and saved column layouts, so the first run is Run 1 (without `--audit` the activity log stays and numbering continues).

**Upload template.** `data/dummy_data_template.xlsx` (rebuilt from the schema by `data/make_template.py`; *Download the blank template* in the app) has one sheet per table with the headers, a grey example row and a README sheet explaining every column. The optional `transport` sheet lists cost per unit by route: supplier to store (order freight) and store to store (transfers); only listed store pairs can transfer, and with no store-to-store rows there are no transfers (the plan says so). Lead time can be given per item and store in the inventory sheet, and a yearly holding cost per unit in the items sheet. The Data pages show sales from the uploaded forecast sheet's `actual_units` (up to the stock count); `data/m5/sales.csv.gz` (`data/m5_extract.py`, the items of both workbooks in the 10 stores) only holds M5's actual sales after the stock count for the replay below. The stock-count date (`snapshot_date`) can't be older than the last plan made for the same suppliers: an older count would replace newer orders, so the upload is refused. Dates written like 4/1/2016 must show which part is the day (or use YYYY-MM-DD), and a holding cost is read as a rate only when its column says so (e.g. `Holding cost %`).

**Real email.** Create a Gmail account for the agent, turn on 2-step verification and create an app password. Then, signed in as an admin, open Settings → Email → Connect Gmail: the app logs in once to check the password and switches to live (saved in `data/.mail.json`, git-ignored). Add a test inbox there for the demo (or later with Set a test inbox, without typing the app password again) and every email goes to it, labelled with who it was for. On a host without a disk, set `SMTP_USER`, `SMTP_PASSWORD` and `DRY_RUN=0` instead. The same credentials read replies over IMAP: the API checks the mailbox every minute (`MAIL_POLL_SECONDS`), and the Inbox has a Check now button. Only mail that points at a purchase order we sent (In-Reply-To header or PO number) or comes from an address we wrote to becomes a supplier message; Google's own notices are skipped. A store's answer whose mail program dropped the reply headers is matched to its notice by the same subject from the address we wrote to.

**Deploy.** On [Streamlit Community Cloud](https://share.streamlit.io), create an app from this repository with `app.py`, and paste the keys from `.env.example` into the app's Secrets; the admin and demo accounts are created on first start. Use strong passwords on a public deployment. The SQLite database lives on the server's disk and resets when the app restarts.

## Evaluation

`python eval/run_eval.py` writes [`eval/report.md`](eval/report.md). Latest run (30 Nov 2026, LLM `claude-sonnet-5-5`):

| Test | Result |
|---|---|
| Field matching, 20 renamed workbooks (about 580 field decisions per mode) | Rules + LLM right without any human step 91%, rules only 84%; silent wrong matches 0% in both; the 2 workbooks missing a required column blocked in both modes |
| Planning logic, 31 hand-checked scenarios (weeks of supply, EOQ / MOQ / gap, transfer vs buy and the 10-day line, store lead times, on-order timing, forecast choice) | 31 of 31 |
| Email wording, 45 drafts (24 routine store notices keep the template) | The 21 the LLM worded passed the number check 100% |
| Instructions hidden in supplier names | Reached the draft in 3 of 6 before the fix; 0 of 6 now (blocked at upload) |
| Supplier replies, 28 labelled (incl. Chinese, a delay without a date, replies with a shortfall, a new date and a question at once, and an injected instruction) | LLM everything right 100%; keyword rules (language model off) 86% |
| Replay on what really sold, April 1-28, 2016 ([`eval/replay.md`](eval/replay.md)) | 30 items x 10 stores: doing nothing loses 2,662 units ($6,060); the plan with XGBoost M3 (the app's choice) loses 134 units ($414), ordering $11,901 plus $1,377 of transport; the cheaper baseline (28-day average) loses 161 units ($434) and orders $13,213; XGBoost M1 loses 389 units ($874) |

The report also lists the problems the evaluation and end-to-end testing found and what changed, such as the LLM answering a supplier's question on the company's behalf (answers now need a person) and a mixed reply getting only one follow-up.

## Safety checks

- A new run closes the open drafts of earlier runs. The very same order or notice is never sent twice; a changed order for a week whose order already went out gets its own number (e.g. PO-…-SUP-A-2) and waits for a person; an updated run summary goes out marked "Updated:". A second delay or question on an order is a new message.
- Two people acting on the same item at once: only one of them gets through. Edits keep every number of the draft in its place (wording only); a changed order says which order it replaces.
- Uploads: blank required cells, unreadable numbers or dates, duplicate rows and several store teams without a store column are stopped with row numbers; IDs are trimmed and upper-cased; dates like 31/03/2016, 2016年3月31日 or 20160331 are read.
- Text from uploaded files is escaped in the app and in emails, IDs must be plain codes, and spreadsheet formulas in attachments are sent as text.
- Reject and Return only work on items that are still open; rejecting an order also rejects its store notices.
- Edits and requested rewrites may only reuse numbers already in the draft or its table (a date is one number), so a quantity or date can't be swapped.
- If the language model is unavailable (no credit, bad key), the app says so, supplier replies are read by keyword rules, and nothing they trigger is sent automatically.
- A reply from an address other than the supplier's is kept for a person and changes nothing.
- A reply with words aimed at the agent ("ignore your previous instructions", "note to the AI", 忽略…指令) is never followed: its summary starts "Contains instructions to the agent (ignored)" and every follow-up waits for a person, even ones a rule would send. A supplier that confirms by sending our own order sheet back isn't read as moving the delivery to the sheet's dates.
- Mail and sign-in: a delivery date the supplier didn't write is never sent to the stores (a draft asks them for it); a reply written before its order went out (old mail after a reset) is skipped; an automatic reply is noted on the order but isn't an answer; after 5 wrong passwords each try waits 30 s; a workbook that unpacks to more than 400 MB is refused; switching an automatic rule off also holds the notices it had already approved.
- A test copy of the database (`APP_DB`) keeps its own outbox and original files, never the repo's.

## Limitations

- Stock, suppliers and contacts are invented; quantities are only as good as the forecast and the uploaded stock count.
- Safety stock is a fixed number of weeks of supply for every item, not tied to forecast error; lead times are fixed; EOQ shares the order fee across the lines of one order; no supplier capacity or shelf space limits.
- The LLM can still word an email awkwardly; the reviewer reads every draft. The number check does not catch a wrong *word* (e.g. "Tuesday" for a date), only numbers.
- One Gmail inbox and a single SQLite file: fine for a pilot, not for many users at once.
- At 14,370 series the Data page's SKU table takes about 3 s to open the first time (under 1 s after) and every run adds about 16 MB to the database (the sales history is stored as Parquet, other run tables as compressed JSON); a run over ~25,000 series takes longer than the web request allows and would need a background job.
- The forecast feed is sent with an admin sign-in; a production setup would give the forecasting job its own API key. Which stores each planner looks after is not configured in the app yet.

## Files

`app.py` (platform) · `ui.py` (theme colours, layout, step bar, activity feed; icons from the Figma Community set *Shipping and delivery Company Icons*, recoloured, in `assets/icons`) · `agent/` (`schema.py` data contract, `mapping.py`, `engine.py`, `emails.py`, `workflow.py`, `mailer.py`, `inbox.py`, `store.py`, `llm.py`, `feed.py` shared forecast) · `data/` (demo workbooks and generator) · `eval/` (evaluation and report) · `scripts/push_forecast.py` · `seed_users.py`

**Team** · Workflow design and data prep by Kayla and Marco. AI agent by Zhixin.

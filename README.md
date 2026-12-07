# Replenishment Agent

**15.071 Project 2 · Generative and agentic AI · December 8, 2026**

<p align="center">
  <a href="docs/overview.md"><img src="docs/figures/overview.png" width="49%" alt="The agent in four steps: read the week's stock count with the XGBoost forecast, find what will run out (14 of 300 positions), pick the cheaper fix (a move at $0.25 a unit against $2.91 to order), and people approve the emails; lost sales $6,060 to $659 in the replay"></a>
  <a href="docs/how-it-works.md#what-decides-each-step"><img src="docs/figures/method.png" width="49%" alt="How the plan is computed: days of stock, the 42 and 182 day lines, the move and order costs with EOQ, and who approves what"></a>
</p>

An AI agent reads a store team's weekly stock count, flags the items that will run out or are overstocked, picks the cheaper fix (move stock from another store, or order from the supplier) and drafts every email, while people approve what goes out. Replayed on what really sold in April 2016 (30 items in 10 Walmart stores), the plan cuts lost sales from **2,662 units ($6,060) to 437 ($659)**. In the sample week, moving stock instead of buying saves **$7,461**, and every order over **$1,000** needs two approvals.

**Contents** · [Task and data](#task-and-data) · [What the agent does](#what-the-agent-does) · [Moving stock between stores](#moving-stock-between-stores) · [Results](#results) · [Open questions](#open-questions) · [Run the code](#run-the-code) · [Repository map](#repository-map) · [Limitations](#limitations)

**More** · [Business overview](docs/overview.md) · [How it works](docs/how-it-works.md) · [Run, demo and deploy](docs/run.md) · [Evaluation report](eval/report.md) · [Replay on real sales](eval/replay.md) · [Slides](https://docs.google.com/presentation/d/19_t5o960jBhQr9NBAKs8z3UckDNsAqzk/edit)

## Task and data

| | |
|---|---|
| **Users** | The operator (planner) reviews and approves; the line manager signs off on orders over $1,000, store moves and the overstock list; the admin sets the rules |
| **Input** | The week's Excel stock count: inventory, items, suppliers, transport costs, contacts and a daily forecast ([template](data/dummy_data_template.xlsx)). Any column names: rules match them first, the LLM the rest, and unsure ones wait for one click |
| **Forecast** | XGBoost from [Project 1](https://github.com/KimChen001/m5-walmart-sales-forecasting), 28 days per item and store. Other models join by adding rows; the app scores them all on past sales and plans with the lowest WAPE |
| **Sample** | 30 FOODS items in all 10 M5 stores (CA, TX, WI) and 5 suppliers ([workbook](data/dummy_data_filled.xlsx)). Prices from M5; stock, costs, suppliers and contacts are invented |
| **Output** | Purchase orders, store-to-store moves, delivery notices to stores, an overstock list for merchandising and notes to the line manager, sent as real email |
| **Stack** | Next.js web app, FastAPI, SQLite. LLM `claude-sonnet-5-5` (MIT Parley) for column matching, email wording and reading replies; code computes every number |

## What the agent does

```mermaid
flowchart LR
  A[Excel upload] --> B[Match the columns<br/>rules, then the LLM]
  B -->|unsure| R1[Operator confirms]
  B --> C[Plan<br/>code only]
  C --> D[Draft the emails<br/>LLM wording, number check]
  D --> P{Admin's rules}
  P -->|store notices, small orders| S[Send]
  P -->|everything else| E{Operator}
  E -->|up to $1,000| S
  E -->|over $1,000, store moves,<br/>overstock list| F{Line manager}
  F -->|return with a comment| E
  F -->|approve| S
  S --> G[Supplier replies]
  G --> H[Read by the LLM,<br/>checked by code]
  H -->|status, follow-ups,<br/>a move to cover a shortfall| P
```

| Sub-agent | Does | Human checkpoint |
|---|---|---|
| Intake | Reads the workbook, matches columns, screens names for hidden instructions | Unsure columns wait for one click |
| Stock | Projects stock day by day per item and store to the day a new order would arrive; flags below 42 days of stock and above 182 | — |
| Planner | Moves stock from stores above 10 days of stock when that costs less than buying; otherwise orders max(EOQ, MOQ, gap) in whole cases | Store moves and orders over $1,000 need the line manager |
| Writer | Code builds every table; the LLM words the email; a check rejects any number not in the plan | Every draft is read before it goes out |
| Reply | Reads supplier replies, updates the order and drafts the follow-ups; never follows instructions written to it | Answers to suppliers are written by a person |
| Chat | Answers "why?" and "what if?" from the plan with tools | Anything that changes data is a card the person confirms |

<p align="center"><img src="docs/home.png" width="85%" alt="Home after an upload: four columns, the stock count, the 14 items that will run out, the replenishment plan of 10 store moves and 3 supplier orders, and the emails waiting for approval"></p>

- **Code decides, the LLM words.** Stock-outs, order sizes, moves and costs come from deterministic code (`agent/engine.py`), so every number in an email can be reproduced; the LLM cannot change a quantity or a date.
- **People stay in control.** Each email shows its approval chain: the operator first, then the line manager when needed, then who receives it. Admin rules let routine messages go on their own, and each automatic send is logged with its rule.
- **Every alert shows its math.** Forecast, days of stock, gap and the cheaper fix, with the working one click away ([screens](docs/overview.md#what-a-planner-sees)).

## Moving stock between stores

Each week's plan is a small network problem. Ten stores in three states share stock over store-to-store lanes inside each state, and five suppliers deliver to the stores with lead times of 3 to 10 days. A shortfall can be covered by a move that arrives the next day or by an order that arrives after its lead time, and the agent takes whichever costs less per unit.

<p align="center"><img src="docs/figures/network.png" width="100%" alt="The sample week as a network: three state panels with each store as a card of 30 squares, one per item, coloured by stock health; arcs between stores sized by units moved and labelled with units and transport cost; 6,493 units on 16 lanes for $3,380 against $10,841 to buy, and 2,982 units in 3 supplier orders"></p>

In the sample week the plan moves **6,493 units of 26 items on 16 lanes** (67 move lines) for $3,380 of transport, against $10,841 to buy the same units, and orders 2,982 units from 3 suppliers for $4,314. How the moves are chosen (`agent/engine.py`):

- **Who can give.** A store holding more than 10 days of stock of an item can give the rest, (days of stock − 10) × daily demand.
- **Who receives first.** Items that run out before an order could arrive come first, then the rest by sales at risk.
- **Which donor.** The cheapest lane first, and only when transport costs less than buying.
- **How much.** The whole gap when the donors hold enough; otherwise only the part that the smallest order (EOQ or the supplier minimum) would not cover.
- **No loops.** A store never gives and receives the same item in one plan, so stores cannot feed each other back and forth.

This is a greedy rule, item by item, with transport priced per unit. It is easy to check by hand (31 of 31 scenarios), but it is not an optimal solution; see [Open questions](#open-questions).

## Results

`python eval/run_eval.py` writes the [evaluation report](eval/report.md); last run 30 Nov 2026 with `claude-sonnet-5-5`.

| Test | Result |
|---|---|
| Column matching, 20 renamed workbooks | Right without a human step: **91%** with the LLM, 84% with rules only; **0%** silent wrong matches in both |
| Planning logic, 31 hand-checked scenarios | **31 of 31** |
| Email wording, 21 drafts worded by the LLM | **100%** passed the number check |
| Instructions hidden in supplier names | Reached a draft in 3 of 6 before the fix; **0 of 6** now (blocked at upload) |
| Supplier replies, 28 labelled (Chinese, a delay without a date, mixed replies, an injected instruction) | LLM **100%** everything right; keyword rules 86% |

[Replay](eval/replay.md) on the sales that really happened, April 1–28, 2016, 30 items in 10 stores. Each day a sale the shelf cannot cover is lost; orders arrive after their lead time, moves the next day.

<p align="center"><img src="docs/figures/replay.png" width="100%" alt="Replay, April 1 to 28, 2016: doing nothing loses $6,060; planning with our XGBoost forecast loses $659 and spends $7,694; the same weekday 4 weeks ago loses $602 and spends $8,618; the 28-day average loses $580 and spends $8,728; the same rules fed the actual sales still lose $318"></p>

| Plan | Sales lost | Ordered + transport |
|---|---:|---:|
| Do nothing | 2,662 units ($6,060) | $0 |
| **Plan with XGBoost** (the app's choice) | **437 units ($659)** | **$7,694** |
| Plan with the same weekday 4 weeks ago | 410 units ($602) | $8,618 |
| Plan with the 28-day average | 407 units ($580) | $8,728 |
| Same rules, fed the actual sales (a reference, not a plan) | 174 units ($318) | $8,209 |

All three forecasts cut lost units by about 84% (lost dollars by about 90%). XGBoost, chosen for the lowest WAPE in the backtest, spends the least on orders and transport but loses 27 to 30 units more than the two baselines; within four weeks, moves that arrive the next day matter as much as the forecast. Even a perfect forecast still loses $318 under the same rules, so better decisions, not only a better forecast, would close the rest of the gap.

## Open questions

The agent uses fixed rules and a greedy choice, with no optimisation solver and no reinforcement learning. These are the questions the prototype raises, not things it does:

1. **Plan the whole network at once.** Pose each week as one min-cost flow or integer program over all items, lanes and suppliers, with truck trips priced per stop instead of per unit, case packs, supplier minimums and shelf space, and measure how far the greedy plan is from the optimum.
2. **Safety stock from forecast uncertainty.** Replace the fixed 42 days with a service level per item, using quantile forecasts or the backtest errors, in a stochastic or robust version of the same problem.
3. **Learn the decision rule.** The replay (`eval/replay.py`) is a day-by-day simulator on real sales. It could serve as the environment for a learned or learning-guided policy (reinforcement learning, or tuning the 10-day give line and the 42-day safety stock), judged on the $318 that a perfect forecast still loses.
4. **Route the moves.** Turn the moves into vehicle routes (pickup and delivery between stores) and test the plan at the full M5 scale of 30,490 item-store series, where the Project 1 forecast was benchmarked.
5. **Earn autonomy from the log.** The activity log records every approval, return and automatic send; learn from it when a message can go out without a person, instead of fixed dollar limits.

## Run the code

Tested with Python 3.13 and Node 24.

```bash
git clone https://github.com/KimChen001/m5-replenishment-agent.git
cd m5-replenishment-agent
python -m pip install -r requirements.txt
cp .env.example .env                      # demo passwords; LLM_API_KEY is optional
uvicorn api.main:app --port 8000          # makes the operator, manager and admin accounts on first start
cd web && npm install && npm run dev      # http://localhost:3000
```

Sign in as `operator`, `manager` or `admin` with the passwords from `.env`, then click **Try it with the sample data** on Home. Until a mailbox is connected (Settings → Email), emails are written to `outbox/`. Without an LLM key the app still runs on rules and templates. Demo reset, the upload template, real email and deployment are in [Run, demo and deploy](docs/run.md).

## Repository map

| Path | Contents |
|---|---|
| [`agent/`](agent) | Planning engine (`engine.py`), column matching, forecasts, emails and the number check, approvals (`workflow.py`), mail, reply reading, chat tools |
| [`api/`](api) | FastAPI service the web app calls |
| [`web/`](web) | Next.js web app: Home, Inbox, Data, Settings |
| [`data/`](data) | Upload template, sample and demo workbooks with their generators, M5 sales for the replay |
| [`eval/`](eval) | Evaluation script, report, replay on real sales |
| [`deploy/`](deploy) · [`scripts/`](scripts) | Server set-up and push; sending a shared forecast feed |
| `seed_users.py` · `reset_password.py` · `reset_demo.py` | Accounts and the demo reset |
| `app.py` · `ui.py` · [`assets/`](assets) | Streamlit fallback of the platform |
| [`video/`](video) | Scripts that recorded an early demo video |
| [`docs/`](docs) | Business overview, how it works, run and deploy, early design mockups; [`docs/figures`](docs/figures) holds the figures above |

## Limitations

- Stock, suppliers and contacts are invented; plans are only as good as the forecast and the stock count uploaded.
- Safety stock is a fixed 42 days of stock for every item, not tied to forecast error; lead times are fixed; no supplier capacity or shelf space limits.
- The number check catches a wrong number, not a wrong word (e.g. "Tuesday" for a date); the reviewer still reads every draft.
- One Gmail inbox and one SQLite file suit a pilot, not many users at once; a run over about 25,000 item-store series would need a background job.

**Team** · Workflow design and data prep by Kayla and Marco. AI agent by Zhixin. Forecast: Zhixin's XGBoost from Project 1.

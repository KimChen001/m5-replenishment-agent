# Replenishment Agent

**15.071 Project 2 · Generative and agentic AI · December 8, 2026**

<p align="center">
  <a href="docs/overview.md"><img src="docs/project-overview.png" width="49%" alt="Slide 1: the business needs, and what the AI agent does"></a>
  <a href="docs/overview.md#how-it-works"><img src="docs/how-it-works.png" width="49%" alt="Slide 2: check stock, sort each item, pick the cheaper fix, approve and send"></a>
</p>

An AI agent reads a store team's weekly stock count, flags the items that will run out or are overstocked, picks the cheaper fix (move stock from another store, or order from the supplier) and drafts every email, while people approve what goes out. Replayed on what really sold in April 2016 (30 items in 10 Walmart stores), the plan cuts lost sales from **2,662 units ($6,060) to 437 ($659)**. In the sample week, moving stock instead of buying saves **$7,461**, and every order over **$1,000** needs two approvals.

**Watch** · [2-minute video](https://drive.google.com/file/d/18OYltx1dgPhybEX0NQdyqoH4iT1dF-IL/view) · [Slides](https://docs.google.com/presentation/d/19_t5o960jBhQr9NBAKs8z3UckDNsAqzk/edit)

**Contents** · [Task and data](#task-and-data) · [What the agent does](#what-the-agent-does) · [Results](#results) · [Run the code](#run-the-code) · [Repository map](#repository-map) · [Limitations](#limitations)

**More** · [Business overview](docs/overview.md) · [How it works](docs/how-it-works.md) · [Run, demo and deploy](docs/run.md) · [Evaluation report](eval/report.md) · [Replay on real sales](eval/replay.md)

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

## Results

`python eval/run_eval.py` writes the [evaluation report](eval/report.md); last run 30 Nov 2026 with `claude-sonnet-5-5`.

| Test | Result |
|---|---|
| Column matching, 20 renamed workbooks | Right without a human step: **91%** with the LLM, 84% with rules only; **0%** silent wrong matches in both |
| Planning logic, 31 hand-checked scenarios | **31 of 31** |
| Email wording, 21 drafts worded by the LLM | **100%** passed the number check |
| Instructions hidden in supplier names | Reached a draft in 3 of 6 before the fix; **0 of 6** now (blocked at upload) |
| Supplier replies, 28 labelled (Chinese, a delay without a date, mixed replies, an injected instruction) | LLM **100%** everything right; keyword rules 86% |

[Replay](eval/replay.md) on the sales that really happened, April 1–28, 2016, 30 items in 10 stores:

| Plan | Sales lost | Ordered + transport |
|---|---:|---:|
| Do nothing | 2,662 units ($6,060) | $0 |
| **Plan with XGBoost** (the app's choice) | **437 units ($659)** | **$7,694** |
| Plan with the same weekday 4 weeks ago | 410 units ($602) | $8,618 |
| Plan with the 28-day average | 407 units ($580) | $8,728 |

All three forecasts save about 84% of the lost sales. XGBoost, chosen for the lowest WAPE in the backtest, spends the least on orders and transport but loses 27 to 30 units more than the two baselines; within four weeks, moves that arrive the next day matter as much as the forecast.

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
| [`video/`](video) | How the project video was made |
| [`docs/`](docs) | Business overview, how it works, run and deploy, early design mockups |

## Limitations

- Stock, suppliers and contacts are invented; plans are only as good as the forecast and the stock count uploaded.
- Safety stock is a fixed 42 days of stock for every item, not tied to forecast error; lead times are fixed; no supplier capacity or shelf space limits.
- The number check catches a wrong number, not a wrong word (e.g. "Tuesday" for a date); the reviewer still reads every draft.
- One Gmail inbox and one SQLite file suit a pilot, not many users at once; a run over about 25,000 item-store series would need a background job.

**Team** · Workflow design and data prep by Kayla and Marco. AI agent by Zhixin. Forecast: Zhixin's XGBoost from Project 1.

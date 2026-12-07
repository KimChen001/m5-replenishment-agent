# Run, demo and deploy

[← README](../README.md) · [Business overview](overview.md) · [How it works](how-it-works.md) · [Evaluation report](../eval/report.md)

## Contents

1. [Run the web app](#run-the-web-app)
2. [The sample and demo workbooks](#the-sample-and-demo-workbooks)
3. [Before a demo](#before-a-demo)
4. [Upload template](#upload-template)
5. [Real email](#real-email)
6. [Deploy](#deploy)
7. [Streamlit fallback](#streamlit-fallback)

## Run the web app

Tested with Python 3.13 and Node 24.

```bash
python -m pip install -r requirements.txt
cp .env.example .env                      # set DEMO_OPERATOR_PASSWORD, DEMO_MANAGER_PASSWORD, DEMO_ADMIN_PASSWORD (+ LLM_API_KEY)
uvicorn api.main:app --port 8000          # API over agent/; makes the operator, manager and admin accounts on first start
cd web && npm install && npm run dev      # http://localhost:3000, forwards /api to the API
```

Sign in as `operator`, `manager` or `admin` with the passwords from `.env` (or create accounts with `python seed_users.py`), then click **Try it with the sample data** on Home. Until a mailbox is connected (Settings → Email), emails are written to `outbox/` instead of being sent. Without an LLM key the app still runs on rules and templates.

## The sample and demo workbooks

| File | What it is |
|---|---|
| [`data/dummy_data_filled.xlsx`](../data/dummy_data_filled.xlsx) | The sample (`data/make_sample.py`): the upload template filled with dummy data, 30 FOODS items in all 10 M5 stores (CA_1-4, TX_1-3, WI_1-3), 5 suppliers, transport costs (every supplier to every store; store to store only inside a state), contacts, and the Project 1 XGBoost forecast made on 2016-03-31 with 24 weeks of past forecasts and actual sales for the backtest |
| [`data/demo_messy.xlsx`](../data/demo_messy.xlsx) | 24 items in 3 stores with renamed sheets and columns, to show the column matching |
| [`data/demo_clean.xlsx`](../data/demo_clean.xlsx) | The evaluation workbook (`data/make_fixture.py`) |
| `data/m5/sales.csv.gz` | M5's actual sales after the stock count, for the [replay](../eval/replay.md) (`data/m5_extract.py`) |

Stock in the sample is spread so the main paths show up: run-outs, items below 42 days of stock, overstock, and moves that beat buying. Its three purchase orders are each above $1,000, so all three wait for the line manager (smaller orders are sent automatically up to $700 or approved by the operator up to $1,000). Prices come from M5; stock, costs, suppliers and contacts are invented.

To rebuild the sample with other forecasts, pass one or more model files; the app adds two baselines and plans with the lowest WAPE:

```bash
python data/make_sample.py <M5 folder> "XGBoost=<test_predictions.csv.gz>:<column>" ...
```

## Before a demo

```bash
python reset_demo.py --audit      # with the API stopped
```

Backs up the database and clears plans, emails, replies, filed originals and the activity log, keeping users, settings and saved column layouts, so the first run is Run 1. Without `--audit` the activity log stays and numbering continues.

## Upload template

[`data/dummy_data_template.xlsx`](../data/dummy_data_template.xlsx) (rebuilt from the schema by `data/make_template.py`; *Download the blank template* in the app) has one sheet per table with the headers, a grey example row and a README sheet explaining every column.

- The `transport` sheet is required: it lists cost per unit by route, supplier to store (order freight) and store to store (moves). Only listed store pairs can move stock; with no store-to-store rows there are no moves, and the plan says so.
- Lead time can be given per item and store in the inventory sheet, and a yearly holding cost per unit in the items sheet.
- The Data page shows sales from the forecast sheet's `actual_units`, up to the stock count.
- The stock-count date (`snapshot_date`) can't be older than the last plan made for the same suppliers: an older count would replace newer orders, so the upload is refused.
- Dates written like 4/1/2016 must show which part is the day (or use YYYY-MM-DD), and a holding cost is read as a rate only when its column says so (e.g. `Holding cost %`).

## Real email

1. Create a Gmail account for the agent, turn on 2-step verification and create an app password.
2. Signed in as an admin, open Settings → Email → Connect Gmail. The app logs in once to check the password and switches to live (saved in `data/.mail.json`, git-ignored).
3. For a demo, add a test inbox there (or later with *Set a test inbox*, without typing the app password again): every email goes to it, labelled with who it was for.

On a host without a disk, set `SMTP_USER`, `SMTP_PASSWORD` and `DRY_RUN=0` instead. The same credentials read replies over IMAP: the API checks the mailbox every minute (`MAIL_POLL_SECONDS`), and the Inbox has a *Check now* button. Only mail that points at a purchase order we sent (In-Reply-To header or PO number) or comes from an address we wrote to becomes a supplier message; Google's own notices are skipped. A store's answer whose mail program dropped the reply headers is matched to its notice by the same subject from the address we wrote to.

## Deploy

**A small Linux server** (AWS Lightsail or EC2, Ubuntu 24.04, 1-2 GB). From the laptop, in Git Bash:

```bash
bash deploy/push.sh <public-ip> <path-to-key.pem>
```

`push.sh` copies the latest commit (`git archive HEAD`, so commit first) and the local secrets (`.env`, the mailbox settings) to the server over SSH, then runs [`deploy/setup.sh`](../deploy/setup.sh), which installs or updates Node, the Python packages, Caddy for HTTPS and two systemd services (API and web app). The site is served at `https://<ip-with-dashes>.sslip.io`. Nothing secret is in git. Use strong passwords on a public server, and keep one-click account switching off (Settings → Team).

**Streamlit Community Cloud** (the fallback app only). Create an app from this repository with `app.py` and paste the keys from `.env.example` into the app's Secrets; the admin and demo accounts are created on first start. The SQLite database lives on the server's disk and resets when the app restarts.

## Streamlit fallback

The first version of the platform, kept as a fallback:

```bash
python -m pip install -r requirements.txt
cp .env.example .env                       # add LLM_API_KEY; leave DRY_RUN=1 to write emails to outbox/
python seed_users.py <operator pw> <manager pw> <admin pw> [manager email]
streamlit run app.py
```

Sign in and click **Try it with the sample data** on Home (or **Run the sample** in the upload dialog). `ui.py` holds its colours, layout, step bar and activity feed; its icons come from the Figma Community set *Shipping and delivery Company Icons*, recoloured, in `assets/icons`.

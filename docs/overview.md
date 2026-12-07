# Business overview

[← README](../README.md) · [How it works](how-it-works.md) · [Run, demo and deploy](run.md) · [Evaluation report](../eval/report.md)

![Slide 1: the business needs (see problems early, fix shortfalls at the lowest cost, make planners faster) and what the AI agent does](project-overview.png)

Store planners check stock item by item, decide what to reorder and write the emails by hand. Our agent does the routine part every week: it reads the stock count, projects every item at every store forward with the Project 1 forecast, finds the cheaper fix for each shortfall and drafts the emails, while a planner and a line manager approve what goes out. Replayed on what really sold in April 2016, it cuts lost sales from $6,060 to $659 for 30 items in 10 stores.

## Contents

1. [The business need](#the-business-need): what planners need from the tool
2. [How it works](#how-it-works): check stock, sort, pick the cheaper fix, approve and send
3. [What a planner sees](#what-a-planner-sees): the screens, step by step
4. [Results](#results): the evaluation and the replay
5. [Next steps](#next-steps): from a weekly prototype to a live pilot

## The business need

1. **See problems early.** Which item runs short or piles up, where, and when.
2. **Fix shortfalls at the lowest cost.** Move stock between stores, or order from the supplier, whichever costs less.
3. **Make planners faster.** The agent prepares the plans and the emails; people review and approve them.

What the agent does for that:

1. Projects the days of stock for every item at every store, from the latest stock count and the daily sales forecast.
2. Flags items that will fall below safety stock and items that are overstocked, each with a proposed action.
3. Compares the cost of the two fixes, a move from another store or an order from the supplier, and proposes the cheaper one.
4. Sends the plan to the planner and the line manager for approval, then emails the stores, merchandising and the suppliers.

## How it works

![Slide 2: 1 check stock, 2 sort each item, 3 pick the cheaper fix, 4 approve and send](how-it-works.png)

1. **Check stock.** Will the stock last until the next delivery? Days of stock = units on hand ÷ average daily forecast over the next 4 weeks, projected to the day a new order would arrive, then compared with safety stock (42 days).
2. **Sort each item.** Each item at each store lands in one of three groups: below safety stock (an alert to the planner), healthy (no action) or overstocked, above 182 days (a list for merchandising: discount, promotion or a move to another store).
3. **Pick the cheaper fix.** For each shortfall, compare moving spare stock from another store (plus transport) with ordering the larger of EOQ, the supplier's minimum and the gap (plus freight), and propose the cheaper plan.
4. **Approve and send.** The planner reviews; the line manager approves orders over $1,000, store moves and the overstock list. A rejected draft goes back with feedback; an approved one is emailed and the order is placed.

EOQ is the economic order quantity, the order size that balances the order fee against the holding cost. The full rules, with the reasons for each, are in [How it works](how-it-works.md#what-decides-each-step).

## What a planner sees

The screens below are from the sample week: 30 items in 10 stores, stock count of Sunday, December 6.

### One screen tells the whole story

![Home: four columns, the stock count, the items that will run out, the replenishment plan and the emails waiting for approval](home.png)

Home reads left to right: 1 what the Excel held (300 item-store positions), 2 what will run out (14 items within 3 days, each with the day it runs out and what to do today), 3 the replenishment plan (10 store moves first, then 3 supplier orders; moving instead of buying saves $7,461), 4 the emails waiting for this person. Nothing goes out until it is approved.

### Every alert shows its math

![An alert opened: FOODS_3_393 at CA_2 runs out on Tuesday; forecast 4.00 a day, 1.3 days of stock, a gap of 128 units, and a move at $0.25 a unit against $2.91 to buy](alert.png)

FOODS_3_393 at CA_2 has 1.3 days of stock at the forecast of 4.00 a day, and an order placed today only arrives in 8 days. Moving 129 units from CA_1 costs $0.25 a unit against $2.91 to buy, so the agent proposes the move. The four numbers open into the working, and the planner can ask why in plain words:

![The alert's four numbers, and the agent answering "Why will FOODS_3_393 at CA_2 run out?" from the plan](alert-and-chat.png)

### People stay in control

![An order to Supplier B for $1,353.59 with its approval chain: you approve now, then Max because it is over the $1,000 limit, then Order desk B gets the email](approval.png)

Every email shows its approval chain under the title: the operator first, then the line manager when the rules need one, then who receives it. This order is over the $1,000 limit, so it needs two approvals; either person can stop it or return it with a comment. The admin sets the limits, and what the agent may send on its own (store notices, notes to the line manager, small orders).

### When a supplier replies, the agent follows up

![Supplier C ships 200 of 366 units by December 15 and 166 more on December 19; the agent updates the order, tells the line manager and drafts the answer for the planner](supplier-reply.png)

The reply is read by the language model and checked by code: a date must be written in the reply, items must be on the order. The agent updates the order, tells the line manager and drafts the answer, which a person writes and sends. It read all 28 test replies right.

### The data behind the plan

![Data: a stock health bar, then each SKU with how many stores run out, are getting low or are overstocked, most urgent first](data.png)

The Data page shows what the agent planned with: stock health across all positions, each SKU with how many stores will run out, are getting low or are overstocked, the stores side by side, the suppliers, and how each forecast scored on past sales.

## Results

The [README](../README.md#results) has the evaluation: column matching right without a human step 91% of the time with no silent wrong match, planning logic 31 of 31, every LLM-worded email through the number check, and all 28 supplier replies read right. In the [replay](../eval/replay.md) on April 2016 sales, doing nothing loses 2,662 units ($6,060) and the plan loses 437 ($659).

## Next steps

From a weekly prototype to a live pilot:

1. **Connect and automate**, so planners do less by hand.
   - A daily feed of stock, open orders and receipts from the ERP replaces the weekly Excel upload.
   - Log every edit, rejection and supplier reply to tune the limits and score supplier reliability.
   - Act on overstock: propose markdowns and promotions with the expected sell-through, not just a flag.
2. **Pilot and scale**, earning trust before more autonomy.
   - An 8-week pilot: one state's stores on the agent, compared with stores on the current process.
   - Guardrails: audit log, role-based access, finance-approved limits, injection checks on every email.
   - Raise autonomy step by step: widen the automatic-send limits only as the share approved without edits climbs.

The pilot is judged against today's process on four numbers: lost sales from stock-outs per store (down), excess stock above 6 weeks of cover (down), planner hours per weekly cycle (down) and plans approved without edits (up).

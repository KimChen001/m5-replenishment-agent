# Replay on actual sales, April 1-28, 2016

Sample data (30 FOODS items x 10 stores in CA, TX, WI; forecasts in the file: XGBoost), stock count of 2016-03-31. Each plan is run day by day on the sales that really happened (M5); a sale the shelf cannot cover is lost. Orders arrive after their lead time, transfers the next day. Rules: safety stock 42 days of stock, overstock above 182 days, EOQ. This is a business replay, not a forecast-accuracy table.

| Plan | Sales lost (units) | Sales lost ($) | Ordered ($) | Transport ($) | Stock left on Apr 28 (at cost) |
|---|---:|---:|---:|---:|---:|
| Do nothing | 2,662 | $6,060 | $0 | $0 | $178,768 |
| Plan with XGBoost (the app's choice) | 437 | $659 | $4,314 | $3,380 | $178,352 |
| Plan with Same weekday 4 weeks ago | 410 | $602 | $4,602 | $4,016 | $178,528 |
| Plan with 28-day average | 407 | $580 | $4,762 | $3,966 | $178,599 |
| Same rules, fed the actual sales as the forecast | 174 | $318 | $4,233 | $3,976 | $178,005 |

Reading it: sales lost before any delivery can arrive can only be saved by a transfer (next day), so the rules matter as much as the forecast in four weeks; feeding the rules the actual sales is not an optimum. Planning with XGBoost (the app's choice) loses 437 units ($659) against 2,662 ($6,060) when doing nothing, and orders $4,314, 6% less than the cheaper baseline (Same weekday 4 weeks ago: $4,602, 410 units lost).

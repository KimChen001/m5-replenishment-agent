# Replay on actual sales, April 1-28, 2016

Sample data (30 FOODS items x 10 stores in CA, TX, WI; forecasts in the file: XGBoost M1, XGBoost M3), stock count of 2016-03-31. Each plan is run day by day on the sales that really happened (M5); a sale the shelf cannot cover is lost. Orders arrive after their lead time, transfers the next day. Rules: safety stock 42 days of stock, overstock above 182 days, EOQ. This is a business replay, not a forecast-accuracy table.

| Plan | Sales lost (units) | Sales lost ($) | Ordered ($) | Transport ($) | Stock left on Apr 28 (at cost) |
|---|---:|---:|---:|---:|---:|
| Do nothing | 2,662 | $6,060 | $0 | $0 | $178,768 |
| Plan with XGBoost M1 | 389 | $874 | $12,448 | $961 | $185,717 |
| Plan with XGBoost M3 (the app's choice) | 134 | $414 | $11,901 | $1,377 | $184,908 |
| Plan with Same weekday 4 weeks ago | 147 | $406 | $13,723 | $1,858 | $186,420 |
| Plan with 28-day average | 161 | $434 | $13,213 | $1,795 | $185,919 |
| Same rules, fed the actual sales as the forecast | 106 | $376 | $15,250 | $1,490 | $187,857 |

Reading it: sales lost before any delivery can arrive can only be saved by a transfer (next day), so the rules matter as much as the forecast in four weeks; feeding the rules the actual sales is not an optimum. Planning with XGBoost M3 (the app's choice) loses 134 units ($414) against 2,662 ($6,060) when doing nothing, and orders $11,901, 10% less than the cheaper baseline (28-day average: $13,213, 161 units lost).

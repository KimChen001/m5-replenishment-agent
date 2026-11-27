# Replay on actual sales, April 1-28, 2016

Sample data (30 FOODS items x 4 California stores), stock count of 2016-03-31. Each plan is run day by day on the sales that really happened; a sale the shelf cannot cover is lost. Orders arrive after their lead time, transfers the next day. Rules: 6 weeks safety stock, 26 weeks overstock, EOQ. This is a business replay, not a forecast-accuracy table.

| Plan | Sales lost (units) | Sales lost ($) | Ordered ($) | Transport ($) | Stock left on Apr 28 (at cost) |
|---|---:|---:|---:|---:|---:|
| Do nothing | 1,882 | $8,725 | $0 | $0 | $83,974 |
| Plan with XGBoost M3 (the app's choice) | 109 | $840 | $7,607 | $1,449 | $84,813 |
| Plan with XGBoost M2 | 544 | $3,635 | $6,229 | $784 | $85,605 |
| Plan with XGBoost M1 | 290 | $1,731 | $6,522 | $871 | $84,490 |
| Plan with Same weekday 4 weeks ago | 94 | $546 | $13,510 | $732 | $90,259 |
| Plan with 28-day average | 94 | $546 | $13,510 | $725 | $90,259 |
| Same rules, fed the actual sales as the forecast | 219 | $1,191 | $16,147 | $752 | $93,258 |

Reading it: sales lost before any delivery can arrive can only be saved by a transfer (next day), so the rules matter as much as the forecast in four weeks; feeding the rules the actual sales is not an optimum. The two baselines give the same orders because both average the same 28 days (they differ only day by day). XGBoost M3 cuts lost sales from the do-nothing level at about half the purchasing of the baselines, with less stock left over.

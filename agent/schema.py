"""The data contract: the tables and fields the agent reads after an Excel upload.

Data prep fills these tables (one sheet each, all required: store-to-store moves need the transport costs). Column and sheet names in the
uploaded workbook may differ; agent.mapping matches them to the names below.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class Field:
    name: str
    dtype: str            # "str", "float", "int" or "date"
    required: bool
    description: str
    synonyms: tuple = ()


ITEM = ("sku", "item", "item id", "item no", "product", "product id", "article", "upc", "商品编号", "货号", "商品编码",
        "物料编码", "sku编码")
STORE = ("store", "store id", "store no", "store number", "location", "site", "门店", "店号", "门店编号", "门店编码")
SUPPLIER = ("supplier", "vendor", "vendor id", "supplier code", "supplier id", "供应商")
LEAD_TIME = ("lead time", "lt", "lead time days", "replenishment lead time", "交货期", "提前期")


TABLES: dict[str, list[Field]] = {
    "inventory": [
        Field("item_id", "str", True, "Product identifier (SKU)", ITEM),
        Field("store_id", "str", True, "Store identifier", STORE),
        Field("on_hand", "float", True, "Units physically in the store now",
              ("on hand", "oh", "qty on hand", "on hand qty", "stock", "stock on hand", "soh", "current stock",
               "inventory", "现有库存", "库存")),
        Field("on_order", "float", False, "Units already ordered but not yet received",
              ("on order", "oo", "open po qty", "open order qty", "in transit", "pipeline", "在途", "在途库存", "在途数量")),
        Field("on_order_eta", "date", False, "Expected arrival date of the on-order units",
              ("eta", "arrival date", "expected arrival", "expected date", "due date", "delivery date", "到货日期")),
        Field("snapshot_date", "date", False, "Date the stock count was taken",
              ("as of", "as of date", "snapshot", "count date", "inventory date", "盘点日期")),
        Field("lead_time_days", "float", False,
              "Days from placing an order to delivery at this store; blank = the item's lead time",
              LEAD_TIME),
    ],
    "forecast": [
        Field("item_id", "str", True, "Product identifier (SKU)", ITEM),
        Field("store_id", "str", True, "Store identifier", STORE),
        Field("date", "date", True, "Day the forecast is for", ("day", "forecast date", "sales date", "日期")),
        Field("forecast_units", "float", True, "Forecast unit sales for that day",
              ("forecast", "fcst", "forecast qty", "predicted units", "prediction", "demand", "y pred", "yhat", "y hat",
               "预测销量", "预测")),
        Field("model", "str", False,
              "Which forecast this row comes from (e.g. XGBoost M3); several models can share the sheet",
              ("model name", "forecast model", "method", "source model", "模型")),
        Field("actual_units", "float", False,
              "Units actually sold that day, for rows on or before the stock count; used to score each model",
              ("actual", "actuals", "actual sales", "units sold", "sold", "y true", "y", "实际销量")),
        Field("error_sd", "float", False,
              "Standard deviation of the daily forecast error for this item and store (not used by the current rules)",
              ("forecast error sd", "error sd", "rmse", "sigma", "forecast std", "forecast deviation",
               "std dev", "standard deviation", "预测误差")),
    ],
    "items": [
        Field("item_id", "str", True, "Product identifier (SKU)", ITEM),
        Field("supplier_id", "str", True, "Supplier that ships this item", SUPPLIER),
        Field("unit_cost", "float", True, "Purchase cost per unit, in dollars",
              ("cost", "unit cost", "cost per unit", "cost unit", "purchase price", "进价")),
        Field("unit_price", "float", False, "Retail price per unit, in dollars",
              ("price", "retail price", "sell price", "selling price", "售价")),
        Field("moq", "int", True, "Minimum order quantity, in units",
              ("min order qty", "minimum order quantity", "min order", "moq units", "最小起订量")),
        Field("case_pack", "int", False, "Units per case; orders are rounded up to whole cases",
              ("pack size", "case size", "units per case", "pack", "inner pack", "箱规")),
        Field("lead_time_days", "float", False,
              "Days from placing an order to delivery in store, for stores without their own lead time", LEAD_TIME),
        Field("holding_cost", "float", False,
              "Cost of holding one unit for a year, in dollars; blank = the holding-cost rate in Settings x unit cost. "
              "A column named with % or rate (e.g. 25%) is read as a rate of the unit cost",
              ("holding cost", "carrying cost", "annual holding cost", "holding cost per unit", "持有成本", "库存持有成本")),
    ],
    "suppliers": [
        Field("supplier_id", "str", True, "Supplier identifier", SUPPLIER),
        Field("supplier_name", "str", True, "Supplier company name", ("name", "vendor name", "company", "供应商名称")),
        Field("supplier_email", "str", True, "Address that receives purchase orders",
              ("email", "vendor email", "po email", "order email", "邮箱")),
        Field("contact_name", "str", False, "Person at the supplier", ("contact", "contact person", "attention", "联系人")),
        Field("order_cost", "float", False,
              "Fixed cost of placing one purchase order, in dollars (used in EOQ, shared by the order's lines)",
              ("ordering cost", "po cost", "order fee", "po fee", "order charge", "下单成本", "订货成本")),
        Field("freight_per_unit", "float", False,
              "Transport cost per unit to any store, in dollars, for stores not listed in the transport sheet",
              ("freight", "transport cost", "shipping per unit", "freight per unit", "运费")),
    ],
    "contacts": [
        Field("role", "str", True, "store_team, manager or merchandising",
              ("function", "team", "department", "岗位", "角色")),
        Field("store_id", "str", False, "Store the person covers; blank means all stores", STORE),
        Field("name", "str", True, "Person's name", ("contact", "person", "full name", "姓名")),
        Field("email", "str", True, "Email address", ("mail", "e-mail", "email address", "邮箱")),
    ],
    # optional: one row per route. From a supplier to a store = freight on orders; from one store to
    # another = cost of moving stock. Once store-to-store rows exist, only listed store pairs can transfer.
    "transport": [
        Field("from_id", "str", True, "Where the goods leave from: a supplier ID or a store ID",
              ("from", "origin", "ship from", "from store", "from supplier", "source", "起点", "发货方")),
        Field("to_store", "str", True, "Store the goods go to",
              ("to", "destination", "ship to", "to store", "dest", "终点", "收货门店")),
        Field("cost_per_unit", "float", True, "Transport cost per unit on this route, in dollars",
              ("cost", "freight", "cost per unit", "freight per unit", "transport cost", "$/unit", "$ per unit",
               "per unit", "rate", "运费", "单位运费")),
    ],
}
OPTIONAL_TABLES: set[str] = set()   # transport is required: store-to-store moves need its costs

SHEET_SYNONYMS = {
    "inventory": ("inventory", "stock", "on hand", "stock on hand", "库存"),
    "forecast": ("forecast", "demand", "demand forecast", "fcst", "预测"),
    "items": ("items", "item master", "products", "sku master", "articles", "商品"),
    "suppliers": ("suppliers", "vendors", "vendor master", "supplier master", "供应商"),
    "contacts": ("contacts", "people", "team", "recipients", "distribution", "联系人"),
    "transport": ("transport", "transport costs", "freight", "freight costs", "shipping costs", "routes", "lanes",
                  "运费", "运输成本"),
}

# Planning parameters (not uploaded; set in the app)
DEFAULTS = {
    "safety_days": 42,          # safety stock, in days of stock: reorder when stock at delivery falls below it
    "overstock_days": 182,      # above this many days of stock = overstock; such stock can move to other stores
    "holding_rate": 0.25,       # yearly holding cost as a share of unit cost, when the workbook gives none (EOQ)
    "forecast_model": "auto",   # which forecast the plan uses: "auto" = lowest backtest error, or a model's name
    "horizon_days": 28,         # forecast horizon from Project 1
    "transfer_keep_days": 10,    # a store can give another store only its stock above this many days (team board)
    "approval_threshold": 1000,  # purchase orders above this many dollars need line-manager approval
    # what the agent may send without a person (admin setting)
    "auto_enabled": 1,           # master switch: 0 = the agent sends nothing on its own
    "auto_store_notices": 1,     # store delivery notices and delivery-date updates
    "auto_internal": 1,          # the run summary and supplier-issue notes to the line manager
    "auto_po_limit": 700,        # purchase orders up to this many dollars (0 = never); capped at the approval threshold
    # original files (emails and attachments, sent and received)
    "keep_months": 24,           # how long originals are kept
    "read_attachments": 1,       # read Excel, CSV and text PDFs attached to supplier replies (no OCR)
    "ask_for_document": 1,       # a confirmation without a document gets an automatic request for one
    "ask_document_over": 500,    # ... on orders above this many dollars
    "demo_switch": 0,            # demo: one-click switch between the demo accounts, no password (off on a shared server)
}


def rule_days(params: dict | None) -> tuple[float, float]:
    """(safety_days, overstock_days) a plan or the settings use. Plans saved before the unit was days hold
    safety_weeks / overstock_weeks (a week is 7 days); a setting that is missing takes the default."""
    p = params or {}

    def days(key, *weeks_keys):
        if p.get(key) is not None:
            return float(p[key])
        for w in weeks_keys:
            if p.get(w) is not None:
                return float(p[w]) * 7
        return float(DEFAULTS[key])
    return days("safety_days", "safety_weeks"), days("overstock_days", "overstock_weeks", "healthy_weeks")


def has_stock_rules(params: dict | None) -> bool:
    """True for plans made with the safety-stock and overstock rules (in days, or in weeks before that)."""
    return any(k in (params or {}) for k in ("safety_days", "safety_weeks"))

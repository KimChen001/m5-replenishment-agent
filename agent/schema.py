"""The data contract: the tables and fields the agent reads after an Excel upload.

Data prep fills these five tables (one sheet each). Column and sheet names in the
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


ITEM = ("sku", "item", "item id", "item no", "product", "product id", "article", "upc", "商品编号", "货号")
STORE = ("store", "store id", "store no", "store number", "location", "site", "门店", "店号")
SUPPLIER = ("supplier", "vendor", "vendor id", "supplier code", "supplier id", "供应商")


TABLES: dict[str, list[Field]] = {
    "inventory": [
        Field("item_id", "str", True, "Product identifier (SKU)", ITEM),
        Field("store_id", "str", True, "Store identifier", STORE),
        Field("on_hand", "float", True, "Units physically in the store now",
              ("on hand", "oh", "qty on hand", "on hand qty", "stock", "stock on hand", "soh", "current stock",
               "inventory", "现有库存", "库存")),
        Field("on_order", "float", False, "Units already ordered but not yet received",
              ("on order", "oo", "open po qty", "open order qty", "in transit", "pipeline", "在途", "在途库存")),
        Field("on_order_eta", "date", False, "Expected arrival date of the on-order units",
              ("eta", "arrival date", "expected arrival", "expected date", "due date", "delivery date", "到货日期")),
        Field("snapshot_date", "date", False, "Date the stock count was taken",
              ("as of", "as of date", "snapshot", "count date", "inventory date", "盘点日期")),
    ],
    "forecast": [
        Field("item_id", "str", True, "Product identifier (SKU)", ITEM),
        Field("store_id", "str", True, "Store identifier", STORE),
        Field("date", "date", True, "Day the forecast is for", ("day", "forecast date", "sales date", "日期")),
        Field("forecast_units", "float", True, "Forecast unit sales for that day",
              ("forecast", "fcst", "forecast qty", "predicted units", "prediction", "demand", "预测销量", "预测")),
        Field("error_sd", "float", False, "Standard deviation of the daily forecast error for this item and store",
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
        Field("lead_time_days", "float", True, "Days from placing an order to delivery in store",
              ("lead time", "lt", "lead time days", "replenishment lead time", "交货期", "提前期")),
    ],
    "suppliers": [
        Field("supplier_id", "str", True, "Supplier identifier", SUPPLIER),
        Field("supplier_name", "str", True, "Supplier company name", ("name", "vendor name", "company", "供应商名称")),
        Field("supplier_email", "str", True, "Address that receives purchase orders",
              ("email", "vendor email", "po email", "order email", "邮箱")),
        Field("contact_name", "str", False, "Person at the supplier", ("contact", "contact person", "attention", "联系人")),
        Field("order_cost", "float", False, "Fixed cost of placing one purchase order, in dollars",
              ("ordering cost", "po cost", "order fee", "下单成本")),
        Field("freight_per_unit", "float", False, "Transport cost per unit, in dollars",
              ("freight", "transport cost", "shipping per unit", "运费")),
    ],
    "contacts": [
        Field("role", "str", True, "store_team, manager or merchandising",
              ("function", "team", "department", "岗位", "角色")),
        Field("store_id", "str", False, "Store the person covers; blank means all stores", STORE),
        Field("name", "str", True, "Person's name", ("contact", "person", "full name", "姓名")),
        Field("email", "str", True, "Email address", ("mail", "e-mail", "email address", "邮箱")),
    ],
}

SHEET_SYNONYMS = {
    "inventory": ("inventory", "stock", "on hand", "stock on hand", "库存"),
    "forecast": ("forecast", "demand", "demand forecast", "fcst", "预测"),
    "items": ("items", "item master", "products", "sku master", "articles", "商品"),
    "suppliers": ("suppliers", "vendors", "vendor master", "supplier master", "供应商"),
    "contacts": ("contacts", "people", "team", "recipients", "distribution", "联系人"),
}

# Planning parameters (not uploaded; set in the app)
DEFAULTS = {
    "service_level": 0.95,      # chance of no stock-out during the lead time
    "review_days": 7,           # orders are placed once a week
    "healthy_weeks": 6,         # above this many weeks of supply = overstock
    "horizon_days": 28,         # forecast horizon from Project 1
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
}

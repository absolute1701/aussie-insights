import io
import json
import warnings
from datetime import date, datetime, timezone
from pathlib import Path

import openpyxl
import requests

warnings.filterwarnings("ignore", category=UserWarning, module="openpyxl")

RBA_URL = "https://www.rba.gov.au/statistics/tables/xls/c01-2-hist.xlsx"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "public" / "data" / "credit-cards.json"

PERSONAL_IDS = [
    "CCCCSNAP", "CCCCSNAAP", "CCCCSNCP", "CCCCSTCANP", "CCCCSTCAVP",
    "CCCCSTPNP", "CCCCSTPVP", "CCCCSPDNP", "CCCCSPDVP", "CCCCSPFNP",
    "CCCCSPFVP", "CCCCSPFDPNP", "CCCCSPFDPVP", "CCCCSTTNP", "CCCCSTTVP",
    "CCCCSRP", "CCCCSBAIP", "CCCCSBTP", "CCCCSCLP",
]

COMMERCIAL_IDS = [
    "CCCCSNACO", "CCCCSNAACO", "CCCCSNCCO", "CCCCSTCANCO", "CCCCSTCAVCO",
    "CCCCSTPNCO", "CCCCSTPVCO", "CCCCSPDNCO", "CCCCSPDVCO", "CCCCSPFNCO",
    "CCCCSPFVCO", "CCCCSPFDPNCO", "CCCCSPFDPVCO", "CCCCSTTNCO", "CCCCSTTVCO",
    "CCCCSRCO", "CCCCSBAICO", "CCCCSBTCO", "CCCCSCLCO",
]

ALL_IDS = set(PERSONAL_IDS + COMMERCIAL_IDS)

# Dollar series in RBA Table C1.2 are reported in $ millions; counts are in '000
DOLLAR_SUFFIXES = ("VP", "VCO", "RP", "RCO", "BAIP", "BAICO", "BTP", "BTCO", "CLP", "CLCO")

DISPLAY_METRICS = [
    {"key": "avg_p_purchases_no", "label": "Purchases per card (#)", "unit": "count", "default": False},
    {"key": "avg_p_purchases_val", "label": "Purchases per card ($)", "unit": "currency", "default": True},
    {"key": "avg_p_trans_no", "label": "Transactions per card (#)", "unit": "count", "default": False},
    {"key": "avg_p_trans_val", "label": "Transactions per card ($)", "unit": "currency", "default": False},
    {"key": "avg_p_repayments", "label": "Repayments per card", "unit": "currency", "default": False},
    {"key": "avg_p_bal_interest", "label": "Balance costing interest per card", "unit": "currency", "default": False},
    {"key": "avg_p_balance", "label": "Balance per card", "unit": "currency", "default": False},
    {"key": "avg_p_credit_limit", "label": "Credit limit per card", "unit": "currency", "default": False},
]


def clean_number(val):
    if val is None or val == "":
        return None
    if isinstance(val, (int, float)):
        return float(val)
    try:
        cleaned = "".join(ch for ch in str(val) if ch.isdigit() or ch in ".-")
        return float(cleaned) if cleaned else None
    except ValueError:
        return None


def parse_date(val):
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    if isinstance(val, str):
        text = val.strip()
        if not text:
            return None
        for fmt in ("%b-%Y", "%b %Y", "%b-%y", "%Y-%m-%d", "%d/%m/%Y", "%d-%b-%Y", "%d-%b-%y"):
            try:
                return datetime.strptime(text, fmt).date()
            except ValueError:
                continue
    return None


def safe_div(num, denom):
    if num is None or denom is None or denom <= 0:
        return None
    return round(num / denom, 2)


def calc_yoy(current_val, prev_val):
    if current_val is None or prev_val is None or prev_val == 0:
        return None
    return round(((current_val - prev_val) / abs(prev_val)) * 100, 1)


def find_series_row(wb):
    sheets = []
    if "Data" in wb.sheetnames:
        sheets.append(wb["Data"])
    for name in wb.sheetnames:
        if name != "Data":
            sheets.append(wb[name])

    fallback_preview = []

    for ws in sheets:
        # Ignore broken Excel dimension tags while staying in read_only mode
        ws.reset_dimensions()
        all_rows = list(ws.iter_rows(values_only=True))

        if not fallback_preview:
            fallback_preview = [
                f"Row {i + 1}: {list(row[:8])}" for i, row in enumerate(all_rows[:15])
            ]

        for r_idx, row in enumerate(all_rows[:50]):
            if not row:
                continue
            normalized = [str(cell).strip().upper() if cell is not None else "" for cell in row]
            if "CCCCSNAP" in normalized:
                col_map = {sid: idx for idx, sid in enumerate(normalized) if sid in ALL_IDS}
                return ws.title, r_idx, all_rows, col_map, fallback_preview

    return None, -1, [], {}, fallback_preview


def fetch_and_build():
    print(f"Downloading RBA Table C1.2 from {RBA_URL}...")
    resp = requests.get(
        RBA_URL,
        headers={"User-Agent": "Mozilla/5.0 (compatible; AussieInsightsBot/1.0)"},
        timeout=30,
    )
    resp.raise_for_status()

    # read_only=True skips broken xl/drawings/drawing1.xml references in RBA files
    wb = openpyxl.load_workbook(io.BytesIO(resp.content), data_only=True, read_only=True)
    sheet_name, series_row_idx, all_rows, col_map, preview = find_series_row(wb)
    sheet_names = list(wb.sheetnames)
    wb.close()

    if not col_map:
        raise RuntimeError(
            f"Could not find CCCCSNAP in sheets {sheet_names}.\n" + "\n".join(preview)
        )

    print(f"Found {len(col_map)} series in sheet '{sheet_name}' (row {series_row_idx + 1}).")

    parsed_rows = []
    for row in all_rows[series_row_idx + 1:]:
        if not row:
            continue
        dt = parse_date(row[0])
        if dt is None:
            continue

        vals = {}
        for sid, idx in col_map.items():
            raw = clean_number(row[idx]) if idx < len(row) else None
            mult = 1_000_000 if sid.endswith(DOLLAR_SUFFIXES) else 1_000
            vals[sid] = raw * mult if raw is not None else None

        p_cards = vals.get("CCCCSNCP")
        if not p_cards:
            continue

        parsed_rows.append({
            "date": dt.strftime("%Y-%m"),
            "label": dt.strftime("%b %Y"),
            "avg_p_purchases_no": safe_div(vals.get("CCCCSTPNP"), p_cards),
            "avg_p_purchases_val": safe_div(vals.get("CCCCSTPVP"), p_cards),
            "avg_p_trans_no": safe_div(vals.get("CCCCSTTNP"), p_cards),
            "avg_p_trans_val": safe_div(vals.get("CCCCSTTVP"), p_cards),
            "avg_p_repayments": safe_div(vals.get("CCCCSRP"), p_cards),
            "avg_p_bal_interest": safe_div(vals.get("CCCCSBAIP"), p_cards),
            "avg_p_balance": safe_div(vals.get("CCCCSBTP"), p_cards),
            "avg_p_credit_limit": safe_div(vals.get("CCCCSCLP"), p_cards),
            "p_cards_on_issue": round(p_cards) if p_cards is not None else None,
            "p_bal_accruing_interest_total": round(vals["CCCCSBAIP"]) if vals.get("CCCCSBAIP") is not None else None,
        })

    parsed_rows.sort(key=lambda r: r["date"])

    if not parsed_rows:
        raise RuntimeError("No valid data rows were parsed from RBA C1.2.")

    row_by_date = {r["date"]: r for r in parsed_rows}
    latest = parsed_rows[-1]
    latest_year, latest_month = map(int, latest["date"].split("-"))
    prev_year_row = row_by_date.get(f"{latest_year - 1}-{latest_month:02d}")

    def build_kpi(field):
        curr = latest.get(field)
        prev = prev_year_row.get(field) if prev_year_row else None
        return {
            "value": curr,
            "yoyPct": calc_yoy(curr, prev),
            "period": latest["label"],
        }

    payload = {
        "title": "Australian Credit Card Trends",
        "source": "Reserve Bank of Australia (Table C1.2)",
        "sourceUrl": RBA_URL,
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latestPeriod": latest["date"],
        "latestPeriodLabel": latest["label"],
        "kpis": {
            "avgPurchasesVal": build_kpi("avg_p_purchases_val"),
            "avgBalInterest": build_kpi("avg_p_bal_interest"),
            "avgCreditLimit": build_kpi("avg_p_credit_limit"),
            "personalCardsOnIssue": build_kpi("p_cards_on_issue"),
        },
        "metrics": DISPLAY_METRICS,
        "rows": parsed_rows,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    print(f"Saved {len(parsed_rows)} months through {latest['label']} -> {OUTPUT_PATH}")
    if latest["avg_p_purchases_val"] is not None:
        print(f"Latest Avg Purchases/Card: ${latest['avg_p_purchases_val']:,.2f}")
    if latest["avg_p_bal_interest"] is not None:
        print(f"Latest Avg Balance Accruing Interest/Card: ${latest['avg_p_bal_interest']:,.2f}")


if __name__ == "__main__":
    fetch_and_build()
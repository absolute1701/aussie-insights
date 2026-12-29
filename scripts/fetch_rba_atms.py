import io
import json
import warnings
from datetime import date, datetime, timezone
from pathlib import Path

import openpyxl
import requests

warnings.filterwarnings("ignore", category=UserWarning, module="openpyxl")

RBA_URL = "https://www.rba.gov.au/statistics/tables/xls/c04-1-hist.xlsx"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "public" / "data" / "atms.json"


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


def calc_yoy(current_val, prev_val):
    if current_val is None or prev_val is None or prev_val == 0:
        return None
    return round(((current_val - prev_val) / abs(prev_val)) * 100, 1)


def parse_unit_info(unit_text):
    u = (unit_text or "").strip().lower()
    is_currency = "$" in u or "dollar" in u
    if "billion" in u:
        mult = 1_000_000_000
    elif "million" in u or "$m" in u:
        mult = 1_000_000
    elif "'000" in u or "000" in u or "thousand" in u:
        mult = 1_000
    else:
        mult = 1
    return ("currency" if is_currency else "count"), mult


def shorten_label(title, unit_type):
    clean = " ".join((title or "").split())
    suffix = " ($)" if unit_type == "currency" else " (#)"
    if clean.endswith(suffix):
        return clean
    return f"{clean}{suffix}" if clean else f"Series{suffix}"


def fetch_and_build():
    print(f"Downloading RBA Table C4.1 from {RBA_URL}...")
    resp = requests.get(
        RBA_URL,
        headers={"User-Agent": "Mozilla/5.0 (compatible; AussieInsightsBot/1.0)"},
        timeout=30,
    )
    resp.raise_for_status()

    wb = openpyxl.load_workbook(io.BytesIO(resp.content), data_only=True, read_only=True)
    ws = wb["Data"] if "Data" in wb.sheetnames else wb.active
    ws.reset_dimensions()
    all_rows = list(ws.iter_rows(values_only=True))
    wb.close()

    meta_idx = {}
    for r_idx, row in enumerate(all_rows[:25]):
        if not row or row[0] is None:
            continue
        key = str(row[0]).strip().lower()
        if key in ("title", "description", "units", "series id"):
            meta_idx[key] = r_idx

    if "series id" not in meta_idx:
        raise RuntimeError("Could not locate 'Series ID' row in RBA Table C4.1.")

    sid_row = all_rows[meta_idx["series id"]]
    title_row = all_rows[meta_idx["title"]] if "title" in meta_idx else []
    desc_row = all_rows[meta_idx["description"]] if "description" in meta_idx else []
    units_row = all_rows[meta_idx["units"]] if "units" in meta_idx else []

    series_defs = []
    for col_idx in range(1, len(sid_row)):
        raw_sid = sid_row[col_idx]
        if raw_sid is None or not str(raw_sid).strip():
            continue
        sid = str(raw_sid).strip().upper()
        title = str(title_row[col_idx]).strip() if col_idx < len(title_row) and title_row[col_idx] else sid
        desc = str(desc_row[col_idx]).strip() if col_idx < len(desc_row) and desc_row[col_idx] else title
        unit_text = str(units_row[col_idx]).strip() if col_idx < len(units_row) and units_row[col_idx] else ""
        unit_type, mult = parse_unit_info(unit_text)

        series_defs.append({
            "col_idx": col_idx,
            "key": sid,
            "title": title,
            "description": desc,
            "label": shorten_label(title, unit_type),
            "unit": unit_type,
            "mult": mult,
            "unit_text": unit_text,
        })

    if not series_defs:
        raise RuntimeError("No Series ID columns found in RBA Table C4.1.")

    print(f"Found {len(series_defs)} ATM series:")
    for s in series_defs:
        print(f"  - {s['key']}: {s['title']} [{s['unit_text']}]")

    # Identify total withdrawals count & value series (CACWTAWN / CACWTAWV or fallback)
    keys = {s["key"] for s in series_defs}
    total_count_key = (
        "CACWTAWN" if "CACWTAWN" in keys
        else next((s["key"] for s in series_defs if s["unit"] == "count" and "total" in s["title"].lower()), None)
        or next((s["key"] for s in series_defs if s["unit"] == "count"), None)
    )
    total_val_key = (
        "CACWTAWV" if "CACWTAWV" in keys
        else next((s["key"] for s in series_defs if s["unit"] == "currency" and "total" in s["title"].lower()), None)
        or next((s["key"] for s in series_defs if s["unit"] == "currency"), None)
    )
    domestic_count_key = (
        "CACWAUTN" if "CACWAUTN" in keys
        else next((s["key"] for s in series_defs if s["unit"] == "count" and s["key"] != total_count_key), None)
    )

    parsed_rows = []
    for row in all_rows[meta_idx["series id"] + 1:]:
        if not row:
            continue
        dt = parse_date(row[0])
        if dt is None:
            continue

        entry = {
            "date": dt.strftime("%Y-%m"),
            "label": dt.strftime("%b %Y"),
        }
        has_any = False

        for s in series_defs:
            idx = s["col_idx"]
            raw = clean_number(row[idx]) if idx < len(row) else None
            if raw is not None:
                entry[s["key"]] = round(raw * s["mult"], 2)
                has_any = True
            else:
                entry[s["key"]] = None

        if not has_any:
            continue

        # Derived metric: Average cash withdrawal ($)
        c_val = entry.get(total_count_key) if total_count_key else None
        v_val = entry.get(total_val_key) if total_val_key else None
        if c_val and v_val and c_val > 0:
            entry["avg_withdrawal_val"] = round(v_val / c_val, 2)
        else:
            entry["avg_withdrawal_val"] = None

        parsed_rows.append(entry)

    parsed_rows.sort(key=lambda r: r["date"])
    if not parsed_rows:
        raise RuntimeError("No valid monthly rows parsed from RBA Table C4.1.")

    # Build display metrics list (derived average + all RBA columns)
    metrics = []
    if total_count_key and total_val_key:
        metrics.append({
            "key": "avg_withdrawal_val",
            "label": "Average cash withdrawal ($)",
            "unit": "avg_currency",
            "default": False,
        })

    for s in series_defs:
        is_default = s["key"] in (total_count_key, total_val_key)
        metrics.append({
            "key": s["key"],
            "label": s["label"],
            "unit": s["unit"],
            "default": is_default,
        })

    row_by_date = {r["date"]: r for r in parsed_rows}
    latest = parsed_rows[-1]
    latest_year, latest_month = map(int, latest["date"].split("-"))
    prev_year_row = row_by_date.get(f"{latest_year - 1}-{latest_month:02d}")

    def build_kpi(field, fallback_label, unit_type):
        if not field:
            return {"label": fallback_label, "value": None, "yoyPct": None, "unit": unit_type, "period": latest["label"]}
        curr = latest.get(field)
        prev = prev_year_row.get(field) if prev_year_row else None
        return {
            "label": fallback_label,
            "value": curr,
            "yoyPct": calc_yoy(curr, prev),
            "unit": unit_type,
            "period": latest["label"],
        }

    dom_label = next((s["title"] for s in series_defs if s["key"] == domestic_count_key), "Domestic Withdrawals")

    payload = {
        "title": "Australian ATM Cash Withdrawals",
        "source": "Reserve Bank of Australia (Table C4.1)",
        "sourceUrl": RBA_URL,
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latestPeriod": latest["date"],
        "latestPeriodLabel": latest["label"],
        "kpis": {
            "totalWithdrawals": build_kpi(total_count_key, "Total ATM Withdrawals", "count"),
            "totalValue": build_kpi(total_val_key, "Total Cash Withdrawn", "currency"),
            "avgWithdrawal": build_kpi("avg_withdrawal_val", "Average Withdrawal", "avg_currency"),
            "secondarySeries": build_kpi(domestic_count_key, dom_label, "count"),
        },
        "metrics": metrics,
        "rows": parsed_rows,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    print(f"\nSaved {len(parsed_rows)} months through {latest['label']} -> {OUTPUT_PATH}")
    if total_count_key and latest.get(total_count_key):
        print(f"Latest Total Withdrawals: {latest[total_count_key] / 1_000_000:.2f}M")
    if total_val_key and latest.get(total_val_key):
        print(f"Latest Total Value: ${latest[total_val_key] / 1_000_000_000:.2f}B")
    if latest.get("avg_withdrawal_val"):
        print(f"Latest Average Withdrawal: ${latest['avg_withdrawal_val']:,.2f}")


if __name__ == "__main__":
    fetch_and_build()
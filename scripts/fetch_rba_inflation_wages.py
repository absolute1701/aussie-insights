import csv
import io
import json
from datetime import date, datetime, timezone
from pathlib import Path

import requests

G1_URL = "https://www.rba.gov.au/statistics/tables/csv/g1-data.csv"
H4_URL = "https://www.rba.gov.au/statistics/tables/csv/h4-data.csv"
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "public" / "data" / "inflation-wages.json"

HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; AussieInsightsBot/1.0)"}


def clean_number(val):
    if val is None or val == "":
        return None
    try:
        cleaned = "".join(ch for ch in str(val) if ch.isdigit() or ch in ".-")
        return float(cleaned) if cleaned else None
    except ValueError:
        return None


def parse_date(val):
    if not val:
        return None
    text = str(val).strip()
    for fmt in ("%d-%b-%Y", "%d-%b-%y", "%b-%Y", "%b-%y", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def to_quarter_key(dt: date):
    q = (dt.month - 1) // 3 + 1
    return f"{dt.year}-Q{q}", f"Q{q} {dt.year}"


def fetch_rba_csv(url: str):
    print(f"Downloading {url}...")
    resp = requests.get(url, headers=HEADERS, timeout=30)
    resp.raise_for_status()
    text = resp.content.decode("utf-8-sig", errors="replace")
    rows = list(csv.reader(io.StringIO(text)))

    meta = {}
    for idx, row in enumerate(rows[:20]):
        if not row or not row[0]:
            continue
        key = row[0].strip().lower()
        if key in ("title", "description", "units", "series id"):
            meta[key] = idx

    if "series id" not in meta:
        raise RuntimeError(f"Could not find 'Series ID' row in {url}")

    sid_row = rows[meta["series id"]]
    title_row = rows[meta["title"]] if "title" in meta else []
    desc_row = rows[meta["description"]] if "description" in meta else []

    series_meta = []
    for col_idx in range(1, len(sid_row)):
        sid = sid_row[col_idx].strip().upper() if col_idx < len(sid_row) else ""
        if not sid:
            continue
        title = title_row[col_idx].strip() if col_idx < len(title_row) else sid
        desc = desc_row[col_idx].strip() if col_idx < len(desc_row) else title
        series_meta.append({
            "col_idx": col_idx,
            "sid": sid,
            "title": title,
            "desc": desc,
        })

    data_by_quarter = {}
    for row in rows[meta["series id"] + 1:]:
        if not row or not row[0]:
            continue
        dt = parse_date(row[0])
        if dt is None:
            continue
        q_key, q_label = to_quarter_key(dt)
        entry = data_by_quarter.setdefault(q_key, {"quarter": q_key, "label": q_label, "date": dt.strftime("%Y-%m")})
        for s in series_meta:
            idx = s["col_idx"]
            val = clean_number(row[idx]) if idx < len(row) else None
            if val is not None:
                entry[s["sid"]] = round(val, 2)

    return series_meta, data_by_quarter


def find_series(series_meta, preferred_sids, required_words):
    by_sid = {s["sid"]: s for s in series_meta}
    for sid in preferred_sids:
        if sid in by_sid:
            return sid
    for s in series_meta:
        haystack = f"{s['title']} {s['desc']}".lower()
        if all(w in haystack for w in required_words):
            return s["sid"]
    return None


def fetch_and_build():
    g1_meta, g1_data = fetch_rba_csv(G1_URL)
    h4_meta, h4_data = fetch_rba_csv(H4_URL)

    cpi_yoy_sid = find_series(g1_meta, ["GCPIAGYP"], ["year-ended", "consumer price"])
    cpi_qoq_sid = find_series(g1_meta, ["GCPIAGSAQP", "GCPIAGQP"], ["quarterly", "consumer price"])
    trimmed_yoy_sid = find_series(g1_meta, ["GCPITMYP", "GCPIOCPMTMYP"], ["year-ended", "trimmed mean"])
    median_yoy_sid = find_series(g1_meta, ["GCPIWMYP", "GCPIOCPMWMYP"], ["year-ended", "weighted median"])

    wpi_yoy_sid = find_series(h4_meta, ["GWPIAGYP", "GWPIYAGP"], ["wage price index", "year-ended"])
    wpi_qoq_sid = find_series(h4_meta, ["GWPIAGQP", "GWPIQGP"], ["wage price index", "quarterly"])

    print(f"Matched CPI YoY: {cpi_yoy_sid}, Trimmed Mean: {trimmed_yoy_sid}, Weighted Median: {median_yoy_sid}")
    print(f"Matched WPI YoY: {wpi_yoy_sid}, WPI QoQ: {wpi_qoq_sid}")

    all_quarters = sorted(set(g1_data.keys()) | set(h4_data.keys()))
    parsed_rows = []

    for q_key in all_quarters:
        g = g1_data.get(q_key, {})
        h = h4_data.get(q_key, {})
        label = g.get("label") or h.get("label") or q_key
        dt_str = g.get("date") or h.get("date") or q_key

        cpi_yoy = g.get(cpi_yoy_sid) if cpi_yoy_sid else None
        cpi_qoq = g.get(cpi_qoq_sid) if cpi_qoq_sid else None
        trimmed_yoy = g.get(trimmed_yoy_sid) if trimmed_yoy_sid else None
        median_yoy = g.get(median_yoy_sid) if median_yoy_sid else None
        wpi_yoy = h.get(wpi_yoy_sid) if wpi_yoy_sid else None
        wpi_qoq = h.get(wpi_qoq_sid) if wpi_qoq_sid else None

        if cpi_yoy is None and wpi_yoy is None:
            continue

        real_wages = round(wpi_yoy - cpi_yoy, 2) if (wpi_yoy is not None and cpi_yoy is not None) else None

        parsed_rows.append({
            "date": dt_str,
            "quarter": q_key,
            "label": label,
            "cpi_yoy": cpi_yoy,
            "trimmed_mean_yoy": trimmed_yoy,
            "weighted_median_yoy": median_yoy,
            "cpi_qoq": cpi_qoq,
            "wpi_yoy": wpi_yoy,
            "wpi_qoq": wpi_qoq,
            "real_wage_growth": real_wages,
        })

    if not parsed_rows:
        raise RuntimeError("No quarterly Inflation & Wages rows were parsed.")

    def latest_for(field):
        for r in reversed(parsed_rows):
            if r.get(field) is not None:
                return {"value": r[field], "period": r["label"]}
        return {"value": None, "period": parsed_rows[-1]["label"]}

    latest_period_label = parsed_rows[-1]["label"]

    metrics = [
        {"key": "cpi_yoy", "label": "Headline Inflation (CPI YoY %)", "default": True},
        {"key": "wpi_yoy", "label": "Wage Price Index (WPI YoY %)", "default": True},
        {"key": "real_wage_growth", "label": "Real Wage Growth (WPI − CPI %)", "default": True},
        {"key": "trimmed_mean_yoy", "label": "Underlying Inflation (Trimmed Mean YoY %)", "default": False},
        {"key": "weighted_median_yoy", "label": "Weighted Median CPI (YoY %)", "default": False},
        {"key": "cpi_qoq", "label": "Quarterly Inflation (CPI QoQ %)", "default": False},
        {"key": "wpi_qoq", "label": "Quarterly Wage Growth (WPI QoQ %)", "default": False},
    ]

    payload = {
        "title": "Australian Inflation & Wage Growth",
        "source": "Reserve Bank of Australia (Tables G1 & H4) / ABS",
        "sourceUrl": "https://www.rba.gov.au/statistics/tables/",
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latestPeriod": parsed_rows[-1]["quarter"],
        "latestPeriodLabel": latest_period_label,
        "kpis": {
            "cpiYoy": latest_for("cpi_yoy"),
            "trimmedMeanYoy": latest_for("trimmed_mean_yoy"),
            "wpiYoy": latest_for("wpi_yoy"),
            "realWageGrowth": latest_for("real_wage_growth"),
        },
        "metrics": metrics,
        "rows": parsed_rows,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    print(f"\nSaved {len(parsed_rows)} quarters through {latest_period_label} -> {OUTPUT_PATH}")
    print(f"Latest Headline CPI: {payload['kpis']['cpiYoy']['value']}% ({payload['kpis']['cpiYoy']['period']})")
    print(f"Latest Trimmed Mean: {payload['kpis']['trimmedMeanYoy']['value']}% ({payload['kpis']['trimmedMeanYoy']['period']})")
    print(f"Latest WPI: {payload['kpis']['wpiYoy']['value']}% ({payload['kpis']['wpiYoy']['period']})")
    print(f"Latest Real Wage Growth: {payload['kpis']['realWageGrowth']['value']}% ({payload['kpis']['realWageGrowth']['period']})")


if __name__ == "__main__":
    fetch_and_build()
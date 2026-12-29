import csv
import io
import json
from datetime import datetime, timezone
from pathlib import Path

import requests

# Official ABS Data API (versioned Monthly CPI 2.0.0 & Quarterly WPI)
CPI_API_URL = "https://data.api.abs.gov.au/rest/data/ABS,CPI,2.0.0/1..10.50.M?startPeriod=2017-09&format=csvfilewithlabels"
WPI_API_URL = "https://data.api.abs.gov.au/rest/data/ABS,WPI/1.THRPEB..TOT.10.AUS.Q?startPeriod=2017-Q3&format=csvfilewithlabels"

ROOT_DIR = Path(__file__).resolve().parent.parent
NAMES_CSV_PATH = ROOT_DIR / "scripts" / "inflation_names.csv"
OUTPUT_PATH = ROOT_DIR / "public" / "data" / "inflation-categories.json"


def load_names_mapping() -> dict[str, dict]:
    if not NAMES_CSV_PATH.exists():
        raise FileNotFoundError(f"Missing mapping file: {NAMES_CSV_PATH}")

    mapping = {}
    with NAMES_CSV_PATH.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            orig = (row.get("Original") or "").strip()
            name = (row.get("Name") or "").strip()
            cat = (row.get("Category") or "").strip()
            inc = (row.get("Include") or "").strip().lower() == "yes"
            if not inc or not cat:
                continue

            keys = set()
            if name:
                keys.add(name.lower())
            parts = [p.strip() for p in orig.split(";") if p.strip()]
            if len(parts) >= 2:
                keys.add(parts[1].lower())

            for k in keys:
                mapping[k] = {"name": name or parts[1], "category": cat}
    return mapping


def split_code_label(val: str) -> tuple[str, str]:
    if ":" in val:
        code, label = val.split(":", 1)
        return code.strip(), label.strip()
    return val.strip(), val.strip()


def format_month_label(ym: str) -> str:
    try:
        dt = datetime.strptime(ym, "%Y-%m")
        return dt.strftime("%b %Y")
    except ValueError:
        return ym


def quarter_to_ym(q_str: str) -> str | None:
    if "-Q" not in q_str:
        return None
    year, q = q_str.split("-Q", 1)
    month_map = {"1": "03", "2": "06", "3": "09", "4": "12"}
    m = month_map.get(q.strip())
    return f"{year}-{m}" if m else None


def reindex_to_100(values: list[float | None]) -> list[float | None]:
    base = next((v for v in values if v is not None and v != 0), None)
    if base is None:
        return [None for _ in values]
    return [round((v / base) * 100.0, 2) if v is not None else None for v in values]


def fetch_and_build():
    mapping = load_names_mapping()

    print("Fetching Monthly CPI categories from ABS Data API (ABS,CPI,2.0.0)...")
    try:
        cpi_resp = requests.get(CPI_API_URL, timeout=60)
        cpi_resp.raise_for_status()
    except requests.RequestException as exc:
        print(f"WARNING: ABS Data API is currently unavailable ({exc}). Skipping ABS update so RBA updates can still commit.")
        return

    reader = csv.DictReader(io.StringIO(cpi_resp.text))
    series_meta = {}
    data_by_date: dict[str, dict[str, float]] = {}

    for row in reader:
        raw_index = row.get("INDEX") or ""
        code, label = split_code_label(raw_index)
        info = mapping.get(label.lower())
        if not info:
            continue

        period = (row.get("TIME_PERIOD") or "").strip()
        obs = (row.get("OBS_VALUE") or "").strip()
        if not period or not obs:
            continue
        try:
            val = float(obs)
        except ValueError:
            continue

        series_meta[code] = {"key": code, "name": info["name"], "category": info["category"]}
        data_by_date.setdefault(period, {})[code] = val

    if not series_meta:
        raise RuntimeError("No CPI series matched scripts/inflation_names.csv from the ABS Data API.")

    dates = sorted(data_by_date.keys())
    series_list = sorted(series_meta.values(), key=lambda s: (s["category"], s["name"]))

    print("Fetching Quarterly WPI from ABS Data API...")
    wpi_by_ym = {}
    try:
        wpi_resp = requests.get(WPI_API_URL, timeout=60)
        if wpi_resp.ok:
            for row in csv.DictReader(io.StringIO(wpi_resp.text)):
                sector = (row.get("SECTOR") or "").lower()
                if "private and public" not in sector:
                    continue
                ym = quarter_to_ym((row.get("TIME_PERIOD") or "").strip())
                obs = (row.get("OBS_VALUE") or "").strip()
                if ym and obs:
                    try:
                        wpi_by_ym[ym] = float(obs)
                    except ValueError:
                        pass
    except requests.RequestException as exc:
        print(f"WARNING: ABS WPI API unavailable ({exc}). Proceeding with CPI categories only.")

    raw_series: dict[str, list[float | None]] = {
        s["key"]: [data_by_date[d].get(s["key"]) for d in dates] for s in series_list
    }

    if wpi_by_ym:
        wpi_aligned = []
        last_val = None
        for d in dates:
            if d in wpi_by_ym:
                last_val = wpi_by_ym[d]
            wpi_aligned.append(last_val)
        series_list.append({"key": "WPI_ALL", "name": "Wages (WPI)", "category": "Wages"})
        raw_series["WPI_ALL"] = wpi_aligned
        print(f"Merged WPI ({len(wpi_by_ym)} quarterly observations).")

    indexed_series = {key: reindex_to_100(vals) for key, vals in raw_series.items()}

    out_rows = []
    for i, d in enumerate(dates):
        row_obj: dict[str, str | float] = {"date": d, "label": format_month_label(d)}
        for s in series_list:
            v = indexed_series[s["key"]][i]
            if v is not None:
                row_obj[s["key"]] = v
        out_rows.append(row_obj)

    categories = sorted({s["category"] for s in series_list})
    latest_label = out_rows[-1]["label"] if out_rows else ""

    payload = {
        "title": "Australian CPI Category Explorer",
        "source": "Australian Bureau of Statistics (ABS Data API - CPI & WPI)",
        "sourceUrl": "https://www.abs.gov.au/statistics/economy/price-indexes-and-inflation/consumer-price-index-australia/latest-release",
        "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latestPeriodLabel": latest_label,
        "categories": categories,
        "series": series_list,
        "rows": out_rows,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(f"\nSaved {len(series_list)} series across {len(categories)} categories ({len(out_rows)} months through {latest_label}) -> {OUTPUT_PATH}")


if __name__ == "__main__":
    fetch_and_build()

#!/usr/bin/env python3
"""Compare what the dashboard's own code computes (scripts/verify_app.mjs) with Triple Whale's Meta row,
for several date ranges and day by day. Any difference exits 1. Local use only.

  python scripts/verify_app_tw.py
"""
import json, os, pathlib, subprocess, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import fetch_data as F

ROOT = pathlib.Path(__file__).resolve().parent.parent
BRAND = sys.argv[sys.argv.index("--brand") + 1] if "--brand" in sys.argv else "1"
F.load_env(); c = F.config(BRAND); key = os.environ["TW_API_KEY"]; W = c.get("attribution_window") or "1_day"
app = json.loads(subprocess.run(["node", str(ROOT / "scripts" / "verify_app.mjs"), BRAND], capture_output=True, text=True, check=True).stdout)

def tw(s, e):
    q = f"""SELECT sum(spend) spend, sum(order_revenue) rev, sum(orders_quantity) orders, sum(new_customer_order_revenue) nc_rev,
        sum(new_customer_orders) nc_orders, sum(channel_reported_conversion_value) meta_rev, sum(clicks) clicks,
        sum(unique_visitors) page_vis FROM pixel_joined_tvf()
        WHERE channel='facebook-ads' AND model='Triple Attribution' AND attribution_window='{W}' AND event_date BETWEEN '{s}' AND '{e}'"""
    # Triple Whale's page estimates distinct visitors on big ranges (ClickHouse uniq), so it can read up to
    # about 1% off. The dashboard counts them exactly; compare with the exact count of the same rows.
    v = f"""SELECT uniqExact(cityHash64(triple_id)) vis, uniqExactIf(cityHash64(triple_id), is_new_visitor = 1) nv
        FROM sessions_table WHERE channel='facebook-ads' AND event_date BETWEEN '{s}' AND '{e}'"""
    return {**F.sql(c["shop"], q, s, e, key)[0], **F.sql(c["shop"], v, s, e, key)[0]}

bad = 0
print(f"{'range':25} {'metric':10} {'Triple Whale':>14} {'dashboard':>14}")
for r in app["ranges"]:
    t = tw(r["start"], r["end"])
    for k in ("spend", "rev", "orders", "nc_rev", "nc_orders", "meta_rev", "clicks", "nv", "vis"):
        a, b = F.n(t[k]), F.n(r[k])
        flag = "" if abs(a - b) <= 0.011 else "  <-- MISMATCH"
        bad += bool(flag)
        print(f"{r['start']}..{r['end'][5:]:10} {k:10} {a:14,.2f} {b:14,.2f}{flag}")
    print(f"{'':25} {'NVP':10} {F.n(t['nv']) / F.n(t['vis']) * 100:13.2f}% {r['nvp']:13.2f}%")
for d in app["daily"]:
    t = tw(d["day"], d["day"])
    ok = (int(F.n(t["nv"])), int(F.n(t["vis"]))) == (d["nv"], d["vis"])
    bad += not ok
    print(f"{d['day']} NVP  TW {F.n(t['nv']) / F.n(t['vis']) * 100:.2f}%  dashboard {d['nv'] / d['vis'] * 100:.2f}%{'' if ok else '  <-- MISMATCH'}")
print("ALL MATCH" if not bad else f"{bad} differences")
sys.exit(1 if bad else 0)

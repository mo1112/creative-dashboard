#!/usr/bin/env python3
"""Check the built public/data/latest.json against Triple Whale's own numbers, straight from its SQL API.

Recomputes each figure the way the dashboard does (sums for money and counts, distinct visitors for
new-visitor %) and compares with Triple Whale at account, campaign, ad set and ad level for several
date ranges. Prints only mismatches and a pass count; any mismatch exits 1. Local use only (it prints names).

  python scripts/verify_tw.py                 default ranges
  python scripts/verify_tw.py 2026-11-16 2026-11-22
"""
import base64, json, os, pathlib, struct, sys
from collections import defaultdict
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import fetch_data as F

ROOT = pathlib.Path(__file__).resolve().parent.parent
BRAND = sys.argv.pop(sys.argv.index("--brand") + 1) if "--brand" in sys.argv else "1"
if "--brand" in sys.argv: sys.argv.remove("--brand")
F.load_env(); c = F.config(BRAND); key = os.environ["TW_API_KEY"]
W = c.get("attribution_window") or "1_day"
M = json.loads((ROOT / "public/data" / ("latest.json" if BRAND == "1" else f"brand{BRAND}.json")).read_text(encoding="utf-8"))
days = M["days"]; di = {d: i for i, d in enumerate(days)}
vz = M["visitors"]
unpack = lambda fmt, s: struct.unpack(f"<{len(base64.b64decode(s)) // struct.calcsize(fmt)}{fmt}", base64.b64decode(s))
VD, VA, VV = unpack("B", vz["day"]), unpack("H", vz["ad"]), unpack("I", vz["v"])
ENT = vz["ads"]

def visitors(pred, lo, hi):
    seen, new = set(), set()
    for d, a, v in zip(VD, VA, VV):
        if lo <= d <= hi and pred(ENT[a]):
            seen.add(v >> 1)
            if v & 1: new.add(v >> 1)
    return len(new), len(seen)

# attr ad rows: [ad_id, name, adsetIdx, status, account, dd, ...]; dd [day, spend, meta_rev, meta_conv, px_rev, px_orders, imps, clk, nc_rev, nc_orders, ...]
sets = M["attr"]["adsets"]; camps = M["attr"]["campaigns"]
ad_info = {}
for row in M["attr"]["ads"]:
    s = sets[row[2]]; cmp = camps[s[2]]
    ad_info[row[0]] = tuple("" if x in (None, "", "(not set)") else x for x in (cmp[5], s[6])) + (row[5],)   # no id = "(not set)"

def ours(level, lo, hi):
    out = defaultdict(lambda: [0.0] * 8)
    for ad, (cid, sid, dd) in ad_info.items():
        k = {"account": "", "campaign": cid, "adset": sid, "ad": ad}[level]
        for r in dd:
            if lo <= r[0] <= hi:
                t = out[k]
                for j, src in enumerate((1, 4, 5, 8, 9, 2, 3, 7)):
                    t[j] += r[src]
    return out

COLS = ["spend", "rev", "orders", "nc_rev", "nc_orders", "meta_rev", "meta_orders", "clicks"]
def theirs(level, s, e):
    g = {"account": "''", "campaign": "toString(campaign_id)", "adset": "toString(adset_id)", "ad": "toString(ad_id)"}[level]
    q = f"""SELECT {g} AS k, sum(spend) spend, sum(order_revenue) rev, sum(orders_quantity) orders,
        sum(new_customer_order_revenue) nc_rev, sum(new_customer_orders) nc_orders,
        sum(channel_reported_conversion_value) meta_rev, sum(channel_reported_conversions) meta_orders, sum(clicks) clicks,
        sum(unique_visitors) page_uv
        FROM pixel_joined_tvf() WHERE channel='facebook-ads' AND model='Triple Attribution' AND attribution_window='{W}'
        AND event_date BETWEEN '{s}' AND '{e}' GROUP BY k"""
    # Triple Whale labels rows with no campaign "(not set)"; the data keeps them under an empty id.
    out = {}
    norm = lambda k: "" if str(k) in ("(not set)", "None") else str(k or "")
    for r in F.whole(lambda cond: F.sql(c["shop"], q.replace(" GROUP BY k", f" {cond} GROUP BY k"), s, e, key), "toString(ad_id)" if level == "ad" else "toString(adset_id)" if level == "adset" else "1"):
        t = out.setdefault(norm(r["k"]), {**dict.fromkeys(COLS, 0.0), "nv": 0, "uv": 0})
        for col in COLS:
            t[col] += F.n(r[col])
    # Triple Whale's page estimates distinct visitors on big ranges (ClickHouse uniq), so it can read up to
    # about 1% off. The dashboard counts them exactly; compare with the exact count of the same rows.
    v = f"""SELECT {g} AS k, uniqExact(cityHash64(triple_id)) uv, uniqExactIf(cityHash64(triple_id), is_new_visitor = 1) nv
        FROM sessions_table WHERE channel='facebook-ads' AND event_date BETWEEN '{s}' AND '{e}' GROUP BY k"""
    for r in F.sql(c["shop"], v, s, e, key):
        if norm(r["k"]) in out:
            out[norm(r["k"])].update(nv=r["nv"], uv=r["uv"])
    return out

ranges = [tuple(sys.argv[1:3])] if len(sys.argv) > 2 else [(days[-8], days[-2]), (days[-31], days[-2]), (days[0], days[-2]), (days[-14], days[-8]), (days[-2], days[-2]), ("2026-11-16", "2026-11-22")]
bad = ok = 0
for s, e in [r for r in ranges if r[0] in di and r[1] in di]:
    lo, hi = di[s], di[e]
    for level in ("account", "campaign", "adset", "ad"):
        T = theirs(level, s, e); O = ours(level, lo, hi)
        top = sorted(T, key=lambda k: -F.n(T[k]["spend"]))[: (1 if level == "account" else 25)]
        for k in top:
            t, o = T[k], O.get(k, [0.0] * 8)
            for j, col in enumerate(COLS):
                if abs(F.n(t[col]) - o[j]) > 0.011:
                    bad += 1; print(f"MISMATCH {s}..{e} {level} {k} {col}: TW {F.n(t[col]):.2f} ours {o[j]:.2f}")
                else:
                    ok += 1
            pred = {"account": lambda a: True, "campaign": lambda a, k=k: a[1] == k, "adset": lambda a, k=k: a[2] == k, "ad": lambda a, k=k: a[0] == k}[level]
            nv, uv = visitors(pred, lo, hi)
            if (nv, uv) != (int(F.n(t["nv"])), int(F.n(t["uv"]))):
                bad += 1; print(f"MISMATCH {s}..{e} {level} {k} visitors: TW {int(F.n(t['nv']))}/{int(F.n(t['uv']))} ours {nv}/{uv}")
            else:
                ok += 1
    print(f"{s}..{e}: checked", flush=True)
print(f"{ok} figures match, {bad} do not")
sys.exit(1 if bad else 0)

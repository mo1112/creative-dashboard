#!/usr/bin/env python3
"""Pull the brand's Meta ad data from the Triple Whale SQL API and build public/data/latest.json.

Everything is Meta: spend, delivery, revenue and purchases are Meta-reported (through Triple Whale);
new-customer and new-visitor figures are Triple Whale's pixel numbers for those Meta ads. All of the
shop's Meta ad accounts are included. A creative is one video (Triple Whale's content hash) or one
image, so copies and renamed ads roll together.

Env:
  TW_API_KEY          Triple Whale API key for the shop (locally: put TW_API_KEY=... in ./.env)
  DASHBOARD_CONFIG    the config JSON (in CI); locally ./config.json is read instead
  LIVE_DATA_URL       optional: published latest.json, reused if this refresh fails

Usage:
  python3 scripts/fetch_data.py            full refresh -> public/data/latest.json
  python3 scripts/fetch_data.py --check    test the key + shop id (yesterday's Meta spend)
  python3 scripts/fetch_data.py --names 60 print the top ad / ad set names (to set up naming)
"""
import hashlib, json, os, pathlib, re, sys, time, urllib.request
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from urllib.error import HTTPError
from urllib.parse import urlparse

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from naming import clean, configure, parse
from one_vocab import tidy

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = "https://api.triplewhale.com/api/v2/orcabase/api/sql"
# Triple Whale's Attribution page (Acquisition > Attribution) is set to Triple Attribution with a 1-day window
# (checked 12/15). Always filter the window: a query that filters the model but not the window silently
# returns the Lifetime rows. If the team changes the window in Triple Whale, set "attribution_window" in config.json.
WINDOW = "1_day"
META = "channel = 'facebook-ads' AND model = 'Triple Attribution' AND attribution_window = '1_day'"
WINDOW_DAYS = 120          # days of history shown
MATURE_DAYS = 14           # a creative counts in win rates once it is this many days old
LOOKBACK = "2024-01-01"    # how far back to look for an ad's first spend day
THUMBS = "https://files.triplewhale.com/thumbnails/facebook-ads"
DIMS = ["product", "angle", "sub_angle", "concept", "icp", "script", "format", "mechanism", "awareness_stage", "creative_no",
        "strategist", "editor", "hook", "batch", "landing_page", "adset_label", "task_id",
        "look", "visual_lead", "speaker", "hook_type", "emotion", "lead_symptom", "audience", "villain", "offer_type", "tag_check"]
# Editor-sheet task id as the ads carry it: "T-266", "T235 - H1", "Task 306 - ...", or "306 - H4".
TASK = re.compile(r"\bT-?(\d{3})\b|\btask\s*#?\s*(\d{3})\b|^\s*(\d{3})\s*-\s*[HV]\d", re.I)


def watched_tags(c):
    """Labels from watching the videos, packed small enough for a secret (config "watched_tags"):
    {"fields": [...], "vocab": [[values], ...], "rows": {sha1(creative_key)[:10]: [index or -1, ...]}}.
    Smaller form: "abc" (one character per value, "." = none) and "rows" as one string of key + one character per field."""
    w = c.get("watched_tags") or {}
    if isinstance(w.get("rows"), str):
        at, size = {ch: i for i, ch in enumerate(w["abc"])}, 10 + len(w["fields"])
        recs = [w["rows"][i:i + size] for i in range(0, len(w["rows"]), size)]
        return {r[:10]: {f: w["vocab"][j][at[ch]] for j, (f, ch) in enumerate(zip(w["fields"], r[10:])) if ch != "."} for r in recs}
    return {k: {f: w["vocab"][j][x] for j, (f, x) in enumerate(zip(w["fields"], r)) if x >= 0}
            for k, r in (w.get("rows") or {}).items()}


def apply_watched(tags, gk, watched):
    """Watched labels win over the name, except the funnel stage the team wrote in the name."""
    seen = watched.get(hashlib.sha1(gk.encode()).hexdigest()[:10]) or {}
    tags.update({k: v for k, v in seen.items() if k in DIMS or k == "format" or (k == "funnel" and not tags.get("funnel"))})
    return bool(seen)


def one_spelling(out):
    """One spelling per tag value: the one with the most spend."""
    for k in DIMS:
        best = defaultdict(Counter)
        sk = lambda v: re.sub(r"\W+", "", str(v).lower())
        for a in out:
            if a.get(k):
                best[sk(a[k])][a[k]] += a["metrics"]["spend"]
        for a in out:
            if a.get(k):
                a[k] = best[sk(a[k])].most_common(1)[0][0]


def retag(target, c):
    """After a failed refresh: put the current watched labels on the last published data. The numbers and
    their date stay as they were. Leaves readable JSON for encrypt_data.py, like a normal refresh does."""
    m = open_published(target.read_bytes())
    watched = watched_tags(c)
    n_done = sum(apply_watched(a, a["creative_key"], watched) for a in m["ads"])
    tidy(m["ads"], c)
    one_spelling(m["ads"])
    target.write_text(json.dumps(m, separators=(",", ":"), default=str))
    return n_done


def task_of(names, adsets=()):
    """The task id of a creative: from its ad names first, then from its ad set names."""
    for text in [*names, *adsets]:
        m = TASK.search(text or "")
        if m:
            return f"T-{next(g for g in m.groups() if g)}"
    return None


def load_env():
    """Local runs: read KEY=value lines from ./.env (gitignored) for anything not already set."""
    f = ROOT / ".env"
    if f.exists():
        for line in f.read_text().splitlines():
            k, _, v = line.partition("=")
            if k.strip() and not k.startswith("#") and v.strip():
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def config(brand="1"):
    """The settings of one brand. Brand 1 is the main config below; brand 2 is the secret BRAND2_CONFIG
    (locally ./config2.json), or None when it isn't set up."""
    if str(brand) != "1":
        f = ROOT / f"config{brand}.json"
        raw = os.environ.get(f"BRAND{brand}_CONFIG", "").strip() or (f.read_text(encoding="utf-8") if f.exists() else "")
        return json.loads(raw) if raw else None
    # GitHub secrets cap at 48 KB, so a big config is stored as "xz:" + base64(xz(json)),
    # split across DASHBOARD_CONFIG, DASHBOARD_CONFIG_2, DASHBOARD_CONFIG_3 (joined in order).
    raw = "".join(os.environ.get(n, "") for n in ("DASHBOARD_CONFIG", "DASHBOARD_CONFIG_2", "DASHBOARD_CONFIG_3"))
    raw = raw.strip() or (ROOT / "config.json").read_text(encoding="utf-8")
    if raw.startswith("xz:"):
        import base64, lzma
        raw = lzma.decompress(base64.b64decode(raw[3:])).decode("utf-8")
    c = json.loads(raw)
    # Optional additions on top of the main config (secret DASHBOARD_EXTRA, plain JSON): dictionaries
    # are merged key by key, lists are appended, anything else replaces.
    extra = os.environ.get("DASHBOARD_EXTRA", "").strip()
    for k, v in (json.loads(extra) if extra else {}).items():
        if isinstance(v, dict) and isinstance(c.get(k), dict):
            c[k] = {**c[k], **v}
        elif isinstance(v, list) and isinstance(c.get(k), list):
            c[k] = c[k] + v
        else:
            c[k] = v
    for k in ("name", "shop"):
        if not c.get(k):
            sys.exit(f"config is missing '{k}'")
    return c


def sql(shop, query, start, end, key, tries=4):
    body = json.dumps({"shopId": shop, "query": query, "period": {"startDate": start, "endDate": end}}).encode()
    for attempt in range(tries):
        req = urllib.request.Request(API, data=body, method="POST", headers={
            "x-api-key": key, "content-type": "application/json", "accept": "application/json",
            "user-agent": "Mozilla/5.0 (creative-dashboard refresh)"})
        try:
            with urllib.request.urlopen(req, timeout=300) as r:
                data = json.load(r)
            if isinstance(data, dict):
                data = data.get("data") or data.get("rows") or []
            return data
        except HTTPError as e:
            msg = e.read().decode(errors="replace")[:400]
            if e.code in (429, 500, 502, 503, 504) and attempt < tries - 1:
                time.sleep(15 * (attempt + 1))
                continue
            raise RuntimeError(f"Triple Whale {e.code} for {shop}: {msg}")
    return []


CAP = 50_000   # the API returns at most this many rows, without saying it cut any


def whole(fetch, col, parts=1, part=0):
    """All rows of a query, however big. fetch(cond) runs it with an extra condition; when the answer is
    over the API's limits (50,000 rows, or 10 MB = error 396) it is asked for in 4 groups, by a hash of
    col, so no row is missed or counted twice."""
    try:
        rows = fetch(f"AND ifNull(cityHash64({col}), 0) % {parts} = {part}" if parts > 1 else "")
        if len(rows) < CAP:
            return rows
    except RuntimeError as e:
        if "Code: 396" not in str(e):
            raise
    if parts >= 1024:
        raise RuntimeError("a query is over the size limit even when split")
    return [r for k in range(4) for r in whole(fetch, col, parts * 4, part + k * parts)]


def n(v):
    try:
        return float(v or 0)
    except (TypeError, ValueError):
        return 0.0


def r2(v):
    v = round(v, 2)
    return int(v) if v == int(v) else v


def acct_id(v):
    return str(v or "").removeprefix("act_")


def manager_url(biz, act, ad):
    b = f"&business_id={biz}&global_scope_id={biz}" if biz else ""
    return f"https://adsmanager.facebook.com/adsmanager/manage/ads/edit/standalone?act={act}{b}&selected_ad_ids={ad}"


def landing(url):
    if not url:
        return None
    p = urlparse(url)
    tail = p.path.rstrip("/").split("/")[-1] if p.path.strip("/") else "home"
    return tail or "home"


def open_published(raw):
    """The last published data of a brand, decrypted (the same scheme as encrypt_data.py)."""
    import base64, gzip
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    e = json.loads(raw)
    key = hashlib.pbkdf2_hmac("sha256", os.environ["DASHBOARD_PASSWORD"].encode(), base64.b64decode(e["salt"]), e["iterations"], 32)
    return json.loads(gzip.decompress(AESGCM(key).decrypt(base64.b64decode(e["iv"]), base64.b64decode(e["data"]), None)))


def visitor_rows_from(m, daily, ads, keep_to=None):
    """Visitor rows for when sessions_table is off limits: the exact rows already published, up to the
    last full day they cover, then each ad's daily counts. In those later days someone who comes back on
    another day, or through another ad, is counted again. (Daily counts alone would be far off: over the
    whole account they read 39% new where the exact figure is 92%.) Returns (rows, last exact day)."""
    import base64, struct
    src, days = m["visitors"], m["days"]
    exact_to = src.get("exact_to") or (date.fromisoformat(days[-1]) - timedelta(days=1)).isoformat()
    un = lambda fmt, size, t: struct.unpack(f"<{src['rows']}{fmt}", base64.b64decode(t))
    rows = []
    for di, ai, v in zip(un("B", 1, src["day"]), un("H", 2, src["ad"]), un("I", 4, src["v"])):
        if days[di] <= (keep_to or exact_to):
            a, camp, aset = src["ads"][ai]
            rows.append({"d": days[di], "ad": a, "c": camp, "s": aset, "v": v >> 1, "nw": v & 1})
    at = {a["ad"]: (str(a.get("camp_id") or ""), str(a.get("set_id") or "")) for a in ads}
    vid = 0
    for r in daily:
        if r["d"][:10] <= exact_to:
            continue
        ad, (camp, aset) = r["ad"], at.get(r["ad"], ("", ""))
        new = int(round(n(r["nv"])))
        for k in range(int(round(n(r["vis"])))):
            vid -= 1
            rows.append({"d": r["d"], "ad": "" if ad.startswith("(not set)|") else ad, "c": camp, "s": aset, "v": vid, "nw": int(k < new)})
    return rows, exact_to


def rebuilt_rows(c, key, m, ads, start, end):
    """Published visitor history plus rebuilt rows for every later day (see rebuild_visitors.py). A finished
    day is rebuilt once, after it has ended, and then kept. Returns (rows, last exact day, last kept day)."""
    import rebuild_visitors as rv
    src, last_full = m["visitors"], (end - timedelta(days=1)).isoformat()
    keep = src.get("rebuilt_to") or src.get("exact_to") or (date.fromisoformat(m["days"][-1]) - timedelta(days=1)).isoformat()
    rows, exact_to = visitor_rows_from(m, [], ads, keep)
    first = start.isoformat()
    rows = [r for r in rows if r["d"] >= first]
    topics = {x: a.get("concept") or "-" for a in m["ads"] for x in a["meta_ad_ids"]}
    at = {a["ad"]: (str(a.get("camp_id") or ""), str(a.get("set_id") or "")) for a in ads}
    run = lambda q, a, b: sql(c["shop"], q, a, b, key)
    R, d = rv.Rebuilder(rows, topics, exact_to), date.fromisoformat(keep) + timedelta(days=1)
    while d <= end:
        day = d.isoformat(); starts = rv.start_days(first, day)
        got = rv.ask(run, META, starts, day)
        if got["all"][day].get("all", (0, 0))[1]:
            for a, v, new in R.day(day, starts, got):
                camp, aset = at.get(a, ("", ""))
                rows.append({"d": day, "ad": a, "c": camp, "s": aset, "v": v, "nw": new})
        d += timedelta(days=1)
    return rows, exact_to, max(keep, last_full)


def pull(c, key, start, end):
    """Daily per-ad Meta rows, per-ad details, and each ad's first spend day."""
    shop, s, e = c["shop"], start.isoformat(), end.isoformat()
    def daily_rows(d, x):
        a, b = d.isoformat(), x.isoformat()
        return whole(lambda cond: sql(shop, f"""
            SELECT if(toString(ad_id) IN ('', '0', '(not set)'), concat('(not set)|', toString(campaign_id)), toString(ad_id)) AS ad, toString(event_date) AS d, sum(spend) AS spend,
                   sum(channel_reported_conversion_value) AS meta_rev, sum(channel_reported_conversions) AS meta_orders,
                   sum(order_revenue) AS px_rev, sum(orders_quantity) AS px_orders,
                   sum(new_customer_order_revenue) AS nc_rev, sum(new_customer_orders) AS nc_orders,
                   sum(new_visitors) AS nv, sum(unique_visitors) AS vis,
                   sum(impressions) AS imps, sum(clicks) AS clk, sum(outbound_clicks) AS oclk
            FROM pixel_joined_tvf() WHERE {META} AND event_date BETWEEN '{a}' AND '{b}' {cond}
            GROUP BY ad, d HAVING spend > 0 OR meta_rev > 0 OR px_rev > 0 OR px_orders > 0 OR nc_orders > 0 OR meta_orders > 0 OR imps > 0 OR clk > 0 OR vis > 0""", a, b, key), "toString(ad_id)")

    daily, d = [], start
    while d <= end:
        x = min(d + timedelta(days=6), end)
        daily += daily_rows(d, x)
        d = x + timedelta(days=1)
    ads = whole(lambda cond: sql(shop, f"""
        SELECT if(toString(ad_id) IN ('', '0', '(not set)'), concat('(not set)|', toString(campaign_id)), toString(ad_id)) AS ad, argMax(ad_name, event_date) AS name, argMax(adset_name, event_date) AS adset,
               argMax(campaign_name, event_date) AS campaign, replaceOne(toString(argMax(account_id, event_date)), 'act_', '') AS account,
               argMax(toString(campaign_id), event_date) AS camp_id, argMax(toString(adset_id), event_date) AS set_id,
               argMaxIf(video_content_hash, event_date, video_content_hash != '') AS vhash,
               argMaxIf(video_url, event_date, video_url != '') AS vurl,
               argMaxIf(ad_image_url, event_date, ad_image_url != '') AS img,
               argMaxIf(destination_url, event_date, destination_url != '') AS dest,
               argMax(ad_type, event_date) AS kind, sum(spend) AS total,
               sum(orders_quantity) AS px_o, sum(order_revenue) AS px_r, sum(unique_visitors) AS px_v
        FROM pixel_joined_tvf() WHERE {META} AND event_date BETWEEN '{s}' AND '{e}' {cond}
        GROUP BY ad""", s, e, key), "toString(ad_id)")
    # Every ad with any row, revenue on days without spend included. Triple Whale only returns those
    # pixel-only rows when the query reads a pixel column, hence px_o / px_r / px_v above (12/15).
    first = whole(lambda cond: sql(shop, f"""
        SELECT toString(ad_id) AS ad, toString(minIf(event_date, spend > 0)) AS first_day
        FROM pixel_joined_tvf() WHERE {META} AND event_date BETWEEN '{LOOKBACK}' AND '{e}'
          AND ad_id IN (SELECT DISTINCT ad_id FROM pixel_joined_tvf() WHERE {META} AND event_date BETWEEN '{s}' AND '{e}' AND spend > 0) {cond}
        GROUP BY ad""", LOOKBACK, e, key), "toString(ad_id)")
    # Visitors, one row per (day, ad, visitor). Triple Whale counts unique visitors as distinct people
    # inside whatever is being looked at, so they cannot be added up across days or ads. sessions_table
    # reproduces Triple Whale's figures exactly (checked 12/15 at channel, ad and day level); the dashboard
    # counts distinct visitors from these rows for any set of ads and dates.
    def visitor_rows(day):
        a = day.isoformat()
        return whole(lambda cond: sql(shop, f"""
            SELECT toString(event_date) AS d, toString(ad_id) AS ad, toString(campaign_id) AS c, toString(adset_id) AS s,
                   cityHash64(triple_id) AS v, max(is_new_visitor) AS nw
            FROM sessions_table WHERE channel = 'facebook-ads' AND event_date = '{a}' {cond}
            GROUP BY d, ad, c, s, v""", a, a, key), "triple_id")

    from concurrent.futures import ThreadPoolExecutor
    try:
        with ThreadPoolExecutor(3) as pool:
            vis = [r for rows in pool.map(visitor_rows, [start + timedelta(days=i) for i in range((end - start).days + 1)]) for r in rows]
    except RuntimeError as err:
        if "RBAC" not in str(err):
            raise
        # This account may read the daily visitor counts but not the visitor-level table.
        print("  visitor-level table not allowed", flush=True)
        try:
            raw = urllib.request.urlopen(c["published_url"], timeout=60).read()
            m = open_published(raw)
            try:
                vis, c["exact_to"], c["rebuilt_to"] = rebuilt_rows(c, key, m, ads, start, end)
                print("  using the published visitor history, then days rebuilt from finished counts", flush=True)
            except Exception as e3:
                vis, c["exact_to"] = visitor_rows_from(m, daily, ads)
                print(f"  rebuild failed ({type(e3).__name__}); using daily counts", flush=True)
        except Exception as e2:   # no new-visitor figures at all is better than wrong ones
            vis = []
            print(f"  no visitor history to use: {type(e2).__name__}", flush=True)
    return daily, ads, {r["ad"]: str(r["first_day"])[:10] for r in first}, vis


CARD_FIELDS = {"concept": "concept", "icp": "icp", "angle": "angle", "mechanism": "mechanism", "trigger": "sub_angle",
               "awareness": "awareness_stage", "structure": "script", "format": "format", "product": "product",
               "strategist": "strategist"}


DOC = re.compile(r"/document/d/([A-Za-z0-9_-]{20,})")


def card_tags(desc):
    """The tag lines of a card's description ("Mechanism: <value>")."""
    got = {}
    for line in (desc or "").splitlines():
        k, _, v = line.partition(":")
        field = CARD_FIELDS.get(k.strip().lower())
        v = re.sub(r"\s*\((proposed|new|tbc)[^)]*\)\s*$", "", v.strip(), flags=re.I)
        # A tag is a short dropdown value; a sentence (older cards' free text) is not one, so skip it.
        if len(v) > 40 or ". " in v:
            continue
        if field and v and v.lower() not in ("none", "n/a", "-", "no fit"):
            got[field] = v
    return got


def card_fields(card, c):
    """Tags held in a card's dropdown fields. They only fill gaps: the description and hand labels win."""
    got = {}
    for f in card.get("custom_fields") or []:
        name, v = (f.get("name") or "").lower(), f.get("value")
        if v is None or f.get("type") != "drop_down":
            continue
        opts = (f.get("type_config") or {}).get("options") or []
        pick = next((o.get("name") for o in opts if v in (o.get("id"), o.get("orderindex"))), None)
        if not pick:
            continue
        if name.endswith("concept"):
            got["concept"] = pick
        elif name == "awareness stage":
            got["awareness_stage"] = pick[:1].upper() + pick[1:].lower()
        elif name == "format" and (c.get("card_formats") or {}).get(pick):
            got["format"] = c["card_formats"][pick]
    return got


def sheet_docs(c):
    """{task id: brief doc id} from the editor sheet (config task_sheet: {"id", "tab"})."""
    import csv, io
    from urllib.parse import quote
    t = c["task_sheet"]
    url = (f"https://docs.google.com/spreadsheets/d/{t['id']}/gviz/tq?tqx=out:csv&headers=0"
           f"&sheet={quote(t['tab'])}&range=A1:N5000")
    with urllib.request.urlopen(url, timeout=60) as r:
        rows = list(csv.reader(io.StringIO(r.read().decode("utf-8"))))
    out = {}
    for row in rows:
        task = next((m.group(1) for x in row[:4] for m in [re.fullmatch(r"\s*T-?(\d{3})\s*", x, re.I)] if m), None)
        doc = next((m.group(1) for x in row for m in [DOC.search(x)] if m), None)
        if task and doc:
            out[f"T-{task}"] = doc
    return out


def clickup(path, token):
    req = urllib.request.Request(f"https://api.clickup.com/api/v2/{path}", headers={"Authorization": token})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def load_cards(c):
    """Our own ads take their tags from their ClickUp cards, read fresh on every refresh.

    New briefs link themselves: the editor sheet gives each task number its brief doc, and the card is
    the one in the ClickUp list (config card_list) that carries the same doc link. config card_links
    (task number -> card id) covers older cards and wins; config creative_tasks maps a creative to a
    task number, for ads launched without the number in their name. Needs CLICKUP_TOKEN. Whatever can't
    be read is skipped and the tags saved in config task_tags stay. Prints counts only."""
    links, token = dict(c.get("card_links") or {}), os.environ.get("CLICKUP_TOKEN", "").strip()
    if not token:
        print("  cards: skipped (no token)", flush=True)
        return
    cards, auto = {}, set()
    if c.get("task_sheet") and c.get("card_list"):
        try:
            by_doc, page = defaultdict(set), 0
            while page < 50:
                got = clickup(f"list/{c['card_list']}/task?include_closed=true&subtasks=true&page={page}", token)
                for t in got.get("tasks") or []:
                    cards[t["id"]] = t
                    text = (t.get("description") or "") + " " + " ".join(
                        str(f.get("value")) for f in t.get("custom_fields") or [] if (f.get("name") or "").lower() == "brief doc")
                    for d in set(DOC.findall(text)):
                        by_doc[d].add(t["id"])
                if got.get("last_page") or not got.get("tasks"):
                    break
                page += 1
            docs = sheet_docs(c)
            times = Counter(docs.values())
            for task, doc in docs.items():
                # A doc shared by several tasks or cards does not say which is which: leave it alone.
                if task not in links and times[doc] == 1 and len(by_doc.get(doc) or ()) == 1:
                    links[task] = next(iter(by_doc[doc]))
                    auto.add(task)
        except Exception as e:
            print(f"  cards: automatic linking failed ({type(e).__name__}); using saved links", flush=True)
    tt, fb, ok, bad = c.setdefault("task_tags", {}), c.setdefault("task_fallback", {}), 0, 0
    who = c.get("card_strategists") or {}
    for task, cid in links.items():
        card = cards.get(cid)
        if card is None:
            try:
                card = clickup(f"task/{cid}", token)
            except Exception:
                bad += 1
                continue
            time.sleep(0.4)   # ClickUp allows 100 requests a minute
        got = card_tags(card.get("description"))
        if got.get("strategist"):
            known = next((v for k, v in who.items() if k.lower() in got["strategist"].lower()), None)
            if known:
                got["strategist"] = known
            elif task not in auto and c.get("card_strategist"):
                got["strategist"] = c["card_strategist"]   # the label the dashboard uses for us
        fb[task] = {**card_fields(card, c), **(fb.get(task) or {})}
        if got:
            tt[task] = {**(tt.get(task) or {}), **got}
            ok += 1
    print(f"  cards: {ok} read, {bad} failed, {len(links) - ok - bad} without tags, {len(auto)} linked automatically", flush=True)


def finalize_tags(c, tags, rows, gk=None):
    """Bring a creative's tags onto the ClickUp vocabulary (config.json holds the brand words).

    Order: the ClickUp card's tags for our own ads (config task_tags, by the T-### in the ad name) win;
    then hand labels from watching the video (already merged); then what the names say. Product is the
    one the landing page sells when the page says so (config product_pages), and Concept is the pain
    point that product treats (config concept_from_product). The concept read from ad set names is kept
    as "Ad Set Name". Old values renamed in ClickUp are renamed here (config renames)."""
    t = dict(tags)
    names = [a.get("name") or "" for a in rows]
    # The number in the ad name, then the script link (config), then the number in the ad set name.
    task = task_of(names) or (c.get("creative_tasks") or {}).get(gk) or task_of([], [a.get("adset") for a in rows])
    if task and (c.get("task_tags") or c.get("task_sheet")):
        t["task_id"] = task
    named = (c.get("naming") or {}).get("custom") == "id-anchored"   # these names state the concept outright
    if t.get("concept") and not named:
        t["adset_label"] = t.pop("concept")
    page = next((landing(a.get("dest")) for a in rows if a.get("dest")), None) or ""
    for rx, prod in c.get("product_pages") or []:
        if re.search(rx, page, re.I):
            t["product"] = prod
            break
    else:
        if t.get("product") in ("Statics", "Unclear"):
            t.pop("product")
    t.update((c.get("task_tags") or {}).get(task) or {})
    for field, m in (c.get("renames") or {}).items():
        if t.get(field) in m:
            t[field] = m[t[field]]
    for k, v in ((c.get("task_fallback") or {}).get(task) or {}).items():
        if k != "concept" and not t.get(k):
            t[k] = v
    if not (c.get("task_tags") or {}).get(task, {}).get("concept"):
        t["concept"] = (c.get("concept_from_product") or {}).get(t.get("product")) or t.get("concept")
    if not t.get("concept"):   # the pain point the landing page is about, where the page name says it
        t["concept"] = next((v for rx, v in c.get("page_concepts") or [] if re.search(rx, page, re.I)), None)
    return t


def build(c, daily, ads, first, start, end, vis=()):
    biz = c.get("business_ids", {})
    configure(c)
    # Start once there is both new-customer data and spend: NC ratios never divide by spend the
    # pixel missed, and charts don't open on an empty stretch.
    nc_days = [r["d"][:10] for r in daily if n(r["nc_rev"]) > 0]
    spend_days = [r["d"][:10] for r in daily if n(r["spend"]) > 0]
    cut = max(min(nc_days or [start.isoformat()]), min(spend_days or [start.isoformat()]))
    if cut > start.isoformat():
        start = date.fromisoformat(cut)
        daily = [r for r in daily if r["d"][:10] >= cut]
    per = defaultdict(list)
    for r in daily:
        per[r["ad"]].append(r)
    days = sorted({r["d"][:10] for r in daily})
    didx = {d: i for i, d in enumerate(days)}
    monday = lambda d: (date.fromisoformat(d) - timedelta(days=date.fromisoformat(d).weekday())).isoformat()
    weeks = sorted({monday(d) for d in days})
    widx = {w: i for i, w in enumerate(weeks)}

    # Visitor rows -> compact arrays for the app, plus per-ad lookups for the figures computed here.
    vis_ads, vis_ad_idx, vid = [], {}, {}
    vrows = []
    for r in vis:
        di = didx.get(str(r["d"])[:10])
        if di is None:
            continue
        ak = (str(r["ad"] or ""), str(r["c"] or ""), str(r["s"] or ""))
        if ak not in vis_ad_idx:
            vis_ad_idx[ak] = len(vis_ads); vis_ads.append(ak)
        v = vid.setdefault(r["v"], len(vid))
        vrows.append((di, vis_ad_idx[ak], v, 1 if n(r["nw"]) else 0))
    by_ad = defaultdict(list)
    for di, ai, v, nw in vrows:
        by_ad[vis_ads[ai][0]].append((di, v, nw))
    didx_set = set(range(len(days)))

    def day_visitors(ids):
        seen, new = defaultdict(set), defaultdict(set)
        for i in ids:
            for di, v, nw in by_ad.get(i, ()):
                seen[di].add(v)
                if nw:
                    new[di].add(v)
        return {di: (len(new[di]), len(s)) for di, s in seen.items()}

    def window_visitors(ids):
        seen, new = set(), set()
        for i in ids:
            for di, v, nw in by_ad.get(i, ()):
                seen.add(v)
                if nw:
                    new.add(v)
        return len(new), len(seen)

    groups = defaultdict(list)
    for a in ads:
        a["tags"] = {k: v for k, v in parse(a.get("name") or "", a.get("adset") or "", a.get("campaign") or "").items() if v not in (None, "")}
        img = re.sub(r"\?.*", "", a.get("img") or "")
        gk = ("v:" + a["vhash"] if a.get("vhash") else "i:" + img if img else "n:" + clean(a.get("name") or a["ad"]))
        groups[gk].append(a)

    out = []
    start_s, end_s = start.isoformat(), end.isoformat()
    last_days = set(days[-2:])
    watched = watched_tags(c)
    for gk, rows in groups.items():
        rows.sort(key=lambda a: -n(a.get("total")))
        tags = {}
        for a in sorted(rows, key=lambda a: (not a["tags"].get("structured"), -n(a.get("total")))):
            for k, v in a["tags"].items():
                tags.setdefault(k, v)
        # Hand labels from creative teardowns (config.json -> "creative_tags", keyed by creative_key) win over the name.
        tags.update({k: v for k, v in ((c.get("creative_tags") or {}).get(gk) or {}).items() if k in DIMS and v})
        tags = finalize_tags(c, tags, rows, gk)
        apply_watched(tags, gk, watched)
        ids = [a["ad"] for a in rows]
        # dd rows: [day, spend, rev, orders, nc_rev, nc_orders, new_visitors, visitors, impressions, clicks,
        #           meta_rev, meta_orders, outbound_clicks]. Revenue and orders are Triple Whale's (Triple
        #           Attribution, 1-day, as on its Attribution page); meta_* are what Meta reports. Visitors are
        #           distinct people per day across all copies of the creative (from sessions_table).
        dd, wk = defaultdict(lambda: [0.0] * 12), defaultdict(lambda: [0.0] * 4)
        for i in ids:
            for r in per.get(i, []):
                d = r["d"][:10]
                vals = [n(r[k]) for k in ("spend", "px_rev", "px_orders", "nc_rev", "nc_orders")] + [0, 0] + \
                       [n(r[k]) for k in ("imps", "clk", "meta_rev", "meta_orders", "oclk")]
                v = dd[didx[d]]
                for j, x in enumerate(vals):
                    v[j] += x
                w = wk[widx[monday(d)]]
                w[0] += vals[0]; w[1] += vals[1]; w[2] += vals[3]; w[3] += vals[4]
        for di, (nv_d, vis_d) in day_visitors(ids).items():
            if di in didx_set:
                dd[di][5], dd[di][6] = nv_d, vis_d
        t = [sum(v[j] for v in dd.values()) for j in range(12)]
        spend, rev, txns, nc_rev, nc_txns, _, _, imps, clk, meta_rev, meta_txns, oclk = t
        nv, vis = window_visitors(ids)
        if not any(t) and not vis:
            continue
        firsts = sorted(first[i] for i in ids if first.get(i))
        fd = firsts[0] if firsts else None
        m = {"spend": round(spend, 2), "rev": round(rev, 2), "txns": txns, "pixel_rev": round(rev, 2), "pixel_txns": txns,
             "meta_rev": round(meta_rev, 2), "meta_txns": meta_txns, "outbound_clicks": oclk,
             "meta_roas": round(meta_rev / spend, 4) if spend else 0, "nc_rev": round(nc_rev, 2), "nc_txns": nc_txns,
             "ncroas": round(nc_rev / spend, 4) if spend else None, "nccpa": round(spend / nc_txns, 2) if nc_txns else None,
             "new_visitors": nv, "visitors": vis, "pct_new_visitors": round(nv / vis * 100, 2) if vis else None,
             "impressions": imps, "clicks": clk, "roas": round(rev / spend, 4) if spend else 0,
             "pct_new": round(nc_txns / txns * 100, 2) if txns else None, "aov": round(rev / txns, 2) if txns else None,
             "cpa": round(spend / txns, 4) if txns else None, "cpm": round(spend / imps * 1000, 4) if imps else 0,
             "cpc": round(spend / clk, 4) if clk else None, "ctr": round(clk / imps * 100, 4) if imps else None}
        m["pixel_roas"] = m["roas"]
        if fd and fd >= start_s:
            cut = (date.fromisoformat(fd) + timedelta(days=13)).isoformat()
            s14 = sum(v[0] for k, v in dd.items() if days[k] <= cut)
            n14 = sum(v[3] for k, v in dd.items() if days[k] <= cut)
            m.update(spend_d14=round(s14, 2), nc_rev_d14=round(n14, 2), ncroas_d14=round(n14 / s14, 4) if s14 else None)
        top = rows[0]
        act = "act_" + acct_id(top.get("account"))
        image = next((a["img"] for a in rows if a.get("img")), None)
        video = next((a["vurl"] for a in rows if a.get("vurl")), None)
        kind = (top.get("kind") or "").lower()
        fmt = tags.get("format") or {"video": "Video", "image": "Static", "dynamic": "Dynamic"}.get(kind)
        # Statics and dynamic ads are not hand-labelled; show them as "Statics" instead of "(untagged)".
        if fmt in ("Static", "Dynamic"):
            for k in ("angle", "sub_angle", "icp", "script", "mechanism", "awareness_stage"):
                if not tags.get(k):
                    tags[k] = "Statics"
        camp = top.get("campaign") or ""
        bt = re.search(r"\b(CBO|ABO|ASC)\b", camp, re.I)
        dt = fd[2:4] + fd[5:7] + fd[8:10] if fd else None
        carry = bool(fd and fd < start_s)
        mature = bool(fd and (end - date.fromisoformat(fd)).days >= MATURE_DAYS)
        conv = "renamed" if tags.get("structured") else "inferred" if tags.get("concept") else "untagged"
        if top["ad"].startswith("(not set)|"):
            tags["display"] = "(visits and orders Triple Whale could not tie to an ad)"
        rec = {"ad_name": tags.get("display") or clean(top.get("name")) or top["ad"],
               "creative_key": tags.get("creative_key") or gk, "new_ad_name": clean(top.get("name")),
               **{k: tags.get(k) for k in DIMS}, "format": fmt, "funnel": tags.get("funnel"),
               "landing_page": next((landing(a.get("dest")) for a in rows if a.get("dest")), None),
               "naming_status": {"renamed": "Follows naming convention", "inferred": "Partly read from name",
                                 "untagged": "No naming convention"}[conv],
               "reviewed": conv != "untagged", "convention": conv, "campaign": camp, "adset": top.get("adset"),
               "campaigns": sorted({a.get("campaign") or "" for a in rows})[:15],
               "adsets": sorted({a.get("adset") or "" for a in rows})[:15], "meta_ad_count": len(rows),
               "buying_type": bt.group(1).upper() if bt else None, "attribution_window": None, "geo": None,
               "date": dt, "launch_date": fd, "meta_ad_ids": ids, "metrics": m,
               "wk": [[k, round(v[0], 2), round(v[1], 2), round(v[2], 2), v[3]] for k, v in sorted(wk.items())],
               "dd": [[k] + [r2(x) for x in v] for k, v in sorted(dd.items())],
               "ad_account": act, "thumbnail_candidates": ([image] if image else []) + [f"{THUMBS}/{act}/{ids[0]}.jpg"],
               "thumbnail_url": image or f"{THUMBS}/{act}/{ids[0]}.jpg",
               "preview_link": manager_url(biz.get(acct_id(act), ""), acct_id(act), ids[0]), "video_url": video,
               "carry_over": carry, "mature": mature,
               "launch_status": ("Carry-over (live before window)" if carry else "Launched in window" if mature
                                 else f"Too new (< {MATURE_DAYS} days)")}
        out.append(rec)

    tidy(out, c)
    one_spelling(out)
    out.sort(key=lambda a: -a["metrics"]["spend"])
    for i, a in enumerate(out, 1):
        a["spend_rank"] = i

    tot = sum(a["metrics"]["spend"] for a in out) or 1
    rev = sum(a["metrics"]["rev"] for a in out)
    nc = sum(a["metrics"]["nc_rev"] for a in out)
    named = sum(a["metrics"]["spend"] for a in out if a["convention"] == "renamed")
    accounts = Counter()
    for a in ads:
        accounts["act_" + acct_id(a.get("account"))] += sum(n(r["spend"]) for r in per.get(a["ad"], []))

    # Attribution tab: campaign > ad set > ad, with Meta-reported and pixel numbers side by side.
    camps, sets, attr_ads = {}, {}, []
    for a in ads:
        rows = per.get(a["ad"], [])
        act = acct_id(a.get("account"))
        cid, sid = [x if x not in ("", "0") else "" for x in (a.get("camp_id") or "", a.get("set_id") or "")]
        cname, sname = a.get("campaign") or "(no campaign)", a.get("adset") or "(no ad set)"
        if a["ad"].startswith("(not set)|"):   # rows Triple Whale tied to no ad: kept per campaign, as it does
            cid = cname = a["ad"].split("|", 1)[1] or "(not set)"
            sid, sname = "(not set)", "(not set)"
        ck = cid or f"{act}|{cname}"
        camps.setdefault(ck, [len(camps), ck, cname, "", None, None, cid])
        sk_ = sid if sid and sid != "(not set)" else f"{ck}|{sname}"   # "(not set)" ad sets exist under many campaigns
        sets.setdefault(sk_, [len(sets), sk_, sname, camps[ck][0], "", None, None, sid])
        dd = []
        for r in sorted(rows, key=lambda r: r["d"]):
            row = [n(r[k]) for k in ("spend", "meta_rev", "meta_orders", "px_rev", "px_orders", "imps", "clk", "nc_rev", "nc_orders")] + [0, 0, 0, 0, n(r["nv"]), n(r["vis"])]
            if any(row):
                dd.append([didx[r["d"][:10]]] + [r2(x) for x in row])
        if dd:
            live = any(r["d"][:10] in last_days and n(r["spend"]) > 0 for r in rows)
            attr_ads.append([a["ad"], a.get("name") or a["ad"], sets[sk_][0], "SPENDING" if live else "IDLE", act, dd, a.get("img") or "", a.get("vurl") or ""])
    # Packed visitor rows for the app, sorted by ad then day: day (uint8), ad entry (uint16), visitor*2+new (uint32).
    import base64, struct
    vrows.sort(key=lambda t: (t[1], t[0], t[2]))
    pack = lambda fmt, xs: base64.b64encode(struct.pack(f"<{len(xs)}{fmt}", *xs)).decode()
    visitors = {"ads": [list(k) for k in vis_ads], "rows": len(vrows), "people": len(vid),
                "day": pack("B", [t[0] for t in vrows]), "ad": pack("H", [t[1] for t in vrows]),
                "v": pack("I", [t[2] * 2 + t[3] for t in vrows])}
    nv_note = "New-visitor % counts distinct people, exactly as Triple Whale does, for whatever ads and dates are in view."
    if c.get("exact_to"):
        visitors["exact_to"] = c["exact_to"]
        nv_note = (f"New-visitor % is exact through {c['exact_to']}. After that Triple Whale only gives daily counts, so someone "
                   "who comes back on another day is counted again and the % reads a little low.")
    if c.get("rebuilt_to"):
        visitors["rebuilt_to"] = c["rebuilt_to"]
        nv_note = (f"New-visitor % is exact through {c['exact_to']}. After that it is rebuilt from Triple Whale's own finished counts: "
                   "the account and single ads match closely, groups of ads are close estimates.")
    return {
        "visitors": visitors, "window": WINDOW,
        "brand": {"name": c["name"], "business_ids": biz, "labels": c.get("labels") or {}},
        "weeks": weeks, "days": days, "mature_days": MATURE_DAYS,
        "baseline": {"roas": round(rev / tot, 4), "ncroas": round(nc / tot, 4)},
        "generated_at": datetime.now(timezone.utc).isoformat(), "period": {"start": start_s, "end": end_s},
        "source": "triple-whale-sql-api", "shop": c["shop"], "has_nc": True,
        "attribution": {"primary": f"Triple Whale, Triple Attribution, {WINDOW.replace('_', ' ')} window (as on its Attribution page)",
                        "secondary": "Meta-reported revenue and purchases are shown alongside as Meta ROAS",
                        "window": WINDOW},
        "ad_accounts": sorted(k for k, v in accounts.items() if v > 0),
        "account_spend": {k: round(v, 2) for k, v in accounts.items() if v > 0},
        "scope_note": (f"Meta only: every ad that spent in {c['name']}'s {sum(1 for v in accounts.values() if v > 0)} Meta ad account(s), {start_s} → {end_s}, "
                       f"rolled up to {len(out):,} creatives (copies and renamed ads of the same video count as one). "
                       f"Spend, impressions and clicks are Meta's. Revenue, purchases, ROAS, CPA and every new-customer figure are Triple Whale's "
                       f"(Triple Attribution, {WINDOW.replace('_', ' ')} window, the same as its Attribution page); Meta ROAS is what Meta reports. "
                       f"{nv_note} "
                       f"Launch date is the ad's first spend day. Win rates count creatives launched in the window and at least {MATURE_DAYS} days old."),
        "ad_count": len(out), "ads": out,
        "attr": {"campaigns": [v[1:] for v in sorted(camps.values())], "adsets": [v[1:] for v in sorted(sets.values())],
                 "ads": attr_ads, "has_funnel": False, "has_budgets": False, "meta_api": False,
                 "tw_label": f"Triple Whale pixel, Triple Attribution, {WINDOW.replace('_', ' ')}", "note": "Meta-reported numbers come through Triple Whale.",
                 "fields": ["spend", "meta_rev", "meta_conv", "px_rev", "px_orders", "imps", "clk", "nc_rev", "nc_orders", "lpv", "view", "atc", "ic", "nv", "vis"]},
    }



def check(c, key, end):
    d = end.isoformat()
    rows = sql(c["shop"], f"""
        SELECT replaceOne(toString(account_id), 'act_', '') AS account, sum(spend) AS spend,
               sum(channel_reported_conversion_value) AS meta_rev, count() AS n
        FROM pixel_joined_tvf() WHERE {META} AND event_date = '{d}' GROUP BY account ORDER BY spend DESC""", d, d, key)
    if not rows:
        sys.exit(f"Key works but no Meta rows on {d} for shop {c['shop']} (wrong shop id, or no Meta spend that day)")
    for r in rows:
        print(f"{d}  act_{r['account']}: Meta spend ${float(r['spend'] or 0):,.2f}, Meta revenue ${float(r['meta_rev'] or 0):,.2f}")
    print("OK: the key and shop id work. Compare these with Ads Manager for the same day.")


def names(c, key, end, limit):
    s = (end - timedelta(days=29)).isoformat()
    rows = sql(c["shop"], f"""
        SELECT argMax(ad_name, event_date) AS ad, argMax(adset_name, event_date) AS adset, sum(spend) AS total
        FROM pixel_joined_tvf() WHERE {META} AND event_date BETWEEN '{s}' AND '{end}'
        GROUP BY ad_id ORDER BY total DESC LIMIT {int(limit)}""", s, end.isoformat(), key)
    configure(c)
    for r in rows:
        t = parse(r["ad"] or "", r["adset"] or "", "")
        flag = "OK " if t.get("structured") else "-- "
        print(f"{flag}${float(r['total'] or 0):>10,.0f}  {r['ad']}   [ad set: {r['adset']}]")
    ok = sum(float(r["total"] or 0) for r in rows if parse(r["ad"] or "", r["adset"] or "", "").get("structured"))
    tot = sum(float(r["total"] or 0) for r in rows) or 1
    print(f"\n{ok / tot:.0%} of this spend parses with the current naming config (OK = parsed).")


def refresh(brand, c, key, start, end, out):
    """Pull and build one brand's file. Returns its line for brands.json, or None if there is nothing to show."""
    global WINDOW, META
    w = c.get("attribution_window") or "1_day"
    if not re.fullmatch(r"\d+_days?|lifetime", w):
        sys.exit(f"bad attribution_window {w!r}")
    META = META.replace(f"'{WINDOW}'", f"'{w}'")
    WINDOW = w
    if c.get("history_start"):   # the first day worth showing, when the ad account was connected later
        start = max(start, date.fromisoformat(c["history_start"]))
    target = out / ("latest.json" if brand == "1" else f"brand{brand}.json")
    info = {"id": brand, "name": c["name"], "ok": True, "reason": ""}
    # The repo is public, so its Actions logs are too: on CI, keep brand, shop and account details out.
    public = bool(os.environ.get("GITHUB_ACTIONS"))
    hide = lambda t: t.replace(c["shop"], "***").replace(c["name"], "***") if public else t
    print(f"== brand {brand}: {start} -> {end}" if public else f"== {c['name']} ({c['shop']}) {start} -> {end}", flush=True)
    c["published_url"] = (os.environ.get("LIVE_DATA_URL") or "").replace("latest.json", target.name)
    try:
        load_cards(c)
        daily, ads, first, vis = pull(c, key, start, end)
        if not daily or not ads:
            raise RuntimeError("no Meta rows")
        m = build(c, daily, ads, first, start, end, vis)
        target.write_text(json.dumps(m, separators=(",", ":"), default=str))
        s = sum(a["metrics"]["spend"] for a in m["ads"]) or 1
        cov = {k: sum(a["metrics"]["spend"] for a in m["ads"] if a.get(k)) / s for k in ("concept", "angle", "format", "strategist", "product", "landing_page")}
        if public:
            print(f"  refreshed: {len(m['ads'])} creatives, {target.stat().st_size / 1e6:.1f} MB", flush=True)
        else:
            print(f"  {len(m['ads'])} creatives from {len(ads)} ads · spend ${s:,.0f} · ROAS {m['baseline']['roas']:.2f} · "
                  f"{target.stat().st_size / 1e6:.1f} MB · accounts {', '.join(m['ad_accounts'])}", flush=True)
            for k, v in sorted(m["account_spend"].items()):
                print(f"  {k}: ${v:,.0f}", flush=True)
            print("  tagged share of spend: " + ", ".join(f"{k} {v:.0%}" for k, v in cov.items()), flush=True)
        return info
    except Exception as err:
        print(f"::warning::Brand {brand} not refreshed: {hide(str(err))[:300]}", flush=True)
        info.update(ok=False, reason="Triple Whale denied access" if " 403 " in str(err) or " 401 " in str(err) else "The last refresh failed")
        url = os.environ.get("LIVE_DATA_URL")
        try:
            raw = urllib.request.urlopen(url.replace("latest.json", target.name), timeout=60).read() if url else b"{}"
            if json.loads(raw).get("encrypted"):
                target.write_bytes(raw)
                print("  keeping the last published data", flush=True)
                if watched_tags(c) and os.environ.get("DASHBOARD_PASSWORD"):
                    try:
                        print(f"  put the watched labels on {retag(target, c)} creatives in it", flush=True)
                    except Exception as e3:
                        target.write_bytes(raw)
                        print(f"  could not relabel it: {type(e3).__name__}", flush=True)
                return info
        except Exception as e2:
            print(f"  no earlier data to keep: {str(e2)[:120]}", flush=True)
        return None


def main():
    load_env()
    only = sys.argv[sys.argv.index("--brand") + 1] if "--brand" in sys.argv else None
    brands = {b: c for b in ("1", "2") if (not only or b == only) for c in [config(b)] if c}
    key = os.environ.get("TW_API_KEY")
    if not key:
        sys.exit("TW_API_KEY is not set")
    # Latest full day in US time (shops report in their own US time zone).
    end = (datetime.now(timezone.utc) - timedelta(hours=8)).date() - timedelta(days=1)
    if "--check" in sys.argv:
        return [check(c, key, end) for c in brands.values()]
    if "--names" in sys.argv:
        i = sys.argv.index("--names")
        return [names(c, key, end, sys.argv[i + 1] if len(sys.argv) > i + 1 else 60) for c in brands.values()]
    end = end + timedelta(days=1)   # include today's partial day in the full refresh
    start = end - timedelta(days=WINDOW_DAYS - 1)
    out = ROOT / "public" / "data"
    out.mkdir(parents=True, exist_ok=True)
    # One brand failing never stops the other: it keeps its last published data and says so on the page.
    done = {b: refresh(b, c, key, start, end, out) for b, c in brands.items()}
    (out / "brands.json").write_text(json.dumps({"generated_at": datetime.now(timezone.utc).isoformat(),
                                                 "brands": [i for i in done.values() if i]}))
    if not done.get("1", True) or not any(done.values()):
        sys.exit(1)   # nothing to publish for the main page: leave the live site as it is


if __name__ == "__main__":
    main()

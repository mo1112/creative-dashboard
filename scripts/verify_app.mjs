// Runs the dashboard's own counting code (app/src/visitors.js and aggregator.js) on public/data/latest.json
// and prints the account totals it would show for a few date ranges, plus the account new-visitor % day by
// day, as JSON. scripts/verify_app_tw.py compares this with Triple Whale. Local use only.
//   node scripts/verify_app.mjs
import { readFileSync } from "node:fs";
import { initVisitors, countVisitors, entriesForAds } from "../app/src/visitors.js";
import { aggregate } from "../app/src/aggregator.js";

const brand = process.argv[2] || "1";
const M = JSON.parse(readFileSync(new URL(`../public/data/${brand === "1" ? "latest" : `brand${brand}`}.json`, import.meta.url), "utf8"));
initVisitors(M);
const days = M.days, last = days.length - 1;

// The same per-creative re-cut the app does for a calendar range (App.jsx metricsInWindow / periodAds),
// including periodAds' rule that a creative with no activity in the range drops out.
function inWindow(a, lo, hi) {
  const t = new Array(12).fill(0);
  for (const r of a.dd || []) if (r[0] >= lo && r[0] <= hi) for (let j = 0; j < 12; j++) t[j] += r[j + 1] || 0;
  const [spend, rev, txns, nc_rev, nc_txns, , , imps, clicks, meta_rev, meta_txns] = t;
  const c = countVisitors(entriesForAds(a.meta_ad_ids), lo, hi);
  return { ...a, _win: [lo, hi], metrics: { spend, rev, txns, pixel_rev: rev, pixel_txns: txns, nc_rev, nc_txns, impressions: imps, clicks, meta_rev, meta_txns, new_visitors: c.nv, visitors: c.vis } };
}
const periodAds = (lo, hi) => M.ads.map(a => inWindow(a, lo, hi)).filter(({ metrics: m }) =>
  m.spend > 0 || m.rev > 0 || m.nc_rev > 0 || m.txns > 0 || m.nc_txns > 0 || m.visitors > 0 || m.clicks > 0 || m.impressions > 0 || m.meta_rev);
const ranges = [[last - 7, last - 1], [last - 30, last - 1], [last - 13, last - 7], [last - 1, last - 1], [days.indexOf("2026-11-16"), days.indexOf("2026-11-22")]];
const out = { ranges: [], daily: [] };
for (const [lo, hi] of ranges.filter(r => r[0] >= 0 && r[1] >= 0)) {
  const ads = periodAds(lo, hi);
  const t = aggregate(ads);
  out.ranges.push({ start: days[lo], end: days[hi], spend: t.spend, rev: t.rev, orders: t.txns, nc_rev: t.nc_rev, nc_orders: t.nc_txns,
    meta_rev: t.meta_rev, clicks: t.clicks, nv: t.new_visitors, vis: t.visitors, nvp: t.pct_new_visitors, ncroas: t.ncroas, cpa: t.cpa, nccpa: t.nccpa });
}
for (let d = Math.max(0, last - 14); d < last; d++) { const t = aggregate(periodAds(d, d)); out.daily.push({ day: days[d], nv: t.new_visitors, vis: t.visitors }); }
console.log(JSON.stringify(out));

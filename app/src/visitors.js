// Exact new-visitor counts, the way Triple Whale counts them.
//
// Triple Whale's "unique visitors" are distinct people inside whatever is being looked at (an ad, a
// campaign, the whole Meta channel) over the whole date range. They cannot be added up: someone who
// came back on three days, or through two ads, is one visitor, not three. Adding daily or per-ad
// counts is what made the old dashboard read 38% where Triple Whale read 61%.
//
// The data ships one row per (day, ad, visitor) from Triple Whale's sessions_table, with visitors as
// anonymous numbers. Here we count distinct visitors (and those who were new) for any set of ads and
// any range of days. manifest.visitors:
//   ads:  [[ad_id, campaign_id, adset_id], ...]   one entry per ad (ad_id "" = a visit with no ad)
//   day:  base64 Uint8  per row, day index into manifest.days
//   ad:   base64 Uint16 per row, index into ads
//   v:    base64 Uint32 per row, visitor * 2 + (1 if this visit was new)
// Rows are sorted by ad entry, then day.

let V = null;
const cache = new Map();

const b64 = (s, T) => {
  const bin = atob(s || "");
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return new T(u8.buffer, 0, u8.byteLength / T.BYTES_PER_ELEMENT);
};

let loadedFor = null;
export function initVisitors(manifest) {
  if (manifest === loadedFor) return;
  loadedFor = manifest;
  cache.clear();
  const src = manifest && manifest.visitors;
  if (!src || !src.rows) { V = null; return; }
  const day = b64(src.day, Uint8Array), ad = b64(src.ad, Uint16Array), v = b64(src.v, Uint32Array);
  const nE = src.ads.length, nD = (manifest.days || []).length, n = day.length;
  // Rows of entry e are start[e] .. start[e+1]-1, in day order.
  const start = new Uint32Array(nE + 1);
  for (let i = 0; i < n; i++) start[ad[i] + 1]++;
  for (let e = 0; e < nE; e++) start[e + 1] += start[e];
  // The same rows in day order, for whole-channel counts.
  const dStart = new Uint32Array(nD + 1);
  for (let i = 0; i < n; i++) dStart[day[i] + 1]++;
  for (let d = 0; d < nD; d++) dStart[d + 1] += dStart[d];
  const fill = dStart.slice(0, nD), byDay = new Uint32Array(n);
  for (let i = 0; i < n; i++) byDay[fill[day[i]]++] = i;
  const byAd = new Map(), byCamp = new Map(), bySet = new Map();
  const push = (m, k, e) => { if (!k) return; let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(e); };
  // Visits Triple Whale could not tie to an ad (ad_id "") belong to the "(not set)" creative, whose
  // ids all start with "(not set)", so that creative carries them wherever it is counted.
  const noAd = [];
  src.ads.forEach(([a, c, s], e) => { if (!a) noAd.push(e); push(byAd, a, e); push(byCamp, c, e); push(bySet, s, e); });
  const people = src.people || 0;
  V = { day, v, start, dStart, byDay, byAd, byCamp, bySet, nD, nE, noAd,
        seen: new Int32Array(people), fresh: new Int32Array(people), gen: 0 };
}

export const hasVisitors = () => !!V;

// Visitor entries for a list of Meta ad ids (a creative's copies, a group of creatives...).
export function entriesForAds(ids) {
  if (!V) return [];
  const out = [];
  let noAd = false;
  for (const id of ids || []) {
    const k = String(id);
    if (k.startsWith("(not set)")) { if (!noAd) { noAd = true; out.push(...V.noAd); } continue; }
    const l = V.byAd.get(k); if (l) out.push(...l);
  }
  return out;
}
export const entriesForCampaign = (id) => (V && V.byCamp.get(String(id))) || [];
export const entriesForAdset = (id) => (V && V.bySet.get(String(id))) || [];

// A short fingerprint of an entry list (two independent 32-bit hashes), for the cache key.
function hashOf(a) {
  let h1 = 2166136261, h2 = 5381;
  for (let i = 0; i < a.length; i++) { h1 = Math.imul(h1 ^ a[i], 16777619); h2 = (Math.imul(h2, 33) + a[i]) | 0; }
  return (h1 >>> 0).toString(36) + "." + (h2 >>> 0).toString(36);
}

// Lower bound: first row of entry e with day >= d.
function lb(e, d) {
  let lo = V.start[e], hi = V.start[e + 1];
  while (lo < hi) { const m = (lo + hi) >>> 1; if (V.day[m] < d) lo = m + 1; else hi = m; }
  return lo;
}

// Distinct visitors and distinct new visitors for these entries (null = the whole Meta channel,
// visits with no ad included, the same as Triple Whale's Meta row) between day indices lo..hi.
export function countVisitors(entries, lo, hi) {
  if (!V) return null;
  if (lo == null) lo = 0;
  if (hi == null) hi = V.nD - 1;
  const all = entries == null;
  const key = all ? `*:${lo}:${hi}` : `${lo}:${hi}:${entries.length}:${hashOf(entries)}`;
  if (key && cache.has(key)) return cache.get(key);
  const g = ++V.gen, { seen, fresh, v } = V;
  let vis = 0, nv = 0;
  const take = (i) => {
    const x = v[i], p = x >>> 1;
    if (seen[p] !== g) { seen[p] = g; vis++; }
    if ((x & 1) && fresh[p] !== g) { fresh[p] = g; nv++; }
  };
  if (all) {
    for (let k = V.dStart[lo], end = V.dStart[hi + 1]; k < end; k++) take(V.byDay[k]);
  } else {
    for (const e of entries) {
      const end = V.start[e + 1];
      for (let i = lb(e, lo); i < end && V.day[i] <= hi; i++) take(i);
    }
  }
  const out = { nv, vis, pct: vis ? (nv / vis) * 100 : null };
  if (key) { if (cache.size > 50000) cache.clear(); cache.set(key, out); }
  return out;
}

// Entries covering every creative in `ads`; null when that is every ad in the data, so the
// account total also counts visits Triple Whale could not tie to an ad (as its Meta row does).
export function entriesForCreatives(ads, isAll) {
  if (!V) return [];
  if (isAll) return null;
  const set = new Set();
  for (const a of ads) for (const e of entriesForAds(a.meta_ad_ids)) set.add(e);
  return set.size >= V.nE ? null : [...set];
}

// Day by day (each day counted on its own), for charts.
export function dailyVisitors(entries, lo, hi) {
  const out = [];
  for (let d = lo; d <= hi; d++) out.push(countVisitors(entries, d, d));
  return out;
}

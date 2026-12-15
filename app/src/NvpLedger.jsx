import { useMemo, useState } from "react";
import { ComposedChart, Bar, Line, LabelList, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts";
import { countVisitors, entriesForAds, entriesForCreatives, hasVisitors } from "./visitors.js";

// NVP Bucket Ledger: every creative's spend in each period (day or week) is
// bucketed by its New Visitor % in that period — NVP = new visitors ÷ unique
// visitors — so you can see how much spend goes to ads that bring in fresh
// people vs. ads re-reaching existing visitors, and what each bucket returns.
//
// Reads the per-ad daily rows (a.dd) the build writes:
//   [dayIdx, spend, rev, orders, nc_rev, nc_orders, new_visitors, visitors, impressions, clicks, ...]
// A creative's NVP for a week is distinct new visitors ÷ distinct visitors over that week (visitors.js),
// the same count Triple Whale shows for that ad and those dates. The view: the share of spend at 60%+,
// 50-59%, 40-49% and under 40% new visitors, with each bucket's spend, NC ROAS and its top 5 ads.

const BUCKETS = [
  { key: "b60", label: "NVP 60%+", min: 60, color: "#16a34a", bg: "#EAF6EE" },
  { key: "b50", label: "NVP 50–59%", min: 50, color: "#0284c7", bg: "#E8F3FA" },
  { key: "b40", label: "NVP 40–49%", min: 40, color: "#d97706", bg: "#FBF1E3" },
  { key: "b0", label: "NVP <40%", min: -1, color: "#dc2626", bg: "#FBEAEA" },
];
const bucketOf = (pct) => BUCKETS.find(b => pct >= b.min).key;

const money = (v) => (v == null ? "—" : `$${Math.round(v).toLocaleString()}`);
const x2 = (v) => (v == null ? "—" : `${v.toFixed(2)}x`);
const pct1 = (v) => (v == null ? "—" : `${v.toFixed(1)}%`);
const cpc = (v) => (v == null ? "—" : `$${v.toFixed(2)}`);

const mondayOf = (iso) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const plus6 = (iso) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + 6);
  return d.toISOString().slice(0, 10);
};

const empty = () => ({ spend: 0, rev: 0, nc_rev: 0, nc_ord: 0, clicks: 0, nv: 0, vis: 0, n: 0 });
const add = (t, s) => { t.spend += s.spend; t.rev += s.rev; t.nc_rev += s.nc_rev; t.nc_ord += s.nc_ord; t.clicks += s.clicks; t.nv += s.nv; t.vis += s.vis; t.n += 1; };
const derive = (t, total) => ({
  ...t,
  share: total ? (t.spend / total) * 100 : null,
  ncroas: t.spend ? t.nc_rev / t.spend : null,
  roas: t.spend ? t.rev / t.spend : null,
  nccpa: t.nc_ord ? t.spend / t.nc_ord : null,
  cpc: t.clicks ? t.spend / t.clicks : null,
  // Unique visitors cannot be added across creatives or periods, so a summed group has no NVP here;
  // the exact one is filled in where it is shown.
  nvp: null,
});

export default function NvpLedger({ ads, days, start: startProp, end: endProp, baselineNc = 0, roasLabel = "ROAS", visitorNote = "new visitors ÷ unique visitors (Triple Whale pixel)" }) {
  const products = useMemo(() => {
    const s = new Map();
    for (const a of ads) if (a.product) s.set(a.product, (s.get(a.product) || 0) + (a.metrics?.spend || 0));
    const all = [...s.values()].reduce((x, y) => x + y, 0);
    return [...s.entries()].filter(([, v]) => v >= all * 0.01).sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 8);
  }, [ads]);
  const last = days[days.length - 1];
  // Follows the calendar at the top of the dashboard (and its product filter, which has already cut `ads`).
  const product = "All";
  const start = startProp || days[0];
  const end = endProp || last;
  const [rows, setRows] = useState("Week");

  const { periods, totals, top, allNvp } = useMemo(() => {
    const lo = days.findIndex(d => d >= start);
    const hiRev = [...days].reverse().findIndex(d => d <= end);
    const hi = hiRev < 0 ? -1 : days.length - 1 - hiRev;
    const per = new Map(); // period -> { all, b60.., noData }
    if (lo < 0 || hi < lo) return { periods: [], totals: null, top: null };
    const pool = product === "All" ? ads : ads.filter(a => a.product === product);
    const keyOf = (i) => (rows === "Week" ? mondayOf(days[i]) : days[i]);
    // Day-index bounds of each period, clipped to the range.
    const span = new Map();
    for (let i = lo; i <= hi; i++) { const k = keyOf(i); const b = span.get(k); if (b) b[1] = i; else span.set(k, [i, i]); }
    const byAd = new Map(); // creative_key -> { a, buckets: {key: {spend, nc_rev, nc_ord, rev}} }
    for (const a of pool) {
      // Sum this creative's rows per period first; the bucket is the creative's NVP for that period.
      const own = new Map();
      for (const r of a.dd || []) {
        if (r[0] < lo || r[0] > hi) continue;
        const p = keyOf(r[0]);
        const t = own.get(p) || { spend: 0, rev: 0, nc_rev: 0, nc_ord: 0, clicks: 0, nv: 0, vis: 0 };
        t.spend += r[1]; t.rev += r[2]; t.nc_rev += r[4]; t.nc_ord += r[5]; t.nv += r[6]; t.vis += r[7]; t.clicks += r[9];
        own.set(p, t);
      }
      const ent = hasVisitors() ? entriesForAds(a.meta_ad_ids) : null;
      for (const [p, t] of own) {
        if (ent) { const [plo, phi] = span.get(p); const c = countVisitors(ent, plo, phi); t.nv = c.nv; t.vis = c.vis; }
        if (!per.has(p)) per.set(p, { all: empty(), noData: empty(), ...Object.fromEntries(BUCKETS.map(b => [b.key, empty()])), _ads: {} });
        const P = per.get(p);
        add(P.all, t);
        const bk = t.vis > 0 ? bucketOf((t.nv / t.vis) * 100) : "noData";
        add(P[bk], t);
        (P._ads[bk] = P._ads[bk] || []).push({ a, ...t, nvp: t.vis ? (t.nv / t.vis) * 100 : null });
        const A = byAd.get(a.creative_key) || { a, b: {} };
        const s = (A.b[bk] = A.b[bk] || { spend: 0, nc_rev: 0, nc_ord: 0, rev: 0, n: 0, lo: null, hi: null });
        s.spend += t.spend; s.nc_rev += t.nc_rev; s.nc_ord += t.nc_ord; s.rev += t.rev; s.n += 1;
        // The NVPs that put it in this bucket, one per period, shown as a range.
        if (t.vis > 0) { const v = (t.nv / t.vis) * 100; s.lo = s.lo == null ? v : Math.min(s.lo, v); s.hi = s.hi == null ? v : Math.max(s.hi, v); }
        byAd.set(a.creative_key, A);
      }
    }
    const tot = { all: empty(), noData: empty(), ...Object.fromEntries(BUCKETS.map(b => [b.key, empty()])) };
    const list = [...per.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([p, P]) => {
      for (const k of Object.keys(tot)) {
        tot[k].spend += P[k].spend; tot[k].rev += P[k].rev; tot[k].nc_rev += P[k].nc_rev; tot[k].nc_ord += P[k].nc_ord;
        tot[k].clicks += P[k].clicks; tot[k].nv += P[k].nv; tot[k].vis += P[k].vis; tot[k].n += P[k].n;
      }
      const [plo, phi] = span.get(p);
      const out = { period: p, label: rows === "Week" ? `${p} to ${plus6(p) > last ? last : plus6(p)}` : p, ads: P._ads };
      for (const k of Object.keys(P)) if (k !== "_ads") out[k] = derive(P[k], P.all.spend);
      if (hasVisitors()) out.all.nvp = countVisitors(entriesForCreatives(pool), plo, phi).pct;
      return out;
    });
    const T = {};
    for (const k of Object.keys(tot)) T[k] = derive(tot[k], tot.all.spend);
    // Top 5 creatives by the spend they put into each bucket over the range.
    const topB = {};
    for (const b of [...BUCKETS.map(x => x.key), "noData"]) {
      topB[b] = [...byAd.values()].filter(A => A.b[b]).sort((x, y) => y.b[b].spend - x.b[b].spend).slice(0, 5)
        .map(A => ({ a: A.a, ...A.b[b], ncroas: A.b[b].spend ? A.b[b].nc_rev / A.b[b].spend : null, nvpLo: A.b[b].lo, nvpHi: A.b[b].hi }));
    }
    const allNvp = hasVisitors() ? countVisitors(entriesForCreatives(pool), lo, hi).pct : null;
    return { periods: list, totals: T, top: topB, allNvp };
  }, [ads, days, product, start, end, rows, last]);
  const [openP, setOpenP] = useState(null);

  const ncColor = (v) => (v == null ? "#9CA3AF" : v >= baselineNc ? "#15803d" : "#b91c1c");
  const btn = (on) => ({
    padding: "5px 12px", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 12, fontWeight: 600,
    background: on ? "#171512" : "transparent", color: on ? "#fff" : "#6B7280",
  });
  const th = { padding: "6px 8px", fontSize: 10, fontWeight: 700, color: "#6B7280", textTransform: "uppercase", letterSpacing: 0.4, textAlign: "right", whiteSpace: "nowrap" };
  const td = { padding: "7px 8px", fontSize: 12, textAlign: "right", whiteSpace: "nowrap" };

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center", background: "#fff", border: "1px solid #E5E7EB", borderRadius: 10, padding: "10px 14px", marginBottom: 16 }}>
        <div style={{ fontSize: 12, color: "#6B7280" }}>
          <b style={{ color: "#1F2937" }}>{start} → {end}</b> · follows the date range and product filter at the top
        </div>
        <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: "#6B7280", marginRight: 4 }}>ROWS</span>
          {["Day", "Week"].map(r => <button key={r} onClick={() => setRows(r)} style={btn(rows === r)}>{r}</button>)}
        </div>
      </div>

      {!totals ? <p style={{ color: "#6B7280" }}>No data in this range.</p> : (<>
        <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 10px", color: "#1F2937" }}>
          Totals <span style={{ fontWeight: 400, color: "#9CA3AF", fontSize: 12 }}>· {product} · {periods.length} {rows === "Week" ? "weeks" : "days"} in range</span>
        </h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12, marginBottom: 20 }}>
          <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderTop: "3px solid #6B7280", borderRadius: 10, padding: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: "#6B7280", letterSpacing: 0.4 }}>ALL CREATIVES</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: "#1F2937", margin: "4px 0" }}>{money(totals.all.spend)}</div>
            <div style={{ fontSize: 12, color: "#6B7280" }}>NC ROAS <b style={{ color: "#1F2937" }}>{x2(totals.all.ncroas)}</b> · NC CPA <b style={{ color: "#1F2937" }}>{money(totals.all.nccpa)}</b> · CPC {cpc(totals.all.cpc)}</div>
            <div style={{ fontSize: 12, color: "#6B7280" }}>NVP <b style={{ color: "#1F2937" }}>{pct1(allNvp)}</b>{totals.noData.spend > 0 && ` · ${money(totals.noData.spend)} no visitor data`}</div>
          </div>
          {BUCKETS.map(b => {
            const t = totals[b.key];
            return (
              <div key={b.key} style={{ background: "#fff", border: "1px solid #E5E7EB", borderTop: `3px solid ${b.color}`, borderRadius: 10, padding: 14 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: b.color, letterSpacing: 0.4 }}>{b.label.toUpperCase()}</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: "#1F2937", margin: "4px 0" }}>{money(t.spend)}</div>
                <div style={{ fontSize: 12, color: "#6B7280" }}>{pct1(t.share)} of spend · CPC {cpc(t.cpc)}</div>
                <div style={{ fontSize: 12, color: "#6B7280" }}>NC ROAS <b style={{ color: ncColor(t.ncroas) }}>{x2(t.ncroas)}</b> · NC CPA <b style={{ color: "#1F2937" }}>{money(t.nccpa)}</b> · {roasLabel} {x2(t.roas)}</div>
              </div>
            );
          })}
        </div>

        <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px", color: "#1F2937" }}>Spend and NC ROAS in each bucket, {rows === "Week" ? "week" : "day"} by {rows === "Week" ? "week" : "day"}</h3>
        <p style={{ fontSize: 11, color: "#9CA3AF", margin: "0 0 10px" }}>Bars = spend that landed in the bucket (left scale). Line = that bucket's NC ROAS (right scale). All four charts share both scales, so bar heights compare across buckets.</p>
        <BucketCharts periods={periods} rows={rows} />

        <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px", color: "#1F2937" }}>Top 5 ads in each bucket <span style={{ fontWeight: 400, color: "#9CA3AF", fontSize: 12 }}>· by the spend each put into that bucket over the range · click a {rows === "Week" ? "week" : "day"} in the table below for that {rows === "Week" ? "week" : "day"}'s top 5</span></h3>
        <TopFive top={openP ? Object.fromEntries([...BUCKETS.map(b => b.key), "noData"].map(k => [k, (openP.ads[k] || []).slice().sort((x, y) => y.spend - x.spend).slice(0, 5).map(r => ({ ...r, ncroas: r.spend ? r.nc_rev / r.spend : null }))])) : top}
          title={openP ? openP.label : null} onClear={() => setOpenP(null)} />

        <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px", color: "#1F2937" }}>{rows === "Week" ? "Weekly" : "Daily"} evolution</h3>
        <p style={{ fontSize: 11, color: "#9CA3AF", margin: "0 0 10px" }}>
          NVP = {visitorNote}, worked out per creative per {rows === "Week" ? "week" : "day"}; the creative's spend that {rows === "Week" ? "week" : "day"} lands in its bucket.
          NC ROAS is green at or above the account baseline ({x2(baselineNc)}), red below. "% tot" = share of that period's spend (incl. creatives with no visitor data).
        </p>
        <div style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 10, overflowX: "auto" }}>
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: "left" }} rowSpan={2}>{rows}</th>
                <th style={{ ...th, borderLeft: "1px solid #E5E7EB" }} colSpan={3}>Total</th>
                {BUCKETS.map(b => (
                  <th key={b.key} colSpan={5} style={{ ...th, textAlign: "center", background: b.color, color: "#fff", borderLeft: "2px solid #fff" }}>{b.label}</th>
                ))}
              </tr>
              <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
                <th style={{ ...th, borderLeft: "1px solid #E5E7EB" }}>Spend</th>
                <th style={th}>NC ROAS</th>
                <th style={th}>NC CPA</th>
                {BUCKETS.map(b => ["Spend", "% tot", "NC ROAS", "NC CPA", "CPC"].map((h, i) => (
                  <th key={b.key + h} style={{ ...th, background: b.bg, borderLeft: i === 0 ? "2px solid #fff" : undefined }}>{h}</th>
                )))}
              </tr>
            </thead>
            <tbody>
              {periods.map(p => (
                <tr key={p.period} onClick={() => setOpenP(openP && openP.period === p.period ? null : p)} title="Show this period's top 5 ads in each bucket"
                  style={{ borderBottom: "1px solid #F3F4F6", cursor: "pointer", background: openP && openP.period === p.period ? "#FFFBEB" : undefined }}>
                  <td style={{ ...td, textAlign: "left", fontWeight: 600, color: "#1F2937" }}>{p.label}</td>
                  <td style={{ ...td, borderLeft: "1px solid #E5E7EB", fontWeight: 600 }}>{money(p.all.spend)}</td>
                  <td style={{ ...td, color: ncColor(p.all.ncroas), fontWeight: 600 }}>{x2(p.all.ncroas)}</td>
                  <td style={td}>{money(p.all.nccpa)}</td>
                  {BUCKETS.map(b => {
                    const t = p[b.key];
                    const has = t.spend > 0;
                    return [
                      <td key={b.key + "s"} style={{ ...td, background: b.bg, borderLeft: "2px solid #fff", fontWeight: 600 }}>{has ? money(t.spend) : "—"}</td>,
                      <td key={b.key + "p"} style={{ ...td, background: b.bg, color: "#6B7280" }}>{has ? pct1(t.share) : "—"}</td>,
                      <td key={b.key + "n"} style={{ ...td, background: b.bg, color: ncColor(t.ncroas), fontWeight: 600 }}>{has ? x2(t.ncroas) : "—"}</td>,
                      <td key={b.key + "a"} style={{ ...td, background: b.bg }}>{has ? money(t.nccpa) : "—"}</td>,
                      <td key={b.key + "c"} style={{ ...td, background: b.bg, color: "#6B7280" }}>{has ? cpc(t.cpc) : "—"}</td>,
                    ];
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>)}
    </div>
  );
}

function TopFive({ top, title, onClear }) {
  const keys = [...BUCKETS, { key: "noData", label: "No visitor data", color: "#9CA3AF", bg: "#F3F4F6" }];
  return (
    <div style={{ marginBottom: 20 }}>
      {title && <div style={{ fontSize: 12, margin: "0 0 6px" }}>Showing <b>{title}</b> · <button onClick={onClear} style={{ border: "none", background: "none", color: "#1F5FD0", cursor: "pointer", fontSize: 12, padding: 0 }}>back to the whole range</button></div>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
        {keys.filter(b => b.key !== "noData" || (top.noData || []).length).map(b => (
          <div key={b.key} style={{ background: "#fff", border: "1px solid #E5E7EB", borderTop: `3px solid ${b.color}`, borderRadius: 10, padding: 10 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: b.color, letterSpacing: 0.4, marginBottom: 6 }}>{b.label.toUpperCase()}</div>
            {!(top[b.key] || []).length ? <div style={{ fontSize: 12, color: "#9CA3AF" }}>No spend here.</div> : (
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead><tr>{["Ad", "Spend", "NC ROAS", "NVP"].map(h => <th key={h} style={{ fontSize: 9, color: "#6B7280", textAlign: h === "Ad" ? "left" : "right", padding: "2px 4px" }}>{h}</th>)}</tr></thead>
                <tbody>
                  {top[b.key].map(r => (
                    <tr key={r.a.creative_key} style={{ borderTop: "1px solid #F3F4F6" }}>
                      <td style={{ fontSize: 11, padding: "4px", maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={`${r.a.ad_name}${r.a.product ? ` · ${r.a.product}` : ""}${r.a.format ? ` · ${r.a.format}` : ""}`}>{r.a.ad_name}</td>
                      <td style={{ fontSize: 11, padding: "4px", textAlign: "right" }}>{money(r.spend)}</td>
                      <td style={{ fontSize: 11, padding: "4px", textAlign: "right" }}>{x2(r.ncroas)}</td>
                      <td style={{ fontSize: 11, padding: "4px", textAlign: "right" }} title="This ad's own new-visitor % in the period clicked. For the whole range: the lowest and highest weekly or daily NVP that put it in this bucket">{r.nvp != null ? pct1(r.nvp) : r.nvpLo == null ? "—" : Math.abs(r.nvpHi - r.nvpLo) < 0.05 ? pct1(r.nvpLo) : `${r.nvpLo.toFixed(0)}–${r.nvpHi.toFixed(0)}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

// Four small charts, one per bucket: spend bars and NC ROAS line, on shared scales.
function BucketCharts({ periods, rows }) {
  const data = [...periods].reverse();
  const maxSpend = Math.max(1, ...data.flatMap(p => BUCKETS.map(b => p[b.key].spend)));
  const maxRoas = Math.max(0.5, ...data.flatMap(p => BUCKETS.map(b => p[b.key].ncroas || 0)));
  const topSpend = Math.ceil(maxSpend / 1000) * 1000;
  const topRoas = Math.ceil(maxRoas * 5) / 5;
  const tick = d => (rows === "Week" ? new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : d.slice(5));
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))", gap: 12, marginBottom: 20 }}>
      {BUCKETS.map(b => {
        const rowsB = data.map(p => ({ d: p.period, spend: p[b.key].spend, ncroas: p[b.key].spend ? p[b.key].ncroas : null, share: p[b.key].share }));
        return (
          <div key={b.key} style={{ background: "#fff", border: "1px solid #E5E7EB", borderTop: `3px solid ${b.color}`, borderRadius: 10, padding: "10px 10px 4px" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: b.color, marginBottom: 4 }}>{b.label}</div>
            <div style={{ height: 210 }}>
              <ResponsiveContainer>
                <ComposedChart data={rowsB} margin={{ top: 18, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#F3F4F6" vertical={false} />
                  <XAxis dataKey="d" tick={{ fontSize: 9 }} tickFormatter={tick} interval="preserveStartEnd" />
                  <YAxis yAxisId="s" domain={[0, topSpend]} tick={{ fontSize: 9 }} width={44} tickFormatter={v => (v >= 1000 ? `$${Math.round(v / 1000)}K` : `$${v}`)} />
                  <YAxis yAxisId="r" orientation="right" domain={[0, topRoas]} tick={{ fontSize: 9 }} width={34} tickFormatter={v => `${v.toFixed(1)}x`} />
                  <Tooltip formatter={(v, n, it) => (n === "Spend" ? [`${money(v)} (${pct1(it.payload.share)} of spend)`, n] : [x2(v), n])} labelFormatter={tick} />
                  <Bar yAxisId="s" dataKey="spend" name="Spend" fill={b.color} fillOpacity={0.85} radius={[3, 3, 0, 0]} />
                  <Line yAxisId="r" dataKey="ncroas" name="NC ROAS" stroke="#7F1D1D" strokeWidth={1.5} dot={{ r: 2.5 }} isAnimationActive={false}>
                    <LabelList dataKey="ncroas" position="top" style={{ fontSize: 9, fill: "#7F1D1D" }} formatter={v => (v == null ? "" : v.toFixed(2))} />
                  </Line>
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        );
      })}
    </div>
  );
}

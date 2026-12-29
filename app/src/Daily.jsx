import { useMemo, useState } from "react";
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import { countVisitors, entriesForCreatives, hasVisitors } from "./visitors.js";

// Day-by-day performance for any set of creatives, inside the date range the
// calendar has selected. Reads the per-ad daily rows (a.dd) from the manifest:
//   [dayIdx, spend, rev, orders, nc_rev, nc_orders, new_visitors, visitors, impressions, clicks, ...]

const money = v => (v == null ? "—" : `$${Math.round(v).toLocaleString()}`);
// Spend line: its own $ scale on the left, so its shape reads against the ratio lines.
const SPEND_COLOR = "#4D7C3A";

const x2 = v => (v == null ? "—" : `${v.toFixed(2)}x`);
const pct = v => (v == null ? "—" : `${v.toFixed(1)}%`);

// New-visitor % is counted as distinct people (see visitors.js): each day on its own, and each week,
// month or total over the whole span, never by adding daily counts. `entries` are the visitor entries for
// these ads (from entriesForCreatives / entriesForCampaign ...); without them, the daily rows' own counts are used.
export function dailyRows(ads, days, startIso, endIso, entries) {
  if (entries === undefined && hasVisitors() && ads.every(a => a.meta_ad_ids)) entries = entriesForCreatives(ads, false);
  const lo = startIso ? days.findIndex(d => d >= startIso) : 0;
  const hiRev = endIso ? [...days].reverse().findIndex(d => d <= endIso) : 0;
  const hi = hiRev < 0 ? -1 : days.length - 1 - hiRev;
  if (lo < 0 || hi < lo) return [];
  const t = new Map();
  for (const a of ads) for (const r of a.dd || []) {
    if (r[0] < lo || r[0] > hi) continue;
    const v = t.get(r[0]) || [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let j = 0; j < 9; j++) v[j] += r[j + 1] || 0;
    t.set(r[0], v);
  }
  const out = [];
  for (let i = hi; i >= lo; i--) {
    let [spend, rev, orders, nc_rev, nc_orders, nv, vis, imps, clicks] = t.get(i) || [0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (entries !== undefined && hasVisitors()) { const c = countVisitors(entries, i, i); nv = c.nv; vis = c.vis; }
    else if (!hasVisitors() && ads.length !== 1) { nv = null; vis = null; } // daily unique counts cannot be added
    out.push({
      _i: i, date: days[i], spend, rev, orders, nc_rev, nc_orders, imps, clicks, nv, vis,
      roas: spend ? rev / spend : null, ncroas: spend ? nc_rev / spend : null,
      cpa: orders ? spend / orders : null, cpc: clicks ? spend / clicks : null,
      ctr: imps ? (clicks / imps) * 100 : null, cpm: imps ? (spend / imps) * 1000 : null,
      nvp: vis ? (nv / vis) * 100 : null,
      aov: orders ? rev / orders : null, cvr: clicks ? (orders / clicks) * 100 : null,
    });
  }
  out._entries = entries;
  out._lo = lo; out._hi = hi;
  return out; // newest first
}

const derive = (r) => ({
  ...r,
  roas: r.spend ? r.rev / r.spend : null, ncroas: r.spend ? r.nc_rev / r.spend : null,
  cpa: r.orders ? r.spend / r.orders : null, cpc: r.clicks ? r.spend / r.clicks : null,
  ctr: r.imps ? (r.clicks / r.imps) * 100 : null, cpm: r.imps ? (r.spend / r.imps) * 1000 : null,
  nvp: r.vis ? (r.nv / r.vis) * 100 : null, aov: r.orders ? r.rev / r.orders : null,
  cvr: r.clicks ? (r.orders / r.clicks) * 100 : null,
});
const mondayOf = (iso) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };

// Daily rows (newest first) -> week (Mon start) or month chunks, newest first.
export function groupRows(rows, gran) {
  if (gran === "day") return rows;
  const exact = rows._entries !== undefined && hasVisitors();
  const m = new Map();
  for (const r of rows) {
    const k = gran === "week" ? mondayOf(r.date) : r.date.slice(0, 7);
    const t = m.get(k) || { date: k, first: r.date, last: r.date, n: 0, spend: 0, rev: 0, orders: 0, nc_rev: 0, nc_orders: 0, imps: 0, clicks: 0, nv: 0, vis: 0 };
    for (const f of ["spend", "rev", "orders", "nc_rev", "nc_orders", "imps", "clicks", "nv", "vis"]) t[f] += r[f] || 0;
    t.first = r.date < t.first ? r.date : t.first; t.last = r.date > t.last ? r.date : t.last; t.n += 1;
    t.lo = Math.min(t.lo ?? r._i, r._i); t.hi = Math.max(t.hi ?? r._i, r._i);
    m.set(k, t);
  }
  for (const t of m.values()) {
    if (exact) { const c = countVisitors(rows._entries, t.lo, t.hi); t.nv = c.nv; t.vis = c.vis; }
    else { t.nv = null; t.vis = null; } // never a sum of daily unique visitors
  }
  return [...m.values()].sort((a, b) => (a.date < b.date ? 1 : -1)).map(derive);
}

// Metrics the chart can plot (each on its own scale, like Moby's metric picker), in the order they show
// everywhere: spend (drawn on the left axis), NCROAS, new visitors, ROAS, revenue, then the rest.
export const DAILY_METRICS = [
  { key: "spend", label: "Spend", color: SPEND_COLOR, fmt: v => money(v) },
  { key: "ncroas", label: "NCROAS", color: "#0ea5e9", fmt: v => `${v.toFixed(2)}x`, nc: true },
  { key: "nvp", label: "% New Vis.", color: "#ca8a04", fmt: v => `${v.toFixed(1)}%` },
  { key: "roas", label: "ROAS", color: "#1F5FD0", fmt: v => `${v.toFixed(2)}x` },
  { key: "rev", label: "Revenue", color: "#dc2626", fmt: v => money(v) },
  { key: "nc_rev", label: "NC rev", color: "#0891b2", fmt: v => money(v), nc: true },
  { key: "orders", label: "Orders", color: "#7c3aed", fmt: v => Math.round(v).toLocaleString() },
  { key: "cvr", label: "CVR", color: "#db2777", fmt: v => `${v.toFixed(2)}%` },
  { key: "aov", label: "AOV", color: "#0d9488", fmt: v => `$${v.toFixed(0)}` },
  { key: "cpa", label: "CPA", color: "#d97706", fmt: v => `$${v.toFixed(0)}` },
  { key: "ctr", label: "CTR", color: "#9333ea", fmt: v => `${v.toFixed(2)}%` },
  { key: "cpc", label: "CPC", color: "#16a34a", fmt: v => `$${v.toFixed(2)}` },
  { key: "cpm", label: "CPM", color: "#475569", fmt: v => `$${v.toFixed(2)}` },
];

// Windows this panel can re-cut itself to, counted back from the newest day in
// the data. "Selected range" follows whatever the dashboard calendar is on.
export const DAY_WINDOWS = [
  ["range", "Selected range", null],
  ["today", "Today", 1],
  ["yday", "Yesterday", -1],
  ["d7", "Last 7 days", 7],
  ["d14", "Last 14 days", 14],
  ["d30", "Last 30 days", 30],
  ["d60", "Last 60 days", 60],
  ["d90", "Last 90 days", 90],
  ["all", "All time", 0],
];

// Table columns, in the same order as the chart's metrics.
const COLUMNS = [
  { key: "spend", label: "Spend", fmt: money, style: { fontWeight: 600 } },
  { key: "ncroas", label: "NCROAS", fmt: x2, nc: true, style: { color: "#0369a1", fontWeight: 600 } },
  { key: "nvp", label: "% New Vis.", fmt: pct },
  { key: "roas", label: "ROAS", fmt: x2, style: { color: "#1F5FD0", fontWeight: 600 } },
  { key: "rev", label: "Revenue", fmt: money },
  { key: "nc_rev", label: "NC rev", fmt: money, nc: true },
  { key: "orders", label: "Orders", fmt: v => Math.round(v).toLocaleString() },
  { key: "cvr", label: "CVR", fmt: pct },
  { key: "aov", label: "AOV", fmt: money },
  { key: "cpa", label: "CPA", fmt: money, inverse: true },
  { key: "ctr", label: "CTR", fmt: pct, title: "Clicks ÷ impressions (Triple Whale's Clicks column)" },
  { key: "cpc", label: "CPC", fmt: v => (v == null ? "—" : `$${v.toFixed(2)}`), inverse: true, title: "Spend ÷ clicks" },
  { key: "cpm", label: "CPM", fmt: v => (v == null ? "—" : `$${v.toFixed(2)}`), inverse: true },
];

export default function DailyView({ ads, days, start, end, roasLabel = "ROAS", hasNc = true, showTable = true, windowPicker = true, entries }) {
  const [win, setWin] = useState("range");
  // Resolve the picked window to a start/end pair that overrides the parent's.
  const [winStart, winEnd] = useMemo(() => {
    if (win === "range" || !days?.length) return [start, end];
    const last = days.length - 1;
    const n = DAY_WINDOWS.find(w => w[0] === win)?.[2] ?? 0;
    if (n === -1) return [days[Math.max(0, last - 1)], days[Math.max(0, last - 1)]]; // yesterday only
    if (n === 0) return [days[0], days[last]];                                        // all time
    return [days[Math.max(0, last - (n - 1))], days[last]];
  }, [win, days, start, end]);
  const rows = useMemo(() => dailyRows(ads, days || [], winStart, winEnd, entries), [ads, days, winStart, winEnd, entries]);
  const [picked, setPicked] = useState(["spend", "ncroas", "nvp"]);
  const showSpend = picked.includes("spend"); // spend line on the left axis
  const [gran, setGran] = useState("day");
  const grouped = useMemo(() => groupRows(rows, gran), [rows, gran]);
  // The newest day in the data is today, still filling in until the next refresh.
  const lastDay = days?.length ? days[days.length - 1] : null;
  const label = r => gran === "day" ? (r.date === lastDay ? `${r.date} (today, partial)` : r.date) : gran === "week" ? `${r.first} → ${r.last}${r.n < 7 ? ` (${r.n}d)` : ""}` : `${r.date}${r.n < 28 ? ` (${r.n}d)` : ""}`;
  // Change vs the previous (older) chunk: WoW / MoM / DoD.
  const chg = (i, key, inverse = false) => {
    const row = grouped[i], prev = grouped[i + 1];
    if (!prev || prev[key] == null || !prev[key] || row[key] == null) return null;
    // Totals over chunks of different length (partial week / month) compare per-day pace.
    const pace = ["spend", "rev", "nc_rev", "orders"].includes(key) && gran !== "day" && row.n !== prev.n;
    const cur = pace ? row[key] / row.n : row[key], base = pace ? prev[key] / prev.n : prev[key];
    const c = ((cur - base) / Math.abs(base)) * 100; const good = inverse ? c < 0 : c > 0;
    return <div title={pace ? "per-day pace (chunks have different lengths)" : `${cmpName} change`} style={{ fontSize: 9, fontWeight: 700, color: good ? "#15803d" : "#b91c1c" }}>{c >= 0 ? "↗" : "↘"}{Math.abs(c) >= 999 ? "999+" : Math.abs(c).toFixed(0)}%{pace ? "/d" : ""}</div>;
  };
  const cmpName = gran === "day" ? "DoD" : gran === "week" ? "WoW" : "MoM";
  if (!days || !days.length) return <p style={{ fontSize: 12, color: "#6B7280" }}>Daily data is not available in this build.</p>;
  if (!rows.length) return <p style={{ fontSize: 12, color: "#6B7280" }}>No days with data in this window.</p>;
  const tot = rows.reduce((t, r) => { for (const k of ["spend", "rev", "orders", "nc_rev", "imps", "clicks"]) t[k] += r[k]; return t; },
    { spend: 0, rev: 0, orders: 0, nc_rev: 0, imps: 0, clicks: 0 });
  const totVis = rows._entries !== undefined && hasVisitors() ? countVisitors(rows._entries, rows._lo, rows._hi) : null;
  const total = { ...derive({ ...tot, nv: null, vis: null }), nvp: totVis ? totVis.pct : null };
  const metrics = DAILY_METRICS.filter(m => hasNc || !m.nc), shown = metrics.filter(m => picked.includes(m.key));
  const rightAxes = shown.filter(m => m.key !== "spend");
  const rank = (k) => DAILY_METRICS.findIndex(m => m.key === k);
  const cols = COLUMNS.filter(c => hasNc || !c.nc);
  const chart = [...grouped].reverse().map(r => ({ ...r, day: gran === "month" ? r.date : r.date.slice(5) }));
  const th = { padding: "6px 8px", fontSize: 10, fontWeight: 700, color: "#6B7280", textTransform: "uppercase", textAlign: "right", position: "sticky", top: 0, background: "#fff" };
  const td = { padding: "6px 8px", fontSize: 11, textAlign: "right", borderBottom: "1px solid #F3F4F6" };
  return (
    <div>
      {windowPicker && days?.length > 0 && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: "#6B7280" }}>Timeframe</span>
          <div style={{ display: "flex", gap: 3, background: "#F3F4F6", borderRadius: 7, padding: 2, flexWrap: "wrap" }}>
            {DAY_WINDOWS.map(([k, l]) => (
              <button key={k} onClick={() => setWin(k)} title={k === "range" ? "Follow the dashboard calendar" : `${l}, up to ${days[days.length - 1]}`}
                style={{ padding: "4px 10px", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 11, fontWeight: 600,
                  background: win === k ? "#171512" : "transparent", color: win === k ? "#fff" : "#6B7280" }}>{l}</button>
            ))}
          </div>
          <span style={{ fontSize: 10, color: "#9CA3AF" }}>
            {winStart} → {winEnd}{win !== "range" && " · this panel only"}
          </span>
        </div>
      )}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <span style={{ fontSize: 11, fontWeight: 600, color: "#6B7280" }}>Aggregate by</span>
        <div style={{ display: "flex", gap: 3, background: "#F3F4F6", borderRadius: 7, padding: 2 }}>
          {[["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"]].map(([k, l]) => (
            <button key={k} onClick={() => setGran(k)} style={{ padding: "4px 12px", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 11, fontWeight: 600,
              background: gran === k ? "#1F5FD0" : "transparent", color: gran === k ? "#fff" : "#6B7280" }}>{l}</button>
          ))}
        </div>
        {gran !== "day" && <span style={{ fontSize: 10, color: "#9CA3AF" }}>{gran === "week" ? "Mon–Sun weeks" : "calendar months"}, clipped to the selected range · arrows = {cmpName} change</span>}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 12px", marginBottom: 6 }}>
        {metrics.map(m => {
          const on = picked.includes(m.key), t = total[m.key];
          return (
            <label key={m.key} style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, cursor: "pointer", color: on ? "#1F2937" : "#6B7280" }}>
              <input type="checkbox" checked={on} onChange={() => setPicked(p => on ? p.filter(k => k !== m.key) : [...p, m.key])} style={{ accentColor: m.color }} />
              <span style={{ fontWeight: 600, color: on ? m.color : undefined }}>{m.key === "roas" ? roasLabel : m.label}</span>
              {t != null && <span style={{ color: "#6B7280" }}>{m.fmt(t)}</span>}
            </label>
          );
        })}
      </div>
      <div style={{ height: 256, marginBottom: 10 }}>
        <ResponsiveContainer>
          <ComposedChart data={chart} margin={{ top: 32, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#F0E6DD" vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 10 }} />
            <YAxis yAxisId="l" domain={["auto", "auto"]} hide={!showSpend} width={showSpend ? 60 : 0} tick={{ fontSize: 10 }} tickFormatter={v => `$${v >= 1000 ? Math.round(v / 1000) + "K" : v}`} />
            {rightAxes.map((m, i) => (
              <YAxis key={m.key} yAxisId={m.key} orientation="right" hide={i > 0} tick={{ fontSize: 10 }} tickFormatter={v => m.fmt(v)} width={i > 0 ? 0 : 52} />
            ))}
            {/* Hover box: one compact row pinned in the strip above the plot, so it never covers the lines. */}
            <Tooltip position={{ y: 0 }} allowEscapeViewBox={{ x: false, y: true }} isAnimationActive={false}
              cursor={{ stroke: "#CBD5E1", strokeDasharray: "3 3" }} wrapperStyle={{ pointerEvents: "none", zIndex: 5 }}
              content={({ active, payload, label: lab }) => {
                if (!active || !payload?.length) return null;
                return (
                  <div style={{ display: "flex", gap: 10, alignItems: "baseline", whiteSpace: "nowrap", background: "rgba(255,255,255,0.96)", border: "1px solid #E5E7EB", borderRadius: 6, padding: "3px 8px", fontSize: 11, boxShadow: "0 2px 6px rgba(0,0,0,0.08)" }}>
                    <span style={{ fontWeight: 700, color: "#171512" }}>{lab}</span>
                    {[...payload].sort((a, b) => rank(a.dataKey) - rank(b.dataKey)).map(e => {
                      const m = DAILY_METRICS.find(x => x.key === e.dataKey);
                      const v = e.value == null ? "—" : m ? m.fmt(e.value) : money(e.value);
                      return <span key={e.dataKey} style={{ color: e.color }}>{e.name} <b>{v}</b></span>;
                    })}
                  </div>
                );
              }} />
            <Legend content={() => (
              <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: "2px 12px", fontSize: 11 }}>
                {shown.map(m => <span key={m.key} style={{ color: m.color }}>● {m.key === "roas" ? roasLabel : m.label}</span>)}
              </div>
            )} />
            {shown.map(m => (
              <Line key={m.key} yAxisId={m.key === "spend" ? "l" : m.key} dataKey={m.key} name={m.key === "roas" ? roasLabel : m.label} stroke={m.color} strokeWidth={2} dot={{ r: 2 }} connectNulls />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {showTable && (
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
            <th style={{ ...th, textAlign: "left" }}>{gran === "day" ? "Day" : gran === "week" ? "Week" : "Month"}</th>
            {cols.map(c => <th key={c.key} style={th} title={c.title}>{c.key === "roas" ? roasLabel : c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          <tr style={{ background: "#F9FAFB", fontWeight: 700 }}>
            <td style={{ ...td, textAlign: "left" }}>Total ({rows.length} days{gran !== "day" ? ` · ${grouped.length} ${gran}s` : ""})</td>
            {cols.map(c => <td key={c.key} style={td}>{c.fmt(total[c.key])}</td>)}
          </tr>
          {grouped.map((r, i) => (
            <tr key={r.date}>
              <td style={{ ...td, textAlign: "left", fontWeight: 600, color: "#1F2937" }}>{label(r)}</td>
              {cols.map(c => <td key={c.key} style={{ ...td, ...c.style }}>{c.fmt(r[c.key])}{c.key !== "nvp" && chg(i, c.key, c.inverse)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      )}
    </div>
  );
}

import { useMemo, useState } from "react";
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import { countVisitors, entriesForCreatives, hasVisitors } from "./visitors.js";

// Day-by-day performance for any set of creatives, inside the date range the
// calendar has selected. Reads the per-ad daily rows (a.dd) from the manifest:
//   [dayIdx, spend, rev, orders, nc_rev, nc_orders, new_visitors, visitors, impressions, clicks, ...]

const money = v => (v == null ? "—" : `$${Math.round(v).toLocaleString()}`);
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

// Metrics the chart can plot (each on its own scale, like Moby's metric picker).
export const DAILY_METRICS = [
  { key: "nvp", label: "% New Vis.", color: "#ca8a04", fmt: v => `${v.toFixed(1)}%` },
  { key: "roas", label: "ROAS", color: "#1F5FD0", fmt: v => `${v.toFixed(2)}x` },
  { key: "ncroas", label: "NCROAS", color: "#0ea5e9", fmt: v => `${v.toFixed(2)}x`, nc: true },
  { key: "cpa", label: "CPA", color: "#d97706", fmt: v => `$${v.toFixed(0)}` },
  { key: "cpc", label: "CPC", color: "#16a34a", fmt: v => `$${v.toFixed(2)}` },
  { key: "ctr", label: "CTR", color: "#9333ea", fmt: v => `${v.toFixed(2)}%` },
  { key: "cvr", label: "CVR", color: "#db2777", fmt: v => `${v.toFixed(2)}%` },
  { key: "cpm", label: "CPM", color: "#475569", fmt: v => `$${v.toFixed(2)}` },
  { key: "aov", label: "AOV", color: "#0d9488", fmt: v => `$${v.toFixed(0)}` },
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

// Spend line: its own $ scale on the left, so its shape reads against the ratio lines.
const SPEND_COLOR = "#4D7C3A";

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
  const [picked, setPicked] = useState(["nvp", "ncroas"]);
  const [showSpend, setShowSpend] = useState(true); // spend line on the left axis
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
        <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, cursor: "pointer", color: showSpend ? "#1F2937" : "#6B7280" }}>
          <input type="checkbox" checked={showSpend} onChange={() => setShowSpend(v => !v)} style={{ accentColor: SPEND_COLOR }} />
          <span style={{ fontWeight: 600, color: showSpend ? SPEND_COLOR : undefined }}>Spend</span>
          <span style={{ color: "#6B7280" }}>{money(tot.spend)}</span>
        </label>
        {DAILY_METRICS.filter(m => hasNc || !m.nc).map(m => {
          const on = picked.includes(m.key);
          const t = m.key === "roas" ? (tot.spend ? tot.rev / tot.spend : null) : m.key === "ncroas" ? (tot.spend ? tot.nc_rev / tot.spend : null)
            : m.key === "cpa" ? (tot.orders ? tot.spend / tot.orders : null) : m.key === "cpc" ? (tot.clicks ? tot.spend / tot.clicks : null)
            : m.key === "ctr" ? (tot.imps ? tot.clicks / tot.imps * 100 : null) : m.key === "cvr" ? (tot.clicks ? tot.orders / tot.clicks * 100 : null)
            : m.key === "cpm" ? (tot.imps ? tot.spend / tot.imps * 1000 : null) : m.key === "aov" ? (tot.orders ? tot.rev / tot.orders : null)
            : m.key === "nvp" ? (totVis ? totVis.pct : null) : null;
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
            {DAILY_METRICS.filter(m => picked.includes(m.key)).map((m, i) => (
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
                    {payload.map(e => {
                      const m = DAILY_METRICS.find(x => x.label === e.name || (x.key === "roas" && e.name === roasLabel));
                      const v = e.value == null ? "—" : m ? m.fmt(e.value) : money(e.value);
                      return <span key={e.dataKey} style={{ color: e.color }}>{e.name} <b>{v}</b></span>;
                    })}
                  </div>
                );
              }} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            {showSpend && <Line yAxisId="l" dataKey="spend" name="Spend" stroke={SPEND_COLOR} strokeWidth={2} dot={{ r: 2 }} connectNulls />}
            {DAILY_METRICS.filter(m => picked.includes(m.key) && (hasNc || !m.nc)).map(m => (
              <Line key={m.key} yAxisId={m.key} dataKey={m.key} name={m.key === "roas" ? roasLabel : m.label} stroke={m.color} strokeWidth={2} dot={{ r: 2 }} connectNulls />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      {showTable && (
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
            <th style={{ ...th, textAlign: "left" }}>{gran === "day" ? "Day" : gran === "week" ? "Week" : "Month"}</th>
            <th style={th}>Spend</th><th style={th}>Revenue</th><th style={th}>{roasLabel}</th>
            {hasNc && <th style={th}>NC rev</th>}{hasNc && <th style={th}>NCROAS</th>}
            <th style={th}>Orders</th><th style={th}>CVR</th><th style={th}>AOV</th><th style={th}>CPA</th><th style={th} title="Clicks ÷ impressions (Triple Whale's Clicks column)">CTR</th><th style={th} title="Spend ÷ clicks">CPC</th><th style={th}>CPM</th><th style={th}>% New Vis.</th>
          </tr>
        </thead>
        <tbody>
          <tr style={{ background: "#F9FAFB", fontWeight: 700 }}>
            <td style={{ ...td, textAlign: "left" }}>Total ({rows.length} days{gran !== "day" ? ` · ${grouped.length} ${gran}s` : ""})</td>
            <td style={td}>{money(tot.spend)}</td><td style={td}>{money(tot.rev)}</td>
            <td style={td}>{x2(tot.spend ? tot.rev / tot.spend : null)}</td>
            {hasNc && <td style={td}>{money(tot.nc_rev)}</td>}{hasNc && <td style={td}>{x2(tot.spend ? tot.nc_rev / tot.spend : null)}</td>}
            <td style={td}>{Math.round(tot.orders).toLocaleString()}</td>
            <td style={td}>{pct(tot.clicks ? (tot.orders / tot.clicks) * 100 : null)}</td>
            <td style={td}>{tot.orders ? money(tot.rev / tot.orders) : "—"}</td>
            <td style={td}>{tot.orders ? money(tot.spend / tot.orders) : "—"}</td>
            <td style={td}>{pct(tot.imps ? (tot.clicks / tot.imps) * 100 : null)}</td>
            <td style={td}>{tot.clicks ? `$${(tot.spend / tot.clicks).toFixed(2)}` : "—"}</td>
            <td style={td}>{tot.imps ? `$${((tot.spend / tot.imps) * 1000).toFixed(2)}` : "—"}</td>
            <td style={td}>{pct(totVis ? totVis.pct : null)}</td>
          </tr>
          {grouped.map((r, i) => (
            <tr key={r.date}>
              <td style={{ ...td, textAlign: "left", fontWeight: 600, color: "#1F2937" }}>{label(r)}</td>
              <td style={{ ...td, fontWeight: 600 }}>{money(r.spend)}{chg(i, "spend")}</td><td style={td}>{money(r.rev)}{chg(i, "rev")}</td>
              <td style={{ ...td, color: "#1F5FD0", fontWeight: 600 }}>{x2(r.roas)}{chg(i, "roas")}</td>
              {hasNc && <td style={td}>{money(r.nc_rev)}{chg(i, "nc_rev")}</td>}{hasNc && <td style={{ ...td, color: "#0369a1", fontWeight: 600 }}>{x2(r.ncroas)}{chg(i, "ncroas")}</td>}
              <td style={td}>{Math.round(r.orders).toLocaleString()}{chg(i, "orders")}</td><td style={td}>{pct(r.cvr)}{chg(i, "cvr")}</td><td style={td}>{r.aov == null ? "—" : money(r.aov)}{chg(i, "aov")}</td><td style={td}>{r.cpa == null ? "—" : money(r.cpa)}{chg(i, "cpa", true)}</td>
              <td style={td}>{pct(r.ctr)}{chg(i, "ctr")}</td><td style={td}>{r.cpc == null ? "—" : `$${r.cpc.toFixed(2)}`}{chg(i, "cpc", true)}</td>
              <td style={td}>{r.cpm == null ? "—" : `$${r.cpm.toFixed(2)}`}{chg(i, "cpm", true)}</td><td style={td}>{pct(r.nvp)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      )}
    </div>
  );
}

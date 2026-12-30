import DailyView, { dailyRows } from "./Daily.jsx";
import SpendMix from "./SpendMix.jsx";
import NvpLedger from "./NvpLedger.jsx";
import Attribution, { CreativeTagStrip, setTagLabels } from "./Attribution.jsx";
import { openExternal, adsManagerUrl, setBrand } from "./links.js";
import { initVisitors, countVisitors, entriesForAds, hasVisitors } from "./visitors.js";
import AdPreview, { PlayBadge, playable } from "./AdPreview.jsx";
import { BRAND, bk, brandFile, goToBrand } from "./brand";
import { useEffect, useMemo, useState } from "react";
import {
  BarChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer, Cell, ComposedChart,
} from "recharts";
import {
  aggregate, groupBy, monthly, winRate, toBreakdownRows, weekly, weeklyFromDaily,
  DIMENSIONS, dimensionValues, BASELINE, setBaseline,
} from "./aggregator.js";

const fmt = (n) => n == null ? "—" : n >= 1000000 ? `$${(n/1000000).toFixed(1)}M` : n >= 1000 ? `$${(n/1000).toFixed(0)}K` : `$${n.toFixed(0)}`;
const fmtFull = (n) => `$${Math.round(n).toLocaleString()}`;
const fmtNum = (n) => n == null ? "—" : Number(n).toLocaleString();
const fmtPct = (n) => n == null ? "—" : `${Number(n).toFixed(1)}%`;

const MAX_AN_RULES = 8;
const DEPTH_BG = ["transparent", "#F9FAFB", "#F3F4F6", "#F3F4F6", "#E5E7EB"];
const BLOCK_LINE = "#1F5FD0"; // edge of an open group in the breakdown table
const depthBg = (d) => DEPTH_BG[Math.min(d, DEPTH_BG.length - 1)];
// Labels that come only from watching the videos.
const WATCHED_LABELS = {
  look: "Look", visual_lead: "Who Is On Screen", speaker: "Who Is Talking", hook_type: "Hook Type", emotion: "Emotion",
  lead_symptom: "Main Symptom", audience: "Audience", villain: "Blamed For It", offer_type: "Offer", tag_check: "Tag Check",
};

const TABS = ["Overview", "Attribution", "Win Rate", "Angles", "Triggers", "Concepts", "ICP", "Formats", "Mechanisms", "NVP Buckets", "Breakdowns", "Analysis", "Data Clean Up"];
const THRESHOLDS = ["$1K", "$5K", "$15K", "$25K", "$50K", "$100K", "$150K+"];

// Coloured relative to the account baseline (set from the manifest), so the
// badges separate better-than-average from worse-than-average instead of all
// sitting under a fixed 1.0x line. Pass base="ncroas" for NCROAS columns.
const RoasBadge = ({ roas, base = "roas" }) => {
  const r = roas ?? 0;
  const b = BASELINE[base] || 1;
  const bg = r >= b * 1.2 ? "#dcfce7" : r >= b ? "#f0fdf4" : r >= b * 0.85 ? "#fef9c3" : "#fee2e2";
  const color = r >= b * 1.2 ? "#166534" : r >= b ? "#15803d" : r >= b * 0.85 ? "#854d0e" : "#991b1b";
  return <span style={{ background: bg, color, padding: "2px 8px", borderRadius: 4, fontWeight: 600, fontSize: 13 }}>{r.toFixed(2)}x</span>;
};

const th = { padding: "8px 10px", color: "#6B7280", fontWeight: 600, fontSize: 11, textTransform: "uppercase", letterSpacing: 0.3 };
const td = { padding: "8px 10px", color: "#1F2937", fontSize: 12 };

// Convert YYMMDD ↔ YYYY-MM-DD for <input type="date"> round-trips.
const yymmddToIso = (s) => s && /^\d{6}$/.test(s) ? `20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}` : "";
const isoToYymmdd = (s) => s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(2, 4) + s.slice(5, 7) + s.slice(8, 10) : null;

// Creation-date range picker shown above the tabs.
// Quick ranges, counted back from the last day with data (not the wall clock).
const toD = (yy) => new Date(Date.UTC(2000 + +yy.slice(0, 2), +yy.slice(2, 4) - 1, +yy.slice(4, 6)));
const toYy = (d) => d.toISOString().slice(2, 10).replace(/-/g, "");
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
function presetRange(key, bounds) {
  const max = toD(bounds.max), min = toD(bounds.min);
  const clip = (d) => (d < min ? min : d);
  const mon = addDays(max, -((max.getUTCDay() + 6) % 7));
  const m1 = new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth(), 1));
  const r = {
    today: [max, max], yday: [addDays(max, -1), addDays(max, -1)],
    l7: [addDays(max, -6), max], l14: [addDays(max, -13), max], l30: [addDays(max, -29), max],
    l60: [addDays(max, -59), max], l90: [addDays(max, -89), max],
    tw: [mon, max], lw: [addDays(mon, -7), addDays(mon, -1)],
    tm: [m1, max], lm: [new Date(Date.UTC(m1.getUTCFullYear(), m1.getUTCMonth() - 1, 1)), addDays(m1, -1)],
  }[key];
  return r ? [toYy(clip(r[0])), toYy(clip(r[1]))] : [null, null];
}
const PRESETS = [["today", "Today"], ["yday", "Yesterday"], ["l7", "Last 7 days"], ["l14", "Last 14 days"], ["l30", "Last 30 days"], ["l60", "Last 60 days"], ["l90", "Last 90 days"], ["all", "All time"], ["tw", "This week"], ["lw", "Last week"], ["tm", "This month"], ["lm", "Last month"]];

// Which preset, if any, the current start/end match - so the dropdown shows
// what it is on instead of falling back to a placeholder.
function activePreset(start, end, bounds) {
  if (!start && !end) return "all";
  for (const [k] of PRESETS) {
    if (k === "all") continue;
    const [a, b] = presetRange(k, bounds);
    if (a === start && b === end) return k;
  }
  return "custom";
}

function DateRangePicker({ bounds, start, end, setStart, setEnd, mode, setMode, canActivity, compare, setCompare }) {
  if (!bounds) return null;
  const minIso = yymmddToIso(bounds.min);
  const maxIso = yymmddToIso(bounds.max);
  const isFiltered = start || end;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16, padding: "10px 14px", background: "#fff", border: "1px solid #E5E7EB", borderRadius: 8, flexWrap: "wrap" }}>
      {canActivity ? (
        <select value={mode} onChange={e => { setMode(e.target.value); setStart(null); setEnd(null); }}
          style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 11, fontWeight: 600, color: "#1F2937", textTransform: "uppercase", letterSpacing: 0.3 }}>
          <option value="activity">Date range (spend in period)</option>
          <option value="launch">Launch date (cohort)</option>
        </select>
      ) : (
        <div style={{ fontSize: 11, color: "#6B7280", fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.3 }}>Launch date</div>
      )}
      <input type="date" value={yymmddToIso(start) || minIso} min={minIso} max={maxIso}
        onChange={e => setStart(isoToYymmdd(e.target.value))}
        style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, color: "#1F2937" }} />
      <span style={{ color: "#9CA3AF", fontSize: 12 }}>→</span>
      <input type="date" value={yymmddToIso(end) || maxIso} min={minIso} max={maxIso}
        onChange={e => setEnd(isoToYymmdd(e.target.value))}
        style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, color: "#1F2937" }} />
      <select value={activePreset(start, end, bounds)}
        onChange={e => { if (e.target.value === "custom") return; const [a, b] = presetRange(e.target.value, bounds); setStart(a); setEnd(b); }}
        style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, fontWeight: 600, color: "#1F2937" }}>
        {activePreset(start, end, bounds) === "custom" && <option value="custom">Custom range</option>}
        {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {mode === "activity" && canActivity && setCompare && (
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, fontWeight: 600, color: "#1F2937" }}>
          Compare with
          <select value={compare} onChange={e => setCompare(e.target.value)}
            style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, color: "#1F2937" }}>
            <option value="none">None</option>
            <option value="prev">Previous period</option>
          </select>
        </label>
      )}
      {isFiltered && (
        <button onClick={() => { setStart(null); setEnd(null); }}
          style={{ padding: "4px 10px", border: "1px solid #D1D5DB", background: "#fff", color: "#6B7280", borderRadius: 6, cursor: "pointer", fontSize: 11, fontWeight: 600 }}>Reset</button>
      )}
      <span style={{ marginLeft: "auto", fontSize: 10, color: "#9CA3AF", fontStyle: "italic" }}>
        {mode === "activity" && canActivity
          ? `ⓘ All figures are what was spent and earned between these dates (data through ${yymmddToIso(bounds.max)})`
          : "ⓘ Shows creatives first launched in this range — their figures are lifetime totals, not period totals"}
      </span>
    </div>
  );
}

// Activity-date filter: rebuild every creative's metrics from its daily rows
// ([dayIdx, spend, rev, orders, nc_rev, nc_orders, new_visitors, visitors,
// impressions, clicks]) inside the selected range, so totals are exactly what
// was spent and earned in that period. Creatives with no activity drop out.
function periodAds(ads, days, startYy, endYy) {
  const iso = (yy) => (yy ? `20${yy.slice(0, 2)}-${yy.slice(2, 4)}-${yy.slice(4, 6)}` : null);
  const s = iso(startYy), e = iso(endYy);
  const lo = s ? days.findIndex(d => d >= s) : 0;
  const hiRev = e ? [...days].reverse().findIndex(d => d <= e) : 0;
  if (hiRev < 0) return []; // the range ends before the data starts
  const hi = days.length - 1 - hiRev;
  if (lo < 0 || hi < lo) return [];
  const out = [];
  for (const a of ads) {
    const m = metricsInWindow(a, lo, hi);
    // Keep creatives with any activity in the range (late new-customer revenue or visits
    // can land on days without spend).
    if (m.spend <= 0 && m.rev <= 0 && m.nc_rev <= 0 && m.txns <= 0 && m.nc_txns <= 0 && m.visitors <= 0 && m.clicks <= 0 && m.impressions <= 0 && !m.meta_rev) continue;
    out.push({ ...a, metrics: m, _win: [lo, hi] });
  }
  return out;
}

// Sortable header that cycles through desc → asc → none on click.
function SortHeader({ label, col, sort, setSort, align = "right" }) {
  const active = sort.col === col;
  const arrow = active ? (sort.dir === "desc" ? "↓" : "↑") : "";
  const onClick = () => {
    if (!active) return setSort({ col, dir: "desc" });
    if (sort.dir === "desc") return setSort({ col, dir: "asc" });
    return setSort({ col: "_spend", dir: "desc" }); // reset to default
  };
  return (
    <th
      onClick={onClick}
      style={{ ...th, textAlign: align, cursor: "pointer", userSelect: "none", color: active ? "#171512" : "#6B7280" }}
      title="Click to sort"
    >
      {label} {arrow}
    </th>
  );
}

// Sort helper: respects string / number / nulls.
function sortRows(rows, col, dir) {
  const mul = dir === "desc" ? -1 : 1;
  return rows.slice().sort((a, b) => {
    let va = a[col], vb = b[col];
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === "string" && typeof vb === "string") return mul * va.localeCompare(vb);
    return mul * (va - vb);
  });
}

// --------- Ad list modal (shown when a bucket row is clicked) ---------
// Windows the drill-down can be re-cut to, independent of the calendar at the
// top of the dashboard. Counted back from the most recent day in the data.
const DRILL_WINDOWS = [
  ["range", "Dashboard range", null],
  ["d1", "Latest day", 1],
  ["d7", "7d", 7],
  ["d14", "14d", 14],
  ["d30", "30d", 30],
  ["d60", "60d", 60],
  ["d90", "90d", 90],
  ["all", "All time", 0],
];

// Rebuild one creative's metrics from its daily rows, for an arbitrary window.
// a.dd rows are [dayIdx, spend, rev, orders, nc_rev, nc_orders, new_visitors,
// visitors, impressions, clicks], so any window is exact rather than prorated.
// Rows: [day, spend, rev, orders, nc_rev, nc_orders, nv, vis, imps, clicks, meta_rev, meta_orders, outbound].
// Visitors are distinct people over the whole window (visitors.js), not a sum of daily counts.
function metricsInWindow(a, lo, hi) {
  const t = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const r of a.dd || []) {
    if (r[0] < lo || r[0] > hi) continue;
    for (let j = 0; j < 12; j++) t[j] += r[j + 1] || 0;
  }
  let [spend, rev, txns, nc_rev, nc_txns, nv, vis, imps, clicks, meta_rev, meta_txns, oclk] = t;
  // Without visitor rows, daily unique counts cannot be added up, so show nothing rather than a wrong %.
  if (hasVisitors()) { const c = countVisitors(entriesForAds(a.meta_ad_ids), lo, hi); nv = c.nv; vis = c.vis; }
  else { nv = null; vis = null; }
  return {
    ...a.metrics, spend, rev, txns, pixel_rev: rev, pixel_txns: txns, nc_rev, nc_txns,
    new_visitors: nv, visitors: vis, impressions: imps, clicks, outbound_clicks: oclk,
    meta_rev, meta_txns, meta_roas: spend ? meta_rev / spend : 0,
    roas: spend ? rev / spend : 0, pixel_roas: spend ? rev / spend : 0,
    ncroas: spend ? nc_rev / spend : null, nccpa: nc_txns ? spend / nc_txns : null,
    pct_new: txns ? (nc_txns / txns) * 100 : null, pct_new_visitors: vis ? (nv / vis) * 100 : null,
    aov: txns ? rev / txns : null, cpa: txns ? spend / txns : null,
    cpm: imps ? (spend / imps) * 1000 : 0, cpc: clicks ? spend / clicks : null,
    ctr: imps ? (clicks / imps) * 100 : null, cvr: clicks ? (txns / clicks) * 100 : null,
  };
}

function AdListModal({ open, title, subtitle, ads, onClose, days, range, initialMode }) {
  const [sort, setSort] = useState({ col: "spend", dir: "desc" });
  const [mode, setMode] = useState("ads");
  const [focus, setFocus] = useState(null); // one ad shown by day
  const [preview, setPreview] = useState(null); // in-dashboard ad player
  const [win, setWin] = useState("range"); // drill-down window, independent of the top calendar
  useEffect(() => { setMode(initialMode || "ads"); setFocus(null); setWin("range"); }, [open, title, initialMode]);

  // Resolve the chosen window to day indices into `days`.
  const bounds = useMemo(() => {
    if (!days?.length) return null;
    const last = days.length - 1;
    if (win === "range") {
      const lo = range?.[0] ? days.findIndex(d => d >= range[0]) : 0;
      const hiRev = range?.[1] ? [...days].reverse().findIndex(d => d <= range[1]) : 0;
      const hi = hiRev < 0 ? last : last - hiRev;
      return { lo: lo < 0 ? 0 : lo, hi };
    }
    const n = DRILL_WINDOWS.find(w => w[0] === win)?.[2] ?? 0;
    return { lo: n ? Math.max(0, last - (n - 1)) : 0, hi: last };
  }, [win, days, range?.[0], range?.[1]]);

  // Re-cut every creative in the list to the chosen window.
  const viewAds = useMemo(() => {
    if (!ads) return [];
    if (win === "range" || !bounds || !days?.length) return ads;
    return ads
      .map(a => ({ ...a, metrics: metricsInWindow(a, bounds.lo, bounds.hi), _win: [bounds.lo, bounds.hi] }))
      .filter(a => {
        const m = a.metrics;
        return m.spend > 0 || m.rev > 0 || m.nc_rev > 0 || m.txns > 0 || m.clicks > 0 || m.impressions > 0;
      });
  }, [ads, win, bounds, days]);

  const winStart = bounds && days?.length ? days[bounds.lo] : range?.[0];
  const winEnd = bounds && days?.length ? days[bounds.hi] : range?.[1];
  // The list itself was built from the dashboard range, so a wider window here
  // re-cuts these creatives but cannot pull in ones that were dormant then.
  const widerThanRange = win !== "range" && bounds && range?.[0] && days?.length && days[bounds.lo] < range[0];

  const sortedAds = useMemo(() => {
    const src = viewAds;
    if (!src) return [];
    return src.slice().sort((a, b) => {
      const mul = sort.dir === "desc" ? -1 : 1;
      let va = sort.col === "spend" ? a.metrics.spend
             : sort.col === "rev" ? a.metrics.rev
             : sort.col === "roas" ? a.metrics.roas
             : sort.col === "nc_txns" ? a.metrics.nc_txns
             : sort.col === "clicks" ? a.metrics.clicks
             : sort.col === "ad_name" ? a.ad_name
             : sort.col === "cvr" ? (a.metrics.clicks ? a.metrics.txns / a.metrics.clicks : null)
             : a.metrics[sort.col];
      let vb = sort.col === "spend" ? b.metrics.spend
             : sort.col === "rev" ? b.metrics.rev
             : sort.col === "roas" ? b.metrics.roas
             : sort.col === "nc_txns" ? b.metrics.nc_txns
             : sort.col === "clicks" ? b.metrics.clicks
             : sort.col === "ad_name" ? b.ad_name
             : sort.col === "cvr" ? (b.metrics.clicks ? b.metrics.txns / b.metrics.clicks : null)
             : b.metrics[sort.col];
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === "string" && typeof vb === "string") return mul * va.localeCompare(vb);
      return mul * (va - vb);
    });
  }, [viewAds, sort]);

  if (!open) return null;

  const downloadCsv = () => {
    const headers = ["ad_name", "new_ad_name", "creative_no", "product", "angle", "sub_angle", "concept", "icp", "script", "format", "mechanism", "awareness_stage", "strategist", "naming_status", "buying_type", "campaign", "adset", "spend", "rev", "txns", "nc_rev", "nc_txns", "ncroas", "nccpa", "spend_rank"];
    if (HAS_NV) headers.push("pct_new_visitors");
    const escape = (v) => v == null ? "" : typeof v === "string" && /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : String(v);
    const lines = [headers.join(",")];
    for (const a of sortedAds) {
      lines.push(headers.map(h => escape(h in a.metrics ? a.metrics[h] : a[h])).join(","));
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${title.replace(/[^a-z0-9]+/gi, "_")}_ads.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div onClick={e => e.stopPropagation()} style={{ background: "#fff", borderRadius: 12, padding: 20, width: "min(1100px, 100%)", maxHeight: "85vh", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.2)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "#171512" }}>{title}</h3>
            {subtitle && <p style={{ margin: "4px 0 0", fontSize: 12, color: "#6B7280" }}>{subtitle}</p>}
            <p style={{ margin: "4px 0 0", fontSize: 11, color: "#9CA3AF" }}>{sortedAds.length.toLocaleString()} ads{win !== "range" && ads?.length !== sortedAds.length ? ` of ${ads.length.toLocaleString()} (the rest had no activity in this window)` : ""}</p>
            {days?.length > 0 && (
              <div style={{ display: "flex", gap: 3, background: "#E5E7EB", borderRadius: 6, padding: 2, marginTop: 8, width: "fit-content" }}>
                {[["ads", "Ads"], ["daily", "By day"]].map(([k, l]) => (
                  <button key={k} onClick={() => { setMode(k); setFocus(null); }} style={{ padding: "4px 12px", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 11, fontWeight: 600,
                    background: mode === k && !focus ? "#fff" : "transparent", color: mode === k && !focus ? "#171512" : "#6B7280" }}>{l}</button>
                ))}
                {focus && <span style={{ padding: "4px 10px", fontSize: 11, fontWeight: 600, color: "#171512", background: "#fff", borderRadius: 5, maxWidth: 420, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={focus.ad_name}>By day: {focus.ad_name}</span>}
              </div>
            )}
            {days?.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ display: "flex", gap: 3, background: "#E5E7EB", borderRadius: 6, padding: 2, width: "fit-content", flexWrap: "wrap" }}>
                  {DRILL_WINDOWS.map(([k, l]) => (
                    <button key={k} onClick={() => setWin(k)} title={k === "range" ? "Follow the calendar at the top of the dashboard" : `Last ${l} up to ${days[days.length - 1]}`}
                      style={{ padding: "4px 10px", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 11, fontWeight: 600,
                        background: win === k ? "#171512" : "transparent", color: win === k ? "#fff" : "#6B7280" }}>{l}</button>
                  ))}
                </div>
                <p style={{ margin: "5px 0 0", fontSize: 11, color: "#9CA3AF" }}>
                  Showing {winStart} → {winEnd}
                  {win !== "range" && <> · re-cut inside this panel only, the dashboard above is unchanged</>}
                  {widerThanRange && <span style={{ color: "#B45309" }}> · this window starts before the dashboard range, so creatives that were dormant then are not in this list</span>}
                </p>
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={downloadCsv} style={{ padding: "6px 12px", border: "1px solid #D1D5DB", background: "#fff", borderRadius: 6, cursor: "pointer", fontSize: 12, fontWeight: 600, color: "#1F2937" }}>Download CSV ({sortedAds.length})</button>
            <button onClick={onClose} style={{ padding: "6px 12px", border: "none", background: "#171512", color: "#fff", borderRadius: 6, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Close</button>
          </div>
        </div>
        <div style={{ overflow: "auto", flex: 1 }}>
          {(mode === "daily" || focus) ? (
            <div>
              <p style={{ fontSize: 11, color: "#9CA3AF", margin: "0 0 8px" }}>
                {focus ? "This ad" : `All ${sortedAds.length.toLocaleString()} ads in this list`}, day by day for {winStart} → {winEnd}
                {win === "range" ? " (the calendar range at the top)" : " (this panel's own window)"}. Newest day first.
                {focus && <> · <span style={{ color: "#1F5FD0", cursor: "pointer", fontWeight: 600 }} onClick={() => setFocus(null)}>back to ads</span></>}
              </p>
              {focus && <CreativeTagStrip c={focus} />}
              <DailyView ads={focus ? [focus] : viewAds} days={days} start={winStart} end={winEnd} roasLabel="ROAS" hasNc={HAS_NC} windowPicker={false} />
            </div>
          ) : (<>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11 }}>
            <thead style={{ position: "sticky", top: 0, background: "#fff", zIndex: 1 }}>
              <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
                <SortHeader label="Ad Name" col="ad_name" sort={sort} setSort={setSort} align="left" />
                <th style={{ ...th, textAlign: "center" }}>Preview</th>
                <SortHeader label="Spend" col="spend" sort={sort} setSort={setSort} />
                <SortHeader label="Revenue" col="rev" sort={sort} setSort={setSort} />
                <SortHeader label="ROAS" col="roas" sort={sort} setSort={setSort} />
                {HAS_NC && <SortHeader label="NC CPA" col="nccpa" sort={sort} setSort={setSort} />}
                {HAS_NV && <SortHeader label="% New Visitors" col="pct_new_visitors" sort={sort} setSort={setSort} />}
                <SortHeader label="Clicks" col="clicks" sort={sort} setSort={setSort} />
                <SortHeader label="Txns" col="txns" sort={sort} setSort={setSort} />
                <SortHeader label="CVR" col="cvr" sort={sort} setSort={setSort} />
                <SortHeader label="CTR" col="ctr" sort={sort} setSort={setSort} />
                <SortHeader label="CPM" col="cpm" sort={sort} setSort={setSort} />
              </tr>
            </thead>
            <tbody>
              {sortedAds.slice(0, 500).map((a, i) => {
                const m = a.metrics;
                const adIds = a.meta_ad_ids || [];
                const managerUrl = adsManagerUrl(a.ad_account, adIds);
                const previewUrl = a.preview_link || managerUrl;
                const previewTitle = a.preview_link
                  ? `Preview the creative (no login). Meta ad ID: ${adIds[0] || "?"}`
                  : `Open in Ads Manager (Meta login required). Ad ID: ${adIds[0] || "?"}`;
                return (
                  <tr key={i} style={{ borderBottom: "1px solid #F3F4F6" }}>
                    <td style={{ ...td, fontSize: 10, fontFamily: "ui-monospace, monospace", maxWidth: 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={a.ad_name}>
                      {days?.length > 0 && <button onClick={() => setFocus(a)} title="This ad by day" style={{ border: "1px solid #E5E7EB", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 10, padding: "1px 5px", marginRight: 6 }}>📈</button>}
                      {a.ad_name}</td>
                    <td style={{ ...td, textAlign: "center", width: 72 }}>
                      {a.thumbnail_url && previewUrl ? (
                        <button onClick={() => setPreview({ name: a.ad_name, image: a.thumbnail_url, video: a.video_url, managerUrl: previewUrl })}
                          title={playable(a.video_url) ? "Play the video" : "View the ad"} style={{ position: "relative", display: "inline-block", lineHeight: 0, padding: 0, border: "none", background: "none", cursor: "pointer" }}>
                          <img src={a.thumbnail_url} alt=""
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            onError={e => {
                              // Triple Whale serves thumbnails per ad account and we
                              // do not know which account owns this ad, so walk the
                              // candidate list before giving up.
                              const el = e.currentTarget;
                              const cands = a.thumbnail_candidates || [];
                              const i = Number(el.dataset.ci || 0) + 1;
                              if (i < cands.length) { el.dataset.ci = i; el.src = cands[i]; return; }
                              el.style.display = "none";
                              el.parentElement.textContent = "View ▸";
                            }}
                            style={{ width: 56, height: 56, objectFit: "cover", borderRadius: 4, border: "1px solid #E5E7EB", display: "block" }} />
                          {playable(a.video_url) && <PlayBadge />}
                        </button>
                      ) : a.preview_link ? (
                        <a href={a.preview_link} target="_blank" rel="noopener noreferrer" onClick={e => openExternal(e, a.preview_link)}
                          title={previewTitle}
                          style={{ color: "#1F5FD0", textDecoration: "none", fontSize: 10, fontWeight: 600 }}>
                          Preview ↗
                        </a>
                      ) : managerUrl ? (
                        <a href={managerUrl} target="_blank" rel="noopener noreferrer" onClick={e => openExternal(e, managerUrl)}
                          title={previewTitle}
                          style={{ color: "#9CA3AF", textDecoration: "none", fontSize: 10, fontWeight: 600 }}>
                          Manager ↗
                        </a>
                      ) : <span style={{ color: "#D1D5DB", fontSize: 10 }}>—</span>}
                    </td>
                    <td style={{ ...td, textAlign: "right" }}>{fmt(a.metrics.spend)}</td>
                    <td style={{ ...td, textAlign: "right" }}>{fmt(a.metrics.rev)}</td>
                    <td style={{ ...td, textAlign: "right" }}><RoasBadge roas={a.metrics.roas} /></td>
                    {HAS_NC && <td style={{ ...td, textAlign: "right" }}>{m.nccpa ? `$${m.nccpa.toFixed(0)}` : "—"}</td>}
                    {HAS_NV && <td style={{ ...td, textAlign: "right" }}>{fmtPct(m.pct_new_visitors)}</td>}
                    <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{fmtNum(m.clicks)}</td>
                    <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{fmtNum(m.txns)}</td>
                    <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{pct2(m.clicks ? (m.txns / m.clicks) * 100 : null)}</td>
                    <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{pct2(m.ctr)}</td>
                    <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{m.cpm ? `$${m.cpm.toFixed(1)}` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {sortedAds.length > 500 && <p style={{ fontSize: 11, color: "#9CA3AF", marginTop: 12, textAlign: "center" }}>Showing top 500 — CSV export includes all {sortedAds.length.toLocaleString()}.</p>}
          </>)}
        </div>
        <AdPreview ad={preview} onClose={() => setPreview(null)} />
      </div>
    </div>
  );
}

// --------- Sortable breakdown table (used across Concepts / Agencies / Creators / ICP) ---------
// Set from the manifest: false when the data has no Triple Whale new-customer metrics.
let HAS_NC = true;
// Set from the manifest: true when per-ad visitor counts are present.
let HAS_NV = false;

const pct2 = v => v == null ? "—" : `${v.toFixed(2)}%`;

// Global "compare with previous period": App fills CMP each render; tables read it.
const CMP = { on: false, ads: [], label: "", cache: {} };
const cmpRow = (dim, name) => {
  if (!CMP.on || !dim) return null;
  if (!CMP.cache[dim]) CMP.cache[dim] = new Map(toBreakdownRows(groupBy(CMP.ads, dim)).map(r => [String(r.name), r]));
  return CMP.cache[dim].get(String(name)) || { _none: true };
};
function Delta({ cur, prev, inverse = false }) {
  if (!CMP.on || prev == null) return null;
  if (prev === "new" || !prev || cur == null) return <div style={{ fontSize: 9, color: "#9CA3AF" }}>new</div>;
  const c = ((cur - prev) / Math.abs(prev)) * 100; const good = inverse ? c < 0 : c > 0;
  return <div title={`vs ${CMP.label}`} style={{ fontSize: 9, fontWeight: 700, color: good ? "#15803d" : "#b91c1c" }}>{c >= 0 ? "↗" : "↘"}{Math.abs(c) >= 999 ? "999+" : Math.abs(c).toFixed(0)}%</div>;
}

function BreakdownTable({ rows, nameLabel = "Name", onRowClick, dim }) {
  const [sort, setSort] = useState({ col: "spend", dir: "desc" });
  const cols = [
    { key: "name", label: nameLabel, align: "left" },
    { key: "creatives", label: "Ads" },
    { key: "spend", label: "Spend" },
    { key: "revenue", label: "Revenue" },
    { key: "roas", label: "ROAS" },
    { key: "meta_roas", label: "Meta ROAS" },
    ...(HAS_NC ? [{ key: "ncroas", label: "NCROAS" }] : []),
    ...(HAS_NV ? [{ key: "pct_new_visitors", label: "% New Visitors" }] : []),
    { key: "purchases", label: "Orders" },
    { key: "aov", label: "AOV" },
    ...(HAS_NC ? [{ key: "nccpa", label: "NC CPA" }] : []),
    { key: "cvr", label: "CVR" },
    { key: "ctr", label: "CTR" },
    { key: "cpm", label: "CPM" },
    { key: "winRate1k", label: "WR $1K" },
    { key: "winRate15k", label: "WR $15K" },
    { key: "winRate50k", label: "WR $50K" },
    ...(HAS_NC ? [{ key: "effRate", label: "Efficient WR" }] : []),
  ];
  const sorted = useMemo(() => sortRows(rows, sort.col, sort.dir), [rows, sort]);
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
      <thead>
        <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
          {cols.map(c => <SortHeader key={c.key} label={c.label} col={c.key} sort={sort} setSort={setSort} align={c.align || "right"} />)}
        </tr>
      </thead>
      <tbody>
        {sorted.map((r, i) => (
          <tr key={i} onClick={() => onRowClick?.(r)} style={{ borderBottom: "1px solid #F3F4F6", cursor: onRowClick ? "pointer" : "default" }}
              onMouseEnter={e => onRowClick && (e.currentTarget.style.background = "#F9FAFB")}
              onMouseLeave={e => onRowClick && (e.currentTarget.style.background = "transparent")}>
            <td style={{ ...td, fontWeight: 600 }}>{r.name}</td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{fmtNum(r.creatives)}</td>
            {(() => { const p = cmpRow(dim, r.name); r._p = p && (p._none ? "new" : p); return null; })()}
            <td style={{ ...td, textAlign: "right", fontWeight: 500 }}>{fmt(r.spend)}<Delta cur={r.spend} prev={r._p === "new" ? "new" : r._p?.spend} /></td>
            <td style={{ ...td, textAlign: "right" }}>{fmt(r.revenue)}<Delta cur={r.revenue} prev={r._p === "new" ? "new" : r._p?.revenue} /></td>
            <td style={{ ...td, textAlign: "right" }}><RoasBadge roas={r.roas} /><Delta cur={r.roas} prev={r._p === "new" ? "new" : r._p?.roas} /></td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{r.meta_roas == null ? "—" : `${r.meta_roas.toFixed(2)}x`}</td>
            {HAS_NC && <td style={{ ...td, textAlign: "right" }}><RoasBadge roas={r.ncroas} base="ncroas" /><Delta cur={r.ncroas} prev={r._p === "new" ? "new" : r._p?.ncroas} /></td>}
            {HAS_NV && <td style={{ ...td, textAlign: "right" }}>{fmtPct(r.pct_new_visitors)}</td>}
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{fmtNum(r.purchases)}</td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{r.aov ? `$${r.aov.toFixed(0)}` : "—"}</td>
            {HAS_NC && <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{r.nccpa ? `$${r.nccpa.toFixed(0)}` : "—"}<Delta cur={r.nccpa} prev={r._p === "new" ? "new" : r._p?.nccpa} inverse /></td>}
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{pct2(r.cvr)}</td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{pct2(r.ctr)}</td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{r.cpm ? `$${r.cpm.toFixed(1)}` : "—"}</td>
            {[r.winRate1k, r.winRate15k, r.winRate50k, ...(HAS_NC ? [r.effRate] : [])].map((v, j) => (
              <td key={j} title={`${r.eligible ?? "?"} launches eligible`} style={{ ...td, textAlign: "right", color: (r.eligible ?? 99) < 5 ? "#cbb8b0" : td.color }}>
                {(r.eligible ?? 1) === 0 ? "—" : fmtPct(v)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// --------- Win Rate table with sortable columns ---------
// Threshold columns present in this win-rate data ("Efficient" only exists when
// the manifest carries new-customer metrics).
const wrCols = (wrData) => THRESHOLDS.concat(wrData.some(r => r.thresholds && r.thresholds.Efficient) ? ["Efficient"] : []);

function WinRateTable({ wrData }) {
  const [sort, setSort] = useState({ col: "month", dir: "desc" });
  const { total, rows } = useMemo(() => {
    const total = wrData.find(r => r.month === "TOTAL");
    const rest = wrData.filter(r => r.month !== "TOTAL");
    const mul = sort.dir === "desc" ? -1 : 1;
    const sorted = rest.slice().sort((a, b) => {
      if (sort.col === "month") return mul * a.month.localeCompare(b.month);
      if (sort.col === "total") return mul * (a.total - b.total);
      // threshold key — sort by rate
      const ra = a.thresholds[sort.col]?.rate ?? 0;
      const rb = b.thresholds[sort.col]?.rate ?? 0;
      return mul * (ra - rb);
    });
    return { total, rows: sorted };
  }, [wrData, sort]);
  return (
    <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
        <thead>
          <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
            <SortHeader label="Month" col="month" sort={sort} setSort={setSort} align="left" />
            <SortHeader label="Launched" col="total" sort={sort} setSort={setSort} />
            {wrCols(wrData).map(t => <SortHeader key={t} label={t === "Efficient" ? "Efficient ($1K + NCROAS ≥ acct)" : t} col={t} sort={sort} setSort={setSort} align="center" />)}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} style={{ borderBottom: "1px solid #F3F4F6" }}>
              <td style={td}>{row.month}</td>
              <td style={{ ...td, textAlign: "right" }}>{row.total.toLocaleString()}</td>
              {wrCols(wrData).map(t => {
                const d = row.thresholds[t];
                return (
                  <td key={t} style={{ padding: "6px 6px", textAlign: "center" }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#171512" }}>{d?.n ?? 0}</div>
                    <div style={{ fontSize: 10, color: (d?.rate ?? 0) >= 10 ? "#16a34a" : (d?.rate ?? 0) < 2 ? "#dc2626" : "#6B7280" }}>{(d?.rate ?? 0).toFixed(1)}%</div>
                  </td>
                );
              })}
            </tr>
          ))}
          {total && (
            <tr style={{ borderBottom: "1px solid #F3F4F6", background: "#F9FAFB", fontWeight: 700 }}>
              <td style={td}>{total.month}</td>
              <td style={{ ...td, textAlign: "right" }}>{total.total.toLocaleString()}</td>
              {wrCols(wrData).map(t => {
                const d = total.thresholds[t];
                return (
                  <td key={t} style={{ padding: "6px 6px", textAlign: "center" }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#171512" }}>{d?.n ?? 0}</div>
                    <div style={{ fontSize: 10, color: (d?.rate ?? 0) >= 10 ? "#16a34a" : (d?.rate ?? 0) < 2 ? "#dc2626" : "#6B7280" }}>{(d?.rate ?? 0).toFixed(1)}%</div>
                  </td>
                );
              })}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

// --------- Multi-dim grouping used by Analysis + Creator × Concept ---------
function multiGroupBy(ads, dims) {
  const buckets = new Map();
  for (const ad of ads) {
    const key = dims.map(d => ad[d] ?? "(untagged)").join(" × ");
    if (!buckets.has(key)) buckets.set(key, { key, ads: [], values: dims.map(d => ad[d] ?? "(untagged)") });
    buckets.get(key).ads.push(ad);
  }
  return Array.from(buckets.values()).map(b => ({ name: b.key, values: b.values, ads: b.ads, ...aggregate(b.ads) }));
}

// ====================== Main component ======================
// --------- Password gate (the published data is encrypted at build time) ---------
// The browser remembers the unlocked key per site, so the password is asked once per device.
const KEY_STORE = `creative_dash_key_v1:${window.location.pathname}`;
// Repo that holds data/mappings.json (set at build time from the GitHub repo, see deploy.yml).
const REPO = import.meta.env.VITE_GITHUB_REPO || "";
const MAPPINGS_PATH = BRAND === "1" ? "data/mappings.json" : `data/mappings-${BRAND}.json`;
// "Refresh now": starts the repo's Refresh and deploy workflow with the GitHub token this browser
// already keeps for saving mappings. The token needs Actions: write on this repo. New data is live
// once the workflow finishes, usually in about 5 minutes.
function RefreshButton() {
  const [st, setSt] = useState({ s: "idle", msg: "" });
  const run = async () => {
    if (!REPO) { setSt({ s: "err", msg: "Repo unknown in this build" }); return; }
    let pat = null;
    try { pat = localStorage.getItem("cb_dashboard_gh_pat"); } catch {}
    if (!pat) {
      pat = window.prompt("Paste a GitHub token with Actions: write access to this repo. It is saved in this browser only.");
      if (!pat) return;
      pat = pat.trim();
      try { localStorage.setItem("cb_dashboard_gh_pat", pat); } catch {}
    }
    setSt({ s: "busy", msg: "Starting…" });
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/deploy.yml/dispatches`, {
        method: "POST",
        headers: { Authorization: `token ${pat}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
        body: JSON.stringify({ ref: "main" }),
      });
      if (r.status === 204) setSt({ s: "ok", msg: "Refresh started. Reload in about 5 minutes." });
      else if (r.status === 401) { try { localStorage.removeItem("cb_dashboard_gh_pat"); } catch {} setSt({ s: "err", msg: "Token rejected. Click again to enter a new one." }); }
      else if (r.status === 403 || r.status === 404) setSt({ s: "err", msg: "Token can't run workflows. It needs Actions: write." });
      else setSt({ s: "err", msg: `GitHub said ${r.status}` });
    } catch { setSt({ s: "err", msg: "Couldn't reach GitHub" }); }
  };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
      <button onClick={run} disabled={st.s === "busy"} title="Pull fresh data from Triple Whale now"
        style={{ background: "rgba(246,244,240,0.16)", color: "inherit", border: "1px solid rgba(246,244,240,0.35)", borderRadius: 999, padding: "6px 12px", fontSize: 11, fontWeight: 600, cursor: "pointer" }}>
        {st.s === "busy" ? "Starting…" : "Refresh now"}
      </button>
      {st.msg && st.s !== "busy" && <span style={{ fontSize: 11, color: st.s === "err" ? "#FCA5A5" : "rgba(246,244,240,0.85)" }}>{st.msg}</span>}
    </span>
  );
}
// Brand names and each one's last refresh result (encrypted like the data). Switching brand reloads
// the page, so nothing from one brand (filters, dates, counts) can carry over into the other.
function useBrands(manifest) {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (!manifest) return;
    (async () => {
      try {
        let b = await (await fetch(`${import.meta.env.BASE_URL}data/brands.json?t=${Date.now()}`, { cache: "no-store" })).json();
        if (b.encrypted) b = await decryptManifest(b, null, loadSavedKey());
        setInfo(b);
      } catch { setInfo(null); }
    })();
  }, [manifest]);
  return info;
}
function BrandSwitch({ info, name }) {
  const list = info?.brands || [];
  if (list.length < 2) return <div style={{ fontFamily: "var(--font-heading)", fontSize: 26, fontWeight: 700, letterSpacing: -0.3, whiteSpace: "nowrap" }}>{name}</div>;
  return (
    <div role="group" aria-label="Brand" style={{ display: "flex", gap: 4, background: "rgba(246,244,240,0.10)", border: "1px solid rgba(246,244,240,0.22)", borderRadius: 10, padding: 4 }}>
      {list.map(b => (
        <button key={b.id} aria-pressed={b.id === BRAND} onClick={() => { if (b.id !== BRAND) goToBrand(b.id); }}
          style={{ fontFamily: "var(--font-heading)", fontSize: 20, fontWeight: 700, letterSpacing: -0.3, whiteSpace: "nowrap", border: "none", borderRadius: 7, padding: "5px 14px", cursor: "pointer",
            background: b.id === BRAND ? "var(--d-cream)" : "transparent", color: b.id === BRAND ? "var(--d-green)" : "inherit" }}>{b.name}</button>
      ))}
    </div>
  );
}
function StaleBanner({ info, manifest }) {
  const me = (info?.brands || []).find(b => b.id === BRAND);
  const at = new Date(manifest.generated_at), hours = (Date.now() - at) / 36e5;
  if (!(me && !me.ok) && hours < 14) return null;
  return (
    <div role="alert" style={{ marginBottom: 16, padding: "12px 16px", background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: 10, color: "#991B1B", fontSize: 13, lineHeight: 1.5 }}>
      <b>These numbers are old.</b> Last updated {at.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}. {me && !me.ok ? `${me.reason}, so the page is showing the last good data.` : "No refresh has worked since then."}
    </div>
  );
}
const b64bytes = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const loadSavedKey = () => { try { return localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE); } catch { return null; } };
const forgetKey = () => { try { localStorage.removeItem(KEY_STORE); sessionStorage.removeItem(KEY_STORE); } catch {} };
async function decryptManifest(p, password, savedKey) {
  let raw;
  if (savedKey) raw = b64bytes(savedKey);
  else {
    const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    raw = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: b64bytes(p.salt), iterations: p.iterations }, base, 256));
  }
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const gz = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64bytes(p.iv) }, key, b64bytes(p.data));
  const json = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  const m = JSON.parse(json);
  m._key = btoa(String.fromCharCode(...raw));
  return m;
}
function PasswordGate({ payload, onOpen }) {
  const [pw, setPw] = useState("");
  const [remember, setRemember] = useState(true);
  const [state, setState] = useState("idle");
  const submit = async (e) => {
    e.preventDefault();
    if (!pw) return;
    setState("busy");
    try {
      const m = await decryptManifest(payload, pw);
      try { (remember ? localStorage : sessionStorage).setItem(KEY_STORE, m._key); } catch {}
      delete m._key;
      onOpen(m);
    } catch { setState("bad"); }
  };
  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#F9FAFB", fontFamily: "system-ui, sans-serif", padding: 16 }}>
      <form onSubmit={submit} style={{ background: "#fff", border: "1px solid #E5E7EB", borderRadius: 12, padding: 28, width: "100%", maxWidth: 360 }}>
        <div style={{ fontSize: 18, fontWeight: 700, color: "#171512", marginBottom: 4 }}>Creative Performance</div>
        <div style={{ fontSize: 13, color: "#6B7280", marginBottom: 18 }}>Enter the team password to open the dashboard.</div>
        <input type="password" autoFocus value={pw} onChange={e => { setPw(e.target.value); setState("idle"); }} placeholder="Password"
          style={{ width: "100%", boxSizing: "border-box", padding: "10px 12px", border: `1px solid ${state === "bad" ? "#b91c1c" : "#D1D5DB"}`, borderRadius: 8, fontSize: 14 }} />
        {state === "bad" && <div style={{ color: "#b91c1c", fontSize: 12, marginTop: 6 }}>Wrong password.</div>}
        <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 12, color: "#6B7280", margin: "12px 0 16px" }}>
          <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} /> Remember on this device
        </label>
        <button type="submit" disabled={state === "busy"} style={{ width: "100%", padding: "10px 12px", border: "none", borderRadius: 8, background: "#171512", color: "#fff", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>
          {state === "busy" ? "Unlocking…" : "Open dashboard"}
        </button>
      </form>
    </div>
  );
}

export default function Dashboard() {
  const [manifest, setManifest] = useState(null);
  const [error, setError] = useState(null);
  const [locked, setLocked] = useState(null); // encrypted payload waiting for the password
  const [tab, setTab] = useState("Overview");
  const brandInfo = useBrands(manifest);

  // Win Rate state
  const [wrFormat, setWrFormat] = useState("blended");
  const [wrStrategist, setWrStrategist] = useState("all");
  const [wrThreshold, setWrThreshold] = useState("$1K");

  // Breakdowns state
  const [bdView, setBdView] = useState("Format");
  const [ccSearch, setCcSearch] = useState("");
  const [ccMinSpend, setCcMinSpend] = useState(5000);

  // Analysis state. Each "rule" is {dim, values:Set} — empty set = "all values for this dim".
  const [anRules, setAnRules] = useState([{ dim: "angle", values: new Set() }]);
  const [anMetric, setAnMetric] = useState("spend");
  const [anMinSpend, setAnMinSpend] = useState(0);
  const [anTopN, setAnTopN] = useState(20);
  const [anExclusions, setAnExclusions] = useState({}); // {dim: Set of excluded values} — secondary exclude-list filter
  const [compare, setCompare] = useState("prev");
  // Saved / shareable Analysis views (URL #view=… and per-browser presets).
  const viewOf = () => ({
    r: anRules.filter(r => r.dim).map(r => [r.dim, [...r.values]]), m: anMetric, ms: anMinSpend, t: anTopN,
    x: Object.entries(anExclusions).filter(([, v]) => v.size).map(([d, v]) => [d, [...v]]),
    ds: dateStart, de: dateEnd, dm: dateMode,
  });
  const applyView = (v) => {
    if (!v) return;
    setAnRules((v.r?.length ? v.r : [["angle", []]]).map(([dim, vals]) => ({ dim, values: new Set(vals) })));
    if (v.m) setAnMetric(v.m); if (v.ms != null) setAnMinSpend(v.ms); if (v.t) setAnTopN(v.t);
    setAnExclusions(Object.fromEntries((v.x || []).map(([d, vals]) => [d, new Set(vals)])));
    if (v.dm) setDateMode(v.dm); setDateStart(v.ds ?? null); setDateEnd(v.de ?? null);
    setTab("Analysis");
  };
  const encodeView = (v) => btoa(unescape(encodeURIComponent(JSON.stringify(v))));
  const decodeView = (h) => { try { return JSON.parse(decodeURIComponent(escape(atob(h)))); } catch { return null; } };
  useEffect(() => {
    const m = (window.location.hash || "").match(/#view=([^&]+)/);
    if (m) { const v = decodeView(m[1]); if (v) setTimeout(() => applyView(v), 0); }
  }, []);

  // Data Clean Up state
  const [cleanDim, setCleanDim] = useState("angle");
  const [mappings, setMappings] = useState({}); // {dim: {oldVal: newVal}}
  const [cleanSelectedValue, setCleanSelectedValue] = useState(null);
  const [savedAt, setSavedAt] = useState(null);

  // Creation-date filter. Null = "full range"; otherwise YYMMDD strings.
  const [dateStart, setDateStart] = useState(null);
  const [dateMode, setDateMode] = useState("activity");
  const [dateEnd, setDateEnd] = useState(null);
  // Product filter (applies to every tab). Remembered per browser.
  // A list of products; empty = all products. Any number can be on at once.
  const [productSel, setProductSel] = useState(() => {
    try {
      const v = JSON.parse(localStorage.getItem(bk("cb_products")) || "null");
      if (Array.isArray(v)) return v;
      const old = (BRAND === "1" ? localStorage.getItem("cb_product") : null); // the single-product setting from before
      return old && old !== "All" ? [old] : [];
    } catch { return []; }
  });
  useEffect(() => { try { localStorage.setItem(bk("cb_products"), JSON.stringify(productSel)); } catch {} }, [productSel]);
  // "Ads by" filter: whose ads to show (the strategist tag). "" stands for ads with nobody's name on them.
  const [whoSel, setWhoSel] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem(bk("cb_strategists")) || "null"); return Array.isArray(v) ? v : []; } catch { return []; }
  });
  useEffect(() => { try { localStorage.setItem(bk("cb_strategists"), JSON.stringify(whoSel)); } catch {} }, [whoSel]);
  const toggleWho = (p) => setWhoSel(sel => (sel.includes(p) ? sel.filter(x => x !== p) : [...sel, p]));
  // Both top filters at once: the chosen products AND the chosen people.
  const inTopFilters = (a) => (!productSel.length || productSel.includes(a?.product)) && (!whoSel.length || whoSel.includes(a?.strategist || ""));
  const byProduct = (list) => (!productSel.length && !whoSel.length ? list : list.filter(inTopFilters));
  const toggleProduct = (p) => setProductSel(sel => (sel.includes(p) ? sel.filter(x => x !== p) : [...sel, p]));

  // Global modal state (shared across tabs)
  const [modalState, setModalState] = useState({ open: false, title: "", subtitle: "", ads: [] });
  const openModal = (title, subtitle, ads, mode) => setModalState({ open: true, title, subtitle, ads, mode });
  const closeModal = () => setModalState(s => ({ ...s, open: false }));

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}data/${brandFile(BRAND)}?t=${Date.now()}`, { cache: "no-store" })
      .then(r => {
        if (!r.ok) throw new Error(`${r.status}: ${r.statusText}`);
        return r.json();
      })
      .then(async m => {
        if (!m.encrypted) return setManifest(m);
        setLocked(m);
        const saved = loadSavedKey();
        if (saved) { try { const d = await decryptManifest(m, null, saved); delete d._key; setManifest(d); setLocked(null); } catch { forgetKey(); } }
      })
      .catch(e => setError(String(e)));
    // Mappings are owned by GitHub (data/mappings.json) — fetch fresh every
    // load. The cache-buster prevents raw.githubusercontent.com's ~5 min CDN
    // cache from serving stale data right after a Save.
    (REPO ? fetch(`https://raw.githubusercontent.com/${REPO}/main/${MAPPINGS_PATH}?t=${Date.now()}`) : Promise.resolve({ ok: false }))
      .then(r => r.ok ? r.json() : {})
      .then(m => setMappings(m || {}))
      .catch(() => setMappings({}));
  }, []);

  // Brand name in the tab title; start Analysis on a dimension this brand actually has.
  useEffect(() => {
    if (!manifest) return;
    document.title = `${manifest.brand?.name || "Brand"} · Creative Performance`;
    const has = (d) => (manifest.ads || []).some(a => a[d]);
    if (!has("angle")) { const d = ["concept", "strategist", "format"].find(has); if (d) { setAnRules([{ dim: d, values: new Set() }]); setWkDim(d); setCleanDim(d); } }
  }, [manifest]);

  // Bounds of ad creation dates in the raw data (YYMMDD strings).
  const canActivity = !!(manifest?.days?.length);
  const dateBounds = useMemo(() => {
    if (canActivity && dateMode === "activity") {
      const toYy = (d) => d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10);
      return { min: toYy(manifest.days[0]), max: toYy(manifest.days[manifest.days.length - 1]) };
    }
    const dates = (manifest?.ads ?? []).map(a => a.date).filter(d => d && /^\d{6}$/.test(d));
    if (!dates.length) return null;
    return { min: dates.reduce((a, b) => a < b ? a : b), max: dates.reduce((a, b) => a > b ? a : b) };
  }, [manifest, dateMode, canActivity]);

  // Apply mappings + creation-date filter to ads.
  const ads = useMemo(() => {
    // Baseline must be in place before any memo below derives badges / efficient wins.
    setBaseline(manifest?.baseline);
    initVisitors(manifest);
    let raw = byProduct(manifest?.ads ?? []);
    if ((dateStart || dateEnd) && canActivity && dateMode === "activity") {
      raw = periodAds(raw, manifest.days, dateStart, dateEnd);
    } else if (dateStart || dateEnd) {
      raw = raw.filter(a => {
        if (!a.date || !/^\d{6}$/.test(a.date)) return false;
        if (dateStart && a.date < dateStart) return false;
        if (dateEnd && a.date > dateEnd) return false;
        return true;
      });
    }
    if (!Object.keys(mappings).length) return raw;
    return raw.map(a => {
      const copy = { ...a };
      for (const [dim, map] of Object.entries(mappings)) {
        if (copy[dim] != null && map[copy[dim]]) copy[dim] = map[copy[dim]];
      }
      return copy;
    });
  }, [manifest, mappings, dateStart, dateEnd, dateMode, canActivity, productSel, whoSel]);

  const totals = useMemo(() => aggregate(ads), [ads]);
  // The Daily panel and the NVP ledger pick their own windows, so in activity mode they get every
  // creative (product-filtered, not date-filtered) and cut the days themselves. In launch mode they
  // keep the launch cohort.
  const panelAds = useMemo(() => {
    initVisitors(manifest);
    if (!(canActivity && dateMode === "activity")) return ads;
    const raw = byProduct(manifest?.ads ?? []);
    return !Object.keys(mappings).length ? raw : raw.map(a => { const c = { ...a }; for (const [dim, map] of Object.entries(mappings)) if (c[dim] != null && map[c[dim]]) c[dim] = map[c[dim]]; return c; });
  }, [ads, manifest, mappings, dateMode, canActivity, productSel, whoSel]);
  const mapAds = (raw) => (!Object.keys(mappings).length ? raw : raw.map(a => { const c = { ...a }; for (const [dim, map] of Object.entries(mappings)) if (c[dim] != null && map[c[dim]]) c[dim] = map[c[dim]]; return c; }));
  // Every creative with its tags (Data Clean Up merges applied), for the tag strip in the Attribution by-day popup.
  const tagAds = useMemo(() => mapAds(manifest?.ads ?? []), [manifest, mappings]);
  const prevRange = () => {
    const s0 = toD(dateStart), e0 = toD(dateEnd); const len = Math.round((e0 - s0) / 864e5) + 1;
    const pe = addDays(s0, -1), ps = addDays(pe, -(len - 1));
    // A previous period that starts before the data does would be shorter than this one: no comparison then.
    const first = (manifest?.days || [])[0];
    const full = !first || ps.toISOString().slice(0, 10) >= first;
    return { ps, pe, full, label: `${ps.toISOString().slice(0, 10)} → ${pe.toISOString().slice(0, 10)}` };
  };
  const cmp = useMemo(() => {
    if (!(compare === "prev" && canActivity && dateMode === "activity" && dateStart && dateEnd)) return null;
    const { ps, pe, label, full } = prevRange();
    if (!full) return null;
    const raw = mapAds(periodAds(byProduct(manifest.ads), manifest.days, toYy(ps), toYy(pe)));
    return { ads: raw, totals: aggregate(raw), label };
  }, [compare, canActivity, dateMode, dateStart, dateEnd, manifest, mappings, productSel, whoSel]);
  const monthlyData = useMemo(() => monthly(ads), [ads]);
  const [wkDim, setWkDim] = useState("angle");
  const isoOf = (yy) => (yy ? `20${yy.slice(0, 2)}-${yy.slice(2, 4)}-${yy.slice(4, 6)}` : null);
  const wkRange = canActivity && dateMode === "activity" ? [isoOf(dateStart), isoOf(dateEnd)] : [null, null];
  const weeklyTotals = useMemo(() => (canActivity
    ? weeklyFromDaily(ads, manifest.days, wkRange[0], wkRange[1])
    : weekly(ads, manifest?.weeks)), [ads, manifest, canActivity, wkRange[0], wkRange[1]]);
  const weeklyMix = useMemo(() => (canActivity
    ? weeklyFromDaily(ads, manifest.days, wkRange[0], wkRange[1], wkDim, 6)
    : weekly(ads, manifest?.weeks, wkDim, 6)), [ads, manifest, canActivity, wkDim, wkRange[0], wkRange[1]]);
  // Win rates are launch-cohort metrics, so the activity-date filter doesn't apply.
  const wrAds = useMemo(() => (dateMode === "activity" && canActivity ? byProduct(manifest?.ads ?? []) : ads), [ads, manifest, dateMode, canActivity, productSel, whoSel]);
  const wrData = useMemo(() => winRate(wrAds, wrFormat, wrStrategist), [wrAds, wrFormat, wrStrategist]);
  const strategistList = useMemo(
    () => Array.from(new Set(ads.map(a => a.strategist).filter(Boolean))).sort(),
    [ads]
  );
  // Strategist × win-rate matrix: one row per strategist, columns = thresholds.
  const wrByStrategist = useMemo(
    () => ["(untagged)", ...strategistList].map(s => ({ name: s, rows: winRate(wrAds, wrFormat, s) }))
      .map(x => ({ name: x.name, total: x.rows.find(r => r.month === "TOTAL") }))
      .filter(x => x.total && x.total.total > 0),
    [wrAds, wrFormat, strategistList]
  );
  const funnels = useMemo(() => toBreakdownRows(groupBy(ads, "funnel")), [ads]);
  const concepts = useMemo(() => toBreakdownRows(groupBy(ads, "concept")), [ads]);
  const angles = useMemo(() => toBreakdownRows(groupBy(ads, "angle")), [ads]);
  const icps = useMemo(() => toBreakdownRows(groupBy(ads, "icp")), [ads]);
  const subAngles = useMemo(() => toBreakdownRows(groupBy(ads, "sub_angle")), [ads]);
  const awareness = useMemo(() => toBreakdownRows(groupBy(ads, "awareness_stage")), [ads]);
  const scripts = useMemo(() => toBreakdownRows(groupBy(ads, "script")), [ads]);
  const formatList = useMemo(
    () => Array.from(new Set(ads.map(a => a.format).filter(Boolean))).sort(),
    [ads]
  );
  const formats = useMemo(() => toBreakdownRows(groupBy(ads, "format")), [ads]);
  const mechanisms = useMemo(() => toBreakdownRows(groupBy(ads, "mechanism")), [ads]);
  const strategists = useMemo(() => toBreakdownRows(groupBy(ads, "strategist")), [ads]);
  const launchStatuses = useMemo(() => toBreakdownRows(groupBy(ads, "launch_status")), [ads]);

  // Creator × Concept with filter
  const creatorConceptGroups = useMemo(() => {
    const filtered = ads.filter(a =>
      (a.metrics.spend || 0) >= ccMinSpend &&
      (!ccSearch || [a.angle, a.concept].some(v => (v || "").toLowerCase().includes(ccSearch.toLowerCase())))
    );
    return multiGroupBy(filtered, ["angle", "concept"])
      .map(g => ({ ...g, name: g.values.join(" × ") }))
      .sort((a, b) => b.spend - a.spend);
  }, [ads, ccMinSpend, ccSearch]);

  // ---- Analysis: apply inclusion rules, exclusions, then build tree ----
  const analysisAds = useMemo(() => {
    return ads.filter(a => {
      // Inclusion: for each rule with selected values, ad must match
      for (const rule of anRules) {
        if (!rule.dim || rule.values.size === 0) continue;
        const v = a[rule.dim] ?? "(untagged)";
        if (!rule.values.has(v)) return false;
      }
      // Exclusions
      for (const [dim, excluded] of Object.entries(anExclusions)) {
        if (excluded.size === 0) continue;
        const v = a[dim] ?? "(untagged)";
        if (excluded.has(v)) return false;
      }
      return true;
    });
  }, [ads, anRules, anExclusions]);

  // Previous period grouped along the Analysis dimensions (Tendency toggle).
  const prevInfo = useMemo(() => {
    if (!(canActivity && dateMode === "activity" && dateStart && dateEnd)) return null;
    const { ps, pe, label, full } = prevRange();
    if (!full) return null;
    let raw = mapAds(periodAds(byProduct(manifest.ads), manifest.days, toYy(ps), toYy(pe)));
    raw = raw.filter(a => {
      for (const rule of anRules) { if (!rule.dim || rule.values.size === 0) continue; if (!rule.values.has(a[rule.dim] ?? "(untagged)")) return false; }
      for (const [dim, ex] of Object.entries(anExclusions)) { if (ex.size && ex.has(a[dim] ?? "(untagged)")) return false; }
      return true;
    });
    const dims = anRules.map(r => r.dim).filter(Boolean); const map = new Map();
    const walk = (rows, i, path) => {
      if (i >= dims.length) return;
      const g = new Map(); for (const a of rows) { const v = a[dims[i]] ?? "(untagged)"; if (!g.has(v)) g.set(v, []); g.get(v).push(a); }
      for (const [v, rs] of g) { const p = path ? `${path}\u241F${v}` : String(v); map.set(p, aggregate(rs)); walk(rs, i + 1, p); }
    };
    walk(raw, 0, "");
    return { map, label, empty: raw.length === 0 };
  }, [manifest, mappings, dateStart, dateEnd, dateMode, canActivity, anRules, anExclusions, productSel, whoSel]);

  // Build tree: dims = anRules ordered
  const analysisTree = useMemo(() => {
    const dims = anRules.map(r => r.dim).filter(Boolean);
    if (dims.length === 0) return [];
    const build = (ads, dimsLeft) => {
      const [d, ...rest] = dimsLeft;
      const groups = new Map();
      for (const ad of ads) {
        const v = ad[d] ?? "(untagged)";
        if (!groups.has(v)) groups.set(v, []);
        groups.get(v).push(ad);
      }
      return Array.from(groups.entries())
        .map(([v, rows]) => ({
          value: v,
          dim: d,
          ads: rows,
          agg: aggregate(rows),
          children: rest.length ? build(rows, rest) : null,
        }))
        .filter(n => n.agg.spend >= anMinSpend || dimsLeft.length < dims.length)
        .sort((a, b) => (b.agg[anMetric] ?? 0) - (a.agg[anMetric] ?? 0));
    };
    const root = build(analysisAds, dims);
    // Top-level: respect topN + min spend
    return root.filter(n => n.agg.spend >= anMinSpend).slice(0, anTopN);
  }, [analysisAds, anRules, anMetric, anMinSpend, anTopN]);

  // Flat list for the chart (top-level nodes only)
  const analysisChartData = useMemo(() =>
    analysisTree.map(n => ({ name: n.value, ...n.agg })),
    [analysisTree]
  );

  // Dimension values per dim (for exclude filter + Data Clean Up).
  const cleanValuesForDim = useMemo(() => dimensionValues(ads, cleanDim), [ads, cleanDim]);

  // Data Clean Up: sample ads for the selected value
  const cleanSampleAds = useMemo(() => {
    if (!cleanSelectedValue) return [];
    const target = cleanSelectedValue === "(untagged)" ? null : cleanSelectedValue;
    return ads.filter(a => a[cleanDim] === target || (a[cleanDim] == null && cleanSelectedValue === "(untagged)"));
  }, [ads, cleanDim, cleanSelectedValue]);

  // Mapping editor helpers
  const setMapping = (dim, oldVal, newVal) => {
    setMappings(m => {
      const nextDim = { ...(m[dim] || {}) };
      if (!newVal || newVal === oldVal) delete nextDim[oldVal];
      else nextDim[oldVal] = newVal;
      const next = { ...m, [dim]: nextDim };
      if (!Object.keys(nextDim).length) delete next[dim];
      return next;
    });
  };

  const [saveState, setSaveState] = useState({ status: "idle", msg: "" }); // idle | saving | ok | err
  const [patModalOpen, setPatModalOpen] = useState(false);
  const [categoryInspector, setCategoryInspector] = useState(null); // {dim, target} | null

  const pushToGithub = async (pat) => {
    setSaveState({ status: "saving", msg: "Pushing to GitHub…" });
    const repo = REPO;
    const path = MAPPINGS_PATH;
    const api = `https://api.github.com/repos/${repo}/contents/${path}`;
    const headers = { Authorization: `token ${pat.trim()}`, Accept: "application/vnd.github+json" };
    // Every fetch gets a 30s AbortController so nothing hangs silently.
    const withTimeout = (ms) => { const c = new AbortController(); const t = setTimeout(() => c.abort(), ms); return { signal: c.signal, done: () => clearTimeout(t) }; };
    try {
      let sha;
      const t1 = withTimeout(30000);
      const head = await fetch(api, { headers, signal: t1.signal }); t1.done();
      if (head.ok) sha = (await head.json()).sha;
      else if (head.status !== 404) throw new Error(`GET ${path}: ${head.status}`);
      const content = btoa(unescape(encodeURIComponent(JSON.stringify(mappings, null, 2))));
      const t2 = withTimeout(30000);
      const put = await fetch(api, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/json" },
        signal: t2.signal,
        body: JSON.stringify({
          message: `chore(mappings): update via dashboard @ ${new Date().toISOString()}`,
          content,
          ...(sha ? { sha } : {}),
        }),
      }); t2.done();
      if (!put.ok) {
        const body = await put.text();
        if (put.status === 401 || put.status === 403) {
          try { localStorage.removeItem("cb_dashboard_gh_pat"); } catch {}
          setSaveState({ status: "err", msg: "Saved token rejected. Re-enter PAT." });
          setPatModalOpen(true);
          return;
        }
        throw new Error(`${put.status}: ${body.slice(0, 200)}`);
      }
      const res = await put.json();
      const sha7 = res.commit?.sha?.slice(0, 7) || "ok";
      setSaveState({ status: "ok", msg: `Committed — ${sha7}` });
      window.alert(`✓ Mappings pushed to GitHub (commit ${sha7}). Next data refresh will re-apply them to latest.json.`);
    } catch (err) {
      console.error("[saveMappings]", err);
      const msg = err.name === "AbortError" ? "Timed out after 30s — check network / PAT and retry." : String(err).slice(0, 300);
      setSaveState({ status: "err", msg });
      window.alert(`Save failed: ${msg}`);
    }
  };

  // Safe localStorage helpers — the github.io origin is shared across every
  // Pages site on this account, so the quota can be exhausted by a sibling.
  const safeLocalSet = (key, value) => {
    try { localStorage.setItem(key, value); return true; }
    catch (err) { console.warn(`[localStorage full] failed to set ${key}:`, err.message); return false; }
  };
  const safeLocalGet = (key) => {
    try { return localStorage.getItem(key); } catch { return null; }
  };

  const saveMappings = () => {
    // Immediate visible state so the user always sees the click register, even
    // if the button handler hands off to a modal or a slow API call.
    setSaveState({ status: "saving", msg: "Saving…" });
    setSavedAt(new Date());
    const pat = safeLocalGet("cb_dashboard_gh_pat");
    if (pat) pushToGithub(pat);
    else { setPatModalOpen(true); setSaveState({ status: "idle", msg: "" }); }
  };

  const handlePatSaved = (pat) => {
    safeLocalSet("cb_dashboard_gh_pat", pat.trim());
    setPatModalOpen(false);
    pushToGithub(pat);
  };

  const handlePatSkipped = () => {
    setPatModalOpen(false);
    const blob = new Blob([JSON.stringify(mappings, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "mappings.json"; a.click();
    URL.revokeObjectURL(url);
    setSaveState({ status: "ok", msg: "Downloaded mappings.json (skipped GitHub sync)" });
  };

  const clearGithubPat = () => {
    try { localStorage.removeItem("cb_dashboard_gh_pat"); } catch {}
    setSaveState({ status: "ok", msg: "GitHub token cleared — you'll be prompted on next save." });
  };

  if (error) return <div style={{ padding: 24, fontFamily: "sans-serif", color: "#991b1b" }}>Error loading data: {error}</div>;
  if (locked && !manifest) return <PasswordGate payload={locked} onOpen={m => { setManifest(m); setLocked(null); }} />;
  if (!manifest) return <div style={{ padding: 24, fontFamily: "sans-serif", color: "#6B7280" }}>Loading data…</div>;

  HAS_NC = manifest.has_nc !== false;
  setBrand(manifest.brand, manifest.ad_accounts);
  setBaseline(manifest.baseline);
  CMP.on = !!cmp && cmp.ads.length > 0; CMP.ads = cmp?.ads || []; CMP.label = cmp?.label || ""; CMP.cache = {};
  HAS_NV = (manifest.ads || []).some(a => a.metrics && a.metrics.visitors);
  const fromMaster = (manifest.source || "").startsWith("master-workbook");

  const ALL_DIMS_LABELS = {
    // Field names as on the ClickUp cards (Trigger was "Sub-Angle", Structure was "Script / Hook").
    angle: "Angle", sub_angle: "Trigger", concept: "Concept", icp: "ICP",
    script: "Structure", format: "Format", mechanism: "Mechanism", awareness_stage: "Awareness",
    adset_label: "Ad Set Name", task_id: "Task ID",
    product: "Product", creative_no: "Ad Number", buying_type: "Buying Type",
    batch: "Batch", attribution_window: "Attribution Window", geo: "Geo",
    strategist: "Strategist", editor: "Editor", hook: "Hook", funnel: "Funnel Stage",
    launch_status: "Launch Status",
    naming_status: "Naming Status", convention: "Review Status",
  };
  Object.assign(ALL_DIMS_LABELS, { landing_page: "Landing Page" }, WATCHED_LABELS, manifest.brand?.labels || {});
  // A brand can rename a column (config "labels"); the tab, the breakdown button and the tag strip follow it.
  setTagLabels(manifest.brand?.labels || {});
  const FORMAT_WORD = manifest.brand?.labels?.format || "Format";
  const seenLabel = (k) => ALL_DIMS_LABELS[k] || WATCHED_LABELS[k];
  for (const k of Object.keys(ALL_DIMS_LABELS)) if (!(manifest.ads || []).some(a => a[k])) delete ALL_DIMS_LABELS[k];
  const TAB_DIM = { Angles: "angle", Triggers: "sub_angle", Concepts: "concept", ICP: "icp", Formats: "format", Mechanisms: "mechanism" };
  const visibleTabs = TABS.filter(t => !TAB_DIM[t] || ALL_DIMS_LABELS[TAB_DIM[t]]);
  const tabLabel = (t) => (t === "ICP" ? ALL_DIMS_LABELS.icp || t : t === "Formats" ? manifest.brand?.labels?.format || t : t);

  const METRIC_MAP = {
    spend: { label: "Spend", fmt },
    rev: { label: "Revenue", fmt },
    roas: { label: "ROAS", fmt: v => v == null ? "—" : `${v.toFixed(2)}x` },
    meta_roas: { label: "Meta ROAS", fmt: v => v == null ? "—" : `${v.toFixed(2)}x` },
    ...(HAS_NC ? {
      ncroas: { label: "NCROAS", fmt: v => v == null ? "—" : `${v.toFixed(2)}x` },
      nc_rev: { label: "NC Revenue", fmt },
      pct_new: { label: "% New Cust.", fmt: fmtPct },
    } : {}),
    ...(HAS_NV ? { pct_new_visitors: { label: "% New Visitors", fmt: fmtPct } } : {}),
    count: { label: "# Creatives", fmt: fmtNum },
    txns: { label: "Purchases", fmt: fmtNum },
    cpm: { label: "CPM", fmt: v => v == null ? "—" : `$${v.toFixed(2)}` },
    aov: { label: "AOV", fmt: v => v == null ? "—" : `$${v.toFixed(0)}` },
    ...(HAS_NC ? { nccpa: { label: "NC CPA", fmt: v => v == null ? "—" : `$${v.toFixed(0)}` } } : {}),
    cvr: { label: "CVR", fmt: pct2 },
    ctr: { label: "CTR", fmt: pct2 },
  };

  return (
    <div style={{ fontFamily: "var(--font-body)", background: "var(--d-bg)", minHeight: "100vh" }}>
      <header style={{ background: "var(--d-green)", color: "var(--d-cream)", padding: "18px 24px", marginBottom: 24 }}>
        <div style={{ maxWidth: 1280, margin: "0 auto", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 20, flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
            <BrandSwitch info={brandInfo} name={manifest.brand?.name} />
            <span style={{ width: 1, height: 36, background: "rgba(246,244,240,0.22)" }} />
            <div>
              <div style={{ fontFamily: "var(--font-heading)", fontSize: 22, fontWeight: 600, letterSpacing: -0.2, lineHeight: 1.1 }}>Creative Performance</div>
              <div style={{ fontSize: 11, color: "rgba(246,244,240,0.65)", marginTop: 3, letterSpacing: 0.3 }}>Meta only · updated about every 4 hours</div>
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {[
              ["Data", `${manifest.period.start.slice(0, 10)} → ${manifest.period.end.slice(0, 10)}`],
              ["Creatives", ads.length.toLocaleString()],
              ["Revenue", "Triple Whale"],
              ["Refreshed", new Date(manifest.generated_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })],
            ].map(([k, v]) => (
              <div key={k} style={{ background: "rgba(246,244,240,0.10)", border: "1px solid rgba(246,244,240,0.22)", borderRadius: 999, padding: "6px 12px", fontSize: 11 }}>
                <span style={{ color: "rgba(246,244,240,0.6)", marginRight: 6 }}>{k}</span><span style={{ fontWeight: 600 }}>{v}</span>
              </div>
            ))}
            <RefreshButton />
          </div>
        </div>
      </header>
      <div style={{ maxWidth: 1280, margin: "0 auto", padding: "0 24px 40px" }}>

        <StaleBanner info={brandInfo} manifest={manifest} />
        {manifest.visitors?.exact_to && !manifest.visitors.rebuilt_to && (
          <div style={{ background: "#FFFBEB", border: "1px solid #FCD34D", borderRadius: 10, padding: "10px 16px", marginBottom: 16, fontSize: 13, color: "#92400E" }}>
            <strong>New visitor % reads a little low after {manifest.visitors.exact_to}.</strong> Triple Whale is only giving daily visitor counts, so repeat visitors are counted again. Spend, revenue and NCROAS are not affected.
          </div>
        )}
        {manifest.scope_note && (
          <details style={{ marginBottom: 16, padding: "10px 14px", background: "#fff", border: "1px solid var(--d-line)", borderRadius: 10 }}>
            <summary style={{ fontSize: 12, fontWeight: 600, color: "var(--d-green)", cursor: "pointer" }}>
              About this data <span style={{ fontWeight: 400, color: "var(--d-muted)" }}>· {manifest.attribution?.primary ?? "—"} · {(manifest.ad_accounts || []).length || 1} ad account{(manifest.ad_accounts || []).length === 1 ? "" : "s"}{manifest.account_spend ? ": " + Object.entries(manifest.account_spend).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${fmt(v)}`).join(" · ") : ""}</span>
            </summary>
            <div style={{ fontSize: 11, color: "var(--d-muted)", lineHeight: 1.6, marginTop: 8 }}>{manifest.scope_note}</div>
          </details>
        )}

        {(() => {
          // Products come from the (encrypted) data, biggest spend first; no product names live in the code.
          const sp = new Map();
          for (const a of manifest.ads || []) if (a.product && a.product !== "Statics") sp.set(a.product, (sp.get(a.product) || 0) + (a.metrics?.spend || 0));
          const opts = [...sp.entries()].sort((x, y) => y[1] - x[1]).map(([p]) => p);
          if (!opts.length) return null;
          const btn = (on) => ({ padding: "4px 10px", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 11, fontWeight: 600, background: on ? "#171512" : "transparent", color: on ? "#fff" : "#6B7280" });
          return (
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: "#6B7280", textTransform: "uppercase", letterSpacing: 0.3 }}>Product</span>
              <div style={{ display: "flex", gap: 3, background: "#F3F4F6", borderRadius: 7, padding: 2, flexWrap: "wrap" }}>
                <button onClick={() => setProductSel([])} style={btn(!productSel.length)}>All products</button>
                {opts.map(p => <button key={p} onClick={() => toggleProduct(p)} style={btn(productSel.includes(p))}>{p}</button>)}
              </div>
              <span style={{ fontSize: 10, color: "#9CA3AF" }}>Click more than one to see them together. Every tab follows this. The product is the one the ad's landing page sells (the video's label where the page doesn't say).</span>
            </div>
          );
        })()}
        {(() => {
          // People come from the (encrypted) data, most ads first; no names live in the code.
          const cnt = new Map();
          for (const a of manifest.ads || []) cnt.set(a.strategist || "", (cnt.get(a.strategist || "") || 0) + 1);
          const opts = [...cnt.entries()].filter(([p]) => p).sort((x, y) => y[1] - x[1]).map(([p]) => p);
          if (!opts.length) return null;
          if (cnt.has("")) opts.push("");
          const btn = (on) => ({ padding: "4px 10px", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 11, fontWeight: 600, background: on ? "#171512" : "transparent", color: on ? "#fff" : "#6B7280" });
          return (
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: "#6B7280", textTransform: "uppercase", letterSpacing: 0.3 }}>Ads by</span>
              <div style={{ display: "flex", gap: 3, background: "#F3F4F6", borderRadius: 7, padding: 2, flexWrap: "wrap" }}>
                <button onClick={() => setWhoSel([])} style={btn(!whoSel.length)}>Everyone</button>
                {opts.map(p => <button key={p} onClick={() => toggleWho(p)} style={btn(whoSel.includes(p))}>{p || "No name"}</button>)}
              </div>
              <span style={{ fontSize: 10, color: "#9CA3AF" }}>Works together with the product filter, on every tab.</span>
            </div>
          );
        })()}
        <DateRangePicker
          mode={dateMode}
          setMode={setDateMode}
          canActivity={canActivity}
          compare={compare} setCompare={setCompare}
          bounds={dateBounds}
          start={dateStart}
          end={dateEnd}
          setStart={setDateStart}
          setEnd={setDateEnd}
        />

        <div style={{ display: "flex", gap: 4, marginBottom: 22, padding: 5, background: "#fff", border: "1px solid var(--d-line)", borderRadius: 12, overflowX: "auto" }}>
          {visibleTabs.map(t => (
            <button key={t} onClick={() => setTab(t)} style={{
              padding: "9px 16px", border: "none", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap",
              letterSpacing: 0.2,
              background: tab === t ? "var(--d-green)" : "transparent",
              color: tab === t ? "var(--d-cream)" : "var(--d-muted)",
              transition: "background 0.15s, color 0.15s",
            }}>{tabLabel(t)}</button>
          ))}
        </div>

        {tab === "Overview" && (
          <div>
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${HAS_NC && HAS_NV ? 6 : 5}, 1fr)`, gap: 12, marginBottom: 20 }}>
              {[
                { label: "Total Spend", value: fmt(totals.spend), sub: "channel-reported", k: "spend" },
                { label: "Revenue", value: fmt(totals.rev), sub: `${fmtNum(totals.txns)} orders`, k: "rev" },
                { label: "ROAS", value: `${totals.roas.toFixed(2)}x`, sub: `Triple Whale revenue / spend (Triple Attribution, ${(manifest.window || "1_day").replace("_", " ")})`, k: "roas" },
                { label: "Meta ROAS", value: `${(totals.meta_roas ?? 0).toFixed(2)}x`, sub: "What Meta reports / spend", k: "meta_roas" },
                ...(HAS_NC ? [
                  { label: "NCROAS", value: `${(totals.ncroas ?? 0).toFixed(2)}x`, sub: `NC rev ${fmt(totals.nc_rev)}`, k: "ncroas" },
                  { label: "% New Cust.", value: fmtPct(totals.pct_new), sub: `${fmtNum(totals.nc_txns)} NC orders`, k: "pct_new" },
                  ...(HAS_NV ? [{ label: "% New Visitors", value: fmtPct(totals.pct_new_visitors), sub: `${fmtNum(totals.new_visitors)} of ${fmtNum(totals.visitors)}`, k: "pct_new_visitors" }] : []),
                ] : [
                  { label: "CPA", value: totals.txns ? `$${(totals.spend / totals.txns).toFixed(0)}` : "—", sub: "spend / purchases" },
                  { label: "AOV", value: totals.txns ? `$${(totals.rev / totals.txns).toFixed(0)}` : "—", sub: "rev / purchases" },
                ]),
              ].map((kpi, i) => (
                <div key={i} style={{ background: "#fff", borderRadius: 10, padding: "16px 14px", border: "1px solid #E5E7EB" }}>
                  <div style={{ fontSize: 10, color: "#9CA3AF", fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>{kpi.label}</div>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 4 }}>
                    <div style={{ fontSize: 20, fontWeight: 700, color: "#171512" }}>{kpi.value}</div>
                    {cmp && kpi.k && <Delta cur={totals[kpi.k]} prev={cmp.totals[kpi.k]} />}
                  </div>
                  {cmp && kpi.k && <div style={{ fontSize: 10, color: "#9CA3AF" }}>vs {kpi.k === "spend" || kpi.k === "rev" ? fmt(cmp.totals[kpi.k]) : kpi.k.includes("roas") ? `${(cmp.totals[kpi.k] ?? 0).toFixed(2)}x` : fmtPct(cmp.totals[kpi.k])} prev. period</div>}
                  <div style={{ fontSize: 11, color: "#9CA3AF", marginTop: 2 }}>{kpi.sub}</div>
                </div>
              ))}
            </div>

            {canActivity && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 20, border: "1px solid #E5E7EB", marginBottom: 20 }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 10px", color: "#1F2937" }}>Daily metrics <span style={{ fontWeight: 400, fontSize: 11, color: "#9CA3AF" }}>· every creative in view, day by day for the calendar range · tick metrics to plot them</span></h3>
                <DailyView ads={panelAds} days={manifest.days} start={isoOf(dateStart)} end={isoOf(dateEnd)} roasLabel="ROAS" hasNc={HAS_NC} />
              </div>
            )}

            {weeklyTotals.rows.length > 0 && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 20, border: "1px solid #E5E7EB", marginBottom: 20 }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 16px", color: "#1F2937" }}>Weekly spend, revenue & ROAS <span style={{ fontWeight: 400, fontSize: 11, color: "#9CA3AF" }}>· calendar weeks (Mon start); first and last weeks are partial</span></h3>
                <ResponsiveContainer width="100%" height={280}>
                  <ComposedChart data={weeklyTotals.rows}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                    <XAxis dataKey="week" tick={{ fontSize: 11, fill: "#9CA3AF" }} />
                    <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "#9CA3AF" }} tickFormatter={v => fmt(v)} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "#9CA3AF" }} tickFormatter={v => `${v.toFixed(1)}x`} />
                    <Tooltip formatter={(v, n) => (n.includes("ROAS")) ? `${(v ?? 0).toFixed(2)}x` : fmtFull(v)} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar yAxisId="left" dataKey="spend" fill="#93c5fd" name="Spend" radius={[3, 3, 0, 0]} />
                    <Bar yAxisId="left" dataKey="rev" fill="#86efac" name="Revenue" radius={[3, 3, 0, 0]} />
                    <Line yAxisId="right" dataKey="roas" stroke="#f97316" strokeWidth={2.5} dot={{ r: 3 }} name="ROAS" />
                    {HAS_NC && <Line yAxisId="right" dataKey="ncroas" stroke="#0ea5e9" strokeWidth={2} dot={{ r: 3 }} name="NCROAS" />}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}

            {weeklyMix.rows.length > 0 && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 20, border: "1px solid #E5E7EB", marginBottom: 20 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                  <h3 style={{ fontSize: 14, fontWeight: 600, margin: 0, color: "#1F2937" }}>Weekly spend mix <span style={{ fontWeight: 400, fontSize: 11, color: "#9CA3AF" }}>· share of each week's spend, top 6 + other</span></h3>
                  <select value={wkDim} onChange={e => setWkDim(e.target.value)}
                    style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, fontWeight: 600, color: "#1F2937" }}>
                    {["angle", "format", "mechanism", "sub_angle", "awareness_stage", "strategist", "icp", "look", "hook_type", "emotion"].filter(d => ALL_DIMS_LABELS[d]).map(d => <option key={d} value={d}>{ALL_DIMS_LABELS[d] || d}</option>)}
                  </select>
                </div>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={weeklyMix.rows} stackOffset="expand">
                    <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                    <XAxis dataKey="week" tick={{ fontSize: 11, fill: "#9CA3AF" }} />
                    <YAxis tick={{ fontSize: 11, fill: "#9CA3AF" }} tickFormatter={v => `${Math.round(v * 100)}%`} />
                    <Tooltip formatter={(v) => fmtFull(v)} itemSorter={(it) => (it.name === "Other" ? Infinity : -(it.value || 0))} />
                    <Legend wrapperStyle={{ fontSize: 11 }} itemSorter={(it) => weeklyMix.keys.indexOf(it.value)} />
                    {weeklyMix.keys.map((k, i) => (
                      <Bar key={k} dataKey={k} stackId="mix" name={k}
                        fill={["#171512", "#b45309", "#0e7490", "#7c3aed", "#15803d", "#be185d", "#cbb8b0"][i % 7]} />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div style={{ background: "#fff", borderRadius: 10, padding: 20, border: "1px solid #E5E7EB", marginBottom: 20 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 16px", color: "#1F2937" }}>Launch cohorts — spend, revenue & ROAS of creatives launched each month <span style={{ fontWeight: 400, fontSize: 11, color: "#9CA3AF" }}>· in-window spend; carry-over creatives excluded</span></h3>
              <ResponsiveContainer width="100%" height={280}>
                <ComposedChart data={monthlyData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: "#9CA3AF" }} />
                  <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "#9CA3AF" }} tickFormatter={v => fmt(v)} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "#9CA3AF" }} domain={[0, 1.5]} tickFormatter={v => `${v}x`} />
                  <Tooltip formatter={(v, n) => (n === "Meta ROAS" || n === "ROAS" || n === "NCROAS") ? `${v.toFixed(2)}x` : fmtFull(v)} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar yAxisId="left" dataKey="spend" fill="#93c5fd" name="Spend" radius={[3, 3, 0, 0]} />
                  <Bar yAxisId="left" dataKey="revenue" fill="#86efac" name="Revenue" radius={[3, 3, 0, 0]} />
                  <Line yAxisId="right" dataKey="roas" stroke="#f97316" strokeWidth={2.5} dot={{ r: 4 }} name="ROAS" />
                  {HAS_NC && <Line yAxisId="right" dataKey="ncroas" stroke="#0ea5e9" strokeWidth={2} dot={{ r: 3 }} name="NCROAS" />}
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            <div style={{ background: "#fff", borderRadius: 10, padding: 20, border: "1px solid #E5E7EB" }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 16px", color: "#1F2937" }}>Creatives Launched per Month <span style={{ fontWeight: 400, fontSize: 11, color: "#9CA3AF" }}>· by first spend day; versions &amp; copies of one creative counted once; carry-over creatives excluded</span></h3>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={monthlyData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: "#9CA3AF" }} />
                  <YAxis tick={{ fontSize: 11, fill: "#9CA3AF" }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="total" fill="#818cf8" name="Creatives launched" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {tab === "Attribution" && (
          <Attribution attr={manifest.attr} tagAds={tagAds} product={productSel} who={whoSel} days={manifest.days || []} start={isoOf(dateStart)} end={isoOf(dateEnd)} />
        )}

        {tab === "Win Rate" && (
          <div>
            {fromMaster && (
            <div style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 16, padding: "10px 14px", background: "#FEE2E2", border: "1px solid #FCA5A5", borderRadius: 8 }}>
              <span style={{ fontSize: 13, lineHeight: 1.2 }}>⚠</span>
              <div style={{ fontSize: 11, color: "#7f1d1d", lineHeight: 1.5 }}>
                <strong>Read these rates with care.</strong> Win rate asks what share of
                launched creatives reach a spend level — which needs the creatives that
                never got there. Every ad in this dataset already spent over $1,000
                (minimum {fmtFull(Math.min(...ads.map(a => a.metrics.spend || 0)))}), so the non-starters are absent and <strong>WR $1K is
                100% by construction</strong>. The $15K and $50K columns are still
                informative <em>relative to each other</em>, but none of these are
                whole-account launch win rates. A full export including low-spend and
                static creatives would be needed for that.
              </div>
            </div>)}
            {!fromMaster && (
              <div style={{ display: "flex", gap: 10, alignItems: "flex-start", marginBottom: 16, padding: "10px 14px", background: "#EFF6FF", border: "1px solid #BFDBFE", borderRadius: 8 }}>
                <span style={{ fontSize: 13, lineHeight: 1.2 }}>ⓘ</span>
                <div style={{ fontSize: 11, color: "#1e3a5f", lineHeight: 1.5 }}>
                  <strong>How these are counted.</strong> A launch is every unique creative whose first-ever spend day falls in that month (e.g. anything first spending Sep 1–30 is a September launch),
                  including recent launches that are still ramping. Carry-over ads ({fmtNum(ads.filter(a => a.carry_over).length)}), live before the window, are left out.
                  Versions (V1/V2/V3), hook variants and copies of the same creative count as <strong>one launch</strong> with their spend added together.
                  Thresholds are lifetime-in-window spend. <strong>Efficient</strong> = spent $1K+ and beat the account NCROAS ({(BASELINE.ncroas).toFixed(2)}x).
                </div>
              </div>
            )}
            <div style={{ display: "flex", gap: 12, marginBottom: 16 }}>
              <select value={wrFormat} onChange={e => setWrFormat(e.target.value)}
                style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, fontWeight: 600, color: "#1F2937" }}>
                <option value="blended">All formats</option>
                {formatList.map(f => <option key={f} value={f}>{f}</option>)}
              </select>
              <select value={wrStrategist} onChange={e => setWrStrategist(e.target.value)}
                style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, fontWeight: 600, color: "#1F2937" }}>
                <option value="all">All strategists</option>
                {strategistList.map(s => <option key={s} value={s}>{s}</option>)}
                <option value="(untagged)">(no strategist in name)</option>
              </select>
              <select value={wrThreshold} onChange={e => setWrThreshold(e.target.value)}
                style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, fontWeight: 600, color: "#1F2937" }}>
                {wrCols(wrData).map(t => <option key={t} value={t}>{t === "Efficient" ? "Efficient win ($1K + NCROAS ≥ account)" : `Threshold: ${t}`}</option>)}
              </select>
            </div>

            <div style={{ background: "#fff", borderRadius: 10, padding: 20, border: "1px solid #E5E7EB", marginBottom: 16 }}>
              <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>
                Win Rate Trend — {wrThreshold} ({wrFormat === "blended" ? "All formats" : wrFormat})
              </h3>
              <ResponsiveContainer width="100%" height={240}>
                <ComposedChart data={wrData.filter(d => d.month !== "TOTAL")}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: "#9CA3AF" }} />
                  <YAxis yAxisId="left" tick={{ fontSize: 11, fill: "#9CA3AF" }} />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: "#9CA3AF" }} tickFormatter={v => `${v}%`} />
                  <Tooltip formatter={(v, n) => n === "Win Rate" ? `${v.toFixed(1)}%` : v} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar yAxisId="left" dataKey="total" fill="#D1D5DB" name="Total Launched" radius={[3, 3, 0, 0]} />
                  <Line yAxisId="right" type="monotone" stroke="#ef4444" strokeWidth={2.5} dot={{ r: 4 }} name="Win Rate"
                    dataKey={(d) => d.thresholds[wrThreshold]?.rate || 0} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>

            <WinRateTable wrData={wrData} />

            {wrByStrategist.length > 1 && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto", marginTop: 16 }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px", color: "#1F2937" }}>Hit rate by strategist</h3>
                <p style={{ fontSize: 11, color: "#9CA3AF", margin: "0 0 12px" }}>Share of each strategist's eligible launches reaching each spend level. Strategist comes from each brand's ad or ad set names; ads without one sit under "(untagged)". $50K+ lags — recent launches are still climbing.</p>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                  <thead>
                    <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
                      <th style={{ ...th, textAlign: "left" }}>Strategist</th>
                      <th style={{ ...th, textAlign: "right" }}>Launches</th>
                      {wrCols(wrData).map(t => <th key={t} style={{ ...th, textAlign: "center" }}>{t}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {wrByStrategist.map(x => (
                      <tr key={x.name} style={{ borderBottom: "1px solid #F3F4F6" }}>
                        <td style={{ ...td, fontWeight: 600 }}>{x.name}</td>
                        <td style={{ ...td, textAlign: "right" }}>{fmtNum(x.total.total)}</td>
                        {wrCols(wrData).map(t => {
                          const d = x.total.thresholds[t];
                          return (
                            <td key={t} style={{ padding: "6px 6px", textAlign: "center", color: x.total.total < 10 ? "#cbb8b0" : undefined }}>
                              <div style={{ fontSize: 13, fontWeight: 600 }}>{d?.n ?? 0}</div>
                              <div style={{ fontSize: 10 }}>{(d?.rate ?? 0).toFixed(1)}%</div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {tab === "NVP Buckets" && (
          canActivity ? (
            <NvpLedger ads={panelAds} days={manifest.days} start={isoOf(dateStart)} end={isoOf(dateEnd)} baselineNc={BASELINE.ncroas} roasLabel="ROAS" />
          ) : <p style={{ color: "#6B7280" }}>Needs daily data — available after the next refresh.</p>
        )}

        {tab === "Angles" && (
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
            <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Angle Performance ({angles.length} angles) · <span style={{ fontWeight: 400, color: "#9CA3AF" }}>click a row to drill into creatives</span></h3>
            <BreakdownTable rows={angles} nameLabel="Angle" dim="angle" onRowClick={r => openModal(`Angle: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
          </div>
        )}
        {tab === "Triggers" && (
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
            <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Trigger Performance ({subAngles.length} triggers) · <span style={{ fontWeight: 400, color: "#9CA3AF" }}>click a row to drill into creatives</span></h3>
            <BreakdownTable rows={subAngles} nameLabel="Trigger" dim="sub_angle" onRowClick={r => openModal(`Trigger: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
          </div>
        )}
        {tab === "Formats" && (
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
            <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>{FORMAT_WORD} Performance ({formats.length}) · <span style={{ fontWeight: 400, color: "#9CA3AF" }}>click a row to drill into creatives</span></h3>
            <BreakdownTable rows={formats} nameLabel={FORMAT_WORD} dim="format" onRowClick={r => openModal(`${FORMAT_WORD}: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
          </div>
        )}

        {tab === "Mechanisms" && (
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
            <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Mechanism Performance ({mechanisms.length} mechanisms) · <span style={{ fontWeight: 400, color: "#9CA3AF" }}>click a row to drill into creatives</span></h3>
            <BreakdownTable rows={mechanisms} nameLabel="Mechanism" dim="mechanism" onRowClick={r => openModal(`Mechanism: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
          </div>
        )}

        {tab === "Concepts" && (
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
            <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Concept Performance ({concepts.length} concepts) · <span style={{ fontWeight: 400, color: "#9CA3AF" }}>click a row to drill into creatives</span></h3>
            <BreakdownTable rows={concepts} nameLabel="Concept" dim="concept" onRowClick={r => openModal(`Concept: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
          </div>
        )}

        {tab === "ICP" && (
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
            <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>ICP Performance ({icps.length} segments) · <span style={{ fontWeight: 400, color: "#9CA3AF" }}>click a row to drill into creatives</span></h3>
            <BreakdownTable rows={icps} nameLabel="ICP" dim="icp" onRowClick={r => openModal(`ICP: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
          </div>
        )}

        {tab === "Breakdowns" && (
          <div>
            <div style={{ display: "flex", gap: 3, background: "#E5E7EB", borderRadius: 6, padding: 2, marginBottom: 16, flexWrap: "wrap", maxWidth: "100%", width: "fit-content" }}>
              {["Funnel (TOF/MOF/BOF)", "Format", "Awareness Stage", "Script", "Strategist", "Launch Status", "Angle × Concept", ...Object.keys(WATCHED_LABELS).filter(k => ALL_DIMS_LABELS[k])].map(v => (
                <button key={v} onClick={() => setBdView(v)} style={{
                  padding: "6px 14px", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 12, fontWeight: 600,
                  background: bdView === v ? "#fff" : "transparent", color: bdView === v ? "#171512" : "#6B7280",
                }}>{v === "Script" ? (ALL_DIMS_LABELS.script || v) : v === "Format" ? FORMAT_WORD : (seenLabel(v) || v)}</button>
              ))}
            </div>

            {WATCHED_LABELS[bdView] && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px", color: "#1F2937" }}>Performance by {seenLabel(bdView)}</h3>
                <p style={{ fontSize: 11, color: "#9CA3AF", margin: "0 0 12px" }}>From watching the ads. Ads nobody has watched yet show as untagged.</p>
                <BreakdownTable rows={toBreakdownRows(groupBy(ads, bdView))} nameLabel={seenLabel(bdView)} dim={bdView} onRowClick={r => openModal(`${seenLabel(bdView)}: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
              </div>
            )}

            {bdView === "Awareness Stage" && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Performance by Awareness Stage ({awareness.length})</h3>
                <BreakdownTable rows={awareness} nameLabel="Awareness Stage" dim="awareness_stage" onRowClick={r => openModal(`Awareness: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
              </div>
            )}

            {bdView === "Script" && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Performance by {ALL_DIMS_LABELS.script || "Script / Hook"} ({scripts.length})</h3>
                <BreakdownTable rows={scripts} nameLabel={ALL_DIMS_LABELS.script || "Script"} dim="script" onRowClick={r => openModal(`${ALL_DIMS_LABELS.script || "Script"}: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
              </div>
            )}

            {bdView === "Funnel (TOF/MOF/BOF)" && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 4px", color: "#1F2937" }}>Account efficiency by funnel stage</h3>
                <p style={{ fontSize: 11, color: "#9CA3AF", margin: "0 0 12px" }}>Funnel stage comes from the ad or campaign name where it is written. For strategist × funnel, use Analysis → Strategist then Funnel Stage.</p>
                <BreakdownTable rows={funnels} nameLabel="Funnel" dim="funnel" onRowClick={r => openModal(`Funnel: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
              </div>
            )}

            {bdView === "Strategist" && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Performance by Strategist ({strategists.length}) <span style={{ fontWeight: 400, fontSize: 11, color: "#9CA3AF" }}>· from the 10th field of renamed ad names; older names carry no strategist</span></h3>
                <BreakdownTable rows={strategists} nameLabel="Strategist" dim="strategist" onRowClick={r => openModal(`Strategist: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
              </div>
            )}

            {bdView === "Launch Status" && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Carry-over vs new launches</h3>
                <BreakdownTable rows={launchStatuses} nameLabel="Launch Status" dim="launch_status" onRowClick={r => openModal(`Launch status: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
              </div>
            )}

            {bdView === "Format" && (
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>Performance by Format ({formats.length} formats)</h3>
                <BreakdownTable rows={formats} nameLabel={FORMAT_WORD} dim="format" onRowClick={r => openModal(`${FORMAT_WORD}: ${r.name}`, `${r.creatives} creatives · Spend ${fmt(r.spend)}`, r.ads)} />
              </div>
            )}

            {bdView === "Angle × Concept" && (
              <div>
                <div style={{ display: "flex", gap: 12, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
                  <input type="text" placeholder="Search angle or concept..." value={ccSearch} onChange={e => setCcSearch(e.target.value)}
                    style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, width: 240 }} />
                  <label style={{ fontSize: 12, color: "#6B7280" }}>Min spend: <strong style={{ color: "#171512" }}>{fmt(ccMinSpend)}</strong></label>
                  <input type="range" min={0} max={500000} step={1000} value={ccMinSpend} onChange={e => setCcMinSpend(+e.target.value)} style={{ width: 200 }} />
                  <span style={{ fontSize: 12, color: "#9CA3AF" }}>{creatorConceptGroups.length} rows · click to drill in</span>
                </div>
                <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto", maxHeight: 600, overflowY: "auto" }}>
                  <BreakdownTable rows={creatorConceptGroups.map(g => ({
                    name: g.name, creatives: g.count, ads: g.ads, spend: g.spend, revenue: g.rev, roas: g.roas,
                    ncroas: g.ncroas, nccpa: g.nccpa, pct_new_visitors: g.pct_new_visitors, purchases: g.txns, aov: g.aov, cpm: g.cpm, ctr: g.ctr, cvr: g.cvr,
                    winRate1k: (g.ads.filter(a => (a.metrics.spend||0) >= 1000).length / (g.ads.length||1)) * 100,
                    winRate15k: (g.ads.filter(a => (a.metrics.spend||0) >= 15000).length / (g.ads.length||1)) * 100,
                    winRate50k: (g.ads.filter(a => (a.metrics.spend||0) >= 50000).length / (g.ads.length||1)) * 100,
                  }))} nameLabel="Angle × Concept" onRowClick={r => openModal(r.name, `${r.creatives} ads · Spend ${fmt(r.spend)}`, r.ads)} />
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "Analysis" && (
          <AnalysisTab
            ads={ads}
            prevInfo={prevInfo} days={manifest?.days} range={[isoOf(dateStart), isoOf(dateEnd)]} compareOn={compare === "prev"}
            viewOf={viewOf} applyView={applyView} encodeView={encodeView}
            ALL_DIMS_LABELS={ALL_DIMS_LABELS}
            METRIC_MAP={METRIC_MAP}
            anRules={anRules} setAnRules={setAnRules}
            anMetric={anMetric} setAnMetric={setAnMetric}
            anMinSpend={anMinSpend} setAnMinSpend={setAnMinSpend}
            anTopN={anTopN} setAnTopN={setAnTopN}
            anExclusions={anExclusions} setAnExclusions={setAnExclusions}
            analysisTree={analysisTree}
            analysisChartData={analysisChartData}
            openModal={openModal}
          />
        )}

        {tab === "Data Clean Up" && (
          <div>
            <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", marginBottom: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: 12, gap: 12 }}>
                <p style={{ fontSize: 12, color: "#6B7280", margin: 0, maxWidth: 720 }}>
                  Review unique values parsed from ad names. Click any value to preview 10 sample ads + download full CSV.
                  Use <strong>Edit</strong> to reclassify a value into an existing category or create a new one (e.g. <code>MULTIPLESUPP</code> → <code>MULTISUPP</code>).
                  Save pushes <code>{MAPPINGS_PATH}</code> to GitHub so the next data refresh picks it up.
                </p>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  {saveState.status === "ok" && <span style={{ fontSize: 11, color: "#16a34a", maxWidth: 240 }} title={saveState.msg}>✓ {saveState.msg}</span>}
                  {saveState.status === "err" && <span style={{ fontSize: 11, color: "#dc2626", maxWidth: 240 }} title={saveState.msg}>✕ {saveState.msg}</span>}
                  {saveState.status === "saving" && <span style={{ fontSize: 11, color: "#6B7280" }}>Saving…</span>}
                  {savedAt && saveState.status === "idle" && <span style={{ fontSize: 11, color: "#16a34a" }}>Saved {savedAt.toLocaleTimeString()}</span>}
                  <button onClick={saveMappings} disabled={saveState.status === "saving"}
                    style={{ padding: "6px 14px", border: "none", background: saveState.status === "saving" ? "#9CA3AF" : "#171512", color: "#fff", borderRadius: 6, cursor: saveState.status === "saving" ? "wait" : "pointer", fontSize: 12, fontWeight: 600 }}>
                    Save mappings
                  </button>
                  <button onClick={clearGithubPat} title="Clear saved GitHub token"
                    style={{ padding: "6px 8px", border: "1px solid #D1D5DB", background: "#fff", color: "#6B7280", borderRadius: 6, cursor: "pointer", fontSize: 11 }}>
                    ⚙
                  </button>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {DIMENSIONS.map(d => {
                  const mapped = Object.keys(mappings[d] || {}).length;
                  return (
                    <button key={d} onClick={() => { setCleanDim(d); setCleanSelectedValue(null); }} style={{
                      padding: "4px 10px", border: "1px solid #D1D5DB", borderRadius: 5, cursor: "pointer",
                      fontSize: 12, fontWeight: 600,
                      background: cleanDim === d ? "#171512" : "#fff",
                      color: cleanDim === d ? "#fff" : "#6B7280",
                    }}>{d}{mapped > 0 && <span style={{ marginLeft: 4, fontSize: 10, color: cleanDim === d ? "#86efac" : "#16a34a" }}>· {mapped}</span>}</button>
                  );
                })}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: cleanSelectedValue ? "1fr 380px" : "1fr", gap: 16 }}>
              <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
                <h3 style={{ fontSize: 14, fontWeight: 600, margin: "0 0 12px", color: "#1F2937" }}>
                  {cleanDim} — {cleanValuesForDim.length} unique values
                </h3>
                <CleanupTable values={cleanValuesForDim} mappings={mappings[cleanDim] || {}} setMapping={(o, n) => setMapping(cleanDim, o, n)} selected={cleanSelectedValue} onSelect={setCleanSelectedValue}
                  onInspectCategory={(target) => setCategoryInspector({ dim: cleanDim, target })} />
              </div>

              {cleanSelectedValue && (
                <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <h3 style={{ fontSize: 13, fontWeight: 600, margin: 0, color: "#1F2937" }}>Sample ads: <code>{cleanSelectedValue}</code></h3>
                    <button onClick={() => setCleanSelectedValue(null)} style={{ border: "none", background: "transparent", color: "#9CA3AF", cursor: "pointer", fontSize: 14 }}>×</button>
                  </div>
                  <p style={{ fontSize: 11, color: "#9CA3AF", margin: "0 0 10px" }}>
                    {cleanSampleAds.length} ads · showing 10 ·
                    <button onClick={() => openModal(`${cleanDim}=${cleanSelectedValue}`, `${cleanSampleAds.length} ads`, cleanSampleAds)}
                      style={{ marginLeft: 6, border: "none", background: "transparent", color: "#1F5FD0", cursor: "pointer", fontSize: 11, fontWeight: 600 }}>see all / download CSV</button>
                  </p>
                  <div style={{ fontSize: 10, fontFamily: "ui-monospace, monospace", color: "#1F2937", maxHeight: 400, overflowY: "auto" }}>
                    {cleanSampleAds.slice(0, 10).map((a, i) => (
                      <div key={i} style={{ padding: "6px 0", borderBottom: "1px solid #F3F4F6", wordBreak: "break-all" }}>
                        <div style={{ fontSize: 10, color: "#9CA3AF" }}>{fmt(a.metrics.spend)} spend · {fmtNum(a.metrics.txns)} txns</div>
                        {a.ad_name}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <AdListModal open={modalState.open} title={modalState.title} subtitle={modalState.subtitle} ads={modalState.ads} onClose={closeModal}
        days={manifest?.days} range={[isoOf(dateStart), isoOf(dateEnd)]} initialMode={modalState.mode} />
      <PatModal open={patModalOpen} onSave={handlePatSaved} onSkip={handlePatSkipped} onClose={() => setPatModalOpen(false)} />
      {categoryInspector && (
        <CategoryMembersModal
          dim={categoryInspector.dim}
          target={categoryInspector.target}
          mappings={mappings}
          values={dimensionValues(manifest?.ads ?? [], categoryInspector.dim)}
          onRemove={(raw) => setMapping(categoryInspector.dim, raw, "")}
          onClose={() => setCategoryInspector(null)}
        />
      )}
    </div>
  );
}

// -------- Cleanup table subcomponent (sortable, clickable, Edit-popover) --------
function CleanupTable({ values, mappings, setMapping, selected, onSelect, onInspectCategory }) {
  const [sort, setSort] = useState({ col: "spend", dir: "desc" });
  const [editingValue, setEditingValue] = useState(null);

  const sorted = useMemo(() => {
    const mul = sort.dir === "desc" ? -1 : 1;
    return values.slice().sort((a, b) => {
      const va = a[sort.col], vb = b[sort.col];
      if (typeof va === "string") return mul * va.localeCompare(vb);
      return mul * (va - vb);
    });
  }, [values, sort]);

  // Union of raw values + existing mapping targets — these are the "categories" available.
  const categories = useMemo(() => {
    const set = new Set(values.map(v => v.value));
    for (const target of Object.values(mappings)) if (target) set.add(target);
    return Array.from(set).sort((a, b) => String(a).localeCompare(String(b)));
  }, [values, mappings]);

  // Reverse index: for each target, list of raw values that merge into it.
  const mergedInto = useMemo(() => {
    const m = {};
    for (const [raw, target] of Object.entries(mappings)) {
      if (!target) continue;
      (m[target] ||= []).push(raw);
    }
    return m;
  }, [mappings]);

  return (
    <>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
        <thead>
          <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
            <SortHeader label="Value" col="value" sort={sort} setSort={setSort} align="left" />
            <SortHeader label="Ads" col="n" sort={sort} setSort={setSort} />
            <SortHeader label="Total Spend" col="spend" sort={sort} setSort={setSort} />
            <th style={{ ...th, textAlign: "left" }}>Mapped to</th>
            <th style={{ ...th, textAlign: "right" }}></th>
          </tr>
        </thead>
        <tbody>
          {sorted.slice(0, 300).map((v) => {
            const mapped = mappings[v.value];
            return (
              <tr key={v.value} onClick={() => onSelect(v.value)}
                  style={{ borderBottom: "1px solid #F3F4F6", cursor: "pointer", background: selected === v.value ? "#F3F4F6" : "transparent" }}>
                <td style={{ ...td, fontFamily: "ui-monospace, monospace" }}>{v.value}</td>
                <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{fmtNum(v.n)}</td>
                <td style={{ ...td, textAlign: "right" }}>{fmt(v.spend)}</td>
                <td style={{ ...td, fontFamily: "ui-monospace, monospace" }} onClick={e => e.stopPropagation()}>
                  {mapped ? (
                    <button onClick={() => onInspectCategory?.(mapped)}
                      title="Click to see everything merged into this master category"
                      style={{ background: "#dcfce7", color: "#166534", padding: "2px 8px", borderRadius: 4, fontWeight: 600, border: "none", cursor: "pointer", fontFamily: "ui-monospace, monospace", fontSize: 12 }}>
                      {mapped} ↗
                    </button>
                  ) : mergedInto[v.value]?.length ? (
                    <button onClick={() => onInspectCategory?.(v.value)}
                      title={`${mergedInto[v.value].length} value(s) merged into this master category — click to see`}
                      style={{ background: "#e0e7ff", color: "#3730a3", padding: "2px 8px", borderRadius: 4, fontWeight: 600, border: "none", cursor: "pointer", fontFamily: "ui-monospace, monospace", fontSize: 11 }}>
                      +{mergedInto[v.value].length} merged ↗
                    </button>
                  ) : <span style={{ color: "#D1D5DB" }}>—</span>}
                </td>
                <td style={{ ...td, textAlign: "right" }} onClick={e => e.stopPropagation()}>
                  <button onClick={() => setEditingValue(v.value)}
                    style={{ padding: "3px 10px", border: "1px solid #D1D5DB", background: "#fff", borderRadius: 5, cursor: "pointer", fontSize: 11, fontWeight: 600, color: "#1F2937" }}>
                    Edit
                  </button>
                  {mapped && (
                    <button onClick={() => setMapping(v.value, "")} title="Clear mapping"
                      style={{ marginLeft: 4, padding: "3px 6px", border: "1px solid #fecaca", background: "#fff", color: "#dc2626", borderRadius: 5, cursor: "pointer", fontSize: 11, fontWeight: 600 }}>
                      ×
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {editingValue != null && (
        <EditCategoryModal
          value={editingValue}
          current={mappings[editingValue] || ""}
          categories={categories.filter(c => c !== editingValue)}
          onSave={(newVal) => { setMapping(editingValue, newVal); setEditingValue(null); }}
          onClose={() => setEditingValue(null)}
        />
      )}
    </>
  );
}

// -------- GitHub PAT entry modal (replaces window.prompt which Pages can block) --------
function PatModal({ open, onSave, onSkip, onClose }) {
  const [pat, setPat] = useState("");
  if (!open) return null;
  const submit = () => { if (pat.trim()) onSave(pat); };
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.55)", zIndex: 2100, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div onClick={e => e.stopPropagation()}
        style={{ background: "#fff", borderRadius: 10, width: 480, boxShadow: "0 20px 40px rgba(0,0,0,0.2)" }}>
        <div style={{ padding: "16px 18px", borderBottom: "1px solid #E5E7EB" }}>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#171512" }}>Sync mappings to GitHub</div>
          <div style={{ fontSize: 12, color: "#6B7280", marginTop: 4 }}>Paste a GitHub Personal Access Token to push <code>{MAPPINGS_PATH}</code> to the repo. Stored in this browser only.</div>
        </div>
        <div style={{ padding: "14px 18px" }}>
          <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer"
            style={{ fontSize: 11, color: "#1F5FD0", textDecoration: "none", fontWeight: 600 }}>Create a fine-grained PAT (repo contents: R&W) →</a>
          <input
            type="password"
            autoFocus
            value={pat}
            onChange={e => setPat(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") submit(); }}
            placeholder="github_pat_... or ghp_..."
            style={{ width: "100%", marginTop: 10, padding: "8px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, fontFamily: "ui-monospace, monospace" }}
          />
          <div style={{ fontSize: 10, color: "#9CA3AF", marginTop: 6 }}>Token stays in localStorage. Clear it anytime via the ⚙ button on the Data Clean Up tab.</div>
        </div>
        <div style={{ padding: "12px 18px", borderTop: "1px solid #E5E7EB", display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button onClick={onSkip}
            style={{ padding: "6px 12px", border: "1px solid #D1D5DB", background: "#fff", color: "#6B7280", borderRadius: 6, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
            Skip (download JSON)
          </button>
          <button onClick={submit} disabled={!pat.trim()}
            style={{ padding: "6px 14px", border: "none", background: pat.trim() ? "#171512" : "#D1D5DB", color: "#fff", borderRadius: 6, cursor: pat.trim() ? "pointer" : "not-allowed", fontSize: 12, fontWeight: 600 }}>
            Save & push to GitHub
          </button>
        </div>
      </div>
    </div>
  );
}

// -------- Category members modal — shows all raw values currently resolving to a target --------
function CategoryMembersModal({ dim, target, mappings, values, onRemove, onClose }) {
  const dimMappings = mappings[dim] || {};
  // Members = raw values explicitly mapped to this target, plus the target itself if it's a native raw value.
  const members = useMemo(() => {
    const mapped = Object.entries(dimMappings).filter(([, t]) => t === target).map(([raw]) => raw);
    const self = values.find(v => v.value === target) && !dimMappings[target] ? [target] : [];
    const all = [...new Set([...self, ...mapped])];
    return all.map(raw => {
      const stat = values.find(v => v.value === raw);
      return { raw, n: stat?.n ?? 0, spend: stat?.spend ?? 0, isSelf: raw === target && !dimMappings[raw] };
    }).sort((a, b) => b.spend - a.spend);
  }, [dim, target, mappings, values, dimMappings]);
  const totals = members.reduce((a, m) => ({ n: a.n + m.n, spend: a.spend + m.spend }), { n: 0, spend: 0 });
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", zIndex: 2050, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div onClick={e => e.stopPropagation()}
        style={{ background: "#fff", borderRadius: 10, width: 520, maxHeight: "80vh", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.2)" }}>
        <div style={{ padding: "14px 16px", borderBottom: "1px solid #E5E7EB" }}>
          <div style={{ fontSize: 11, color: "#9CA3AF", fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.3 }}>Master category · {dim}</div>
          <div style={{ fontSize: 15, fontWeight: 700, color: "#171512", fontFamily: "ui-monospace, monospace" }}>{target}</div>
          <div style={{ fontSize: 11, color: "#6B7280", marginTop: 2 }}>{members.length} member{members.length !== 1 ? "s" : ""} · {fmtNum(totals.n)} ads · {fmt(totals.spend)}</div>
        </div>
        <div style={{ overflowY: "auto", flex: 1 }}>
          {members.map(m => (
            <div key={m.raw} style={{ display: "flex", alignItems: "center", padding: "8px 14px", borderBottom: "1px solid #F3F4F6", gap: 10 }}>
              <div style={{ flex: 1, fontFamily: "ui-monospace, monospace", fontSize: 12 }}>
                {m.raw}
                {m.isSelf && <span style={{ marginLeft: 6, fontSize: 9, color: "#6B7280", background: "#F3F4F6", padding: "1px 5px", borderRadius: 3 }}>CANONICAL</span>}
              </div>
              <div style={{ fontSize: 11, color: "#6B7280", minWidth: 60, textAlign: "right" }}>{fmtNum(m.n)}</div>
              <div style={{ fontSize: 11, color: "#1F2937", minWidth: 70, textAlign: "right", fontWeight: 500 }}>{fmt(m.spend)}</div>
              {!m.isSelf && (
                <button onClick={() => onRemove(m.raw)} title="Remove this mapping"
                  style={{ border: "1px solid #fecaca", background: "#fff", color: "#dc2626", borderRadius: 4, cursor: "pointer", fontSize: 10, padding: "2px 6px", fontWeight: 600 }}>
                  Unmap
                </button>
              )}
            </div>
          ))}
          {members.length === 0 && <div style={{ padding: 20, textAlign: "center", fontSize: 11, color: "#9CA3AF" }}>No members yet</div>}
        </div>
        <div style={{ padding: "10px 14px", borderTop: "1px solid #E5E7EB", display: "flex", justifyContent: "flex-end" }}>
          <button onClick={onClose}
            style={{ padding: "6px 14px", border: "none", background: "#171512", color: "#fff", borderRadius: 6, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Close</button>
        </div>
      </div>
    </div>
  );
}

// -------- Edit category modal (pick existing or create new) --------
function EditCategoryModal({ value, current, categories, onSave, onClose }) {
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");

  const filtered = useMemo(
    () => categories.filter(c => !search || String(c).toLowerCase().includes(search.toLowerCase())),
    [categories, search]
  );

  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", zIndex: 2000, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <div onClick={e => e.stopPropagation()}
        style={{ background: "#fff", borderRadius: 10, width: 420, maxHeight: "80vh", display: "flex", flexDirection: "column", boxShadow: "0 20px 40px rgba(0,0,0,0.2)" }}>
        <div style={{ padding: "14px 16px", borderBottom: "1px solid #E5E7EB" }}>
          <div style={{ fontSize: 11, color: "#9CA3AF", fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.3 }}>Reclassify</div>
          <div style={{ fontSize: 13, fontWeight: 700, color: "#171512", fontFamily: "ui-monospace, monospace", marginTop: 2, wordBreak: "break-all" }}>{value}</div>
          {current && <div style={{ fontSize: 11, color: "#6B7280", marginTop: 4 }}>Currently mapped to <strong style={{ color: "#166534" }}>{current}</strong></div>}
        </div>
        <div style={{ padding: "10px 12px", borderBottom: "1px solid #E5E7EB" }}>
          <input autoFocus placeholder="Search existing categories…" value={search} onChange={e => setSearch(e.target.value)}
            style={{ width: "100%", padding: "6px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12 }} />
        </div>
        <div style={{ overflowY: "auto", flex: 1, maxHeight: 320 }}>
          {filtered.map(c => (
            <div key={c} onClick={() => onSave(c)}
              style={{ padding: "8px 14px", fontSize: 12, fontFamily: "ui-monospace, monospace", cursor: "pointer", borderBottom: "1px solid #F3F4F6", background: c === current ? "#F3F4F6" : "transparent", display: "flex", alignItems: "center", gap: 6 }}
              onMouseEnter={e => e.currentTarget.style.background = "#F9FAFB"}
              onMouseLeave={e => e.currentTarget.style.background = c === current ? "#F3F4F6" : "transparent"}>
              {c === current && <span style={{ color: "#16a34a", fontSize: 11 }}>✓</span>}
              <span>{c}</span>
            </div>
          ))}
          {filtered.length === 0 && <div style={{ padding: 20, textAlign: "center", fontSize: 11, color: "#9CA3AF" }}>No matches</div>}
        </div>
        <div style={{ padding: "10px 12px", borderTop: "1px solid #E5E7EB", display: "flex", gap: 8, alignItems: "center" }}>
          {creating ? (
            <>
              <input autoFocus placeholder="New category name" value={newName} onChange={e => setNewName(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter" && newName.trim()) onSave(newName.trim()); }}
                style={{ flex: 1, padding: "6px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, fontFamily: "ui-monospace, monospace" }} />
              <button onClick={() => newName.trim() && onSave(newName.trim())}
                style={{ padding: "6px 12px", border: "none", background: "#171512", color: "#fff", borderRadius: 6, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>Save</button>
              <button onClick={() => { setCreating(false); setNewName(""); }}
                style={{ padding: "6px 10px", border: "1px solid #D1D5DB", background: "#fff", color: "#6B7280", borderRadius: 6, cursor: "pointer", fontSize: 12 }}>Cancel</button>
            </>
          ) : (
            <>
              <button onClick={() => setCreating(true)}
                style={{ padding: "6px 12px", border: "1px dashed #9CA3AF", background: "#fff", color: "#1F2937", borderRadius: 6, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>+ Create new category</button>
              <span style={{ marginLeft: "auto", fontSize: 11, color: "#9CA3AF" }}>Click a category to apply</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// -------- Chip multiselect for a dimension's values --------
function ValuePicker({ ads, dim, selected, onToggle, onClear }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const values = useMemo(() => dim ? dimensionValues(ads, dim) : [], [ads, dim]);
  const filtered = useMemo(
    () => values.filter(v => !search || String(v.value).toLowerCase().includes(search.toLowerCase())),
    [values, search]
  );
  const selArr = Array.from(selected);

  return (
    <div style={{ position: "relative", flex: 1, minWidth: 280 }}>
      <div onClick={() => setOpen(o => !o)}
        style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center", padding: "6px 10px", background: "#fff", border: "1px solid #D1D5DB", borderRadius: 6, cursor: "pointer", minHeight: 32 }}>
        {selArr.length === 0 ? (
          <span style={{ color: "#9CA3AF", fontSize: 12 }}>{dim ? `All ${values.length} values` : "Pick a dimension first"}</span>
        ) : (
          <>
            {selArr.slice(0, 4).map(v => (
              <span key={v} style={{ fontSize: 11, background: "#F3F4F6", color: "#171512", padding: "2px 6px", borderRadius: 4, display: "inline-flex", alignItems: "center", gap: 4 }}>
                {v}
                <button onClick={e => { e.stopPropagation(); onToggle(v); }} style={{ border: "none", background: "transparent", color: "#171512", cursor: "pointer", padding: 0, fontSize: 12 }}>×</button>
              </span>
            ))}
            {selArr.length > 4 && <span style={{ fontSize: 11, color: "#6B7280" }}>+{selArr.length - 4} more</span>}
          </>
        )}
        <span style={{ marginLeft: "auto", color: "#9CA3AF", fontSize: 11 }}>▾</span>
      </div>
      {open && dim && (
        <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: "#fff", border: "1px solid #D1D5DB", borderRadius: 6, boxShadow: "0 6px 16px rgba(0,0,0,0.1)", zIndex: 20, maxHeight: 360, display: "flex", flexDirection: "column" }}>
          <div style={{ padding: 8, borderBottom: "1px solid #E5E7EB", background: "#fff", display: "flex", gap: 8, alignItems: "center" }}>
            <input autoFocus placeholder="Search values…" value={search} onChange={e => setSearch(e.target.value)}
              style={{ flex: 1, padding: "4px 8px", borderRadius: 4, border: "1px solid #E5E7EB", fontSize: 11 }} />
            {selArr.length > 0 && <button onClick={onClear} style={{ border: "none", background: "transparent", color: "#dc2626", cursor: "pointer", fontSize: 11, fontWeight: 600 }}>Clear</button>}
          </div>
          <div style={{ overflowY: "auto", flex: 1 }}>
            {filtered.slice(0, 200).map(v => (
              <label key={v.value} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 10px", cursor: "pointer", fontSize: 11 }}>
                <input type="checkbox" checked={selected.has(v.value)} onChange={() => onToggle(v.value)} />
                <span style={{ fontFamily: "ui-monospace, monospace", flex: 1 }}>{v.value}</span>
                <span style={{ color: "#9CA3AF" }}>{v.n}</span>
              </label>
            ))}
            {filtered.length > 200 && <div style={{ padding: 8, fontSize: 10, color: "#9CA3AF", textAlign: "center" }}>Showing 200 of {filtered.length} — refine search.</div>}
          </div>
          <div style={{ padding: 8, borderTop: "1px solid #E5E7EB", background: "#fff", display: "flex", justifyContent: "flex-end", gap: 6 }}>
            <button onClick={() => setOpen(false)}
              style={{ padding: "6px 16px", border: "none", background: "#171512", color: "#fff", borderRadius: 6, cursor: "pointer", fontSize: 11, fontWeight: 600 }}>
              Select{selArr.length > 0 ? ` (${selArr.length})` : ""}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// -------- Tree table with expand/collapse + leaf drilldown --------
function TreeTable({ nodes, dimLabels, onLeafClick, onDaily, tendency, prevMap, timeline, days, range }) {
  const [expanded, setExpanded] = useState(new Set());
  const [preview, setPreview] = useState(null); // in-dashboard ad player
  // Top-spending ad with a thumbnail in a row's group (what the Preview cell shows).
  const topAd = (n) => {
    let best = null;
    for (const a of n.ads || []) if (a.thumbnail_url && (!best || (a.metrics?.spend || 0) > (best.metrics?.spend || 0))) best = a;
    return best;
  };
  const previewCell = (n) => {
    const a = topAd(n);
    if (!a) return <td style={{ ...td, width: 48 }} />;
    const managerUrl = a.preview_link || adsManagerUrl(a.ad_account, a.meta_ad_ids || []);
    const many = (n.ads?.length || 0) > 1;
    return (
      <td style={{ ...td, width: 48, padding: "3px 6px", textAlign: "center" }}>
        <button onClick={e => { e.stopPropagation(); setPreview({ name: a.ad_name, image: a.thumbnail_url, video: a.video_url, managerUrl }); }}
          title={`${many ? "Top-spending ad in this group: " : ""}${a.ad_name}\n${playable(a.video_url) ? "Play the video" : "View the ad"}`}
          style={{ position: "relative", display: "inline-block", lineHeight: 0, padding: 0, border: "none", background: "none", cursor: "pointer" }}>
          <img src={a.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer"
            onError={e => { e.currentTarget.style.visibility = "hidden"; }}
            style={{ width: 34, height: 34, objectFit: "cover", borderRadius: 4, border: "1px solid #E5E7EB", display: "block" }} />
          {playable(a.video_url) && <PlayBadge />}
        </button>
      </td>
    );
  };
  const [sortCol, setSortCol] = useState("spend");
  const [sortDir, setSortDir] = useState("desc");
  const toggle = (path) => setExpanded(s => {
    const next = new Set(s);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    return next;
  });
  const sortHeader = (label, col, align = "right") => {
    const active = sortCol === col;
    return (
      <th key={col} onClick={() => { if (active) setSortDir(d => d === "desc" ? "asc" : "desc"); else { setSortCol(col); setSortDir("desc"); } }}
        style={{ ...th, textAlign: align, cursor: "pointer", userSelect: "none", color: active ? "#171512" : "#6B7280" }}>
        {label} {active && (sortDir === "desc" ? "↓" : "↑")}
      </th>
    );
  };
  const sortNodes = (nodes) => {
    const mul = sortDir === "desc" ? -1 : 1;
    return nodes.slice().sort((a, b) => {
      if (sortCol === "value") return mul * String(a.value).localeCompare(String(b.value));
      const va = a.agg[sortCol], vb = b.agg[sortCol];
      if (va == null) return 1;
      if (vb == null) return -1;
      return mul * (va - vb);
    });
  };
  const rows = [];
  const walk = (nodes, depth, parentPath) => {
    for (const n of sortNodes(nodes)) {
      const path = parentPath ? `${parentPath}\u241F${n.value}` : n.value;
      const isLeaf = !n.children;
      const isOpen = expanded.has(path);
      rows.push({ n, depth, path, isLeaf, isOpen });
      // Timeline view: an open row lists its days (newest first) before its children.
      if (timeline && isOpen && days?.length) {
        for (const d of dailyRows(n.ads, days, range?.[0], range?.[1])) rows.push({ day: d, depth: depth + 1, path: `${path}\u241F@${d.date}` });
      }
      if (!isLeaf && isOpen) walk(n.children, depth + 1, path);
    }
  };
  walk(nodes, 0, "");

  // An open top-level row and everything inside it reads as one block: a shaded header, a bar down the
  // left edge, a heavy line under its last row, and a gap before the next one.
  const COLS = 11 + (HAS_NC ? 2 : 0) + (HAS_NV ? 1 : 0);
  let inBlock = false;
  rows.forEach((r, i) => {
    const next = rows[i + 1];
    if (r.depth === 0) inBlock = !!next && next.depth > 0;
    r.block = inBlock;
    r.first = inBlock && r.depth === 0;
    r.last = inBlock && (!next || next.depth === 0);
    r.gapBefore = r.first && i > 0 && !rows[i - 1].last;
    r.gapAfter = r.last && !!next;
    r.subHead = inBlock && r.depth > 0 && !!next && next.depth > r.depth;
    r.subEnd = inBlock && !r.last && r.depth > 1 && next.depth < r.depth;
    r.bg = r.first ? "#E3EBFA" : r.subHead ? "#F1F5FC" : r.block ? "#FFFFFF" : depthBg(r.depth);
  });
  const rowLine = (r) => ({
    background: r.bg,
    borderTop: r.first ? `2px solid ${BLOCK_LINE}` : undefined,
    borderBottom: r.last ? `2px solid ${BLOCK_LINE}` : r.first ? "1px solid #BCCDEE" : r.subEnd ? "1px solid #BCCDEE" : r.block || r.depth ? "1px solid #F3F4F6" : "1px solid #E5E7EB",
  });
  // First cell: indent, the block's bar, and a thin guide line for each deeper level.
  const nameCell = (r) => {
    const guides = r.block ? Array.from({ length: Math.max(0, r.depth) }, (_, k) => 17 + k * 24) : [];
    return {
      paddingLeft: 12 + r.depth * 24,
      boxShadow: r.block ? `inset 4px 0 0 ${BLOCK_LINE}` : undefined,
      backgroundImage: guides.length ? guides.map(() => "linear-gradient(#BCCDEE, #BCCDEE)").join(", ") : undefined,
      backgroundSize: guides.length ? "1px 100%" : undefined,
      backgroundRepeat: guides.length ? "no-repeat" : undefined,
      backgroundPosition: guides.length ? guides.map(x => `${x}px 0`).join(", ") : undefined,
    };
  };
  const gap = (key) => <tr key={key} aria-hidden="true"><td colSpan={COLS} style={{ height: 14, padding: 0, border: "none", background: "#fff" }} /></tr>;

  const delta = (path, key, cur, inverse = false) => {
    if (!tendency || !prevMap) return null;
    const p = prevMap.get(path)?.[key];
    if (p == null || !p || cur == null) return <span style={{ fontSize: 9, color: "#9CA3AF", marginLeft: 4 }}>new</span>;
    const ch = (cur - p) / Math.abs(p) * 100;
    const good = inverse ? ch < 0 : ch > 0;
    return <span style={{ fontSize: 9, fontWeight: 700, marginLeft: 4, padding: "0 3px", borderRadius: 3,
      color: good ? "#15803d" : "#b91c1c", background: good ? "#EAF6EE" : "#FBEAEA" }}>{ch >= 0 ? "↗" : "↘"}{Math.abs(ch) >= 999 ? "999+" : Math.abs(ch).toFixed(0)}%</span>;
  };
  const dayRow = (r) => {
    const d = r.day;
    return (
      <tr key={r.path} style={rowLine(r)}>
        <td style={{ ...td, ...nameCell(r), color: "#374151" }}>
          <span style={{ display: "inline-block", width: 14, color: "#9CA3AF" }}>🗓</span>{d.date}
        </td>
        <td style={td} />
        <td style={{ ...td, textAlign: "right", color: "#9CA3AF" }}>—</td>
        <td style={{ ...td, textAlign: "right" }}>{fmt(d.spend)}</td>
        <td style={{ ...td, textAlign: "right" }}>{fmt(d.rev)}</td>
        <td style={{ ...td, textAlign: "right" }}>{d.roas == null ? "—" : `${d.roas.toFixed(2)}x`}</td>
        {HAS_NC && <td style={{ ...td, textAlign: "right" }}>{d.ncroas == null ? "—" : `${d.ncroas.toFixed(2)}x`}</td>}
        {HAS_NC && <td style={{ ...td, textAlign: "right" }}>{d.nc_orders ? `$${(d.spend / d.nc_orders).toFixed(0)}` : "—"}</td>}
        {HAS_NV && <td style={{ ...td, textAlign: "right" }}>{fmtPct(d.nvp)}</td>}
        <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{fmtNum(d.orders)}</td>
        <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{d.aov ? `$${d.aov.toFixed(0)}` : "—"}</td>
        <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{pct2(d.cvr)}</td>
        <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{pct2(d.ctr)}</td>
        <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{d.cpm ? `$${d.cpm.toFixed(1)}` : "—"}</td>
      </tr>
    );
  };
  return (
    <>
    <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
      <thead>
        <tr style={{ borderBottom: "2px solid #E5E7EB" }}>
          {sortHeader(dimLabels.join(" / "), "value", "left")}
          <th style={{ ...th, textAlign: "center", cursor: "default" }} title="Top-spending ad in the row; click to watch">Preview</th>
          {sortHeader("Ads", "count")}
          {sortHeader("Spend", "spend")}
          {sortHeader("Revenue", "rev")}
          {sortHeader("ROAS", "roas")}
          {HAS_NC && sortHeader("NCROAS", "ncroas")}
          {HAS_NC && sortHeader("NC CPA", "nccpa")}
          {HAS_NV && sortHeader("% New Visitors", "pct_new_visitors")}
          {sortHeader("Purchases", "txns")}
          {sortHeader("AOV", "aov")}
          {sortHeader("CVR", "cvr")}
          {sortHeader("CTR", "ctr")}
          {sortHeader("CPM", "cpm")}
        </tr>
      </thead>
      <tbody>
        {rows.flatMap(r => [r.gapBefore && gap(`${r.path}-before`), r.day ? dayRow(r) : (
          <tr key={r.path}
            onClick={() => (r.isLeaf && !timeline) ? onLeafClick(r.n, r.path) : toggle(r.path)}
            style={{ ...rowLine(r), cursor: "pointer" }}
            onMouseEnter={e => (e.currentTarget.style.background = "#F3F4F6")}
            onMouseLeave={e => (e.currentTarget.style.background = r.bg)}>
            <td style={{ ...td, ...nameCell(r), fontSize: r.depth === 0 ? 13 : 12, fontWeight: r.depth === 0 ? 700 : r.subHead ? 600 : 500 }}>
              <span style={{ display: "inline-block", width: 14, color: "#9CA3AF" }}>{(!r.isLeaf || timeline) ? (r.isOpen ? "▼" : "▶") : "•"}</span>
              {r.n.value}
              <span style={{ fontSize: 10, color: "#9CA3AF", marginLeft: 6 }}>({r.n.agg.count})</span>
              {onDaily && <button onClick={e => { e.stopPropagation(); onDaily(r.n, r.path); }} title="By day"
                style={{ marginLeft: 8, border: "1px solid #E5E7EB", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 10, padding: "1px 5px" }}>📈</button>}
            </td>
            {previewCell(r.n)}
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{fmtNum(r.n.agg.count)}</td>
            <td style={{ ...td, textAlign: "right", fontWeight: 500 }}>{fmt(r.n.agg.spend)}{delta(r.path, "spend", r.n.agg.spend)}</td>
            <td style={{ ...td, textAlign: "right" }}>{fmt(r.n.agg.rev)}{delta(r.path, "rev", r.n.agg.rev)}</td>
            <td style={{ ...td, textAlign: "right" }}><RoasBadge roas={r.n.agg.roas} />{delta(r.path, "roas", r.n.agg.roas)}</td>
            {HAS_NC && <td style={{ ...td, textAlign: "right" }}><RoasBadge roas={r.n.agg.ncroas} base="ncroas" />{delta(r.path, "ncroas", r.n.agg.ncroas)}</td>}
            {HAS_NC && <td style={{ ...td, textAlign: "right" }}>{r.n.agg.nccpa ? `$${r.n.agg.nccpa.toFixed(0)}` : "—"}{delta(r.path, "nccpa", r.n.agg.nccpa, true)}</td>}
            {HAS_NV && <td style={{ ...td, textAlign: "right" }}>{fmtPct(r.n.agg.pct_new_visitors)}</td>}
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{fmtNum(r.n.agg.txns)}</td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{r.n.agg.aov ? `$${r.n.agg.aov.toFixed(0)}` : "—"}</td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{pct2(r.n.agg.cvr)}{delta(r.path, "cvr", r.n.agg.cvr)}</td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{pct2(r.n.agg.ctr)}{delta(r.path, "ctr", r.n.agg.ctr)}</td>
            <td style={{ ...td, textAlign: "right", color: "#6B7280" }}>{r.n.agg.cpm ? `$${r.n.agg.cpm.toFixed(1)}` : "—"}{delta(r.path, "cpm", r.n.agg.cpm, true)}</td>
          </tr>
        ), r.gapAfter && gap(`${r.path}-after`)])}
      </tbody>
    </table>
    <AdPreview ad={preview} onClose={() => setPreview(null)} />
    </>
  );
}

// -------- Analysis tab with row-based rule picker + tree table --------
// Built-in starting points for the Analysis tab (definition-sheet hierarchy first).
const BUILTIN_VIEWS = [
  { name: "Angle › Trigger › Concept", v: { r: [["angle", []], ["sub_angle", []], ["concept", []]], m: "spend" } },
  { name: "Angle › Format", v: { r: [["angle", []], ["format", []]], m: "spend" } },
  { name: "Strategist › Angle › Format", v: { r: [["strategist", []], ["angle", []], ["format", []]], m: "spend" } },
  { name: "Format › Awareness", v: { r: [["format", []], ["awareness_stage", []]], m: "spend" } },
  { name: "ICP › Angle", v: { r: [["icp", []], ["angle", []]], m: "spend" } },
];
const SAVED_KEY = bk("nr-analysis-views");
const loadSaved = () => { try { return JSON.parse(localStorage.getItem(SAVED_KEY) || "[]"); } catch { return []; } };

function ViewBar({ viewOf, applyView, encodeView }) {
  const [saved, setSaved] = useState(loadSaved);
  const [msg, setMsg] = useState("");
  const flash = (t) => { setMsg(t); setTimeout(() => setMsg(""), 2500); };
  const persist = (list) => { setSaved(list); try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch {} };
  const shareLink = () => `${location.origin}${location.pathname}#view=${encodeView(viewOf())}`;
  const btn = { padding: "5px 10px", border: "1px solid #E5E7EB", background: "#fff", borderRadius: 6, cursor: "pointer", fontSize: 11, fontWeight: 600, color: "#171512" };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12, paddingBottom: 12, borderBottom: "1px solid #F3F4F6" }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: "#6B7280" }}>VIEWS</span>
      <select value="" onChange={e => {
        const [kind, i] = e.target.value.split(":");
        if (kind === "b") applyView(BUILTIN_VIEWS[+i].v); else if (kind === "s") applyView(saved[+i].v);
      }} style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid #E5E7EB", fontSize: 12, minWidth: 220 }}>
        <option value="">Open a view…</option>
        <optgroup label="Starting points">{BUILTIN_VIEWS.map((b, i) => <option key={b.name} value={`b:${i}`}>{b.name}</option>)}</optgroup>
        {saved.length > 0 && <optgroup label="Saved in this browser">{saved.map((b, i) => <option key={b.name + i} value={`s:${i}`}>{b.name}</option>)}</optgroup>}
      </select>
      <button style={btn} onClick={() => {
        const name = window.prompt("Name this view (e.g. \"Hair Loss angles by format\")");
        if (!name) return;
        persist([...saved.filter(x => x.name !== name), { name, v: viewOf() }]); flash(`Saved "${name}"`);
      }}>Save as…</button>
      {saved.length > 0 && <button style={btn} onClick={() => {
        const name = window.prompt(`Delete which saved view?\n${saved.map(x => x.name).join("\n")}`);
        if (!name) return; persist(saved.filter(x => x.name !== name)); flash(`Deleted "${name}"`);
      }}>Delete…</button>}
      <button style={{ ...btn, background: "#1F5FD0", color: "#fff", borderColor: "#1F5FD0" }} onClick={async () => {
        const url = shareLink();
        try { await navigator.clipboard.writeText(url); flash("Link copied — anyone opening it sees this exact setup"); }
        catch { window.prompt("Copy this link:", url); }
      }}>🔗 Copy share link</button>
      {msg && <span style={{ fontSize: 11, color: "#15803d", fontWeight: 600 }}>{msg}</span>}
    </div>
  );
}

function AnalysisTab({ ads, prevInfo, days, range, compareOn, viewOf, applyView, encodeView, ALL_DIMS_LABELS, METRIC_MAP, anRules, setAnRules, anMetric, setAnMetric, anMinSpend, setAnMinSpend, anTopN, setAnTopN, anExclusions, setAnExclusions, analysisTree, analysisChartData, openModal }) {
  const [expandedExcludeDim, setExpandedExcludeDim] = useState(null);
  const [tendency, setTendency] = useState(!!compareOn);
  useEffect(() => { setTendency(!!compareOn); }, [compareOn]);
  const [timeline, setTimeline] = useState(false);

  const setRuleDim = (i, dim) => setAnRules(rs => rs.map((r, idx) => idx === i ? { dim, values: new Set() } : r));
  const toggleRuleValue = (i, v) => setAnRules(rs => rs.map((r, idx) => {
    if (idx !== i) return r;
    const next = new Set(r.values);
    if (next.has(v)) next.delete(v); else next.add(v);
    return { ...r, values: next };
  }));
  const clearRuleValues = (i) => setAnRules(rs => rs.map((r, idx) => idx === i ? { ...r, values: new Set() } : r));
  const removeRule = (i) => setAnRules(rs => rs.filter((_, idx) => idx !== i));
  const addRule = () => setAnRules(rs => rs.length < MAX_AN_RULES ? [...rs, { dim: "", values: new Set() }] : rs);

  const toggleExclude = (dim, value) => {
    setAnExclusions(ex => {
      const set = new Set(ex[dim] || []);
      if (set.has(value)) set.delete(value); else set.add(value);
      return { ...ex, [dim]: set };
    });
  };

  const setExcludeAll = (dim, values) => {
    setAnExclusions(ex => ({ ...ex, [dim]: new Set(values.map(v => v.value)) }));
  };

  const clearExcludeForDim = (dim) => {
    setAnExclusions(ex => {
      const next = { ...ex };
      delete next[dim];
      return next;
    });
  };

  const allExcludeValues = useMemo(() => expandedExcludeDim ? dimensionValues(ads, expandedExcludeDim).slice().sort((a, b) => String(a.value).localeCompare(String(b.value))) : [], [ads, expandedExcludeDim]);
  const excludeDimValues = useMemo(() => allExcludeValues.slice(0, 100), [allExcludeValues]);

  // Dims actually used (non-empty)
  const activeDims = anRules.map(r => r.dim).filter(Boolean);
  const usedDims = new Set(activeDims);
  // Each row's value list only shows values found in ads that pass the rows above it
  // (e.g. pick Angle = Joint and Sub-Angle only lists Joint sub-angles).
  const scopedAds = useMemo(() => {
    const out = []; let cur = ads;
    for (const r of anRules) {
      out.push(cur);
      if (r.dim && r.values?.size) cur = cur.filter(a => r.values.has(a[r.dim] ?? "(untagged)"));
    }
    return out;
  }, [ads, anRules]);

  return (
    <div>
      <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", marginBottom: 16 }}>
        <ViewBar viewOf={viewOf} applyView={applyView} encodeView={encodeView} />
        <h3 style={{ fontSize: 13, fontWeight: 700, color: "#1F2937", margin: "0 0 10px" }}>Concept Analysis</h3>

        {/* Rule rows */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {anRules.map((rule, i) => (
            <div key={i} style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <span style={{ width: 20, color: "#9CA3AF", fontSize: 12, textAlign: "center" }}>{i + 1}</span>
              <select value={rule.dim} onChange={e => setRuleDim(i, e.target.value)}
                style={{ padding: "6px 10px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12, minWidth: 160, background: "#fff" }}>
                <option value="">Pick dimension…</option>
                {Object.entries(ALL_DIMS_LABELS).map(([k, lbl]) => {
                  const disabled = usedDims.has(k) && k !== rule.dim;
                  return <option key={k} value={k} disabled={disabled}>{lbl}{disabled ? " (used)" : ""}</option>;
                })}
              </select>
              <span style={{ color: "#9CA3AF" }}>›</span>
              <ValuePicker
                ads={scopedAds[i]}
                dim={rule.dim}
                selected={rule.values}
                onToggle={v => toggleRuleValue(i, v)}
                onClear={() => clearRuleValues(i)}
              />
              <button onClick={() => removeRule(i)} title="Remove row"
                style={{ border: "none", background: "transparent", color: "#9CA3AF", cursor: "pointer", fontSize: 16, padding: 4 }}>🗑</button>
            </div>
          ))}
        </div>

        {anRules.length < MAX_AN_RULES && (
          <button onClick={addRule} style={{ marginTop: 10, padding: "6px 12px", border: "1px dashed #D1D5DB", background: "#fff", borderRadius: 6, cursor: "pointer", fontSize: 12, fontWeight: 600, color: "#1F5FD0" }}>+ Add dimension</button>
        )}

        {/* Controls row */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12, alignItems: "end", marginTop: 12, paddingTop: 12, borderTop: "1px solid #E5E7EB" }}>
          <div>
            <label style={{ fontSize: 11, color: "#6B7280", fontWeight: 600, display: "block", marginBottom: 4 }}>CHART METRIC</label>
            <select value={anMetric} onChange={e => setAnMetric(e.target.value)} style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12 }}>
              {Object.entries(METRIC_MAP).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </div>
          <div>
            <label style={{ fontSize: 11, color: "#6B7280", fontWeight: 600, display: "block", marginBottom: 4 }}>MIN SPEND</label>
            <select value={anMinSpend} onChange={e => setAnMinSpend(+e.target.value)} style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12 }}>
              <option value={0}>None</option>
              <option value={1000}>$1K+</option>
              <option value={10000}>$10K+</option>
              <option value={50000}>$50K+</option>
              <option value={100000}>$100K+</option>
            </select>
          </div>
          <div>
            <label style={{ fontSize: 11, color: "#6B7280", fontWeight: 600, display: "block", marginBottom: 4 }}>TOP N (top level)</label>
            <select value={anTopN} onChange={e => setAnTopN(+e.target.value)} style={{ width: "100%", padding: "6px 8px", borderRadius: 6, border: "1px solid #D1D5DB", fontSize: 12 }}>
              <option value={10}>Top 10</option>
              <option value={20}>Top 20</option>
              <option value={50}>Top 50</option>
              <option value={200}>Top 200</option>
            </select>
          </div>
          <div style={{ fontSize: 11, color: "#6B7280" }}>
            <strong style={{ color: "#171512" }}>{analysisTree.length}</strong> top-level groups
          </div>
        </div>

        {/* Exclude values section (kept as secondary tool) */}
        <div style={{ marginTop: 12, borderTop: "1px solid #E5E7EB", paddingTop: 12 }}>
          <label style={{ fontSize: 11, color: "#6B7280", fontWeight: 600, display: "block", marginBottom: 6 }}>EXCLUDE VALUES (secondary filter)</label>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {Object.keys(ALL_DIMS_LABELS).map(k => {
              const excluded = anExclusions[k]?.size || 0;
              return (
                <button key={k} onClick={() => setExpandedExcludeDim(expandedExcludeDim === k ? null : k)} style={{
                  padding: "4px 10px", border: "1px solid #D1D5DB", borderRadius: 5, cursor: "pointer",
                  fontSize: 11, fontWeight: 600,
                  background: expandedExcludeDim === k ? "#fef3c7" : "#fff",
                  color: excluded > 0 ? "#c2410c" : "#6B7280",
                }}>{ALL_DIMS_LABELS[k]}{excluded > 0 && ` (−${excluded})`}</button>
              );
            })}
            {Object.values(anExclusions).some(s => s.size > 0) &&
              <button onClick={() => setAnExclusions({})} style={{ fontSize: 11, border: "none", background: "transparent", color: "#dc2626", cursor: "pointer", fontWeight: 600 }}>Clear all exclusions</button>
            }
          </div>
          {expandedExcludeDim && (() => {
            const excludedCount = anExclusions[expandedExcludeDim]?.size || 0;
            const allSelected = excludedCount >= allExcludeValues.length && allExcludeValues.length > 0;
            return (
              <div style={{ marginTop: 10, padding: 10, background: "#F9FAFB", borderRadius: 6, maxHeight: 280, overflowY: "auto" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
                  <div style={{ fontSize: 11, color: "#6B7280" }}>Check values to exclude from <strong>{ALL_DIMS_LABELS[expandedExcludeDim]}</strong>:</div>
                  <div style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                    <button
                      onClick={() => allSelected ? clearExcludeForDim(expandedExcludeDim) : setExcludeAll(expandedExcludeDim, allExcludeValues)}
                      style={{ padding: "3px 10px", border: "1px solid #D1D5DB", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 10, fontWeight: 600, color: "#1F2937" }}>
                      {allSelected ? "Deselect all" : `Select all (${allExcludeValues.length})`}
                    </button>
                    {excludedCount > 0 && !allSelected && (
                      <button onClick={() => clearExcludeForDim(expandedExcludeDim)}
                        style={{ padding: "3px 10px", border: "1px solid #fecaca", background: "#fff", borderRadius: 4, cursor: "pointer", fontSize: 10, fontWeight: 600, color: "#dc2626" }}>
                        Clear ({excludedCount})
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 4 }}>
                  {excludeDimValues.map(v => (
                    <label key={v.value} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, cursor: "pointer" }}>
                      <input type="checkbox" checked={anExclusions[expandedExcludeDim]?.has(v.value) || false} onChange={() => toggleExclude(expandedExcludeDim, v.value)} />
                      <span style={{ fontFamily: "ui-monospace, monospace", fontSize: 10 }}>{v.value}</span>
                      <span style={{ color: "#9CA3AF", fontSize: 10 }}>({v.n})</span>
                    </label>
                  ))}
                </div>
                {allExcludeValues.length > excludeDimValues.length && (
                  <div style={{ marginTop: 8, fontSize: 10, color: "#9CA3AF", textAlign: "center" }}>
                    Showing {excludeDimValues.length} of {allExcludeValues.length} values — "Select all" applies to every value.
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>

      {activeDims.length > 0 && (
        <>
          <SpendMix tree={analysisTree} dims={activeDims} labels={ALL_DIMS_LABELS} baselineNc={BASELINE.ncroas}
            onAds={(name, rows) => openModal(name, `${rows.length} creatives`, rows)} />
          <div style={{ background: "#fff", borderRadius: 10, padding: 16, border: "1px solid #E5E7EB", overflowX: "auto" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <h3 style={{ fontSize: 13, fontWeight: 600, margin: 0, color: "#1F2937" }}>Breakdown</h3>
              {[["Tendency", tendency, setTendency, prevInfo ? `vs previous period ${prevInfo.label}${prevInfo.empty ? " (no data)" : ""}` : "pick a date range (spend in period) to compare"],
                ["Timeline view", timeline, setTimeline, "expand any row to see it day by day"]].map(([label, on, set, hint]) => (
                <label key={label} title={hint} style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: "#1F2937", cursor: "pointer" }}>
                  <span onClick={() => set(!on)} style={{ width: 30, height: 16, borderRadius: 8, background: on ? "#1F5FD0" : "#D1D5DB", position: "relative", transition: "background .15s" }}>
                    <span style={{ position: "absolute", top: 2, left: on ? 16 : 2, width: 12, height: 12, borderRadius: 6, background: "#fff", transition: "left .15s" }} />
                  </span>
                  <span onClick={() => set(!on)}>{label}</span>
                </label>
              ))}
              {tendency && prevInfo && <span style={{ fontSize: 11, color: "#9CA3AF" }}>change vs {prevInfo.label}</span>}
              {tendency && !prevInfo && <span style={{ fontSize: 11, color: "#b91c1c" }}>pick a date range at the top to compare periods</span>}
            </div>
            <p style={{ fontSize: 11, color: "#9CA3AF", margin: "0 0 10px" }}>Click a row to expand to the next dimension. Click a leaf row to see ad-level data.</p>
            <TreeTable
              nodes={analysisTree}
              dimLabels={activeDims.map(d => ALL_DIMS_LABELS[d])}
              onLeafClick={(node, path) => openModal(path.replaceAll("\u241F", " › "), `${node.agg.count} ads · Spend ${fmt(node.agg.spend)}`, node.ads)}
              onDaily={(node, path) => openModal(path.replaceAll("\u241F", " › "), `${node.agg.count} ads · Spend ${fmt(node.agg.spend)}`, node.ads, "daily")}
              tendency={tendency && !!prevInfo} prevMap={prevInfo?.map} timeline={timeline} days={days} range={range}
            />
          </div>
        </>
      )}
    </div>
  );
}


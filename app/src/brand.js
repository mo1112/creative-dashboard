// Which brand this page shows: ?brand=2 in the address, else the last one opened in this browser.
const pick = () => {
  const q = new URLSearchParams(window.location.search).get("brand");
  if (/^\d$/.test(q || "")) return q;
  try { const v = localStorage.getItem("cb_brand"); if (/^\d$/.test(v || "")) return v; } catch {}
  return "1";
};
export const BRAND = pick();
// Saved settings are kept per brand; brand 1 keeps the names it always had.
export const bk = (k) => (BRAND === "1" ? k : `${k}:${BRAND}`);
export const brandFile = (b) => (b === "1" ? "latest.json" : `brand${b}.json`);
export function goToBrand(b) {
  try { localStorage.setItem("cb_brand", b); } catch {}
  const u = new URL(window.location.href);
  u.searchParams.set("brand", b);
  u.hash = "";
  window.location.assign(u.toString());
}

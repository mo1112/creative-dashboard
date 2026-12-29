# Creative Performance Dashboard

A password-protected creative dashboard for one brand's Meta ads, hosted free on GitHub Pages and refreshed about every 4 hours from Triple Whale.

**Tabs:** Overview (daily/weekly/monthly metrics), Attribution (campaign → ad set → ad), Win Rate, Angles, Triggers, Concepts, ICP, Formats, Mechanisms, NVP Buckets (share of spend at 60%+, 50-59%, 40-49% and under 40% new visitors, day by day, with each bucket's spend, NC ROAS and top 5 ads), Breakdowns, Analysis (multi-level pivot), Data Clean Up (merge messy tag values). A product filter at the top applies to every tab. There's also an in-dashboard ad player and Ads Manager links.

**Numbers (they match Triple Whale's Attribution page exactly; `scripts/verify_tw.py` and `scripts/verify_app_tw.py` check it):**
- Spend, impressions and clicks are Meta's, through Triple Whale. Clicks is Triple Whale's Clicks column (all clicks).
- Revenue, purchases, ROAS, CPA and every new-customer figure are Triple Whale's pixel numbers: Triple Attribution, with the same attribution window as the Attribution page (`attribution_window` in config.json, default `1_day`). Meta ROAS is what Meta itself reports.
- New-visitor % counts distinct people, as Triple Whale does: one person who came back on three days, or through two ads, is one visitor. The data ships anonymous visitor rows from Triple Whale's `sessions_table`, and the app counts them for whatever ads, filters and dates are in view (`app/src/visitors.js`). Visitor counts are never added up across days or ads.
- All of the shop's Meta ad accounts are included. Rows Triple Whale could not tie to an ad are kept (its "(not set)" row), so totals match.
- Copies and renamed ads of the same video or image roll up into one creative.

**Tags:** the ClickUp card's tags win for our own ads (the T-### task id in the ad name), then hand labels from watching the video, then what the names say. The product is the one the landing page sells; the concept is the pain point that product treats. Brand words for these rules live in config.json (`task_tags`, `product_pages`, `concept_from_product`, `renames`).

## How it works

```
GitHub Actions (every ~4h)
  scripts/fetch_data.py    Triple Whale SQL API → public/data/latest.json  (ad names parsed by scripts/naming.py)
  scripts/encrypt_data.py  AES-GCM with DASHBOARD_PASSWORD → only ciphertext is published
  app/ (React + Vite)      built and copied next to the data → GitHub Pages
```

The data is never committed. If a refresh fails, the last published data is kept.

## Repo secrets

| Secret | What |
|---|---|
| `TW_API_KEY` | Triple Whale API key for the shop. Create it at app.triplewhale.com → Settings → API Keys with read scopes (Summary Page, Pixel Attribution). |
| `DASHBOARD_PASSWORD` | The password the team types to open the page. |
| `DASHBOARD_CONFIG` | The contents of `config.json`. It's kept out of the repo. |
| `DASHBOARD_EXTRA` | Optional. Plain JSON laid over the main config: `task_sheet` and `card_list` (link each task number to its ClickUp card through the brief doc), `card_strategists`, `card_formats`, `product_pages`, `task_fallback`. |
| `BRAND2_CONFIG` | Optional. The config of a second brand, shown by the brand switcher. |
| `CLICKUP_TOKEN` | Optional. Reads the cards' tags on every refresh. |

## config.json

```json
{
  "name": "Brand Name",
  "shop": "your-store.myshopify.com",
  "business_ids": {"<ad account id>": "<business manager id>"},
  "labels": {"icp": "Audience"},
  "naming": {
    "source": "ad",
    "separator": "_",
    "slots": ["creative_no", "product", "angle", "concept", "icp", "format", "strategist", "editor"],
    "min_slots": 6,
    "key_slot": "creative_no",
    "aliases": {"strategist": {"jd": "John Doe"}}
  }
}
```

- **`shop`:** the Triple Whale shop id, which is the store's `.myshopify.com` domain.
- **`business_ids`** (optional): makes Ads Manager links open inside the right Business Manager.
- **`labels`** (optional): renames a field in the UI.
- **`naming`:** maps the brand's ad-name convention to dashboard fields.
  - Slot names you can use: `creative_no, product, angle, sub_angle, concept, icp, script, format, mechanism, awareness_stage, funnel, strategist, editor, hook, batch, landing_page`. Use `-` to skip a slot.
  - If one separator can't describe the convention, rewrite `parse()` in `scripts/naming.py`.

## Two brands

Brand 1 uses the config above and publishes `data/latest.json`. Setting `BRAND2_CONFIG` (locally `config2.json`) adds a second brand in `data/brand2.json`, with the same password, tabs and Triple Whale key. The switcher at the top reloads the page on the other brand (`?brand=2` links straight to it); filters and saved views are kept per brand.

- Each brand refreshes on its own. When one fails, it keeps its last data and the page shows a red "These numbers are old" banner with the reason (`data/brands.json`, encrypted like the rest).
- Pulls over the API's limits (50,000 rows or 10 MB) split themselves (`whole()` in `fetch_data.py`).
- Extra config keys: `history_start` (first day to show), `page_concepts` (landing page regex → concept, used when the ad name has none), and `naming.custom: "id-anchored"` for names built around a card id (see `scripts/naming.py`).
- Visitor counts are exact. Triple Whale's own page estimates them on big date ranges, so it can differ by up to about 1%.

## Local commands

```bash
python3 scripts/sample_data.py                 # made-up data, no key needed
python3 scripts/fetch_data.py --check          # test key + shop (yesterday's Meta spend per account)
python3 scripts/fetch_data.py --names 60       # top ad names + whether they parse
python3 scripts/fetch_data.py                  # real refresh → public/data/latest.json
python3 scripts/verify_tw.py                   # data vs Triple Whale: account, campaign, ad set, ad, 5 ranges
python3 scripts/verify_app_tw.py               # the app's own totals vs Triple Whale
                                               # add --brand 2 to fetch or verify the second brand
```

For local runs, put `TW_API_KEY=...` in `.env` and the config in `config.json`. Both are gitignored.

To preview locally (with sample or real data), run:

```bash
cd app && npm install && npm run build && cp -R dist/. ../public/ && python3 -m http.server 8000 -d ../public
```

Then open http://localhost:8000. Local data isn't encrypted, so there's no password prompt.

## Upkeep

- GitHub pauses scheduled workflows after 60 days without a commit. Push any small commit, or re-enable the workflow under Actions.
- If the naming convention changes, update `naming` in `config.json`, then run `gh secret set DASHBOARD_CONFIG < config.json` and re-run the workflow.

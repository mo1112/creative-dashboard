"""New-visitor counts for days when Triple Whale refuses the visitor-level table (sessions_table).

It still gives finished counts: distinct visitors of each ad, and of the whole account, over any date range,
each person counted once. (Not for a group of ads: any query that names or groups ads adds the ads up, so
someone who came through two of them counts twice.) Asking for the ranges [s .. D] for several start days s tells
how many of day D's visitors were last seen in each earlier stretch. How much the ads of one topic (Concept)
share visitors is learnt from the last exact week. From that this module writes stand-in visitor rows for day D:
anonymous numbers, not real people, arranged so that distinct counts come out as Triple Whale's. The account and
single ads land on its figures; groups of ads are close estimates."""
import random
from bisect import bisect_right
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta


def start_days(first, d):
    """Start days to ask for: every day of the last 7, then wider steps back to the first day shown."""
    d0, f0, out = date.fromisoformat(d), date.fromisoformat(first), []
    for k in [*range(0, 8), 10, 13, 20, 29, 44, 59, 89, 119]:
        s = d0 - timedelta(days=k)
        if s < f0:
            break
        out.append(s.isoformat())
    return sorted({first, *out})


def ask(run, meta, starts, d, workers=6):
    """{"ad"|"all": {start: {key: (new, visitors)}}} for the ranges start..d."""
    ad = "if(toString(ad_id) IN ('', '0', '(not set)'), '', toString(ad_id)) AS k, "
    def one(job):
        kind, s = job
        rows = run(f"SELECT {ad if kind == 'ad' else ''}sum(new_visitors) AS nv, sum(unique_visitors) AS vis FROM pixel_joined_tvf() "
                   f"WHERE {meta} AND event_date BETWEEN '{s}' AND '{d}' {'GROUP BY k' if kind == 'ad' else ''}", s, d)
        return kind, s, {str(r.get("k", "all")): (int(float(r["nv"] or 0)), int(float(r["vis"] or 0))) for r in rows}
    out = {"ad": {}, "all": {}}
    with ThreadPoolExecutor(workers) as pool:
        for kind, s, v in pool.map(one, [(k, s) for s in starts for k in out]):
            out[kind][s] = v
    return out


def split(counts, key, starts, last):
    """How many of the last day's visitors were last seen in each stretch between start days, and how many never."""
    seen_days = sorted(last.values())
    u = [counts[s].get(key, (0, 0))[1] - (len(seen_days) - bisect_right(seen_days, s) + seen_days.count(s) if seen_days else 0) for s in starts[:-1]]
    total = counts[starts[-1]].get(key, (0, 0))[1]
    u.append(total)
    for i in range(len(u) - 2, -1, -1):   # big counts are rounded; the short ranges, asked last, are exact
        u[i] = max(0, min(u[i], u[i + 1]))
    c = Counter({i: u[i + 1] - u[i] for i in range(len(u) - 1)})
    over = sum(c.values()) - total
    for i in sorted(c):   # rounding noise: never more returning people than visitors
        if over <= 0:
            break
        cut = min(over, c[i]); c[i] -= cut; over -= cut
    return c, total - sum(c.values()), total


class Rebuilder:
    """Holds the history (who was last seen when, per ad, per topic, overall) and adds one day at a time."""

    def __init__(self, rows, topics, learn_to=None):
        self.topics, self.rng, self.next = topics, random.Random(11), 0
        self.ad, self.topic, self.all = defaultdict(dict), defaultdict(dict), {}
        by = defaultdict(list)
        for r in rows:
            by[r["d"][:10]].append(r)
            if isinstance(r["v"], int):
                self.next = max(self.next, r["v"])
        self.sum, self.uniq = defaultdict(lambda: [0, 0]), defaultdict(lambda: [0, 0])   # [new, visitors]: ads added up, and distinct
        self.lags = defaultdict(Counter)   # topic: days since its visitors last came through the topic
        learn = {d for d in sorted(by) if not learn_to or d <= learn_to}
        learn = set(sorted(learn)[-7:])
        for d in sorted(by):
            if d in learn:
                self.learn(d, by[d])
            for r in by[d]:
                self.note(d, r["ad"], r["v"])

    def learn(self, d, rows):
        ads, tops = defaultdict(dict), defaultdict(dict)
        for r in rows:
            for g, k in ((ads, r["ad"]), (tops, self.topics.get(r["ad"], "-"))):
                g[k][r["v"]] = g[k].get(r["v"], 0) | (1 if r["nw"] else 0)
        for a, vs in ads.items():
            x = self.sum[self.topics.get(a, "-")]; x[0] += sum(vs.values()); x[1] += len(vs)
        d0 = date.fromisoformat(d)
        for t, vs in tops.items():
            x = self.uniq[t]; x[0] += sum(vs.values()); x[1] += len(vs)
            for v in vs:
                p = self.topic[t].get(v)
                if p is not None:
                    self.lags[t][(d0 - date.fromisoformat(p)).days] += 1

    def topic_day(self, t, d, added, at, starts):
        """Estimated (new, visitors, {stretch: visitors last seen there}) of a topic on day d."""
        s, u = self.sum[t], self.uniq[t]
        new = round(added[0] * (u[0] / s[0] if s[0] else 1)); vis = round(added[1] * (u[1] / s[1] if s[1] else 1))
        back = Counter(); d0 = date.fromisoformat(d)
        for lag, k in self.lags[t].items():
            p = (d0 - timedelta(days=lag)).isoformat()
            if p >= starts[0]:
                back[at(p)] += k * vis / max(1, u[1])
        return new, vis, Counter({i: round(k) for i, k in back.items()})

    def note(self, d, a, v):
        self.ad[a][v] = d; self.topic[self.topics.get(a, "-")][v] = d; self.all[v] = d

    def day(self, d, starts, got):
        rng, T = self.rng, lambda a: self.topics.get(a, "-")
        at = lambda p: bisect_right(starts, p) - 1
        def new_id():
            self.next += 1
            return self.next
        gone, _, total = split(got["all"], "all", starts, self.all)
        n_new = got["all"][starts[-1]].get("all", (0, 0))[0]
        out, used, in_topic = [], {}, defaultdict(set)
        def put(a, v, new):
            if v not in used:
                p = self.all.get(v)
                if p is not None:
                    gone[at(p)] -= 1
                used[v] = new
            in_topic[T(a)].add(v); out.append((a, v, new))
        today = {a: x for a, x in got["ad"][starts[-1]].items() if x[1] > 0}
        news, olds = defaultdict(list), defaultdict(list)
        for a in sorted(today, key=lambda a: -today[a][1]):
            back, never, _ = split(got["ad"], a, starts, self.ad[a])
            pool = defaultdict(list)
            for v, p in self.ad[a].items():
                pool[at(p)].append(v)
            fresh = min(never, today[a][0]); extra = today[a][0] - fresh
            for i, k in back.items():
                c = pool[i]; rng.shuffle(c)
                c.sort(key=lambda v: 0 if v in used or gone[at(self.all[v])] > 0 else 1)
                for v in c[:k]:
                    put(a, v, 1 if extra > 0 else 0); extra -= 1
                never += max(0, k - len(c))
            news[T(a)] += [a] * fresh; olds[T(a)] += [a] * (never - fresh)
        added = defaultdict(lambda: [0, 0])
        for a, x in today.items():
            added[T(a)][0] += x[0]; added[T(a)][1] += x[1]
        est = {t: self.topic_day(t, d, x, at, starts) for t, x in added.items()}
        size = {t: x[1] for t, x in est.items()}
        order = sorted({T(a) for a in today}, key=lambda t: -size.get(t, 0))
        t_new = {t: est[t][0] for t in order}
        made = []
        for j, t in enumerate(order):   # people new to the site
            slots = news[t]; rng.shuffle(slots); mine = []
            for a in slots:
                left = sum(t_new[x] for x in order[j:]) - len(mine); spare = n_new - len(made)
                if mine and len(mine) >= t_new[t]:
                    v = rng.choice(mine)
                else:
                    if made and (spare <= 0 or rng.random() > spare / max(1, left)):
                        v = rng.choice(made)
                    else:
                        v = new_id(); made.append(v)
                    mine.append(v)
                put(a, v, 1)
        for j, t in enumerate(order):   # people who were here before, but not through this ad
            slots = olds[t]; rng.shuffle(slots)
            _, t_total, back = est[t]
            for v in in_topic[t]:
                p = self.topic[t].get(v)
                if p is not None:
                    back[at(p)] -= 1
            pool = defaultdict(list)
            for v, p in self.topic[t].items():
                if v not in in_topic[t] and back[at(p)] > 0:
                    pool[at(p)].append(v)
            supply, room = [], gone.copy()
            for i, k in back.items():
                if k > 0:
                    c = pool[i]; rng.shuffle(c)
                    c.sort(key=lambda v: 0 if v in used or room[at(self.all[v])] > 0 else 1)
                    supply += c[:k]
            need = max(0, t_total - len(in_topic[t] | set(supply)))
            rest = max(0, total - len(used | dict.fromkeys(supply)))
            wait = sum(max(0, size.get(x, 0) - len(in_topic[x])) for x in order[j:])
            k_new = min(need, round(need * min(1, rest / max(1, wait))))
            for v in supply:
                if v not in used and self.all.get(v) is not None:
                    room[at(self.all[v])] -= 1
            quota = [i for i, k in room.items() if k > 0 for _ in range(k)]; rng.shuffle(quota); quota = quota[:k_new]
            want, seen = set(quota), defaultdict(list)
            taken = set(supply)
            for v, p in self.all.items():
                if at(p) in want and v not in used and v not in taken and v not in self.topic[t]:
                    seen[at(p)].append(v)
            for i in quota:
                supply.append(seen[i].pop(rng.randrange(len(seen[i]))) if seen[i] else new_id())
            supply += [new_id() for _ in range(k_new - len(quota))]
            other = [v for v in used if v not in in_topic[t] and v not in taken]; rng.shuffle(other)
            supply += other[:need - k_new]; rng.shuffle(supply)
            known = list(in_topic[t]) or list(used) or [new_id()]
            for a in slots:
                put(a, supply.pop() if supply else rng.choice(known), 0)
        for a, v, _ in out:
            self.note(d, a, v)
        return out

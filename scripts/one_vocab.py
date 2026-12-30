"""One set of labels per column, for a brand whose ads have been watched (config "tidy").

Labels read from ad names use other words than the labels from watching, so the same idea lands in two rows.
Here a name label is converted only where the config says the match is clear; otherwise the ad says "Not watched".
ICPs written many ways are folded into sex, age and the groups the config lists."""
import re

SEEN_ONLY = ("angle", "sub_angle", "script", "mechanism", "awareness_stage")
NOT = "Not watched"


def icp_of(text, groups):
    """'Black Men 45-70' -> 'Black men 40+'. Config groups (condition, state of mind) are tried first."""
    if not text or text == "Statics":
        return None
    t = " " + re.sub(r"[^a-z0-9+]+", " ", text.lower()) + " "
    for pat, label in groups:
        if re.search(pat, t):
            return label
    men, women = re.search(r" (men|man|male|males) ", t), re.search(r" (women|woman|female|females|wives) ", t)
    who = "Men and women" if men and women else "Men" if men else "Women" if women else \
        "Adults" if re.search(r" (adults?|people|person|folks|americans|broad) ", t) else None
    race = "Black" if re.search(r" (black|african) ", t) else "White" if " white " in t else None
    ages = [int(x) for x in re.findall(r"(?<!\d)([2-8]\d)(?!\d)", t)]
    age = f" {min(min(ages) // 10 * 10, 60)}+" if ages else ""
    if not who and not race and not age:
        return "Other"
    who = who or "Adults"
    return (f"{race} {who.lower()}" if race else who) + age


def tidy(ads, c):
    """Changes the records in place. Does nothing for a brand without "tidy" in its config. Safe to run twice."""
    t, w = c.get("tidy"), c.get("watched_tags") or {}
    if not t or not w:
        return
    vocab = {f: set(v) for f, v in zip(w["fields"], w["vocab"])}
    conv = t.get("convert") or {}
    for a in ads:
        for k in ("concept", "format", *SEEN_ONLY):
            v = a.get(k)
            v = (conv.get(k) or {}).get(v, v)
            if k in SEEN_ONLY and v not in vocab.get(k, ()):
                v = NOT
            if k == "format" and v not in vocab.get(k, ()) and v not in ("Static", "Dynamic"):
                v = NOT
            a[k] = v
        raw = a.get("icp_raw") or a.get("icp")
        a["icp_raw"], a["icp"] = raw, icp_of(raw, t.get("icp_groups") or [])

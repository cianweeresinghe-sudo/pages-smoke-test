#!/usr/bin/env python3
"""Build bus/routes.json from londonbusroutes.net's operational details page.

Keeps only a few derived facts per route (deck, power, length, doors,
frequencies, buses in service) and credits the source. Run it now and then:

    python3 bus/tools/build_routes.py bus/routes.json
"""
import html, json, re, sys, urllib.request
from datetime import datetime, timezone

SRC = "http://www.londonbusroutes.net/details.htm"
ROUTE = re.compile(r"^\s{0,3}([A-Z]{0,3}\d{1,3}[A-Z]?|[A-Z]{1,3})\s{1,4}(\S.*)$")

DOUBLE = re.compile(r"enviro\s?400|e40|gemini|streetdeck|s'tdeck|metrodecker|new bus for london|"
                    r"evoseti|\bb5l|\bbd11|\bb12|\bdd\b|vicinity|scania n2", re.I)
SINGLE = re.compile(r"enviro\s?[12]00|e[12]0|ie-tram|dart|solo|streetlite|metrocity|versa|kite|d8ur|\bd9|"
                    r"citaro|\bb8|\bsd\b|e200|mellor|optare", re.I)
ELECTRIC = re.compile(r"\bEV\b|ie-tram|electroliner|\bBYD|metrodecker|EV\b|bzl|kite|switch|yutong|"
                      r"e400ev|electric|\bbe\b|ebus|hydrogen", re.I)
TRAM = re.compile(r"CR4000|Variobahn|Flexity", re.I)
FREQ = re.compile(r"\d{1,3}(-\d{1,3})?\*?")
HYBRID = re.compile(r"B5LH|E40H|Enviro400H|E20H|hybrid|new bus for london|evoseti", re.I)


def describe(vtype, notes):
    deck = "double" if DOUBLE.search(vtype) else "single" if SINGLE.search(vtype) else ""
    blob = vtype + " " + " ".join(notes)
    power = "electric" if ELECTRIC.search(vtype) else "hybrid" if HYBRID.search(blob) else "diesel"
    if "hydrogen" in blob.lower():
        power = "hydrogen"
    m = re.search(r"(\d{1,2}\.\d)m", vtype)
    d = re.search(r"\b([123])D\b", vtype)
    return {"type": vtype.rstrip("*§ "), "deck": deck, "power": power,
            "length": float(m.group(1)) if m else None, "doors": int(d.group(1)) if d else None}


def parse(text):
    routes, cur = {}, None
    for raw in text.split("\n"):
        line = raw.rstrip()
        if not line.strip() or line.startswith("----") or line.lstrip().startswith(("Rte", "nr.")):
            continue
        m = ROUTE.match(line)
        if m and len(line) > 60 and re.search(r"\d{2}/\d{2}/\d{2}", line):
            num, rest = m.group(1), line[5:]
            vtype = line[5:35].strip()
            tail = line[35:].split()
            # tail: garage, PVR, km, mi, minutes, mon-sat freq, sunday freq, evening freq, date, ...
            cur = {"route": num, "vehicles": [vtype], "notes": []}
            if num in routes or TRAM.search(vtype):
                cur = None
                continue
            pv = re.match(r"\d+", tail[1]) if len(tail) > 1 else None
            if pv:
                cur["pvr"] = int(pv.group())
            if len(tail) > 4 and re.fullmatch(r"\d{1,3}-\d{1,3}", tail[4]):
                cur["mins"] = tail[4]
                fq = []
                for t in tail[5:8]:
                    if not FREQ.fullmatch(t):
                        break
                    fq.append(t.rstrip("*"))
                if fq:
                    cur["freq"] = dict(zip(("day", "sun", "eve"), fq))
            routes[num] = cur
            continue
        if cur is None:
            continue
        s = line.strip()
        # a continuation line naming another vehicle type sits in the vehicle-type column
        if raw.startswith("     ") and not s.startswith("*") and re.search(r"\b[123]D\b", line[5:36]):
            cur["vehicles"].append(line[5:35].strip())
        elif s.startswith("*") or s[:1].isalpha():
            cur["notes"].append(s.lstrip("* ").strip())
    out = {}
    for num, r in routes.items():
        main = describe(r["vehicles"][0], r["notes"])
        alts = [describe(v, [])["deck"] for v in r["vehicles"][1:]]
        rec = {k: v for k, v in main.items() if v not in (None, "")}
        if any(a and a != main["deck"] for a in alts):
            rec["mixed"] = True
        for k in ("pvr", "mins", "freq"):
            if k in r:
                rec[k] = r[k]
        out[num] = rec
    return out


def main(dest):
    req = urllib.request.Request(SRC, headers={"User-Agent": "Mozilla/5.0 (nextbus route-facts builder)"})
    page = urllib.request.urlopen(req, timeout=60).read().decode("latin-1")
    when = re.search(r"Information correct to ([0-9]{1,2} \w+ \d{4})", page)
    text = "\n".join(html.unescape(re.sub(r"<[^>]+>", "", p))
                     for p in re.findall(r"<pre[^>]*>(.*?)</pre>", page, re.S | re.I))
    routes = parse(text)
    data = {"source": "londonbusroutes.net", "sourceUrl": SRC,
            "sourceDate": when.group(1) if when else None,
            "built": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "routes": routes}
    with open(dest, "w") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"{len(routes)} routes -> {dest}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "routes.json")

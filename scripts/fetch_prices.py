#!/usr/bin/env python3
"""Actualiza prices.json. La lista de símbolos NO está en el repositorio: llega en la
variable de entorno PRICE_SYMBOLS (secreto del repo) como JSON {id_neutro: config}.

Config por id (todas las claves opcionales):
  "ft":  "equities:<TICKER>:<MERCADO>" | "etfs:<TICKER>:<MERCADO>:EUR" | "funds:<ISIN>:EUR"   (tearsheet de FT)
  "qf":  "fondos:<ISIN>" | "planes:<código DGS>"                            (ficha de Quefondos)
  "order": ["qf","ft"]   orden de fuentes (por defecto qf y luego ft)
  "hist": true            guarda historial de cierres (para la regla de pólvora seca)
En prices.json solo aparecen los ids neutros (p1, p2…), nunca los símbolos.
"""
import json, os, re, sys, time, datetime, urllib.request, urllib.parse, html

UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", "Accept-Language": "es-ES,es;q=0.9,en;q=0.8"}
OUT = os.environ.get("PRICES_OUT", "prices.json")
MONTHS = {m: i + 1 for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])}

def get(url, tries=3):
    last = None
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:  # noqa
            last = e; time.sleep(2 + 3 * i)
    raise last

def num(s):
    s = s.strip().replace("\u00a0", "")
    if "," in s and "." in s: s = s.replace(",", "")          # 1,234.56 (FT)
    elif "," in s: s = s.replace(".", "").replace(",", ".")    # 1.234,56 (es)
    return float(s)

def ft(spec):
    kind, sym = spec.split(":", 1)
    page = get("https://markets.ft.com/data/%s/tearsheet/summary?s=%s" % (kind, urllib.parse.quote(sym, safe=":")))
    m = re.search(r'mod-ui-data-list__value">([\d.,]+)<', page)
    c = re.search(r"Price \(([A-Z]{3})\)", page)
    d = re.search(r"as of ([A-Z][a-z]{2}) (\d{1,2}) (\d{4})", page)
    if not m or not c: raise ValueError("FT: sin precio")
    price, cur = num(m.group(1)), c.group(1)
    if cur == "GBX": price, cur = price / 100, "GBP"
    date = "%s-%02d-%02d" % (d.group(3), MONTHS[d.group(1)], int(d.group(2))) if d else datetime.date.today().isoformat()
    x = re.search(r"&quot;xid&quot;:&quot;(\d+)&quot;", page)
    return {"price": price, "currency": cur, "date": date, "source": "FT", "_xid": x.group(1) if x else None}

def ft_history(xid, days=420):
    end = datetime.date.today(); start = end - datetime.timedelta(days=days)
    url = "https://markets.ft.com/data/equities/ajax/get-historical-prices?startDate=%s&endDate=%s&symbol=%s" % (start.strftime("%Y/%m/%d"), end.strftime("%Y/%m/%d"), xid)
    h = json.loads(get(url)).get("html", "")
    rows = re.findall(r'hide-small-below">[A-Za-z]+, ([A-Za-z]+) (\d+), (\d{4})</span>.*?</td><td>[\d.,]+</td><td>[\d.,]+</td><td>[\d.,]+</td><td>([\d.,]+)</td>', h)
    out = {}
    for mon, dd, yy, close in rows:
        mi = MONTHS.get(mon[:3]);
        if mi: out["%s-%02d-%02d" % (yy, mi, int(dd))] = num(close)
    return out

def qf(spec):
    kind, code = spec.split(":", 1)
    page = get("https://www.quefondos.com/es/%s/ficha/index.html?isin=%s" % (kind, urllib.parse.quote(code)))
    m = re.search(r'Valor liquidativo: </span><span class="floatright">([\d.,]+) ([A-Z]{3})', page)
    d = re.search(r'Fecha: </span><span class="floatright">(\d{2})/(\d{2})/(\d{4})', page)
    if not m: raise ValueError("Quefondos: sin valor liquidativo")
    return {"price": num(m.group(1)), "currency": m.group(2), "date": "%s-%s-%s" % (d.group(3), d.group(2), d.group(1)) if d else datetime.date.today().isoformat(), "source": "Quefondos"}

def fx_usd_eur():
    try:
        j = json.loads(get("https://api.frankfurter.app/latest?from=USD&to=EUR"))
        return {"USDEUR": float(j["rates"]["EUR"]), "date": j.get("date"), "source": "Frankfurter (BCE)"}
    except Exception:
        t = get("https://data-api.ecb.europa.eu/service/data/EXR/D.USD.EUR.SP00.A?lastNObservations=1&format=csvdata")
        line = [l for l in t.strip().splitlines() if "USD" in l][-1].split(",")
        hdr = t.strip().splitlines()[0].split(",")
        rate = float(line[hdr.index("OBS_VALUE")]); date = line[hdr.index("TIME_PERIOD")]
        return {"USDEUR": 1 / rate, "date": date, "source": "BCE"}

def main():
    cfg = json.loads(os.environ.get("PRICE_SYMBOLS") or "{}")
    if not cfg: print("PRICE_SYMBOLS vacío"); sys.exit(1)
    try: old = json.load(open(OUT))
    except Exception: old = {}
    res = {"schema": 1, "updated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "prices": {}, "history": old.get("history", {}), "errors": {}}
    try: res["fx"] = fx_usd_eur()
    except Exception as e: res["fx"] = old.get("fx"); res["errors"]["fx"] = str(e)[:120]
    ok = 0
    for pid, c in sorted(cfg.items(), key=lambda kv: int(re.sub(r"\D", "", kv[0]) or 0)):
        order = c.get("order") or [k for k in ("qf", "ft") if k in c]
        got, errs, xid = None, [], None
        for src in order:
            try:
                got = (qf if src == "qf" else ft)(c[src]); xid = got.pop("_xid", None); break
            except Exception as e: errs.append("%s: %s" % (src, str(e)[:80]))
        if got and got["currency"] != "EUR":
            if got["currency"] == "USD" and res.get("fx"):
                got["orig"] = {"price": got["price"], "currency": "USD"}; got["price"] = round(got["price"] * res["fx"]["USDEUR"], 6); got["currency"] = "EUR"
            else: errs.append("divisa %s sin conversión" % got["currency"]); got = None
        if got: res["prices"][pid] = got; ok += 1
        elif pid in old.get("prices", {}): res["prices"][pid] = dict(old["prices"][pid], kept=True)
        if errs and not got: res["errors"][pid] = "; ".join(errs)
        if c.get("hist"):
            h = dict(res["history"].get(pid, []))
            try:
                if not xid and "ft" in c: xid = ft(c["ft"]).get("_xid")
                if xid: h.update(ft_history(xid))
            except Exception as e: res["errors"][pid + "_hist"] = str(e)[:120]
            if got: h[got["date"]] = got["price"]
            res["history"][pid] = sorted([[d, v] for d, v in h.items()])[-800:]
        time.sleep(1)
    json.dump(res, open(OUT, "w"), ensure_ascii=False, indent=1)
    print("precios: %d/%d  errores: %s" % (ok, len(cfg), ", ".join(sorted(res["errors"])) or "ninguno"))
    if ok == 0: sys.exit(2)

if __name__ == "__main__":
    main()

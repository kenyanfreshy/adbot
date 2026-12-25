"""
AdBot phone web app — a small JSON API plus an installable front end (web/).

Replaces the Streamlit screen with a real home-screen web app: full-screen on
iPhone/Android, its own icon, works one-handed. Same database and the same bot
logic as dlt_pipeline.py; nothing about the hourly job changes.

Run locally:   uvicorn web:app --reload          (needs APP_PASSWORD and MOTHERDUCK_TOKEN or DUCKDB_PATH)
On Render:     uvicorn web:app --host 0.0.0.0 --port $PORT   (see render.yaml)

Security
  * One password (APP_PASSWORD). A successful login sets a signed, HttpOnly,
    Secure, SameSite=Lax cookie valid for 30 days, so the home-screen app stays
    signed in. Changing APP_PASSWORD signs everyone out.
  * Failed logins are slowed down per client.
  * Every /api/* route except /api/login requires the cookie.
  * Ad/broker keys never reach the browser; Telegram is sent from the server.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import json
import os
import re
import threading
import time
from dataclasses import asdict
from decimal import Decimal
from pathlib import Path

from itsdangerous import BadSignature, SignatureExpired, TimestampSigner
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.middleware import Middleware
from starlette.middleware.gzip import GZipMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

import dlt_pipeline as bot
import trading_charts
from control import alerts as calerts
from control import budget as cbudget
from control import engine as ceng
from control import ingest as cingest
from control import metrics as cmetrics
from control import state as cstate
from control import status as cstatus
from control.channels import CHANNELS as CH_INFO
from control.channels import MANAGED
from revenue import compare as rev_compare
from revenue import registry as rev_registry
from revenue import store_check
from revenue.schema import SCHEMA as REV

ROOT = Path(__file__).parent
WEB = ROOT / "web"
COOKIE = "adbot_session"
SESSION_DAYS = 30
APPS = bot.APPS
CHANNELS = bot.CHANNELS

# --------------------------------------------------------------------------- #
# Database access (one shared connection, serialised; DuckDB connections aren't thread-safe)
# --------------------------------------------------------------------------- #
_db_lock = threading.Lock()
_con = None


def con():
    global _con
    if _con is None:
        _con = bot.connect()
    return _con


def rows(sql: str, params=None) -> list[dict]:
    """Run a query and return a list of dicts; a missing table returns []."""
    with _db_lock:
        try:
            cur = con().execute(sql, params or [])
            cols = [d[0] for d in cur.description] if cur.description else []
            return [dict(zip(cols, r)) for r in cur.fetchall()]
        except Exception as e:  # noqa: BLE001
            msg = str(e).lower()
            if "does not exist" in msg or "not found" in msg or "catalog error" in msg:
                return []
            raise


def execute(sql: str, params=None) -> None:
    with _db_lock:
        con().execute(sql, params or [])


def jsonable(v):
    if isinstance(v, (dt.datetime, dt.date)):
        return v.isoformat()
    if isinstance(v, float) and (v != v or v in (float("inf"), float("-inf"))):
        return None
    if hasattr(v, "item"):  # numpy scalars
        return v.item()
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (bytes, bytearray)):
        return v.decode("utf-8", "replace")
    return str(v)


def J(data, status=200):
    return JSONResponse(json.loads(json.dumps(data, default=jsonable)), status_code=status,
                        headers={"Cache-Control": "no-store"})


# --------------------------------------------------------------------------- #
# Auth
# --------------------------------------------------------------------------- #
def _password() -> str:
    return os.getenv("APP_PASSWORD", "")


def _signer() -> TimestampSigner:
    # derived from the password, so changing APP_PASSWORD invalidates every session
    secret = os.getenv("SESSION_SECRET") or hashlib.sha256(("adbot-session:" + _password()).encode()).hexdigest()
    return TimestampSigner(secret, salt="adbot-login")


def authed(request: Request) -> bool:
    tok = request.cookies.get(COOKIE)
    if not tok or not _password():
        return False
    try:
        _signer().unsign(tok, max_age=SESSION_DAYS * 86400)
        return True
    except (BadSignature, SignatureExpired):
        return False


_fails: dict[str, list[float]] = {}
DEMO_PASSWORDS = {"test-pass", "password", "changeme", "admin", "adbot"}


def client_ip(request: Request) -> str:
    """The address Render's proxy saw: the LAST X-Forwarded-For hop (earlier hops are whatever the client sent)."""
    xff = request.headers.get("x-forwarded-for", "")
    if xff:
        return xff.split(",")[-1].strip()
    return request.client.host if request.client else "?"


async def login(request: Request):
    if not _password():
        return J({"error": "APP_PASSWORD is not set on the server."}, 503)
    if bot.production() and _password().lower() in DEMO_PASSWORDS:
        return J({"error": "APP_PASSWORD is a demo/test password; set a real one on Render."}, 503)
    ip = client_ip(request)
    recent = [t for t in _fails.get(ip, []) if time.time() - t < 900]
    everyone = [t for v in _fails.values() for t in v if time.time() - t < 900]
    if len(recent) >= 10 or len(everyone) >= 50:   # per client, and a global cap (client IPs can be spoofed or rotated)
        return J({"error": "Too many attempts. Try again in 15 minutes."}, 429)
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    pw = str(body.get("password", ""))
    if not hmac.compare_digest(hashlib.sha256(pw.encode()).digest(), hashlib.sha256(_password().encode()).digest()):
        recent.append(time.time())
        _fails[ip] = recent
        time.sleep(min(4.0, 0.5 * len(recent)))
        return J({"error": "That password isn't right."}, 401)
    _fails.pop(ip, None)
    resp = J({"ok": True})
    secure = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    resp.set_cookie(COOKIE, _signer().sign(b"ok").decode(), max_age=SESSION_DAYS * 86400, httponly=True,
                    secure=secure, samesite="lax", path="/")
    return resp


async def logout(request: Request):
    resp = J({"ok": True})
    resp.delete_cookie(COOKIE, path="/")
    return resp


_hits: dict[str, list[float]] = {}
RATE = {"default": (60, 60), "control": (12, 60), "run": (3, 300)}   # (requests, per seconds) per client


def same_origin(request: Request) -> bool:
    """CSRF defence for cookie-authenticated writes: a custom header (cross-site pages can't add it without a CORS
    grant, and this app sends none) plus, when the browser sends one, an Origin matching this host."""
    if request.headers.get("x-adbot-request") != "1":
        return False
    origin = request.headers.get("origin")
    if origin:
        host = request.headers.get("x-forwarded-host") or request.headers.get("host") or ""
        return origin.split("://", 1)[-1].rstrip("/") == host
    return True


def rate_ok(request: Request, bucket: str) -> bool:
    n, per = RATE.get(bucket, RATE["default"])
    k = f"{bucket}:{client_ip(request)}"
    t = time.time()
    v = [x for x in _hits.get(k, []) if t - x < per]
    if len(v) >= n:
        _hits[k] = v
        return False
    v.append(t)
    _hits[k] = v
    return True


def guarded(fn=None, *, bucket: str = "default", step_up: bool = False):
    """Server-side checks for every /api route: signed session; for writes also CSRF, rate limit and,
    for high-risk changes, the password again (step_up)."""
    def deco(f):
        async def wrapper(request: Request):
            if not authed(request):
                return J({"error": "signin"}, 401)
            if request.method != "GET":
                if not same_origin(request):
                    return J({"error": "Request refused (missing same-site request header)"}, 403)
                if not rate_ok(request, bucket):
                    return J({"error": "Too many requests; wait a minute"}, 429)
            try:
                return await f(request)
            except bot.SharedStorageMissing as e:
                return J({"error": str(e)}, 503)
            except cstate.StorageError as e:
                return J({"error": str(e)}, 503)
            except Exception as e:  # noqa: BLE001
                return J({"error": f"{type(e).__name__}: {str(e)[:300]}"}, 500)
        return wrapper
    return deco(fn) if fn else deco


def password_ok(body: dict) -> bool:
    pw = str((body or {}).get("password") or "")
    return bool(_password()) and hmac.compare_digest(hashlib.sha256(pw.encode()).digest(), hashlib.sha256(_password().encode()).digest())


# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def dry_run() -> bool:
    return cstate.dry_run()


def perf(days: int, rules: bot.Rules | None = None) -> list[dict]:
    """Performance rows for the last `days` days: one per channel + entity + day (newest import wins),
    apps resolved with the current campaign mapping, ignored campaigns left out. Revenue stays None when unknown."""
    rules = rules or bot.load_rules(con())
    today = dt.date.today()
    with _db_lock:
        out = ceng.load_rows(con(), today - dt.timedelta(days=days - 1), today, bot.DATASET, bot.TABLE)
        cmap = cingest.mapping(con())
    keep = []
    for r in out:
        app = cingest.resolve_app(r, cmap, lambda n: bot.app_for(n, rules))
        if app == cingest.IGNORED:
            continue
        r["app"] = app if app in APPS else "Unassigned"
        keep.append(r)
    return keep


def filters(request: Request):
    qp = request.query_params
    days = max(1, min(90, int(qp.get("days", "14") or 14)))
    app = qp.get("app", "all")
    ch = qp.get("channel", "all")
    keep = lambda r: (app == "all" or r["app"] == app) and (ch == "all" or r["channel"] == ch)  # noqa: E731
    return days, app, ch, keep


def totals(rs: list[dict], rules: bot.Rules) -> dict:
    """Ad KPIs with their coverage. Revenue is only what platforms reported; missing is None, never 0.
    Platform-attributed revenue is NEVER added across platforms (each platform claims conversions by its own
    attribution, so the same purchase can be claimed twice). With several platforms it is shown per platform."""
    sp = sum(r["spend"] for r in rs)
    tp = sum(r["taps"] for r in rs)
    ins = sum(r["installs"] for r in rs if CH_INFO.get(r["channel"], {}).get("conversion_is_install"))
    conv_other = sum(r["installs"] for r in rs if not CH_INFO.get(r["channel"], {}).get("conversion_is_install"))
    by_ch: dict = {}
    for r in rs:
        if r.get("revenue") is not None and CH_INFO.get(r["channel"], {}).get("revenue") != "none":
            c = by_ch.setdefault(r["channel"], {"channel": r["channel"], "revenue": 0.0, "spend": 0.0})
            c["revenue"] += r["revenue"]
            c["spend"] += r["spend"]
    for c in by_ch.values():
        c["roas"] = c["revenue"] / c["spend"] if c["spend"] else None
        c["acos"] = c["spend"] / c["revenue"] if c["revenue"] else None
    one = list(by_ch.values())[0] if len(by_ch) == 1 else None
    rev = one["revenue"] if one else None
    rev_sp = sum(c["spend"] for c in by_ch.values())
    by_app_inst: dict = {}
    for r in rs:
        if CH_INFO.get(r["channel"], {}).get("conversion_is_install"):
            by_app_inst[r["app"]] = by_app_inst.get(r["app"], 0) + r["installs"]
    est_parts = [v * rules.vpi(a) for a, v in by_app_inst.items() if rules.vpi(a)]
    currencies = sorted({r.get("currency") for r in rs if r.get("currency")})
    return {"spend": sp, "taps": tp, "installs": ins, "conversions_other": conv_other, "revenue": rev,
            "revenue_basis": "platform-attributed purchase value, as reported by " + (one["channel"] if one else "each platform separately"),
            "revenue_by_channel": sorted(by_ch.values(), key=lambda c: -c["spend"]),
            "revenue_note": ("Reported by several platforms: shown per platform, not added up (their attribution overlaps)"
                             if len(by_ch) > 1 else None),
            "revenue_coverage": (rev_sp / sp) if sp else None, "revenue_estimate": sum(est_parts) if est_parts else None,
            "revenue_estimate_basis": "modeled: value per install × installs; display only, never used for decisions",
            "acos": one["acos"] if one else None, "roas": one["roas"] if one else None,
            "cpt": sp / tp if tp else None, "cpi": (sum(r["spend"] for r in rs if CH_INFO.get(r["channel"], {}).get("conversion_is_install")) / ins) if ins else None,
            "currencies": currencies, "mixed_currency": len(currencies) > 1}


# --------------------------------------------------------------------------- #
# API
# --------------------------------------------------------------------------- #
@guarded
async def me(request: Request):
    bots = trading_bots()
    with _db_lock:
        mode, stopped, emer = cstate.mode(con()), cstate.automation_stopped(con()), ceng.emergency_active(con())
    return J({"ok": True, "dry_run": dry_run(), "apps": APPS, "channels": CHANNELS, "mode": mode,
              "automation_stopped": bool(stopped), "emergency_active": bool(emer),
              "trading_live": any(b["live"] for b in bots), "trading_demo": any(not b["live"] for b in bots)})


DEMO_MODES = ("paper", "demo", "practice", "sim", "simulation", "test")


def trading_bots() -> list[dict]:
    """Bots reporting to the Trading tab, newest first, each marked live or demo (by its latest heartbeat's mode)."""
    out = rows("select bot_id, arg_max(mode, ts) as mode, max(ts) as last from trading.heartbeat group by bot_id order by last desc")
    for b in out:
        b["live"] = str(b.get("mode") or "").strip().lower() not in DEMO_MODES
    return out


@guarded
async def ads(request: Request):
    days, app, ch, keep = filters(request)
    rules = bot.load_rules(con())
    allr = perf(max(days * 2, 45), rules)
    cut = (dt.date.today() - dt.timedelta(days=days - 1)).isoformat()
    prev_cut = (dt.date.today() - dt.timedelta(days=2 * days - 1)).isoformat()
    sel = [r for r in allr if keep(r)]
    cur = [r for r in sel if r["date"] >= cut]
    prev = [r for r in sel if prev_cut <= r["date"] < cut]
    daily = {}
    for r in cur:
        d = daily.setdefault(r["date"], {"date": r["date"], "taps": 0.0, "installs": 0.0, "spend": 0.0})
        for f in ("taps", "installs", "spend"):
            d[f] += r[f]
    series = []
    for i in range(days):
        day = (dt.date.today() - dt.timedelta(days=days - 1 - i)).isoformat()
        series.append(daily.get(day, {"date": day, "taps": 0, "installs": 0, "spend": 0}))
    pace, reb = pacing_and_rebalance(rules, allr)
    plan = {a: {"daily": v.get("daily_allowance"), "monthly": v.get("monthly"), "spent_mtd": v.get("spent_mtd")}
            for a, v in pace.get("apps", {}).items()}
    by_app = {}
    for r in cur:
        b = by_app.setdefault((r["app"], r["channel"]), {"app": r["app"], "channel": r["channel"], "rows": []})
        b["rows"].append(r)
    by_app = [{"app": k[0], "channel": k[1], **totals(v["rows"], rules)} for k, v in by_app.items()]
    # NurseBound country split
    geo = []
    nb_rows = [r for r in cur if r["app"] == "NurseBound" and (ch == "all" or r["channel"] == ch)]
    per_c, untagged = {}, 0.0
    for r in nb_rows:
        c = bot.country_for(f"{r.get('campaign') or ''} {r.get('keyword') or ''}", "NurseBound", rules)
        if not c:
            untagged += r["spend"]
            continue
        p = per_c.setdefault(c, {"spend": 0.0, "installs": 0.0})    # countries compared by installs per dollar only
        for f in ("spend", "installs"):
            p[f] += r[f]
    split = bot.geo_split("NurseBound", (plan.get("NurseBound") or {}).get("daily") or 0, per_c, rules)
    for g in rules.geo_targets.get("NurseBound", []):
        p = per_c.get(g["code"], {})
        geo.append({**g, "plan": split.get(g["code"], 0.0), "spend": p.get("spend", 0.0), "installs": p.get("installs", 0.0)})
    return J({"days": days, "has_data": bool(allr), "kpis": totals(cur, rules), "prev": totals(prev, rules), "series": series,
              "by_app": sorted(by_app, key=lambda b: -b["spend"]), "plan": plan, "pacing": pace, "rebalance": reb,
              "caps": rules.app_caps, "global_cap": rules.global_daily_cap, "auto_rebalance": rules.auto_rebalance,
              "target_acos": rules.target_acos, "max_acos": rules.max_acos, "geo": geo, "geo_untagged_spend": untagged,
              "dry_run": dry_run()})


@guarded
async def books(request: Request):
    """The Books tab: Amazon Ads (KDP books), read-only. Kept apart from the app ads, KPIs and budgets."""
    days, app, _ch, _keep = filters(request)
    rules = bot.load_rules(con())
    out = books_summary(days, app, "all", rules) or {}
    start = dt.date.today() - dt.timedelta(days=days - 1)
    with _db_lock:
        try:
            terms = con().execute(
                "SELECT search_term, any_value(campaign_name), sum(impressions), sum(clicks), sum(cost), sum(sales), sum(purchases) "
                "FROM control.book_search_terms WHERE date >= ? GROUP BY search_term ORDER BY 5 DESC NULLS LAST LIMIT 25", [start]).fetchall()
            last = con().execute("SELECT o.output FROM control.agent_outputs o JOIN control.agent_runs r USING (run_id) "
                                 "WHERE o.agent = 'book_ads' AND o.status = 'ok' ORDER BY r.started_at DESC LIMIT 1").fetchone()
        except Exception:  # noqa: BLE001 - tables not created yet
            terms, last = [], None
    o = json.loads(last[0]) if last and last[0] else {}
    tagged = {c["campaign"] for c in out.get("campaigns") or []}
    out["terms"] = [{"term": t, "campaign": c, "impressions": int(i or 0), "clicks": int(k or 0), "spend": round(s or 0, 2),
                     "sales": round(sa or 0, 2), "orders": int(b or 0), "acos": round(s / sa, 3) if s and sa else None}
                    for t, c, i, k, s, sa, b in terms if app == "all" or c in tagged]
    out["harvest"], out["negatives"] = o.get("harvest") or {}, o.get("negatives") or {}
    out["fetch"] = o.get("fetch") or {}
    out["days"] = days
    return J(out)


def books_summary(days: int, app: str, ch: str, rules) -> dict | None:
    """Amazon Ads (KDP books), read-only, from control.book_ads. Kept out of the app KPIs and budgets on purpose.
    Each campaign is tagged to an app by its name (the Rules tab's app match words, e.g. "RNR Book - Auto")."""
    if ch not in ("all", "Amazon Ads"):
        return None
    start = dt.date.today() - dt.timedelta(days=days - 1)
    out = {"status": "off", "setup": None, "budget": None, "campaigns": [], "totals": None, "data_through": None}
    with _db_lock:
        try:
            last = con().execute("SELECT o.status, o.output, o.error FROM control.agent_outputs o JOIN control.agent_runs r "
                                 "USING (run_id) WHERE o.agent = 'book_ads' ORDER BY r.started_at DESC LIMIT 1").fetchone()
            if last and last[0] == "failed":
                out.update(status="error", setup=f"Amazon Ads didn't connect on the last run: {str(last[2] or '')[:300]}")
            elif last and last[1]:
                o = json.loads(last[1])
                out.update(status=o.get("status", "off"), setup=o.get("setup"), budget=o.get("budget"))
            rows = con().execute(
                "SELECT campaign_id, any_value(campaign_name), sum(impressions), sum(clicks), sum(cost), sum(sales), sum(purchases), "
                "sum(kenp_pages), any_value(currency), max(date) FROM control.book_ads WHERE date >= ? GROUP BY campaign_id "
                "ORDER BY 5 DESC NULLS LAST", [start]).fetchall()
        except Exception:  # noqa: BLE001 - tables not created yet
            rows = []
    camps = []
    for cid, name, imp, clk, cost, sales, buys, kenp, ccy, last_day in rows:
        tag = bot.app_for(name or "", rules) or None
        if app != "all" and tag != app:
            continue
        camps.append({"campaign": name, "app": tag, "impressions": int(imp or 0), "clicks": int(clk or 0),
                      "spend": round(cost or 0, 2), "sales": round(sales or 0, 2), "orders": int(buys or 0),
                      "kenp_pages": int(kenp) if kenp is not None else None, "currency": ccy,
                      "acos": round(cost / sales, 3) if cost and sales else None,
                      "cpc": round(cost / clk, 2) if cost and clk else None})
        out["data_through"] = max(out["data_through"] or "", str(last_day)[:10])
    if camps:
        t = {k: sum(c[k] for c in camps) for k in ("impressions", "clicks", "spend", "sales", "orders")}
        t["spend"], t["sales"] = round(t["spend"], 2), round(t["sales"], 2)
        t["acos"] = round(t["spend"] / t["sales"], 3) if t["sales"] else None
        out["totals"] = t
    out["campaigns"] = camps
    return out


@guarded
async def keywords(request: Request):
    days, app, ch, keep = filters(request)
    rules = bot.load_rules(con())
    cut = (dt.date.today() - dt.timedelta(days=days - 1)).isoformat()
    cur = [r for r in perf(days, rules) if keep(r) and r["date"] >= cut]
    agg = bot.aggregate(cur, rules)
    with _db_lock:
        listed = cingest.listed_entities(con())
        cmap = cingest.mapping(con())
        connected = cingest.connected_channels(con())
        mapped = cingest.mapped_campaigns(con(), APPS)
    # campaigns / keywords the platforms list but that had no activity in the window: shown with zeros, never hidden
    seen_campaigns = {(a["channel"], str(a.get("campaign_id"))) for a in agg.values()}
    for z in cingest.zero_metric_items(listed, set(agg), cmap, lambda n: bot.app_for(n, rules), APPS, seen_campaigns):
        if keep(z):
            agg[f"{z['channel']}|{z['entity_id']}"] = z
    ccountries = cingest.campaign_countries(listed)
    open_p = {r["entity_key"]: r for r in rows(f"SELECT entity_key, status, reason, blockers, kind, action FROM control.proposals "
                                                "WHERE status IN ('proposed', 'blocked', 'approved', 'executing', 'uncertain') ORDER BY created_at")}
    q = (request.query_params.get("q") or "").lower().strip()
    out = []
    for k, a in agg.items():
        if q and q not in f"{a.get('keyword') or ''} {a.get('campaign') or ''} {a.get('app') or ''}".lower():
            continue
        info = CH_INFO.get(a["channel"], {})
        acts = info.get("actions", {}).get(a.get("entity_type") or "", [])
        p = open_p.get(k)
        countries = (bot.countries_for(a.get("campaign") or "", a.get("app"), rules, ccountries.get((a["channel"], str(a.get("campaign_id")))))
                     if rules.geo_targets.get(a.get("app") or "") else [])
        out.append({**{f: a.get(f) for f in ("channel", "entity_type", "keyword", "campaign", "app", "status", "taps", "installs", "spend", "revenue", "cpt", "acos")},
                    "country": a.get("country") or (countries[0] if len(countries) == 1 else None), "countries": countries,
                    "no_metrics": bool(a.get("no_metrics")), "key": k, "override": rules.overrides.get(k, "auto"), "revenue_known": a.get("revenue_known", False),
                    "revenue_estimate": a.get("revenue_estimate"), "click_label": info.get("click_label", "clicks"),
                    "conversion_label": info.get("conversion_label", "conversions"),
                    "can_pause": any(x.startswith("pause_") for x in acts), "monitor_only": not acts,
                    "proposal": None if not p else {"status": p["status"], "reason": p["reason"], "kind": p["kind"],
                                                    "blockers": json.loads(p["blockers"] or "[]")}})
    out.sort(key=lambda x: (-(x["spend"] or 0), -(x["taps"] or 0), x["app"] or "", x["campaign"] or "", x["keyword"] or ""))
    in_scope = [m for m in mapped if (app == "all" or m["app"] == app) and (ch == "all" or m["channel"] == ch)]
    return J({"items": out[:500], "max_cpt": rules.max_cpt, "target_acos": rules.target_acos, "max_acos": rules.max_acos,
              "channels_connected": connected, "campaigns_mapped": len(in_scope),
              "empty": keywords_empty_state(connected, len(in_scope), bool(out))})


def keywords_empty_state(connected: list, campaigns_mapped: int, has_items: bool) -> str | None:
    """What the Keywords tab says when it has nothing to list (None when it has items)."""
    if has_items:
        return None
    if not connected:
        return "No keywords or campaigns yet. They appear once an ad channel is connected."
    if not campaigns_mapped:
        return "Channels connected — no campaigns found for your apps yet."
    return "Campaigns found for your apps — their keywords appear after the next import."


@guarded(bucket="control")
async def override(request: Request):
    body = await request.json()
    key, status = str(body.get("key", ""))[:300], body.get("status")
    if not key or status not in ("auto", "paused", "protected"):
        return J({"error": "key and status (auto, paused, protected) are required"}, 400)
    if status == "auto":
        execute("delete from keyword_overrides where entity_key = ?", [key])
    else:
        execute("insert or replace into keyword_overrides values (?, ?, ?, ?)", [key, status, "phone app", dt.datetime.utcnow()])
    with _db_lock:
        rev_registry.audit(con(), "admin", "override.set", key, {"status": status}, dry_run=dry_run())
    return J({"ok": True})


RULE_FIELDS = {  # name: (type, min, max)
    "global_daily_cap": (float, 0, 10000), "max_cpt": (float, 0, 1000), "min_taps_for_cpt": (int, 0, 100000),
    "zero_install_taps": (int, 1, 100000), "max_acos": (float, 0, 100), "min_spend_for_acos": (float, 0, 100000),
    "target_acos": (float, 0, 100), "auto_rebalance": (bool, None, None), "min_share": (float, 0, 1), "max_share": (float, 0, 1),
    "max_budget_step": (float, 0, 1), "lookback_days": (int, 1, 90), "telegram_chat_id": (str, None, None),
    # shared budget policy and change safeguards
    "reserve_pct": (float, 0, 0.5), "max_daily_change_pct": (float, 0.01, 1), "cooldown_hours": (float, 1, 24 * 14),
    "max_actions_per_campaign_day": (int, 1, 20), "max_actions_per_account_day": (int, 1, 200), "deadband_pct": (float, 0, 0.5),
    "min_days_data": (int, 1, 60), "stale_after_hours": (float, 2, 24 * 7), "min_conversions_for_revenue_rules": (int, 1, 10000),
    "min_spend_for_rebalance": (float, 0, 100000), "exploration_share": (float, 0, 0.33),
    "approval_ttl_hours": (float, 1, 24 * 7),
}
NULLABLE_MONEY = {"monthly_budget": (0, 1_000_000), "campaign_daily_max": (1, 100_000)}
AUTO_ACTIONS = ("pause_keyword", "pause_ad_set", "pause_campaign", "set_budget_decrease", "set_budget_increase", "safeguard_pause")
ALERT_KEYS = ("daily_summary", "morning_page", "watchdog", "kill_switch", "rebalance", "high_cpt", "import_failure", "stale_data", "unmapped", "budget")


@guarded
async def rules_get(request: Request):
    r = asdict(bot.load_rules(con()))
    r.pop("overrides", None)
    return J(r)


def _validate_rules(body: dict, base: bot.Rules) -> bot.Rules:
    d = asdict(base)
    d.pop("overrides", None)
    for k, (typ, lo, hi) in RULE_FIELDS.items():
        if k not in body:
            continue
        v = body[k]
        if typ is bool:
            v = bool(v)
        elif typ is str:
            v = str(v or "").strip()[:64]
        else:
            v = typ(v)
            if not (lo <= v <= hi):
                raise ValueError(f"{k} must be between {lo} and {hi}")
        d[k] = v
    for k, (lo, hi) in NULLABLE_MONEY.items():
        if k in body:
            v = body[k]
            if v in (None, ""):
                d[k] = None
            else:
                v = float(v)
                if not (lo <= v <= hi):
                    raise ValueError(f"{k} must be between {lo} and {hi}, or empty")
                d[k] = v
    for k in ("app_caps", "app_priority", "value_per_install"):
        if isinstance(body.get(k), dict):
            d[k] = {a: max(0.0, float(body[k].get(a, d[k].get(a, 0)) or 0)) for a in APPS}
    if isinstance(body.get("app_monthly"), dict):   # empty = not set (budget changes stay blocked); 0 = give it nothing
        d["app_monthly"] = {a: float(v) for a, v in body["app_monthly"].items() if a in APPS and v not in (None, "")}
    if isinstance(body.get("channel_monthly"), dict):
        d["channel_monthly"] = {c: float(v) for c, v in body["channel_monthly"].items() if c in MANAGED and v not in (None, "")}
    if isinstance(body.get("maturity_days"), dict):
        d["maturity_days"] = {c: int(v) for c, v in body["maturity_days"].items() if c in MANAGED and v not in (None, "") and 0 <= int(v) <= 30}
    if isinstance(body.get("auto_actions"), list):
        bad = [a for a in body["auto_actions"] if a not in AUTO_ACTIONS]
        if bad:
            raise ValueError("Unknown automatic action: " + ", ".join(map(str, bad)))
        d["auto_actions"] = list(dict.fromkeys(body["auto_actions"]))
    if isinstance(body.get("alerts"), dict):
        d["alerts"] = {a: bool(body["alerts"].get(a, (d.get("alerts") or {}).get(a, True))) for a in ALERT_KEYS}
    if isinstance(body.get("geo_targets"), dict) and isinstance(body["geo_targets"].get("NurseBound"), list):
        cur = {g["code"]: g for g in d["geo_targets"].get("NurseBound", [])}
        for g in body["geo_targets"]["NurseBound"]:
            c = str(g.get("code", ""))[:2].upper()
            if c in cur:
                cur[c]["weight"] = max(0.0, float(g.get("weight", cur[c]["weight"])))
                cur[c]["enabled"] = bool(g.get("enabled", True))
        d["geo_targets"]["NurseBound"] = list(cur.values())
    if d["target_acos"] > d["max_acos"]:
        raise ValueError("Target ACoS must be at or below the ACoS ceiling")
    if d["min_share"] * len(APPS) > 1 or d["max_share"] * len(APPS) < 1:
        raise ValueError("Min share must be ≤ 33% and max share ≥ 34% with three apps")
    new = bot.Rules.from_dict(d)
    if new.monthly_budget is not None:
        errs = [e for e in cbudget.validate(new, APPS, MANAGED) if not e.startswith("Set a monthly allocation")]
        if errs:
            raise ValueError(errs[0])
    return new


@guarded(bucket="control")
async def rules_post(request: Request):
    body = await request.json()
    base = bot.load_rules(con())
    if body.get("import"):  # a rules.json exported from the dashboard
        data = dict(body["import"])
        for key, status in (data.pop("overrides", None) or {}).items():
            if status in ("paused", "protected"):
                execute("insert or replace into keyword_overrides values (?, ?, ?, ?)", [key, status, "imported", dt.datetime.utcnow()])
        body = data
    try:
        new = _validate_rules(body, base)
    except (ValueError, TypeError) as e:
        return J({"error": str(e)}, 400)
    if list(new.auto_actions or []) != list(base.auto_actions or []) and new.auto_actions and not password_ok(body):
        return J({"error": "Enter the AdBot password to change which actions may run automatically"}, 403)
    d = asdict(new)
    d.pop("overrides", None)
    old = asdict(base)
    old.pop("overrides", None)
    changed = {k: {"from": old.get(k), "to": v} for k, v in d.items() if old.get(k) != v}
    execute("insert into adbot_rules values (?, ?)", [dt.datetime.utcnow(), json.dumps(d)])
    with _db_lock:
        rev_registry.audit(con(), "admin", "rules.changed", None, changed, dry_run=dry_run())
    return J({"ok": True, "rules": d, "changed": sorted(changed)})


@guarded
async def log(request: Request):
    acts = rows("select * from bot_actions order by ts desc limit 100")
    decisions = rows("SELECT proposal_id, created_at, kind, app, channel, entity_name, action, current_value, proposed_value, reason, "
                     "status, decided_by, decided_at, outcome, outcome_at FROM control.proposals ORDER BY coalesce(outcome_at, created_at) DESC LIMIT 200")
    execs = rows("SELECT e.attempted_at, e.mode, e.result, e.error, p.entity_name, p.channel, p.action, p.proposed_value FROM control.executions e "
                 "JOIN control.proposals p USING (proposal_id) ORDER BY e.attempted_at DESC LIMIT 100")
    with _db_lock:
        al = calerts.recent(con(), 100)
    audit = rows("SELECT ts, actor, action, target, detail, dry_run FROM revenue.audit_logs WHERE action NOT LIKE 'proposal.created' "
                 "ORDER BY ts DESC LIMIT 100")
    return J({"actions": acts, "decisions": decisions, "executions": execs, "alerts": al, "audit": audit, "dry_run": dry_run()})


@guarded
async def trading(request: Request):
    hb_all = trading_bots()
    if request.query_params.get("demo") != "1":   # demo / paper accounts are hidden unless asked for
        hidden = sum(1 for b in hb_all if not b["live"])
        hb_all = [b for b in hb_all if b["live"]]
        if not hb_all:
            return J({"connected": False, "demo_hidden": hidden})
    if not hb_all:
        return J({"connected": False})
    bot_id = request.query_params.get("bot") or hb_all[0]["bot_id"]
    hb = rows("select * from trading.heartbeat where bot_id = ? order by ts desc limit 1", [bot_id])
    acct = rows("select * from trading.account where bot_id = ? order by ts desc limit 1", [bot_id])
    today = dt.datetime.utcnow().date()
    start = rows("select equity from trading.account where bot_id = ? and cast(ts as date) = ? order by ts limit 1", [bot_id, today])
    risk = rows("select * from trading.risk where bot_id = ? order by ts desc limit 1", [bot_id])
    eq = rows("select ts, equity from trading.account where bot_id = ? and ts > ? order by ts", [bot_id, dt.datetime.utcnow() - dt.timedelta(days=30)])
    snap = rows("select max(snapshot_at) as s from trading.positions where bot_id = ?", [bot_id])
    pos = []
    if snap and snap[0]["s"]:
        pos = rows("select symbol, side, qty, entry, price, stop, target, unrealized_pnl, opened_at, strategy from trading.positions "
                   "where bot_id = ? and snapshot_at = ? and symbol is not null order by abs(unrealized_pnl) desc", [bot_id, snap[0]["s"]])
    trades = rows("select closed_at, opened_at, symbol, side, qty, entry, exit, pnl, strategy, reason from trading.trades "
                  "where bot_id = ? and coalesce(closed_at, opened_at) > ? order by coalesce(closed_at, opened_at) desc limit 100",
                  [bot_id, dt.datetime.utcnow() - dt.timedelta(days=7)])
    sigs = rows("select ts, symbol, direction, confidence, decision, reason, source from trading.signals "
                "where bot_id = ? and ts > ? order by ts desc limit 100", [bot_id, dt.datetime.utcnow() - dt.timedelta(days=1)])
    # thin the equity series to ≤ 300 points for phones
    if len(eq) > 300:
        step = len(eq) / 300
        eq = [eq[int(i * step)] for i in range(300)] + [eq[-1]]
    return J({"connected": True, "bots": [h["bot_id"] for h in hb_all], "bot_id": bot_id, "now": dt.datetime.utcnow(),
              "heartbeat": hb[0] if hb else None, "account": acct[0] if acct else None,
              "day_start_equity": start[0]["equity"] if start else None, "risk": risk[0] if risk else None,
              "equity": eq, "positions": pos, "trades": trades, "signals": sigs})


@guarded
async def trading_chart(request: Request):
    """Candles + moving averages + oscillators for one symbol, with the bot's own levels and fills on it."""
    symbol = (request.query_params.get("symbol") or "").strip()
    if not symbol or len(symbol) > 24 or not re.fullmatch(r"[A-Za-z0-9/._=^-]+", symbol):
        return J({"error": "Pick a symbol"}, 400)
    tf = request.query_params.get("tf") or trading_charts.DEFAULT_TF
    bots = trading_bots()
    bot_id = request.query_params.get("bot") or (bots[0]["bot_id"] if bots else "")
    try:
        d = await run_in_threadpool(trading_charts.chart, symbol, tf, bot_id, rows)
    except Exception as e:  # noqa: BLE001 — a feed hiccup shouldn't break the tab
        return J({"symbol": symbol, "tf": tf, "bars": [], "error": f"Couldn't load prices: {e}"})
    if d.get("bars"):
        t0 = d["bars"][0]["t"]
        snap = rows("select max(snapshot_at) as s from trading.positions where bot_id = ?", [bot_id])
        d["positions"] = rows("select side, qty, entry, stop, target, opened_at from trading.positions where bot_id = ? and snapshot_at = ? "
                              "and symbol = ?", [bot_id, snap[0]["s"], symbol]) if snap and snap[0]["s"] else []
        d["trades"] = rows("select side, entry, exit, pnl, opened_at, closed_at from trading.trades where bot_id = ? and symbol = ? "
                           "and coalesce(closed_at, opened_at) >= ? order by opened_at limit 50", [bot_id, symbol, t0])
    return J(d)


@guarded
async def telegram_test(request: Request):
    ok = bot.telegram("✅ <b>AdBot test</b> from the phone app.", bot.load_rules(con()))
    return J({"ok": ok, "error": None if ok else (bot.TELEGRAM_LAST_ERROR or "Not sent. Check TELEGRAM_BOT_TOKEN on Render and the chat ID in Rules.")})


@guarded(bucket="run")
async def run_bot_now(request: Request):
    """One decision cycle now (no import: the hourly job imports). Shares the hourly job's lock, so the two
    never decide at the same time. This web service normally has no ad credentials, so approved live
    changes wait for the hourly job."""
    owner = cstate.owner_id()
    with _db_lock:
        if not cstate.acquire(con(), "hourly", owner, ttl_minutes=10):
            return J({"error": "The scheduled job is running right now. Try again in a few minutes."}, 409)
        try:   # the web service never sends advertising changes: forced dry run, no adapters, no execution step
            res = bot.run_bot(con(), bot.load_rules(con()), dry_run=True, adapters={}, execute=False,
                              environ={**os.environ, "DRY_RUN": "true"}, lease=("hourly", owner))
        finally:
            cstate.release(con(), "hourly", owner)
    return J({"ok": True, "mode": res["mode"], "dry_run": res["dry_run"], "proposals": res["proposals"],
              "executions": res["executions"]})


# --------------------------------------------------------------------------- #
# Control plane: overview, decision queue, emergency controls, campaign mapping
# --------------------------------------------------------------------------- #
def pacing_and_rebalance(rules, allr: list[dict]) -> tuple[dict, dict]:
    today = dt.date.today()
    with _db_lock:
        cmap = cingest.mapping(con())
        statuses = ceng.source_statuses(con(), rules)
        mode, stopped = cstate.mode(con()), cstate.automation_stopped(con())
        last = cstate.get(con(), "last_cycle")
    agg = ceng.aggregate(allr, rules, cmap, today, APPS, lambda n: bot.app_for(n, rules))
    pace = cbudget.pacing(rules, agg["mtd_app"], agg["mtd_channel"], today, APPS, agg["unattributed_mtd"])
    per_app = {}
    for e in agg["entities"].values():
        p = per_app.setdefault(e["app"], {"spend": 0.0, "revenue": 0.0, "conversions": 0.0, "currency": None, "_known": True, "_ch": set()})
        p["spend"] += e["spend"]
        p["conversions"] += e["installs"]
        p["currency"] = ",".join(sorted(e["currencies"])) or p["currency"]
        if e["revenue"] is None:
            p["_known"] = False
        else:
            p["revenue"] += e["revenue"]
            p["_ch"].add(e["channel"])
    for p in per_app.values():
        chs = p.pop("_ch")
        if not p.pop("_known"):
            p["revenue"] = None
        elif len(chs) > 1:   # overlapping platform claims are never added together
            p["revenue"] = None
            p["revenue_note"] = "revenue is claimed by several platforms; there is no deduplicated figure to compare"
    configured = [s for c, s in statuses.items() if CH_INFO[c]["supported"] and s["state"] != "not_configured"]
    source_ok = bool(configured) and all(s["state"] in cstatus.USABLE for s in configured)
    reb = cbudget.rebalance(rules, per_app, APPS, source_ok, mode, bool(stopped), (last or {}).get("at"))
    return pace, reb


def _parse(r: dict) -> dict:
    for k in ("metrics", "blockers"):
        try:
            r[k] = json.loads(r.get(k) or ("[]" if k == "blockers" else "{}"))
        except (TypeError, ValueError):
            pass
    return r


@guarded
async def control_get(request: Request):
    rules = bot.load_rules(con())
    days, app, ch, keep = filters(request)
    allr = perf(45, rules)
    cut = (dt.date.today() - dt.timedelta(days=days - 1)).isoformat()
    cur = [r for r in allr if keep(r) and r["date"] >= cut]
    with _db_lock:
        c = con()
        mode, stopped, emer = cstate.mode(c), cstate.automation_stopped(c), ceng.emergency_active(c)
        emer_status = ceng.emergency_status(c)
        last = cstate.get(c, "last_cycle")
        hb = cstate.get(c, "worker_heartbeat")
        ad_status = list(ceng.source_statuses(c, rules).values())
        reg = rev_registry.registry(c)
        unm = cingest.unmapped(c)
        failed_alerts = calerts.recent(c, 30)
        today = dt.date.today()
        money = cmetrics.store_money(c, today.replace(day=1), today)
    store_status = [{**cstatus.from_revenue_source({**s, "rows": {}}), "source": {"apple_app_store": "App Store Connect", "google_play": "Google Play"}[s["platform"]]}
                    for s in reg["sources"] if s["platform"] in ("apple_app_store", "google_play")]
    queue = [_parse(r) for r in rows("SELECT * FROM control.proposals WHERE status IN ('proposed', 'blocked', 'approved', 'executing', 'uncertain') "
                                     "ORDER BY CASE kind WHEN 'emergency' THEN 0 WHEN 'safeguard' THEN 1 WHEN 'manual' THEN 2 ELSE 3 END, created_at DESC")]
    recent = [_parse(r) for r in rows("SELECT * FROM control.proposals WHERE status NOT IN ('proposed', 'blocked', 'approved', 'executing', 'uncertain') "
                                      "ORDER BY coalesce(outcome_at, created_at) DESC LIMIT 25")]
    pace, reb = pacing_and_rebalance(rules, allr)
    budget_errors = cbudget.validate(rules, APPS, MANAGED)
    kp = totals(cur, rules)
    # Action needed, most important first
    need = []
    if emer:
        need.append({"severity": "critical", "title": "Emergency pause is active",
                     "text": "Paused campaigns stay paused until you resume them in each platform. Clear the latch when you're done.", "action": "emergency"})
    if stopped:
        need.append({"severity": "critical", "title": "Automation is stopped",
                     "text": (stopped.get("reason") or "") + " Ads keep running; AdBot sends no advertising changes while stopped.", "action": "resume"})
    for p in queue:
        if p["status"] == "uncertain":
            need.append({"severity": "critical", "title": f"Unconfirmed change: {p['entity_name']}", "text": p.get("outcome") or "", "action": "log"})
    for s in ad_status + store_status:
        sev = cstatus.ATTENTION.get(s["state"])
        if sev:
            need.append({"severity": sev, "title": f"{s.get('source')}: {s['label']}", "text": s.get("detail") or "", "action": "sources"})
    tot = pace.get("total") or {}
    if tot.get("used_pct") is not None and tot["used_pct"] >= 0.9:
        need.append({"severity": "critical" if tot["used_pct"] >= 1 else "warning", "title": "Monthly budget",
                     "text": f"{tot['used_pct']*100:.0f}% of the monthly budget spent (observed)", "action": "budget"})
    if budget_errors:
        need.append({"severity": "warning", "title": "Budget policy needs attention", "text": budget_errors[0], "action": "rules"})
    if unm:
        need.append({"severity": "warning", "title": f"{len(unm)} campaign(s) not mapped to an app",
                     "text": "Excluded from decisions until mapped or ignored.", "action": "unmapped"})
    n_prop = sum(1 for p in queue if p["status"] == "proposed")
    if n_prop and mode == "approval":
        need.append({"severity": "info", "title": f"{n_prop} change(s) waiting for your approval", "text": "", "action": "queue"})
    if any(a["delivery_status"] == "failed" for a in failed_alerts[:10]):
        need.append({"severity": "warning", "title": "Some alerts couldn't be delivered", "text": "See the Log tab.", "action": "log"})
    if not cur and not any(s["state"] not in ("not_configured", "unsupported") for s in ad_status):
        need.append({"severity": "info", "title": "No ad channel is connected",
                     "text": "Add Apple Ads, Meta or Google Ads credentials to the adbot-hourly job on Render.", "action": "sources"})
    order = {"critical": 0, "warning": 1, "info": 2}
    need.sort(key=lambda x: order.get(x["severity"], 3))
    storage = bot.storage_info()
    hb_at = ceng._ts(hb.get("at")) if isinstance(hb, dict) and hb.get("at") else None
    if not hb_at or (dt.datetime.utcnow() - hb_at) > dt.timedelta(hours=store_check.every_hours() + 1):
        need.insert(0, {"severity": "critical" if storage["production"] else "warning", "title": "Scheduled job not seen in this database",
                        "text": ("Last seen " + hb_at.isoformat(timespec="minutes") + " UTC. " if hb_at else "Never seen. ")
                                + "Stop flags and approvals saved here only work if the scheduled job (adbot-hourly) uses the same database "
                                + f"({storage['label']}).", "action": "sources"})
    return J({"mode": mode, "modes": [{"id": m, "label": cstate.MODE_LABEL[m]} for m in cstate.MODES], "dry_run": dry_run(),
              "automation_stopped": stopped, "stop_stages": cstate.stop_stages(stopped), "emergency": emer,
              "emergency_status": emer_status, "last_cycle": last, "storage": storage, "worker_heartbeat": hb,
              "next_run": store_check.next_hourly_run().isoformat() + "Z", "every_hours": store_check.every_hours(),
              "sources": ad_status, "store_sources": store_status, "action_needed": need, "queue": queue, "recent": recent,
              "kpis": kp, "store_money": money, "pacing": pace, "rebalance": reb, "budget_errors": budget_errors,
              "unmapped": unm, "apps": APPS, "definitions": cmetrics.DEFINITIONS, "unavailable": cmetrics.UNAVAILABLE,
              "days": days, "auto_actions": rules.auto_actions, "budget_note": cbudget.LIMITS_NOTE})


async def _body(request: Request) -> dict:
    try:
        b = await request.json()
    except Exception:  # noqa: BLE001
        return {}
    return b if isinstance(b, dict) else {}


@guarded(bucket="control")
async def control_mode(request: Request):
    body = await _body(request)
    m = str(body.get("mode", ""))
    if m not in cstate.MODES:
        return J({"error": f"mode must be one of {', '.join(cstate.MODES)}"}, 400)
    if m in ("approval", "bounded_auto") and not password_ok(body):
        return J({"error": "Enter the AdBot password to switch to a mode that can apply changes"}, 403)
    with _db_lock:
        prev = cstate.mode(con())
        cstate.set_mode(con(), m, "admin")
        if cstate.mode(con()) != m:
            raise cstate.StorageError("The mode change was not confirmed by the database")
        rev_registry.audit(con(), "admin", "mode.changed", None, {"from": prev, "to": m}, dry_run=dry_run())
    return J({"ok": True, "mode": m})


@guarded(bucket="control")
async def control_stop(request: Request):
    body = await _body(request)
    with _db_lock:
        v = ceng.stop(con(), "admin", str(body.get("reason") or "Stopped from the phone app")[:300], dry=dry_run())
    return J({"ok": True, "automation_stopped": v, "stages": cstate.stop_stages(v),
              "note": f"Stop saved ({v['approvals_withdrawn']} waiting approval(s) withdrawn). The scheduled job re-checks it before "
                      "every advertising change and confirms it at its next run (every {store_check.every_hours()} h; next at "
                      f"{store_check.next_hourly_run():%H:%M} UTC). Your ads keep running."})


@guarded(bucket="control")
async def control_resume(request: Request):
    body = await _body(request)
    if not password_ok(body):
        return J({"error": "Enter the AdBot password to resume automation"}, 403)
    with _db_lock:
        r = ceng.resume(con(), "admin", dry=dry_run())
    return J({"ok": True, **r, "note": "Automation resumed. Nothing was un-paused, and earlier approvals are blocked until you approve them again."})


@guarded(bucket="control")
async def control_emergency(request: Request):
    body = await _body(request)
    if body.get("confirm") != "PAUSE":
        return J({"error": "Type PAUSE to confirm"}, 400)
    app_ = body.get("app") or None
    ch = body.get("channel") or None
    if app_ is not None and app_ not in APPS:
        return J({"error": f"Unknown app: {str(app_)[:60]}"}, 400)
    if ch is not None and ch not in MANAGED:
        return J({"error": f"Unknown or unmanaged channel: {str(ch)[:60]}"}, 400)
    rules = bot.load_rules(con())
    with _db_lock:
        res = ceng.request_emergency_pause(con(), rules, "admin", APPS, app=app_, channel=ch, dry=dry_run(),
                                           dataset=bot.DATASET, table=bot.TABLE, rule_app_fn=lambda n: bot.app_for(n, rules))
    return J({"ok": True, **res, "note": (f"Recorded and saved. Nothing has been paused yet: the scheduled job (next run {store_check.next_hourly_run():%H:%M} UTC) sends the "
                                          "pauses, and only when DRY_RUN is off. Each campaign's result appears in the queue. "
                                          "Nothing is resumed automatically later.")})


@guarded(bucket="control")
async def control_emergency_clear(request: Request):
    with _db_lock:
        ceng.clear_emergency(con(), "admin", dry=dry_run())
    return J({"ok": True, "note": "Latch cleared; unsent pauses withdrawn. Paused campaigns stay paused until you resume them in each platform."})


PID_RE = re.compile(r"^[0-9a-f]{32}$")


@guarded(bucket="control")
async def proposal_decide(request: Request):
    body = await _body(request)
    pid = str(body.get("proposal_id", ""))
    if not PID_RE.match(pid) or not isinstance(body.get("approve"), bool):
        return J({"error": "proposal_id and approve (true/false) are required"}, 400)
    rules = bot.load_rules(con())
    try:
        with _db_lock:
            res = ceng.decide(con(), pid, body["approve"], "admin", dry_run(), expected_hash=str(body.get("expected_hash") or "") or None,
                              ttl_hours=rules.approval_ttl_hours)
    except ValueError as e:
        return J({"error": str(e)}, 409)
    return J({"ok": True, **res})


STUDIO_ID_RE = re.compile(r"^(voice|angle|copy|listing|draft|brief|book)_[0-9a-f]{12}$")


@guarded
async def studio_get(request: Request):
    """The agents' studio: angles, copy, listing text, launch drafts and creative briefs, plus research and agent runs."""
    from agents import brain as abrain
    from agents import llm as allm
    from agents import studio as astudio
    with _db_lock:
        try:
            items = astudio.items(con(), status=("draft", "approved", "rejected"), limit=150)
        except Exception:  # noqa: BLE001 - tables not created yet (the hourly job creates them)
            items = []
        runs = abrain.last_runs(con(), 5)
        latest = {}
        if runs:
            try:
                for a, st, out, err in con().execute("SELECT agent, status, output, error FROM control.agent_outputs WHERE run_id = ?",
                                                     [runs[0]["run_id"]]).fetchall():
                    latest[a] = {"status": st, "error": err, "output": json.loads(out) if out else None}
            except Exception:  # noqa: BLE001
                latest = {}
        usage = allm.usage_today(con())
    team = [{"key": a.key, "name": a.name, "module": a.module, "does": a.does, "status": (latest.get(a.key) or {}).get("status"),
             "error": (latest.get(a.key) or {}).get("error")} for a in abrain.team()]
    research = {k: (latest.get(k) or {}).get("output") for k in ("review_miner", "search_ad_watch", "competitor_ad_spy", "test_budget",
                                                                   "profit_tracker", "outcome_tracker", "book_ads", "watchdog",
                                                                   "angle_writer")}
    if (latest.get("book_ads") or {}).get("status") == "failed":
        research["book_ads"] = {"status": "error", "setup": "Amazon Ads didn't connect on the last run: "
                                + str(latest["book_ads"].get("error") or "")[:300]}
    from agents import checklist as achecklist
    from agents import mockups as amockups
    with _db_lock:
        try:
            measured = {}
            for ref, days, verdict, note in con().execute("SELECT ref_id, days, verdict, note FROM control.outcomes ORDER BY days").fetchall():
                measured.setdefault(ref, []).append({"days": days, "verdict": verdict, "note": note})
        except Exception:  # noqa: BLE001 - table not created yet
            measured = {}
    for it in items:
        if it["kind"] in ("draft", "book"):
            it["checklist"] = achecklist.build(it)
        if it["kind"] == "brief":
            it["mockups"] = amockups.for_brief(it["content"])
        if it["item_id"] in measured:
            it["outcomes"] = measured[it["item_id"]]
    return J({"items": items, "team": team, "runs": runs, "research": research, "claude_today": usage,
              "launch": "Drafts only: nothing in the studio is sent to an ad platform or a store."})


MOCK_SHAPE_RE = re.compile(r"^(1x1|4x5|9x16)$")


@guarded
async def studio_mockup(request: Request):
    """A creative brief image as an SVG layout mockup (drawn by code from the brief; nothing is generated elsewhere)."""
    from agents import mockups as amockups
    from agents import studio as astudio
    iid, shape = request.query_params.get("id", ""), request.query_params.get("shape", "1x1")
    try:
        n = int(request.query_params.get("i", "0"))
    except ValueError:
        n = -1
    if not STUDIO_ID_RE.match(iid) or not MOCK_SHAPE_RE.match(shape) or n < 0:
        return J({"error": "id, i and shape are required"}, 400)
    with _db_lock:
        it = astudio.get(con(), iid)
    images = ((it or {}).get("content") or {}).get("images") or []
    if not it or it["kind"] != "brief" or n >= len(images):
        return J({"error": "no such mockup"}, 404)
    svg = amockups.render(it.get("app"), images[n].get("overlay", ""), images[n].get("scene", ""), shape)
    return Response(svg, media_type="image/svg+xml", headers={"Cache-Control": "private, max-age=3600",
                                                              "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'"})


@guarded(bucket="control")
async def studio_decide(request: Request):
    from agents import studio as astudio
    body = await _body(request)
    iid = str(body.get("item_id", ""))
    if not STUDIO_ID_RE.match(iid) or not isinstance(body.get("approve"), bool):
        return J({"error": "item_id and approve (true/false) are required"}, 400)
    try:
        with _db_lock:
            res = astudio.decide(con(), iid, body["approve"], "admin")
            rev_registry.audit(con(), "admin", "studio.decided", iid, res, dry_run=dry_run())
    except ValueError as e:
        return J({"error": str(e)}, 409)
    return J({"ok": True, **res})


@guarded(bucket="control")
async def campaign_map(request: Request):
    body = await _body(request)
    try:
        with _db_lock:
            res = cingest.set_mapping(con(), str(body.get("channel", "")), str(body.get("campaign_id", "")),
                                      body.get("app") or None, APPS, ignored=bool(body.get("ignored")), by="admin")
            rev_registry.audit(con(), "admin", "campaign.mapped", f"{res['channel']}|{res['campaign_id']}", res, dry_run=dry_run())
    except ValueError as e:
        return J({"error": str(e)}, 400)
    return J({"ok": True, **res})


# --------------------------------------------------------------------------- #
# Revenue (Stage B: registry + data-source status; numbers arrive with Stage C/D)
# --------------------------------------------------------------------------- #
def _money_str(v):
    return None if v is None else str(v)


FACT_TABLES = ("sales_reports", "financial_reports", "subscription_events", "refund_events", "advertising_spend")


@guarded
async def revenue_get(request: Request):
    with _db_lock:
        reg = rev_registry.registry(con())
        counts = {}
        for t in FACT_TABLES:
            plat = "platform" if t == "advertising_spend" else "source_platform"
            cur = con().execute(f"select {plat} as p, count(*) as n from {REV}.{t} group by 1")
            for p, n in cur.fetchall():
                counts.setdefault(p, {})[t] = int(n)
        cmp = rev_compare.compare(con())          # per-app daily downloads / paid units / USD proceeds (one query)
    for a in reg["apps"]:
        for p in a["products"]:
            # the phone only needs the US price; store prices exist for ~170 regions
            us = [x for x in p["prices"] if x.get("territory") == "US"]
            p["price_regions"] = len(p["prices"])
            p["prices"] = us or p["prices"][:1]
            for x in p["prices"]:
                x["amount"] = _money_str(x["amount"])
    with _db_lock:
        ad_state = ceng.source_statuses(con(), bot.load_rules(con()))
    plat_src = {CH_INFO[c]["platform"]: st for c, st in ad_state.items()}
    for s in reg["sources"]:
        s["rows"] = counts.get(s["platform"], {})
        # one status model everywhere: ad accounts use their import history, stores their report state
        s["shared"] = plat_src.get(s["platform"]) or cstatus.from_revenue_source(s)
    return J({**reg, "has_revenue_data": any(counts.get(p, {}).get(t) for p in ("apple_app_store", "google_play")
                                             for t in ("sales_reports", "financial_reports")),
              "compare": cmp, "stage": "B", "dry_run": dry_run()})


@guarded
async def revenue_listing(request: Request):
    body = await request.json()
    try:
        with _db_lock:
            changed = rev_registry.update_listing(con(), str(body.get("app_id", "")), str(body.get("platform", "")),
                                                  dict(body.get("fields") or {}), actor="admin")
    except rev_registry.RegistryError as e:
        return J({"error": str(e)}, 400)
    return J({"ok": True, "changed": changed})


@guarded
async def revenue_retry_play_reports(request: Request):
    """'Retry reports' on the Google Play card: the next hourly run retries the reports step only
    (products keep their own daily guard). The service account key lives on adbot-hourly."""
    from revenue import google_play
    with _db_lock:
        google_play.request_report_retry(con(), actor="admin")
    return J({"ok": True, "next_run": store_check.next_hourly_run().isoformat()})


@guarded
async def revenue_check_ids(request: Request):
    """'Check store IDs': confirm each app's Apple ID / bundle ID / Play package with the stores. Read-only.

    The store keys normally live on adbot-hourly only. A store whose key is also set on this
    web service is checked right now; the other is left as a request for the next hourly run."""
    def work() -> dict:
        with _db_lock:
            n = store_check.request(con(), actor="admin")
            todo = {p: store_check.targets(con(), p) for p in ("apple_app_store", "google_play")}
        if not n:
            return {"error": "Enter the Apple ID or Play package for at least one app first (Edit IDs)."}
        cl = store_check.clients(quick=True)
        done, queued = [], {}
        for platform, rows in todo.items():
            if not rows:
                continue
            if cl[platform] == "no_keys":
                queued[platform] = len(rows)      # adbot-hourly has the keys: it answers at its next scheduled run
                continue
            done += store_check.check_rows(cl[platform], rows)
        checked: dict = {}
        with _db_lock:
            for row, res in done:
                store_check.save(con(), row, res, "admin")
                checked.setdefault(row["platform"], {}).setdefault(res["result"], 0)
                checked[row["platform"]][res["result"]] += 1
        return {"ok": True, "checked": checked, "queued": queued,
                "next_run": store_check.next_hourly_run().isoformat() if queued else None}

    out = await run_in_threadpool(work)
    return J(out, 400 if out.get("error") else 200)


# --------------------------------------------------------------------------- #
# Front end
# --------------------------------------------------------------------------- #
async def index(request: Request):
    return FileResponse(WEB / "index.html", headers={"Cache-Control": "no-cache"})


async def sw(request: Request):
    # served from the root so it controls the whole app
    return FileResponse(WEB / "sw.js", media_type="text/javascript", headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"})


async def manifest(request: Request):
    return FileResponse(WEB / "manifest.webmanifest", media_type="application/manifest+json")


async def health(request: Request):
    return Response("ok")


class RevalidatedFiles(StaticFiles):
    """App files: the browser must check for a newer copy each time (a cheap 304 when unchanged), so a deploy shows up at once."""

    def file_response(self, *args, **kwargs):
        r = super().file_response(*args, **kwargs)
        r.headers["Cache-Control"] = "no-cache"
        return r


routes = [
    Route("/", index),
    Route("/healthz", health),
    Route("/sw.js", sw),
    Route("/manifest.webmanifest", manifest),
    Route("/api/login", login, methods=["POST"]),
    Route("/api/logout", logout, methods=["POST"]),
    Route("/api/me", me),
    Route("/api/ads", ads),
    Route("/api/books", books),
    Route("/api/keywords", keywords),
    Route("/api/override", override, methods=["POST"]),
    Route("/api/rules", rules_get, methods=["GET"]),
    Route("/api/rules", rules_post, methods=["POST"]),
    Route("/api/log", log),
    Route("/api/trading", trading),
    Route("/api/trading/chart", trading_chart),
    Route("/api/telegram-test", telegram_test, methods=["POST"]),
    Route("/api/run-bot", run_bot_now, methods=["POST"]),
    Route("/api/control", control_get),
    Route("/api/control/mode", control_mode, methods=["POST"]),
    Route("/api/control/stop", control_stop, methods=["POST"]),
    Route("/api/control/resume", control_resume, methods=["POST"]),
    Route("/api/control/emergency-pause", control_emergency, methods=["POST"]),
    Route("/api/control/emergency-clear", control_emergency_clear, methods=["POST"]),
    Route("/api/proposals/decide", proposal_decide, methods=["POST"]),
    Route("/api/campaigns/map", campaign_map, methods=["POST"]),
    Route("/api/studio", studio_get),
    Route("/api/studio/decide", studio_decide, methods=["POST"]),
    Route("/api/studio/mockup", studio_mockup),
    Route("/api/revenue", revenue_get),
    Route("/api/revenue/listing", revenue_listing, methods=["POST"]),
    Route("/api/revenue/check-ids", revenue_check_ids, methods=["POST"]),
    Route("/api/revenue/retry-play-reports", revenue_retry_play_reports, methods=["POST"]),
    Mount("/static", RevalidatedFiles(directory=str(ROOT / "static")), name="static"),
    Mount("/web", RevalidatedFiles(directory=str(WEB)), name="web"),
]

app = Starlette(routes=routes, middleware=[Middleware(GZipMiddleware, minimum_size=800)])

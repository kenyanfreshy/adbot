"""
Read-only check of the Apple Ads Platform API v1 against the real account, before AdBot relies on it.

  python scripts/apple_ads_check.py [days]      # default 14; needs the ASA_* settings AdBot already uses

Prints the ad account and its campaigns, then compares spend, taps and installs per campaign and day with the old
API v5, which answers until January 26, 2027. It writes nothing to Apple Ads or the database.
Exit code 1 if the two APIs disagree.
"""
import datetime as dt
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import dlt_pipeline as bot  # noqa: E402

V5 = "https://api.searchads.apple.com/api/v5"


def v5_days(a, start, end) -> dict:
    out, offset = {}, 0
    while True:
        body = {"startTime": start.isoformat(), "endTime": end.isoformat(), "granularity": "DAILY", "timeZone": "ORTZ", "returnRowTotals": False,
                "selector": {"orderBy": [{"field": "localSpend", "sortOrder": "DESCENDING"}], "pagination": {"offset": offset, "limit": 1000}}}
        j = bot.http("POST", f"{V5}/reports/campaigns", json=body, headers={**a._auth(), "X-AP-Context": f"orgId={a.org_id}"}).json()
        rows = (((j.get("data") or {}).get("reportingDataResponse") or {}).get("row")) or []
        for r in rows:
            for g in r.get("granularity") or []:
                if a._has_metrics(g):
                    out[(str(r["metadata"]["campaignId"]), g["date"])] = a._measures(g)
        if len(rows) < 1000:
            return out
        offset += 1000


def main() -> int:
    a = bot.AppleSearchAds()
    if not a.configured:
        print("Apple Ads isn't configured here (ASA_CLIENT_ID, ASA_TEAM_ID, ASA_KEY_ID, ASA_ORG_ID, ASA_PRIVATE_KEY)")
        return 1
    days = max(2, min(90, int(sys.argv[1]) if len(sys.argv) > 1 else 14))
    end = dt.date.today() - dt.timedelta(days=1)          # finished days only: today still changes between two calls
    start = end - dt.timedelta(days=days - 1)
    print(f"Ad account {a.ad_account_id()} (ASA_ORG_ID is {a.org_id})")
    for c in a.campaigns():
        print(f"  {c['id']}  {a._status(c)}  {c.get('name')}  placements: {', '.join(a._targets(c, 'supplyPlacement')) or 'NOT STATED'}")
    new = {(str(m.get("id")), g["date"]): a._measures(g) for m, ds in a._daily_report("campaigns", start, end) for g in ds if a._has_metrics(g)}
    old = v5_days(a, start, end)
    bad = [k for k in sorted(set(new) | set(old)) if new.get(k) != old.get(k)]
    for k in bad:
        print(f"  DIFFERENT campaign {k[0]} on {k[1]}: v5 {old.get(k)}, v1 {new.get(k)}")
    print(f"{start} to {end}: {len(old)} campaign days in v5, {len(new)} in v1, {len(bad)} different")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

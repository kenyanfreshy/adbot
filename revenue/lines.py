"""
One definition of "what counts" for every screen and agent that reads store money (read-only).

  LINES          revenue.sales_reports plus Google Play's earnings lines. Google's sales file has no proceeds, so its
                 proceeds come from the monthly earnings file (transaction_type 'earnings', no units). Apple's finance
                 lines are NOT added: they confirm sales whose proceeds the daily reports already carry.
                 `app_key` is the registered app_id, or the key of a known app outside the registry (EXTRA_APPS).
  PAID_UNITS     paid units. A free trial start, or anything else the customer paid nothing for, is not a paid unit.
  awaiting_proceeds()  Google Play sales whose month has no earnings report yet: a real sale, unknown proceeds.
"""
from __future__ import annotations

import datetime as dt

from .schema import SCHEMA

# Other apps in the store account, by app SKU: reported on, not managed by the ad bot.
EXTRA_APPS = {"vitalsync-health-tracker-00": ("vitalsync", "VitalSync Health Tracker")}

PAID_TYPES = ("subscription", "iap")
_PAID = ", ".join(f"'{t}'" for t in PAID_TYPES)
_EXTRA = " ".join(f"WHEN '{sku}' THEN '{key}'" for sku, (key, _n) in EXTRA_APPS.items())

# Google can publish an earnings month again; each file is the whole month, so only the newest one counts.
CURRENT_EARNINGS = (f"source_platform = 'google_play' AND source_report_id IN (SELECT arg_max(source_report_id, imported_at) "
                    f"FROM {SCHEMA}.financial_reports WHERE source_platform = 'google_play' GROUP BY fiscal_period)")

LINES = (
    f"(SELECT coalesce(app_id, CASE coalesce(parent_ref, sku) {_EXTRA} END) AS app_key, app_id, coalesce(parent_ref, sku) AS app_sku, "
    "source_platform, period_start, transaction_type, units, customer_price, proceeds_amount, proceeds_currency, data_status "
    f"FROM {SCHEMA}.sales_reports UNION ALL "
    "SELECT app_id, app_id, source_app_ref, source_platform, period_start, 'earnings', NULL, NULL, proceeds_amount, currency, data_status "
    f"FROM {SCHEMA}.financial_reports WHERE {CURRENT_EARNINGS})")

# 0 (not "unavailable") when the only lines were free; NULL when there were no purchase lines at all
PAID_UNITS = (f"sum(CASE WHEN coalesce(customer_price, proceeds_amount, 1) = 0 THEN 0 ELSE units END) "
              f"FILTER (WHERE transaction_type IN ({_PAID}))")


def awaiting_proceeds(con, start: dt.date, end: dt.date) -> list[dict]:
    """Google Play sales between two dates with no proceeds yet, per app, day and currency. Amounts are before fees."""
    rows = con.execute(
        f"SELECT app_id, CAST(period_start AS VARCHAR), currency, sum(units), sum(gross_amount) FROM {SCHEMA}.sales_reports "
        f"WHERE source_platform = 'google_play' AND transaction_type IN ({_PAID}, 'refund') AND proceeds_amount IS NULL "
        "AND gross_amount <> 0 AND period_start BETWEEN ? AND ? AND strftime(period_start, '%Y-%m') NOT IN "
        f"(SELECT fiscal_period FROM {SCHEMA}.financial_reports WHERE source_platform = 'google_play') "
        "GROUP BY 1, 2, 3 ORDER BY 2, 1", [start, end]).fetchall()
    return [{"app_id": a, "day": str(d)[:10], "store": "google_play", "currency": c, "units": int(u or 0), "gross": float(g)}
            for a, d, c, u, g in rows]

"""App comparison for the Revenue tab (revenue/compare.py): per-app daily downloads, paid units and USD proceeds,
with apps outside the registry grouped by store SKU and other currencies counted but never added."""
import datetime as dt
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
try:
    import duckdb
except ImportError:
    sys.path.insert(0, HERE)
    import duckdb_cli_shim as duckdb  # type: ignore

from revenue import compare
from revenue.schema import SCHEMA as S, ensure_schema

TODAY = dt.date(2026, 10, 27)
COLS = ("line_key", "source_platform", "app_id", "source_app_ref", "currency", "period_start", "period_end", "data_status",
        "transaction_type", "units", "proceeds_amount", "proceeds_currency", "sku", "parent_ref", "imported_at",
        "reporting_timezone", "source_report_id")


class Compare(unittest.TestCase):
    def setUp(self):
        self.con = duckdb.connect(":memory:")
        ensure_schema(self.con)
        self.n = 0

    def add(self, day, ttype, units, proceeds=None, ccy="USD", app_id=None, sku=None, parent=None, status="estimated"):
        self.n += 1
        d = TODAY - dt.timedelta(days=day)
        self.con.execute(f"INSERT INTO {S}.sales_reports ({', '.join(COLS)}) VALUES ({', '.join('?' * len(COLS))})",
                         [f"k{self.n}", "apple_app_store", app_id, "6774855397", ccy, d, d, status, ttype, units,
                          proceeds, ccy if proceeds is not None else None, sku, parent, dt.datetime(2026, 10, 27),
                          "America/Los_Angeles", "r1"])

    def test_registered_app_metrics_by_day(self):
        self.add(3, "download", 5, 0, app_id="rnr_pro", sku="rnr")
        self.add(3, "subscription", 2, 13.98, app_id="rnr_pro", parent="rnr")
        self.add(3, "iap", 1, 84.99, app_id="rnr_pro", parent="rnr")
        self.add(3, "restore", 4, 0, app_id="rnr_pro", parent="rnr")          # restores are not paid units
        self.add(3, "redownload", 9, 0, app_id="rnr_pro", sku="rnr")          # nor are re-downloads new downloads
        out = compare.compare(self.con, today=TODAY)
        day, downloads, paid, proceeds, store_ = out["series"]["rnr_pro"][0]
        self.assertEqual(store_, "apple_app_store")
        self.assertEqual((day, downloads, paid), ("2026-10-24", 5, 3))
        self.assertAlmostEqual(proceeds, 98.97, places=2)
        self.assertTrue(out["estimated"])
        self.assertEqual(out["extra_apps"], [])

    def test_unmatched_app_grouped_by_sku_and_named(self):
        self.add(2, "download", 1, sku="vitalsync-health-tracker-00")
        self.add(2, "subscription", 1, 4.24, sku="vitalsync.healthtracker.premium_monthly", parent="vitalsync-health-tracker-00")
        self.add(5, "download", 3, sku="some-other-app")
        out = compare.compare(self.con, today=TODAY)
        self.assertEqual(out["series"]["vitalsync"], [["2026-10-25", 1, 1, 4.24, "apple_app_store"]])   # app row + its IAP row, one app
        self.assertIn({"app_id": "vitalsync", "name": "VitalSync Health Tracker", "sku": "vitalsync-health-tracker-00"}, out["extra_apps"])
        self.assertIn("sku:some-other-app", out["series"])

    def test_other_currencies_counted_not_added(self):
        self.add(1, "subscription", 1, 4.24, app_id="ccrn_adult")
        self.add(1, "subscription", 1, 3.99, ccy="EUR", app_id="ccrn_adult")
        out = compare.compare(self.con, today=TODAY)
        self.assertAlmostEqual(out["series"]["ccrn_adult"][0][3], 4.24, places=2)
        self.assertEqual(out["other_currency_rows"], 1)

    def test_missing_metric_is_unavailable_not_zero(self):
        self.add(1, "download", 2, app_id="nursebound_pro")                    # no proceeds reported at all
        row = compare.compare(self.con, today=TODAY)["series"]["nursebound_pro"][0]
        self.assertEqual(row[1], 2)
        self.assertIsNone(row[2])                                               # no paid rows: unavailable
        self.assertIsNone(row[3])                                               # no proceeds: unavailable, not $0

    def test_stores_kept_apart(self):
        self.add(1, "download", 4, app_id="rnr_pro")
        self.con.execute(f"INSERT INTO {S}.sales_reports ({', '.join(COLS)}) VALUES ({', '.join('?' * len(COLS))})",
                         ["gp1", "google_play", "rnr_pro", "com.alexkorir.rapidnursingreview", "XXX", TODAY - dt.timedelta(days=1),
                          TODAY - dt.timedelta(days=1), "estimated", "download", 6, None, None, "com.alexkorir.rapidnursingreview", None,
                          dt.datetime(2026, 10, 27), "Google Play statistics date", "r2"])
        out = compare.compare(self.con, today=TODAY)
        self.assertEqual(sorted(r[4] for r in out["series"]["rnr_pro"]), ["apple_app_store", "google_play"])
        self.assertEqual({r[4]: r[1] for r in out["series"]["rnr_pro"]}, {"apple_app_store": 4, "google_play": 6})
        self.assertEqual(out["stores"], ["apple_app_store", "google_play"])

    def test_free_trial_is_not_a_paid_unit(self):
        self.add(4, "subscription", 1, 0, app_id="rnr_pro", parent="rnr")      # trial start: $0
        self.add(3, "subscription", 1, 4.24, app_id="rnr_pro", parent="rnr")
        rows = compare.compare(self.con, today=TODAY)["series"]["rnr_pro"]
        self.assertEqual([r[2] for r in rows], [0, 1])

    def play(self, key, day, gross):
        d = dt.date.fromisoformat(day)
        self.con.execute(f"INSERT INTO {S}.sales_reports ({', '.join(COLS)}, customer_price, gross_amount) VALUES ({', '.join('?' * (len(COLS) + 2))})",
                         [key, "google_play", "rnr_pro", "pkg", "USD", d, d, "estimated", "subscription", 1, None, None, "rnr_pro", None,
                          dt.datetime(2026, 10, 27), "UTC", "google:sales", gross, gross])

    def earn(self, key, day, amount, rid, imported):
        d = dt.date.fromisoformat(day)
        cols = ("financial_key", "source_platform", "app_id", "source_app_ref", "currency", "period_start", "period_end", "reporting_timezone", "source_report_id",
                "imported_at", "data_status", "fiscal_period", "proceeds_amount")
        self.con.execute(f"INSERT INTO {S}.financial_reports ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                         [key, "google_play", "rnr_pro", "pkg", "USD", d, d, "PT", rid, imported, "finalized", day[:7], amount])

    def test_google_sale_waits_for_the_earnings_report(self):
        self.play("g1", "2026-09-05", "40.00")
        self.play("g2", "2026-10-05", "40.00")
        out = compare.compare(self.con, today=TODAY)
        self.assertEqual([(a["day"], a["gross"]) for a in out["awaiting"]], [("2026-09-05", 40.0), ("2026-10-05", 40.0)])
        self.assertEqual([r[3] for r in out["series"]["rnr_pro"]], [None, None])
        # September's earnings arrive, then Google publishes the month again: only the newest file counts
        t = dt.datetime(2026, 10, 5)
        for rid, when in (("e:1", t), ("e:2", t + dt.timedelta(days=1))):
            self.earn(rid + "c", "2026-09-05", "40.00", rid, when)
            self.earn(rid + "f", "2026-09-05", "-6.00", rid, when)
        out = compare.compare(self.con, today=TODAY)
        self.assertEqual([a["day"] for a in out["awaiting"]], ["2026-10-05"])
        self.assertEqual([(r[0], r[2], r[3]) for r in out["series"]["rnr_pro"]], [("2026-09-05", 1, 34.0), ("2026-10-05", 1, None)])

    def test_window(self):
        self.add(compare.WINDOW_DAYS + 1, "download", 7, app_id="rnr_pro")     # older than the window: left out
        self.add(compare.WINDOW_DAYS, "download", 1, app_id="rnr_pro")
        out = compare.compare(self.con, today=TODAY)
        self.assertEqual([r[1] for r in out["series"]["rnr_pro"]], [1])
        self.assertEqual(compare.compare(self._empty(), today=TODAY)["series"], {})

    def _empty(self):
        c = duckdb.connect(":memory:")
        ensure_schema(c)
        return c


if __name__ == "__main__":
    unittest.main()

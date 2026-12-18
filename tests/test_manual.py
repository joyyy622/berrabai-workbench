import base64
import io
import sqlite3
import unittest
import openpyxl
import business
import weekly


def fixture(qty=2, price=800):
    wb = openpyxl.Workbook()
    for row in [
        ["下单时间", "产品", "数量", "售价", "备注", "快递", "客户地址", "特殊情况"],
        [5.9, "花", 1, 388, "sensitive", "tracking", "private", "free text"],
        [5.1, "花束", qty, price],
        [None, "花", 1, 388],
        [5.19, "蓝", 1, 300],
        [5.2, "蓝", 1, 300],
        [5.29, "红", 1, 300],
        [5.3, "红", 1, 300],
        [None, None, 8, 2776],
        ["成本"],
        ["项目", "金额", "代付人", "备注"],
        ["包装", 50, "supplier"],
        ["总成本", 50],
        ["总收入", 2776],
    ]:
        wb.active.append(row)
    raw = io.BytesIO()
    wb.save(raw)
    return dict(
        file=base64.b64encode(raw.getvalue()).decode(),
        year=2026,
        kind="orders",
        name="test.xlsx",
    )


class Manual(unittest.TestCase):
    def setUp(self):
        self.c = sqlite3.connect(":memory:")
        self.c.row_factory = sqlite3.Row
        with self.c:
            business.init_business(self.c)
        with self.c:
            weekly.migrate(self.c)

    def call(self, op, d):
        with self.c:
            return weekly.dispatch(self.c, op, d, None)

    def preview(self, d):
        return self.call("manual-preview", d)

    def save(self, d, target=0):
        x = self.preview(d)
        return self.call(
            "manual-save",
            dict(d, target=target, signature=x["signature"], version=x["version"]),
        )

    def test_sheet(self):
        d = fixture()
        x = self.preview(d)
        self.assertTrue(x["manual"])
        self.assertEqual(x["stats"], dict(lines=7, units=8, amount=277600, flagged=1))
        self.assertEqual(x["totals"]["总成本"], 5000)
        self.assertEqual(x["filled"], 1)
        self.assertEqual(
            [r["day"] for r in x["inferred"]],
            ["2026-05-10", "2026-05-20", "2026-05-30"],
        )
        self.assertEqual(x["rows"][2]["day"], "2026-05-10")
        self.assertEqual(x["notes"], [])
        self.assertNotIn("private", str(x))
        self.assertEqual(
            self.preview(dict(d, pricing="unit"))["stats"]["amount"], 357600
        )
        self.assertEqual(
            self.preview(dict(d, dates={"3": "2026-05-01"}))["rows"][2]["day"],
            "2026-05-01",
        )

    def test_revision(self):
        d = fixture()
        old = self.save(d)["id"]
        self.assertEqual(old, self.save(dict(d, name="copy.xlsx"))["id"])
        new = self.save(fixture(3), old)["id"]
        self.assertNotEqual(old, new)
        current = self.call("summary", dict(end="2026-05-30"))
        self.assertEqual(current["b"]["q"], 0)
        self.assertFalse(current["b"]["full"])
        self.assertEqual(len(current["manualBooks"]), 1)
        self.assertEqual(current["manualBooks"][0]["stats"]["units"], 9)
        self.assertEqual(self.call("manual-book", dict(id=old))["stats"]["units"], 8)
        for secret in ("private", "sensitive", "supplier", "tracking", "free text"):
            self.assertNotIn(
                secret,
                self.c.execute(
                    "select data from weekly_log where id=?", (new,)
                ).fetchone()[0],
            )

    def test_rejected(self):
        d = fixture()
        with self.assertRaises(ValueError):
            self.save(fixture(0))
        with self.assertRaises(ValueError):
            self.call("manual-save", dict(d, signature="changed", version=1))
        self.save(d)
        with self.assertRaises(weekly.Conflict):
            self.call("manual-save", dict(d, version=1))

    def test_standard(self):
        d = dict(
            file=base64.b64encode(
                "订单号,日期,产品,数量,售价\n01,5.1,花,1,99".encode()
            ).decode(),
            name="a.csv",
            year=2026,
        )
        self.assertFalse(self.preview(d)["manual"])

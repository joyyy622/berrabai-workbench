import unittest, sqlite3, base64, json, io, os
from pathlib import Path
from unittest.mock import Mock, patch
import business, weekly as w

root = Path(__file__).resolve().parents[1]


def sample(k):
    return (root / "examples/weekly" / f"{k}.csv").read_text()


def db():
    c = sqlite3.connect(":memory:")
    c.row_factory = sqlite3.Row
    with c:
        business.init_business(c)
    with c:
        w.migrate(c)
    return c


def put(c, k, text=None, **kw):
    raw = sample(k) if text == None else text
    d = dict(
        kind=k,
        start="2026-11-30",
        end="2026-12-13",
        full=True,
        piece=True,
        name="test.csv",
        file=base64.b64encode(raw.encode() if isinstance(raw, str) else raw).decode(),
    )
    d.update(kw)
    with c:
        result = w.dispatch(c, "preview", d, None)
    if result["errors"]:
        raise ValueError(result["errors"])
    with c:
        w.dispatch(c, "commit", dict(d, version=result["version"]), None)
    return result


def week(c):
    return w.compare(c, "2026-12-13")


def demo():
    c = db()
    for k in ["rules", "agents"]:
        put(c, k)
    rows = sample("orders").strip().splitlines()
    agents = ["订单号,归属类型,代理代号"]
    for i, q in enumerate([1, 2, 1, 2, 1, 3, 1, 2, 1, 1, 1, 2, 1, 5]):
        oid = f"S{i:03}"
        day = w.shift("2026-11-30", i)
        name, p = [
            ("生日小羊", 318),
            ("哭哭兔（无眼睛）", 568),
            ("独家设计哭哭兔", 788),
        ][i % 3]
        rows.append(f"{oid},01,{day},{name},粉,{q},{p*q},0,0,已支付")
        if i != 10:
            agents.append(f"{oid},直营,")
    put(c, "orders", "\n".join(rows))
    put(c, "agents", "\n".join(agents))
    s = week(c)
    s["last"] = None
    (root / "dist/weekly-demo.js").write_text("window.sampleWeek=" + w.pack(s) + ";\n")


class Weekly(unittest.TestCase):
    def setUp(self):
        self.c = db()
        for k in w.fields:
            put(self.c, k)

    def test_sample(self):
        s = week(self.c)
        b = s["b"]
        self.assertEqual(
            [b[k] for k in "q lines units paid net avg cost fee balance".split()],
            [2, 3, 4, 224200, 224200, 112100, 142230, 13000, 68970],
        )
        self.assertEqual(s["a"]["q"], 0)
        self.assertEqual(put(self.c, "orders")["same"], 3)
        put(self.c, "agents", sample("agents").replace("直营", "未知"))
        b = week(self.c)["b"]
        self.assertEqual(
            (b["net"], b["balance"], b["partial"], b["covered"]),
            (224200, None, 47165, 2),
        )

    def test_refund(self):
        with self.c:
            w.dispatch(self.c, "report", dict(version=4, end="2026-12-13"), None)
        put(self.c, "orders", sample("orders").replace("1136.00,0", "1136.00,20"))
        b = week(self.c)["b"]
        self.assertEqual((b["net"], b["units"], b["balance"]), (222200, 4, None))
        put(self.c, "rules", keep=True)
        self.assertEqual(week(self.c)["b"]["balance"], 66970)
        with self.c:
            self.assertEqual(
                w.dispatch(self.c, "archive", dict(id=5), None)["b"]["net"], 224200
            )

    def test_status(self):
        put(self.c, "orders", sample("orders").replace("已支付", ""))
        self.assertIsNone(week(self.c)["delta"])

    def test_whole(self):
        put(self.c, "orders", sample("orders").replace("318.00", "1136.00"), whole=True)
        self.assertEqual(week(self.c)["b"]["paid"], 192400)
        self.assertIsNone(week(self.c)["b"]["balance"])

    def test_conflict(self):
        with self.assertRaises(ValueError):
            put(
                self.c,
                "orders",
                sample("orders")
                + sample("orders").splitlines()[1].replace("1136", "900"),
            )
        with self.assertRaises(w.Conflict):
            w.dispatch(self.c, "commit", dict(version=0), None)

    def test_xlsx(self):
        import openpyxl

        book = openpyxl.Workbook()
        book.active.append(["订单号", "归属类型"])
        book.active.append(["001", "直营"])
        f = io.BytesIO()
        book.save(f)
        put(self.c, "agents", f.getvalue(), name="a.xlsx")
        self.assertIn("001", w.ledger(self.c, "agents"))

    def test_blank_xlsx_mapping(self):
        import openpyxl, csv

        book = openpyxl.Workbook()
        for row in csv.reader(sample("orders").splitlines()):
            book.active.append(row)
        raw = io.BytesIO()
        book.save(raw)
        for blank in ("", None):
            result = put(
                self.c,
                "orders",
                raw.getvalue(),
                name="test.xlsx",
                mapping={"SKU": blank, "规格": blank, "源更新时间": blank},
            )
            self.assertEqual(result["same"], 3)

    def test_header_diagnostics(self):
        for head, expected in [
            ("下单时间,产品,数量,售价", "订单号、明细编号、实付金额"),
            ("订单号,订单号,商品名称", "「订单号」重复"),
        ]:
            data = base64.b64encode((head + "\n1,2,3\n4,5,6").encode()).decode()
            result, changes = w.preview(
                self.c,
                dict(
                    kind="orders",
                    name="test.csv",
                    file=data,
                    start="2026-12-01",
                    end="2026-12-15",
                ),
            )
            self.assertEqual(len(result["errors"]), 1)
            self.assertIn(expected, result["errors"][0])
            self.assertFalse(changes)

    def test_legacy(self):
        c = db()
        put(
            c,
            "orders",
            (root / "examples/sample-orders.csv").read_text("utf-8-sig"),
            start="2026-11-12",
            end="2026-11-25",
        )
        s = w.compare(c, "2026-11-25")
        self.assertEqual(
            [s["b"][k] for k in "q units paid refund net".split()] + [s["a"]["net"]],
            [24, 58, 3123400, 134000, 2989400, 2057000],
        )

    def test_volume(self):
        rows = [sample("orders").splitlines()[0]]
        for day, count, price, refund in [
            ("2026-12-01", 100, 500, 500),
            ("2026-12-10", 70, 480, 800),
        ]:
            for i in range(count):
                rows.append(
                    f"{day}-{i},01,{day},测试款,白,1,{price},{refund//2 if i<2 else 0},0,已支付"
                )
        c = db()
        put(c, "orders", "\n".join(rows))
        s = week(c)
        self.assertEqual(
            s["parts"], dict(订单量影响=-1500000, 客单价影响=-140000, 退款影响=-30000)
        )
        for groups in s["groups"].values():
            self.assertEqual(sum(x["delta"] for x in groups), -1670000)
        self.assertEqual(s["delta"], -1670000)

    def test_missing_zero(self):
        c = db()
        put(c, "orders", start="2026-12-07")
        self.assertIsNone(w.compare(c, "2026-12-20")["delta"])
        put(
            c,
            "orders",
            sample("orders").splitlines()[0],
            start="2026-12-14",
            end="2026-12-20",
            count="0",
        )
        self.assertEqual(w.compare(c, "2026-12-20")["delta"], -224200)

    def test_old_version(self):
        def source(day):
            return "\n".join(
                line + ("," + "源更新时间" if not i else "," + day)
                for i, line in enumerate(sample("orders").splitlines())
            )

        put(self.c, "orders", source("2026-12-15").replace("1136.00,0", "1136.00,20"))
        with self.assertRaises(ValueError):
            put(self.c, "orders", source("2026-12-14"))
        self.assertEqual(week(self.c)["b"]["refund"], 2000)

    def test_model(self):
        with patch.dict(os.environ, WEEKLY_AI="1"):
            for ai in [
                Mock(side_effect=TimeoutError),
                Mock(return_value="bad"),
                Mock(return_value='{"findings":[{"evidence_ids":["FAKE"]}]}'),
            ]:
                s = week(self.c)
                s["notes"] = [dict(metric="net", title="变化")]
                self.assertIn("message", w.explain(s, ai, 0))
                self.assertEqual(ai.call_count, 2)


if __name__ == "__main__":
    demo()

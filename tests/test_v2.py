import base64
import json
import unittest
from unittest.mock import patch
import manual
import local_agent


def book(text, **opts):
    data = dict(
        name="review.csv",
        file=base64.b64encode(text.encode()),
        kind="auto",
        year=2026,
        analysisV2=True,
    )
    return manual.inspect_sheet(dict(data, **opts))


class Intake(unittest.TestCase):
    def test_duplicates_and_unknown(self):
        x = book(
            "订单编号,明细编号,下单时间,实付,状态\nA,01,2026-03-04,25,已支付\nA,01,2026-03-04,25,已支付\nA,02,2026-03-04,18,已支付\nB,01,未知,40,已完成\nC,01,2026-03-05,86,未核\nD,01,2026-03-05,88,已取消"
        )
        self.assertEqual(x["stats"]["amount"], 8300)
        self.assertEqual(x["stats"]["orders"], 2)
        self.assertEqual(len(x["issues"]), 4)

    def test_conflict_quarantine(self):
        x = book("订单号,明细编号,实付\nA,1,10\nA,1,16\nA,2,100\nB,1,5")
        self.assertEqual(x["stats"]["amount"], 500)
        self.assertEqual(len(x["issues"]), 3)

    def test_regions_and_catalog(self):
        data = "业务样本\n交易单号,商品名称,实付\nA,花,50\n合计,,50\n娃娃名称,成本,售价,代理利润\n小兔,569.95,788,52"
        x = book(data)
        self.assertEqual(len(x["regions"]), 2)
        self.assertEqual(x["stats"]["amount"], 5000)
        self.assertEqual(book(data, region=1)["rows"][0]["balance"], 16605)

    def test_manual(self):
        text = "下单时间,产品,数量,售价,特殊情况\n5.9,花,1,25,\n5.1,兔,3,2258,退款370 private"
        x = book(text)
        self.assertTrue(x["pendingPrice"] and x["pendingYear"])
        self.assertEqual(x["stats"]["units"], 4)
        y = book(text, pricing="unit", yearConfirmed=True)
        self.assertEqual(y["rows"][1]["amount"], 677400)
        self.assertNotIn("private", json.dumps(y))
        self.assertIn("370", y["issues"][0][2])

    def test_unknown_table_keeps_profile_private(self):
        x = book("名称,花色,备注\n花,红,private")
        self.assertIn("profile", x)
        self.assertNotIn("private", str(x))
        self.assertNotIn("备注", str(x))

    def test_incomplete_amount_does_not_abort(self):
        x = book(
            "订单号,下单日期,商品,实付金额\nA,2025-12-01,兔,10\nB,2025-12-02,花,abc"
        )
        self.assertEqual(x["stats"]["amount"], 1000)
        self.assertEqual(x["issues"][0][:2], [3, "待核"])


class Agent(unittest.TestCase):
    def setUp(self):
        self.b = book("订单号,成交渠道,实付\nA,自营,10\nB,自营,20\nC,代理,110")
        self.key = local_agent.snapshot("one", book=self.b)

    def tearDown(self):
        local_agent.snapshot("one", clear=True)

    def test_session(self):
        self.assertIsNone(local_agent.snapshot("two", token=self.key))
        local_agent.snapshot("one", token=self.key, clear=True)
        self.assertIsNone(local_agent.snapshot("one", token=self.key))

    def test_constraint_and_invalid_evidence(self):
        calls = [
            dict(
                function=dict(
                    name="exclude_largest",
                    arguments=dict(channel="all", count=1, scope="both"),
                )
            )
        ]
        with patch.object(
            local_agent,
            "chat",
            side_effect=[
                dict(role="assistant", tool_calls=calls),
                dict(content='{"evidence":"X","action":"bad"}'),
            ],
        ):
            r = local_agent.ask(
                "one", dict(snapshot=self.key, question="只看自营，再去掉最大一单")
            )
        self.assertIn("¥10.00", r["evidence"][0]["result"])
        self.assertFalse(r["action"])

    def test_refuses_unregistered_and_offline(self):
        with patch.object(
            local_agent,
            "chat",
            return_value=dict(
                tool_calls=[dict(function=dict(name="write", arguments={}))]
            ),
        ):
            self.assertIn("errorText", local_agent.ask("one", dict(snapshot=self.key)))
        with patch.object(local_agent, "chat", side_effect=TimeoutError()):
            self.assertIn("errorText", local_agent.ask("one", dict(snapshot=self.key)))

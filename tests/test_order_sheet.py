import base64
import unittest

from manual import inspect_sheet


def preview(text, **options):
    return inspect_sheet(dict(name="sample.csv", year=2026, kind="auto",
                              file=base64.b64encode(text.encode()), **options))


class AutomaticImport(unittest.TestCase):
    def test_header_after_title_and_alternative_labels(self):
        data = preview("订单导出\n模拟订单号,成交日期,用户ID,成交渠道,商品系列,实付金额（元）,收货地址\n"
                       "SIM-001,2026/5/8,U01,自营,花,25.80,private\n"
                       "SIM-002,20260509,U01,代理05,花,15,private\n"
                       "合计,,,,,40.80,\n")
        self.assertEqual(data["header"], 2)
        self.assertTrue(data["simulated"])
        self.assertEqual(data["stats"]["amount"], 4080)
        self.assertEqual(data["stats"]["repeats"], 1)
        self.assertIsNone(data["stats"]["units"])
        self.assertNotIn("private", str(data))
        self.assertNotIn("U01", str(data))

    def test_paid_lines(self):
        data = preview("订单号,明细编号,实付金额,退款金额,数量,退货件数,状态\n"
                       "A,1,40,10,2,1,已支付\nA,2,30,0,1,0,已支付\nB,1,40,0,1,0,已取消\n")
        self.assertFalse(data["errors"])
        self.assertEqual(data["stats"]["orders"], 1)
        self.assertEqual(data["stats"]["refund"], 1000)
        self.assertEqual(data["stats"]["returned"], 1)
        self.assertEqual(data["stats"]["amount"], 7000)

    def test_repeated_order_totals(self):
        text = "交易单号,商品,实付\nA,花,300\nA,兔,300\n"
        self.assertTrue(preview(text)["needScope"])
        self.assertEqual(preview(text, scope="whole")["stats"]["amount"], 30000)
        self.assertEqual(preview(text, scope="line")["stats"]["amount"], 60000)

    def test_ambiguous_amount(self):
        text = "订单号,销售金额,订单金额,运费,退款金额\nA,100,110,10,1\n"
        self.assertEqual(len(preview(text)["amountOptions"]), 2)
        self.assertEqual(preview(text, choose={"recorded": 1})["stats"]["amount"], 10000)
        self.assertEqual(preview(text, choose={"recorded": 2})["stats"]["amount"], 11000)

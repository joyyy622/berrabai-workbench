"""Discover transactional headers and analyze one-order-per-row exports separately."""

import hashlib
import re
from datetime import datetime
from decimal import InvalidOperation
from collections import Counter, defaultdict
from weekly import check, norm, number, pack, paid, skip


LABELS = {
    "id": "订单号 订单编号 订单ID 商城订单号 主订单号 交易单号 订单编码 交易订单号 单号 orderid orderno ordernumber",
    "line": "明细编号 订单明细号 明细ID 子订单号 lineid",
    "day": "下单日期 下单时间 订单时间 订单日期 创建时间 订单创建时间 支付日期 支付时间 成交日期 成交时间 日期 orderdate ordertime date",
    "product": "商品系列 产品系列 商品名称 商品名 商品标题 产品名称 产品名 商品 产品 款式 品名 SKU product productname series",
    "category": "商品类型 产品类型 商品类别 品类 商品分类 类目 商品品类 category",
    "paid": "实付金额 实付 订单实付 订单实付金额 支付金额 买家实付 买家实付金额 实际支付金额 实收金额 成交金额 实付总额 paid amountpaid",
    "recorded": "销售金额 销售额 订单金额 总金额 行金额 总售价 金额 售价 amount",
    "qty": "数量 商品数量 件数 购买数量 商品件数 销售数量 qty quantity",
    "refund": "退款金额 明细退款金额 已退款金额 refundamount",
    "returned": "退货件数 退货数量 returnedquantity",
    "channel": "成交渠道 订单渠道 销售渠道 渠道 代理代号 代理编号 代理ID 代理 归属代理 channel",
    "buyer": "用户ID 客户ID 会员ID 买家ID 顾客ID 用户编号 会员编号 客户编号 userid customerid buyerid",
    "status": "订单状态 支付状态 交易状态 状态 status",
    "source": "来源 数据来源 数据类型",
    "type": "购买类型 购买属性 首购复购",
    "unit": "单价 单件价格 单件售价 unitprice",
}


def clean(x):
    s = re.sub(r"[\s_\-]+", "", norm(str(x)).lower())
    s = re.sub(r"^(模拟|测试|样例|示例)", "", s)
    return re.sub(r"(\((人民币|rmb|cny)?元?\)|元|/元|￥|¥)$", "", s)


def mapping(head):
    keys = [clean(v) for v in head]
    out = {}
    for field, aliases in LABELS.items():
        for alias in aliases.lower().split():
            if alias in keys:
                out[field] = keys.index(alias)
                break
    return out


# Header terms are hints, not a workbook template. Validate them against cell types,
# using only non-sensitive candidate columns. Never infer cash from cost/discount IDs.
PRIVATE = re.compile(
    "姓名|电话|手机|地址|住址|收件|收货人|快递|物流|联系|身份证|邮箱|微信|昵称|备注|密码|phone|address|email|contact"
)
NOT_SALES = re.compile(
    "费用|提成|成本|运费|税费|应付|未付|退|优惠|折扣|佣金|利润|结算|折让|差额|补贴|折后单价|标价|原价|吊牌|分摊|余额|cost|discount|refund|shipping"
)
PATTERNS = {
    "buyer": r"(用户|客户|顾客|会员|买家|buyer|customer|user).*(id|编号|代码|编码|号|标识|code|no)$",
    "channel": r"渠道|门店|代理(人|商|代码|代号|编号|号)?$|销售平台|业务员|销售员|销售归属|channel|agent|platform",
    "id": r"(订单|交易|成交|流水|销售单|网单|小票|业务单|单据|order|transaction|receipt|invoice).*(id|号|编号|编码|号码|码|no|number|code|标识)$",
    "day": r"(成交|创建|下单|付款|交易|接单|销售|支付|订购|购买|开单|登记|业务).*(日|时间|日期|时刻|时间戳)$|date|timestamp|createdat|paidat|时间$",
    "category": r"类型|品类|类目|分类|category|分类名|大类|小类",
    "product": r"商品|货品|品名|款名|型号|货号|系列|产品|款式|品项|货名|product|item|sku|style|宝贝|下单款|花材",
    "qty": r"数量|件数|销量|购买量|出货量|个数|qty|quantity|units",
    "paid": r"实付|实收|实际付款|实缴|实际支付|买家支付|买家付款|到账|已付金额|paidamount|totalpaid|paymentamount",
    "recorded": r"销售额|销售金额|总价|总金额|成交额|货款|小计|交易额|金额|收款|营收|revenue|salesamount|totalprice|ordertotal|amount",
    "unit": r"单价|unitprice",
    "status": r"订单状态|付款状态|支付情况|交易状态|paymentstatus|orderstatus",
}
DATE_RE = re.compile(r"^(?:19|20)\d{2}[-./年]?\d{1,2}[-./月]?\d{1,2}(?:日|[ T].*)?$")


def infer(head, samples):
    cols = mapping(head)
    used = set(cols.values())
    options = defaultdict(list)
    for j, raw in enumerate(head):
        h = clean(raw)
        if not h or j in used or PRIVATE.search(h) or len(h) > 60:
            continue
        values = [
            str(row[j]).strip()
            for row in samples
            if len(row) > j and row[j] not in (None, "")
        ]
        if not values:
            continue
        n = len(values)
        frac = lambda pred: sum(bool(pred(v)) for v in values) / n
        dated = frac(DATE_RE.match)
        numeric = frac(lambda s: re.fullmatch(r"[¥￥$]?\s*\d[\d,]*(?:\.\d+)?元?", s))
        if NOT_SALES.search(h):
            continue
        for role, rx in PATTERNS.items():
            if role in cols or not re.search(rx, h):
                continue
            if role in ("recorded", "paid", "qty", "unit") and numeric < 0.6:
                continue
            if role in ("id", "buyer") and re.search("金额|数量|时间|日期", h):
                continue
            if role in ("product", "category") and (
                numeric > 0.7 or dated > 0.7 or "金额" in h
            ):
                continue
            if (
                role == "day"
                and not dated
                and "月" not in str(values[0])
                and not re.search(r"[./-]", values[0])
            ):
                continue
            options[role].append((4 + dated if role == "day" else 4, j))
        if dated >= 0.8 and not re.search("发货|寄出|签收|退货|交付", h):
            options["day"].append((3, j))
        if (
            n >= 2
            and numeric >= 0.8
            and frac(lambda s: s.startswith(("¥", "￥")) or s.endswith("元")) >= 0.8
        ):
            options["recorded"].append((2, j))
        if (
            n >= 2
            and frac(
                lambda s: re.fullmatch(r"自营|直营|代理[-_ ]?\w+|门店\w+|线上|线下", s)
            )
            >= 0.85
        ):
            options["channel"].append((2, j))
        if (
            n >= 3
            and len(set(values)) == n
            and frac(
                lambda s: re.fullmatch(r"(?:ORD|SO|NO|SIM|DD|TXN)[-_]?\d{3,}", s, re.I)
            )
            >= 0.9
        ):
            options["id"].append((2, j))
    for role in PATTERNS:
        if role in cols:
            continue
        matches = {j: weight for weight, j in sorted(options[role]) if j not in used}
        if matches:
            top = max(matches.values())
            winners = [j for j, w in matches.items() if w == top]
            if len(winners) == 1:
                cols[role] = winners[0]
                used.add(winners[0])
    return cols


def discover(tables, d):
    choices = []
    fallback = []
    requested = int(d.get("header", 1))
    for name, sample in tables:
        for i, row in enumerate(sample[: max(40, requested)], 1):
            if requested != 1 and i != requested:
                continue
            head = [str(v or "").strip() for v in row]
            if sum(bool(h) for h in head) < 2:
                continue
            # Header rows should consist predominantly of short labels, not observations.
            if (
                sum(
                    isinstance(v, str) and not DATE_RE.match(v.strip()) and len(v) < 60
                    for v in row
                    if v
                )
                >= 2
            ):
                after = sample[i : i + 20]
                fields = infer(head, after)
                if fields.keys() & {"day", "id", "product", "category", "channel"}:
                    fallback.append((len(fields), name, i, fields))
                if not ({"paid", "recorded", "unit"} & fields.keys()):
                    continue
                if not (
                    {"id", "product", "day", "category", "channel"} & fields.keys()
                ):
                    continue
                amount_col = fields.get(
                    "paid", fields.get("recorded", fields.get("unit"))
                )
                filled = sum(
                    len(r) > amount_col
                    and r[amount_col] is not None
                    and str(r[amount_col]).strip() != ""
                    for r in after
                )
                if not filled:
                    continue
                weight = (
                    2 * len(fields)
                    + 5 * ("id" in fields)
                    + 3 * ("paid" in fields)
                    + min(filled, 10) / 10
                )
                if re.search("汇总|统计|核对|看板|总览|说明|汇报|summary", name, re.I):
                    weight -= 4
                if "明细" in name:
                    weight += 1
                choices.append((weight, name, i, fields))
                break
    if not choices and fallback:
        choices = fallback
    if choices:
        _, d["sheet"], d["header"], d["_columns"] = max(choices, key=lambda x: x[0])
        d["_candidates"] = [c[1] for c in choices]


def detect(wb, sheets, d):
    def tables():
        for name in ([d["sheet"]] if d.get("sheet") else sheets):
            yield name, list(
                wb[name].iter_rows(
                    max_row=max(60, int(d.get("header", 1)) + 20),
                    max_col=150,
                    values_only=True,
                )
            )

    discover(tables(), d)


def read_orders(rows, head, header, d, info, digest):
    if d.get("kind") != "auto":
        return None
    cols = d.get("_columns", mapping(head))
    custom = d.get("choose", {})
    amountOptions = [
        {"index": j, "title": v}
        for j, v in enumerate(head)
        if v
        and not PRIVATE.search(clean(v))
        and not NOT_SALES.search(clean(v))
        and not re.search(r"手机|编号|序号|时间|日期|订单号", v)
        and j
        not in {v for k, v in cols.items() if k not in ("paid", "recorded", "unit")}
    ]
    candidates = [
        h
        for h in amountOptions
        if re.search(PATTERNS["paid"] + "|" + PATTERNS["recorded"], clean(h["title"]))
        and not re.search("单价|件数", h["title"])
    ]
    if "recorded" in custom or "paid" in custom:
        for key in ("paid", "recorded", "unit"):
            cols.pop(key, None)
    elif not ({"paid", "recorded", "unit"} & cols.keys()) or (
        len(candidates) > 1 and "paid" not in cols and not "unit" in cols
    ):
        info["amountOptions"] = candidates or amountOptions
        return info
    for k, j in custom.items():
        if k in (
            "paid",
            "recorded",
            "day",
            "id",
            "product",
            "channel",
            "buyer",
            "qty",
            "unit",
        ):
            if j in (None, ""):
                cols.pop(k, None)
            else:
                j = int(j)
                check(
                    0 <= j < len(head)
                    and not PRIVATE.search(clean(head[j]))
                    and not NOT_SALES.search(clean(head[j])),
                    "无效的列选择",
                )
                cols[k] = j
    check(len(set(cols.values())) == len(cols), "同一列不能同时代表两个字段。")
    field = next((k for k in ("paid", "recorded", "unit") if k in cols), None)
    if not field:
        return None
    # Handwritten day blocks need forward fill and a separate totals section.
    if (
        "id" not in cols
        and "qty" in cols
        and "day" in cols
        and "product" in cols
        and field != "paid"
        and "channel" not in cols
        and "buyer" not in cols
    ):
        return None
    if not custom and not (
        {"day", "id", "product", "category", "channel"} & cols.keys()
    ):
        return None
    keys = [clean(v) for v in head]
    for k, j in cols.items():
        if k not in custom:
            check(keys.count(keys[j]) == 1, "存在重名字段，请核对 " + str(head[j]))
    simulated = any("模拟" in str(s) for s in [*head, info["sheet"], d["name"]])
    excluded = unknown = 0
    issues = []
    identities = {}
    conflicts = set()
    v2 = d.get("analysisV2")
    seen = set()
    buyers = {}
    data = []
    errors = []
    in_fen = bool(re.search(r"分[)）]?$", head[cols[field]]))
    previous = None
    for i, row in enumerate(rows, header + 1):
        check(i - header <= 50000, "单表最多支持五万条明细")

        def value(k):
            j = cols.get(k)
            v = row[j] if j is not None and j < len(row) else ""
            if k in ("id", "buyer", "line") and isinstance(v, (float, int)):
                check(
                    isinstance(v, int) and len(str(v)) <= 15, "编号精度不足，需文本编号"
                )
            return "" if v is None else str(v).strip()

        oid = ""
        try:
            if not any(str(v or "").strip() for v in row):
                continue
            if any(
                re.fullmatch(
                    r"(合计|总计|小计|汇总|本页合计|总销售额|total)[:：]?",
                    str(v or "").strip(),
                    re.I,
                )
                for v in row[:4]
            ):
                continue
            if value(field) == head[cols[field]]:
                continue
            oid = value("id")
            if not any(value(k) for k in ("id", "day", "product", field)):
                continue
            status = value("status")
            if status in skip or status.lower() in (
                "cancelled",
                "canceled",
                "unpaid",
                "已作废",
                "已撤销",
            ):
                excluded += 1
                issues.append([i, "未成交", "取消、关闭或未支付"])
                continue
            if (
                "status" in cols
                and status not in paid
                and status.lower()
                not in (
                    "paid",
                    "completed",
                    "成功",
                    "已收款",
                    "完成",
                    "交易完成",
                    "支付完成",
                )
            ):
                unknown += 1
                issues.append([i, "待核", "订单状态未知"])
                continue
            if "id" in cols:
                check(oid, "缺订单号")
            item = value("line")
            if v2 and oid and "line" in cols:
                check(item, "缺少明细编号")
                fingerprint = hashlib.sha256(
                    pack([value(k) for k in cols]).encode()
                ).digest()
                if (oid, item) in identities:
                    if identities[oid, item] == fingerprint:
                        issues.append([i, "重复", "同单同明细且已识别字段相同"])
                    else:
                        conflicts.add(oid)
                        issues.append([i, "待核", "同一明细编号内容冲突，整单隔离"])
                    continue
                identities[oid, item] = fingerprint
            if oid:
                if (oid, item) in seen and not item and not d.get("scope"):
                    info["needScope"] = True
                    check(False, "同一订单号有多行，请选择金额口径。")
                if item:
                    check(
                        (oid, item) not in seen,
                        "订单和明细编号重复，请核对是否重复导出",
                    )
                seen.add((oid, item))
            day = ""
            if "day" in cols:
                raw = value("day")
                if raw:
                    text = (
                        norm(raw)
                        .split(" ")[0]
                        .split("T")[0]
                        .replace("年", "-")
                        .replace("月", "-")
                        .replace("日", "")
                        .replace("/", "-")
                        .replace(".", "-")
                    )
                    if re.fullmatch(r"\d{1,2}-\d{1,2}", text):
                        from manual import parse_date

                        if v2 and not d.get("yearConfirmed"):
                            info["pendingYear"] = True
                        original = row[cols["day"]]
                        try:
                            previous, _ = parse_date(
                                original, int(d["year"]), previous, None
                            )
                        except ValueError:
                            previous = None
                    else:
                        try:
                            previous = datetime.strptime(
                                text,
                                (
                                    "%Y%m%d"
                                    if text.isdigit() and len(text) == 8
                                    else "%Y-%m-%d"
                                ),
                            ).date()
                        except ValueError:
                            previous = None
                    day = previous.isoformat() if previous else ""
                elif not oid and previous:
                    day = previous.isoformat()
            if not day and "day" in cols:
                issues.append([i, "日期待核", "仅计入整表，不推断订单日"])
            amount = number(
                norm(value(field)).replace(",", "").lstrip("¥￥").rstrip("元").strip(),
                not in_fen,
            )
            check(amount is not None, "缺少有效金额")
            try:
                qty = number(value("qty"), False)
            except (ValueError, InvalidOperation):
                qty = None
                issues.append([i, "件数待核", "不影响实付"])
            if field == "unit":
                check(qty is not None, "只有单价，缺少购买数量")
                amount *= qty
            buyer = value("buyer")
            token = buyers.setdefault(buyer, len(buyers) + 1) if buyer else None
            if value("source") in ("模拟", "模拟数据", "合成", "测试"):
                simulated = True
            adjustments = {}
            if field == "paid" and d.get("scope") != "whole":
                if "refund" in cols:
                    text = norm(value("refund")).replace(",", "").lstrip("¥￥")
                    try:
                        adjustments["refund"] = number(text)
                    except (ValueError, InvalidOperation):
                        adjustments["refund"] = None
                    if adjustments["refund"] == None or adjustments["refund"] > amount:
                        issues.append([i, "退款待核", "净实收暂不可用"])
                if "returned" in cols:
                    try:
                        adjustments["returned"] = number(value("returned"), False)
                    except (ValueError, InvalidOperation):
                        adjustments["returned"] = None
            data.append(
                dict(
                    **adjustments,
                    line=i,
                    order=oid,
                    day=day,
                    product=value("product") or value("category") or "未标商品",
                    category=value("category") or "未标类型",
                    channel=value("channel") or "未标渠道",
                    amount=amount,
                    buyer=token,
                    buyType=value("type"),
                    qty=qty,
                )
            )
        except (ValueError, InvalidOperation) as exc:
            if v2 and not info.get("needScope"):
                if oid:
                    conflicts.add(oid)
                issues.append(
                    [
                        i,
                        "待核",
                        (
                            str(exc)
                            if isinstance(exc, ValueError)
                            else "金额或数量格式错误"
                        ),
                    ]
                )
                continue
            errors.append(
                f"第{i}行 · "
                + (str(exc) if isinstance(exc, ValueError) else "金额或数量格式错误")
            )
    if v2:
        meta = {}
        for r in data:
            identity = (r["buyer"], r["channel"], r["day"])
            if r["order"] and meta.setdefault(r["order"], identity) != identity:
                conflicts.add(r["order"])
        issues.extend(
            [r["line"], "待核", "同单信息不一致或明细有误，整单隔离"]
            for r in data
            if r["order"] in conflicts
        )
        data = [r for r in data if r["order"] not in conflicts]
        info["issues"] = issues
    if info.get("needScope"):
        errors = [
            "没有明细编号，同单重复行可能是不同商品，也可能重复导出。请确认金额口径。"
        ]
    if not data and not errors:
        errors.append("未找到可核对的成交记录")
    data.sort(key=lambda r: (r["day"], r["line"]))
    groups = defaultdict(list)
    for r in data:
        groups[r["order"] or r["line"]].append(r)
    if any(len(g) > 1 for g in groups.values()):
        repeated = [g for g in groups.values() if len(g) > 1]
        if any(
            len({(r["buyer"], r["channel"], r["day"]) for r in g}) > 1 for g in repeated
        ):
            errors.append("同单日期、用户或渠道不一致，不能自动合并。")
        if any(len({r["amount"] for r in g}) == 1 for g in repeated) and not d.get(
            "scope"
        ):
            info["needScope"] = True
            errors.append(
                "同一订单的多行金额相同，请确认金额是每行实付，还是整单重复显示。"
            )
        if d.get("scope") == "whole":
            for g in repeated:
                if len({r["amount"] for r in g}) != 1:
                    errors.append("同单金额不一致，不能作为整单重复金额处理。")
                    break
                for n, r in enumerate(g):
                    r["product"] = "整单未分摊"
                    r["category"] = "整单未分摊"
                    if n:
                        r["amount"] = 0
    counts = Counter(
        g[0]["buyer"] for g in groups.values() if g[0]["buyer"] is not None
    )
    known = bool(data) and all(r["buyer"] is not None for r in data) and "id" in cols
    stats = dict(
        lines=len(data),
        orders=len(groups) if "id" in cols else None,
        amount=sum(r["amount"] for r in data),
        users=len(counts) if known else None,
        repeats=sum(n > 1 for n in counts.values()) if known else None,
        units=(
            sum(r["qty"] for r in data)
            if all(r["qty"] is not None for r in data)
            else None
        ),
    )
    check(stats["amount"] < 2**53, "合计金额过大")
    notes = []
    if v2:
        pending = sum(x[1] == "待核" for x in issues)
        if pending:
            notes.append(f"隔离 {pending} 行待核记录，仅显示已覆盖小计。")
        if "status" not in cols:
            notes.append("无状态列，按表内成交记录统计。")
        if "refund" not in cols:
            notes.append("缺少退款列，无法确认净实收。")
        if d.get("scope") == "whole":
            notes.append("整单金额仅计一次，多商品订单不分摊；退款口径需另核。")
    for key, base, label in (
        ("refund", "amount", "退款金额"),
        ("returned", "qty", "退货件数"),
    ):
        if data and key in data[0]:
            if all(
                r[key] is not None and r[base] is not None and r[key] <= r[base]
                for r in data
            ):
                stats[key] = sum(r[key] for r in data)
            else:
                notes.append(f"{label}不完整或超过对应明细，仅展示原值。")
    if excluded or unknown:
        notes.append(f"未计入未支付或取消 {excluded} 行、状态未确认 {unknown} 行。")
    if "id" not in cols:
        notes.append("未找到订单号，按记录行分析，不推算订单数。")
    if "day" not in cols:
        notes.append("未找到日期，仅分析整表。")
    if len(d.get("_candidates", [])) > 1:
        notes.append("多个候选区域分别分析，不叠加。")
    basis = "实付" if field == "paid" else "记录金额"
    info.update(
        manual=True,
        orderSheet=True,
        header=header,
        simulated=simulated,
        basis=basis,
        name=d["name"][:200],
        digest=digest,
        stats=stats,
        rows=data,
        errors=errors[:10],
        notes=notes,
        start=next((r["day"] for r in data if r["day"]), ""),
        end=data[-1]["day"] if data else "",
        signature=hashlib.sha256(pack([simulated, basis, data]).encode()).hexdigest(),
        recognized=[head[i] for i in sorted(cols.values())],
    )
    return info

"""Independent manual sales books, versioned as complete sheets, never paid orders."""

from collections import defaultdict
from datetime import date, datetime
from decimal import InvalidOperation
import hashlib
import json
import re

from weekly import check, norm, number, pack, readfile

ALIASES = {
    "day": ("下单时间", "日期", "下单日期", "销售日期"),
    "product": ("产品", "商品名称", "商品", "产品名称", "款式"),
    "units": ("数量", "件数", "销售数量"),
    "amount": ("售价", "销售额", "销售金额", "行金额", "总售价", "金额", "单价"),
    "flag": ("特殊情况", "售后情况"),
}


def parse_date(value, year, previous, corrected):
    if corrected:
        return date.fromisoformat(corrected), False
    if isinstance(value, datetime):
        return value.date(), False
    if isinstance(value, date):
        return value, False
    text = norm(str(value)).split(" ")[0]
    parts = re.fullmatch(r"(?:(\d{4})[年./-])?(\d{1,2})([月./-])(\d{1,2})日?", text)
    check(parts, "日期无法识别")
    y, m, sep, day = parts.groups()
    y, m = int(y or year), int(m)
    # Excel strips trailing zeroes in numeric month.day entries such as 5.10.
    if (
        isinstance(value, (int, float))
        and sep == "."
        and day in ("1", "2", "3")
        and previous
        and (previous.year, previous.month) == (y, m)
        and int(day) < previous.day <= int(day) * 10
    ):
        return date(y, m, int(day) * 10), True
    return date(y, m, int(day)), False


def summary(rows):
    return dict(
        lines=len(rows),
        units=sum(r["qty"] for r in rows),
        amount=sum(r["amount"] for r in rows),
        flagged=sum(r["flag"] for r in rows),
    )


def breakdown(rows, key):
    grouped = defaultdict(list)
    for row in rows:
        label = re.sub(r"\s*[➕+]\s*", "+", row[key]) if key == "product" else row[key]
        grouped[label].append(row)
    return [dict(label=k, **summary(v)) for k, v in grouped.items()]


def columns_for(head):
    keys = [norm(v) for v in head]
    cols = {}
    for key, labels in ALIASES.items():
        for label in labels:
            if label in keys:
                check(
                    keys.count(label) == 1,
                    f"手工表「{label}」列重复，请选择正确的工作表或表头行。",
                )
                cols[key] = keys.index(label)
                break
    return cols


def inspect_sheet(d):
    import order_sheet

    d = {k: v for k, v in d.items() if not k.startswith("_")}
    v2 = d.get("analysisV2") and d.get("kind") == "auto"
    if v2:
        import intake

        region = intake.regions(d)
        if isinstance(region, dict):
            return region
        rows, head, info, digest = region
        header = info["header"]
    else:
        rows, head, sheets, header, digest = readfile(d, order_sheet.detect)
        info = dict(
            sheets=sheets,
            sheet=d.get("sheet") or (sheets[0] if sheets else ""),
            manual=False,
            header=header,
        )
    orders = order_sheet.read_orders(rows, head, header, d, info, digest)
    if orders is not None:
        if v2 and not orders.get("manual") and orders.get("amountOptions"):
            orders["candidates"] = intake.features(head, rows)
        return orders
    if d.get("kind") != "manual" and any(
        x in head for x in ("订单号", "订单编号", "明细编号", "实付金额")
    ):
        return info
    cols = columns_for(head)
    if v2 and d.get("choose"):
        for key, role in [
            ("day", "day"),
            ("product", "product"),
            ("units", "qty"),
            ("amount", "recorded"),
        ]:
            if role in d["choose"]:
                cols[key] = int(d["choose"][role])
    found = d.get("_columns", {})
    for key, role in [
        ("day", "day"),
        ("product", "product"),
        ("units", "qty"),
        ("amount", "recorded"),
        ("amount", "unit"),
    ]:
        if role in found:
            cols.setdefault(key, found[role])
    if not all(k in cols for k in ("day", "product", "units", "amount")):
        return info
    year = int(d["year"])
    check(1900 <= year <= 2100, "请核对记录年份")
    unit = d.get("pricing") == "unit" or (
        not d.get("pricing") and (head[cols["amount"]] == "单价" or "unit" in found)
    )
    prices = "unit" if unit else "line"
    data = []
    errors = []
    notes = []
    inferred = []
    filled = 0
    current = None
    totals = {}
    issues = []
    short_dates = False
    ambiguous = False
    ended = False
    cost = False
    for i, row in enumerate(rows, header + 1):
        check(i - header <= 50000, "超过五万行，请分批上传")

        def get(key):
            index = cols.get(key)
            return row[index] if index is not None and index < len(row) else ""

        dt = get("day")
        label = norm(str(dt))
        item = norm(str(get("product")))
        qty = str(get("units")).strip()
        amount = str(get("amount")).strip()
        if label in (
            "成本",
            "成本明细",
            "成本记录",
            "总账",
            "自营项目总账",
            "自营项目",
            "总成本",
            "总收入",
        ):
            ended = True
            cost = True
        if cost:
            if label in ("总成本", "总收入") and item:
                try:
                    value = number(item)
                    if label in totals and totals[label] != value:
                        notes.append(label + "在表内有多个数值，请核对原表。")
                    totals[label] = value
                except (ValueError, InvalidOperation):
                    notes.append(label + "未读到有效金额。")
            continue
        if (
            label in ("合计", "总计", "销售合计")
            or item in ("合计", "总计", "销售合计")
            or (not label and not item and qty and amount)
        ):
            if not data:
                errors.append(f"第{i}行缺少产品或日期")
                continue
            ended = True
            for key, v in [("表内件数", qty), ("表内售价", amount)]:
                if v:
                    try:
                        totals[key] = number(v, key == "表内售价")
                    except (ValueError, InvalidOperation):
                        notes.append(key + "未读到有效合计。")
            continue
        if not (label or item or qty or amount):
            continue
        if ended:
            if item and qty and amount:
                errors.append(f"第{i}行在合计之后仍有明细，请核对范围。")
            continue
        try:
            if label:
                try:
                    short_dates |= bool(
                        re.fullmatch(r"\d{1,2}[./月-]\d{1,2}日?", label)
                    )
                    current, guessed = parse_date(
                        dt, year, current, d.get("dates", {}).get(str(i))
                    )
                except ValueError:
                    if not v2:
                        raise
                    current, guessed = None, False
                if guessed or str(i) in d.get("dates", {}):
                    inferred.append(dict(line=i, raw=label, day=current.isoformat()))
            check(current or v2, "缺少首个日期")
            if label and not (item or qty or amount):
                continue
            check(item and len(item) <= 300, "产品为空或过长")
            q = number(qty, False)
            p = number(amount.replace(",", "").lstrip("¥￥"))
            check(q and p is not None, "请核对数量与售价")
            if q > 1 and head[cols["amount"]] in ("售价", "价格", "金额"):
                ambiguous = True
            if unit:
                p *= q
            check(p < 10**14, "金额过大")
            filled += int(not label)
            if v2:
                if not current:
                    issues.append([i, "日期待核", "本行仅计入整表"])
                flag = str(get("flag")).strip()
                if flag:
                    match = re.search(r"退款\s*[￥¥]?\s*(\d{1,9}(?:\.\d{1,2})?)", flag)
                    issues.append(
                        [
                            i,
                            "特殊情况",
                            (
                                "退款候选 " + match[1] + " 元，未扣减"
                                if match
                                else (
                                    "补寄或售后待核"
                                    if "补寄" in flag
                                    else "请核对原表，未自动扣款"
                                )
                            ),
                        ]
                    )
            data.append(
                dict(
                    line=i,
                    day=current.isoformat() if current else "",
                    product=item,
                    qty=q,
                    amount=p,
                    flag=bool(str(get("flag")).strip()),
                )
            )
        except (ValueError, InvalidOperation) as exc:
            errors.append(
                f"第{i}行 · "
                + (str(exc) if isinstance(exc, ValueError) else "数量或售价格式无效")
            )
    if not data and not errors:
        errors.append("未找到销售明细")
    if v2 and data:
        for error in errors:
            match = re.match(r"第(\d+)行", error)
            issues.append(
                [
                    int(match[1]) if match else 0,
                    "待核",
                    "未计入 · 请核对日期、产品、数量或售价",
                ]
            )
        if errors:
            notes.append(f"{len(errors)} 行未纳入，以下为已覆盖小计。")
        errors = []
        info.update(
            issues=issues,
            shortDates=short_dates,
            ambiguousPrice=ambiguous,
            header=header,
        )
        if (
            ambiguous
            and not d.get("pricing")
            and totals.get("表内售价") != sum(r["amount"] for r in data)
        ):
            info["pendingPrice"] = True
        if short_dates and not d.get("yearConfirmed"):
            info["pendingYear"] = True
    stats = summary(data)
    for k, v in [
        ("表内件数", stats["units"]),
        ("表内售价", stats["amount"]),
        ("总收入", stats["amount"]),
    ]:
        if k in totals and totals[k] != v:
            notes.append(k + "与明细合计不一致，请核对售价口径和原表。")
    days = sorted(r["day"] for r in data if r["day"])
    check(stats["amount"] < 2**53, "合计金额过大")
    info.update(
        manual=True,
        year=year,
        pricing=prices,
        name=d["name"][:200],
        digest=digest,
        rows=data,
        errors=errors[:10],
        notes=notes,
        filled=filled,
        inferred=inferred,
        totals=totals,
        stats=stats,
        start=days[0] if days else "",
        end=days[-1] if days else "",
        products=sorted(breakdown(data, "product"), key=lambda x: -x["amount"]),
        days=sorted(breakdown(data, "day"), key=lambda x: x["label"]),
    )
    # Do not retain delivery addresses, contact details, tracking numbers or free text.
    info["signature"] = hashlib.sha256(pack([data, totals]).encode()).hexdigest()
    return info


def index(c):
    saved = []
    seen = set()
    for key, raw, ts in c.execute(
        "select id,data,ts from weekly_log where kind='manual' order by id desc"
    ):
        book = json.loads(raw)
        ref = book["book"]
        if ref in seen:
            continue
        seen.add(ref)
        saved.append(
            dict(
                id=key,
                ts=ts,
                orderSheet=book.get("orderSheet", False),
                simulated=book.get("simulated", False),
                **{
                    k: book[k]
                    for k in (
                        "book",
                        "name",
                        "sheet",
                        "start",
                        "end",
                        "stats",
                        "signature",
                    )
                },
            )
        )
    return saved


def handle(c, op, d, version, log):
    if op == "manual-book":
        row = c.execute(
            "select data from weekly_log where id=? and kind='manual'", (int(d["id"]),)
        ).fetchone()
        check(row, "找不到手工记录")
        return json.loads(row[0])
    result = inspect_sheet(d)
    if not result["manual"]:
        check(op == "manual-preview", "无法识别手工表")
        return result
    books = index(c)
    duplicate = next((b for b in books if b["signature"] == result["signature"]), None)
    existing = next(
        (
            b
            for b in books
            if b["name"] == result["name"] and b["sheet"] == result["sheet"]
        ),
        None,
    )
    if op == "manual-preview":
        return dict(
            result, version=version, duplicate=duplicate, existing=existing, books=books
        )
    check(
        not result["errors"]
        and not result.get("pendingYear")
        and not result.get("pendingPrice"),
        "请先核对预览问题",
    )
    check(d.get("signature") == result["signature"], "预览已变化，请重新预览")
    if duplicate:
        return dict(id=duplicate["id"], duplicate=True)
    target = int(d.get("target") or 0)
    if target:
        current = next((b for b in books if b["id"] == target), None)
        check(current, "请重新选择要更新的记录")
        check(
            current["simulated"] == result.get("simulated", False)
            and current["orderSheet"] == result.get("orderSheet", False),
            "不同统计口径请独立保存",
        )
        result["book"] = current["book"]
        result["previous"] = target
    else:
        result["book"] = version + 1
    result.pop("sheets")
    result.pop("regions", None)
    return dict(id=log("manual", result))

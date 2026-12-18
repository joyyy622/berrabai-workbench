"""Local, independent regions for the 2.0 uploader. No macros or formula evaluation."""

import re, csv, io, base64, zipfile, hashlib
from collections import Counter
from decimal import InvalidOperation
from weekly import check, number, norm, pack
import order_sheet as orders


def sheets(raw, name):
    ext = name.rsplit(".", 1)[-1].lower()
    if ext == "xlsx":
        import openpyxl, defusedxml

        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            check(
                sum(f.file_size for f in z.infolist()) <= 80 * 1024**2,
                "解压后超过 80 MB",
            )
        wb = openpyxl.load_workbook(
            io.BytesIO(raw), read_only=True, data_only=True, keep_links=False
        )
        try:
            for sheet in wb:
                sheet.reset_dimensions()
                yield sheet.title, (
                    [cell(c) for c in row] for row in sheet.iter_rows(max_col=150)
                )
        finally:
            wb.close()
    else:
        check(ext in ("csv", "tsv"), "请选择 XLSX、CSV 或 TSV")
        for encoding in ("utf-8-sig", "gb18030", "utf-16"):
            try:
                text = raw.decode(encoding)
                if "\0" not in text:
                    break
            except UnicodeError:
                continue
        else:
            raise ValueError("未识别文本编码，请使用 UTF-8。")
        delim = "\t" if ext == "tsv" or text.count("\t") > text.count(",") else ","
        yield "", csv.reader(io.StringIO(text), delimiter=delim)


def cell(c):
    if c.value is None:
        return ""
    if isinstance(c.value, int) and re.fullmatch("0+", c.number_format or ""):
        return str(c.value).zfill(min(100, len(c.number_format)))
    return c.value


def tag(head):
    fields = orders.mapping(head)
    for k, labels in {
        "cost": "成本 单件成本 单位成本 商品成本 成本价 总成本",
        "fee": "代理利润 代理提成 提成 固定提成 佣金 固定代理提成",
        "list": "售价 标价 零售价 销售价 商品售价 原价",
        "product": "娃娃名称 名称 款名 款号",
        "unit": "单价 销售单价",
    }.items():
        for i, v in enumerate(head):
            if orders.clean(v) in labels.split():
                fields.setdefault(k, i)
                break
    return fields


def regions(d):
    raw = base64.b64decode(d["file"], validate=True)
    check(len(raw) <= 10485760, "文件超过 10 MB")
    digest = hashlib.sha256(raw).hexdigest()
    options = []
    fallback = None
    names = []
    for name, source in sheets(raw, d["name"]):
        names.append(name)
        if d.get("sheet") and name != d["sheet"]:
            continue
        rows = []
        for i, r in enumerate(source, 1):
            check(i <= 50001, "单表最多支持五万行明细")
            while r and r[-1] in ("", None):
                r.pop()
            rows.append(r)
        heads = []
        explicit = int(d.get("header") or 1)
        for i, r in enumerate(rows):
            if len(r) < 2 or sum(isinstance(x, str) and bool(x.strip()) for x in r) < 2:
                continue
            head = [str(x).strip() for x in r]
            if not fallback or len(head) > len(fallback[3]) and not heads:
                if i < 4:
                    fallback = (name, rows, i, head)
            # Only label-like rows can be region boundaries. Never treat a data
            # row with a date and a product as a header.
            if any(
                isinstance(x, (int, float)) or orders.DATE_RE.match(str(x)) for x in r
            ):
                continue
            if not re.search(
                r"订单|编号|单号|数量|金额|售价|购买|销售|成交|货款|付款|收入|提成|价格|标价|成本|单价|实收|实付|商品|品名|产品|日期|时间|order|amount|paid|product|price|sales|revenue|total|date",
                " ".join(head),
                re.I,
            ) and not (explicit > 1 and i + 1 == explicit):
                continue
            fields = tag(head)
            is_cost = {"cost", "list", "product"} <= fields.keys() and not (
                "paid" in fields or "id" in fields
            )
            if not is_cost:
                inferred = orders.infer(head, rows[i + 1 : i + 21])
                if i and not ("paid" in inferred or "recorded" in inferred):
                    parent = rows[i - 1]
                    if parent and all(isinstance(v, str) for v in parent):
                        last = ""
                        for j, v in enumerate(head):
                            if j < len(parent) and parent[j]:
                                last = str(parent[j])
                            if (
                                v
                                in (
                                    "编号",
                                    "名称",
                                    "金额",
                                    "时间",
                                    "日期",
                                    "数量",
                                    "ID",
                                    "类型",
                                )
                                and last
                                and orders.mapping([last + v])
                            ):
                                head[j] = last + v
                        inferred = orders.infer(head, rows[i + 1 : i + 21])
                fields.update(inferred)
                if not fields.keys() & {"day", "id", "product", "channel", "category"}:
                    continue
                if not fields.keys() & {"paid", "recorded", "unit"} and not (
                    "id" in fields or "qty" in fields
                ):
                    continue
                for k in ("list", "cost", "fee"):
                    fields.pop(k, None)
            if (
                heads
                and heads[-1][1] == head
                and not any(
                    re.match(r"^(合计|总计|小计)", str(x[0]))
                    for x in rows[heads[-1][0] + 1 : i]
                    if x
                )
            ):
                continue
            heads.append((i, head, fields, is_cost))
        for idx, (i, head, fields, is_cost) in enumerate(heads):
            if explicit > 1 and i + 1 != explicit:
                continue
            end = heads[idx + 1][0] if idx + 1 < len(heads) else len(rows)
            part = rows[i + 1 : end]
            if not any(part):
                continue
            score = (
                len(fields)
                + 5 * ("id" in fields)
                + 3 * ("paid" in fields)
                + min(len(part), 10) / 10
            )
            if re.search("汇总|统计|核对|说明|summary", name, re.I):
                score -= 12
            options.append((score, name, i + 1, head, fields, is_cost, part))
    if not options:
        check(fallback, "文件为空或缺少可识别的表头。")
        name, rows, i, head = fallback
        if d.get("choose"):
            d.update(_columns={}, sheet=name, header=i + 1)
            return (
                rows[i + 1 :],
                head,
                dict(manual=False, header=i + 1, sheet=name, sheets=names),
                digest,
            )
        result = profile(head, rows[i + 1 :], name, names, i + 1)
        result["candidates"] = features(head, rows[i + 1 :])
        return result
    options.sort(key=lambda v: -v[0])
    idx = int(d.get("region") or 0)
    check(0 <= idx < len(options), "请重新选择数据区域")
    _, sheet, header, head, fields, cost, rows = options[idx]
    d.update(_columns=fields, _candidates=options, sheet=sheet, header=header)
    info = dict(
        sheets=names,
        sheet=sheet,
        header=header,
        manual=False,
        region=idx,
        regions=[
            f"{n or '文本表'} · 第 {i} 行 · {'商品成本' if c else '明细候选'}"
            for _, n, i, _, _, c, _ in options
        ],
    )
    if cost:
        return catalog(d, info, rows, fields, digest)
    return rows, head, info, digest


def features(head, rows):
    result = []
    for j, h in enumerate(head[:50]):
        if (
            not h
            or len(h) > 32
            or orders.PRIVATE.search(h)
            or orders.NOT_SALES.search(h)
            or re.search(r"\d{5,}|@|[<>{}]", h)
        ):
            continue
        vals = [str(r[j]).strip() for r in rows[:30] if j < len(r) and r[j] != ""]
        if not vals:
            continue
        result.append(
            dict(
                index=j,
                label=h,
                numeric=sum(
                    bool(re.fullmatch(r"[¥￥]?[\d,]+(?:\.\d+)?", s)) for s in vals
                )
                >= 0.8 * len(vals),
                dated=sum(bool(orders.DATE_RE.match(s)) for s in vals)
                >= 0.8 * len(vals),
            )
        )
    return result


def profile(head, rows, name, names, header):
    stats = []
    for j, key in enumerate(head):
        if not key or orders.PRIVATE.search(key):
            continue
        vals = [str(r[j]) for r in rows if len(r) > j and r[j] != ""]
        nums = [float(s) for s in vals if re.fullmatch(r"-?\d{1,14}(\.\d+)?", s)]
        stats.append(
            [
                key[:45],
                len(vals),
                len(rows) - len(vals),
                len(set(vals)),
                (
                    f"{min(nums):g} – {max(nums):g}"
                    if nums and len(nums) == len(vals)
                    else "—"
                ),
            ]
        )
    return dict(manual=False, profile=stats, sheet=name, sheets=names, header=header)


def catalog(d, info, rows, fields, digest):
    data = []
    issues = []
    for i, row in enumerate(rows, info["header"] + 1):
        if not row:
            continue

        def get(key):
            j = fields.get(key, len(row))
            return str(row[j]).strip() if j < len(row) else ""

        if get("product") in ("合计", "总计", "小计"):
            continue
        try:
            price, cost, fee = [
                number(get(k).replace(",", "").lstrip("¥￥"))
                for k in ("list", "cost", "fee")
            ]
            check(get("product") and price and cost != None, "缺少售价、成本或商品")
            data.append(
                dict(
                    line=i,
                    product=get("product")[:160],
                    price=price,
                    cost=cost,
                    fee=fee,
                    balance=None if fee == None else price - cost - fee,
                )
            )
        except (ValueError, InvalidOperation):
            issues.append([i, "待核", "商品或金额不完整"])
    check(data, "没有可核算的成本行")
    info.update(
        catalog=True,
        orderSheet=True,
        manual=True,
        rows=data,
        issues=issues,
        errors=[],
        notes=["单件参考余额＝售价－成本－固定提成。缺提成时不计算余额。"],
        stats=dict(lines=len(data), orders=None, amount=None),
        digest=digest,
        start="",
        end="",
        name=d["name"][:200],
        basis="商品成本",
        signature=hashlib.sha256(pack(["catalog", data]).encode()).hexdigest(),
    )
    return info

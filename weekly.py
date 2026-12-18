"""Local single-store weekly ledger. All monetary values are integer fen."""

import json, base64, csv, io, hashlib, zipfile, unicodedata, re, os
from collections import defaultdict, Counter
from datetime import date, timedelta, datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from business import read_workspace

paid = set(
    "已支付 已付款 待发货 已发货 已完成 交易成功 部分退款 已退款 退款成功 支付成功".split()
)
skip = set("未支付 未付款 已取消 已关闭".split())
fields = {
    "orders": "订单号 明细编号 下单时间 商品名称 SKU 规格 颜色 数量 实付金额 退款金额 退货件数 状态 源更新时间",
    "rules": "娃娃名称 SKU 规格 成本 售价 代理利润 总利润 剩余利润",
    "agents": "订单号 归属类型 代理代号",
}


def pack(x):
    return json.dumps(x, ensure_ascii=False, sort_keys=True)


def norm(s):
    return " ".join(unicodedata.normalize("NFKC", s).split())


def shift(s, n):
    return (date.fromisoformat(s) + timedelta(days=n)).isoformat()


def check(ok, msg):
    if not ok:
        raise ValueError(msg)


def migrate(c):
    if c.execute("select 1 from sqlite_master where name='weekly_log'").fetchone():
        return
    c.execute("begin immediate")
    c.execute(
        "create table weekly_log(id integer primary key,kind text,data text,ts text default (datetime('now','+8 hours')))"
    )
    for k in fields:
        c.execute(f"create table {k}_v2(key text primary key,data text not null)")
    w = read_workspace(c)
    c.execute("insert into weekly_log(kind,data) values('migration-2',?)", (pack(w),))
    for o in w["state"]["orders"]:
        r = {
            k: o.get(k, "")
            for k in "orderId lineId date product color qty refundQty paid refund status".split()
        }
        r.update(sku="", spec="", updated="", whole=False)
        c.execute(
            "insert into orders_v2 values(?,?)",
            (pack([r["orderId"], r["lineId"] or o["id"]]), pack(r)),
        )


def number(v, money=True):
    if v in (None, ""):
        return None
    x = Decimal(v)
    check(x.is_finite() and 0 <= x <= 10**10, "数值越界")
    if money:
        x *= 100
    check(x == int(x), "金额最多两位小数，件数须为整数")
    return int(x)


def parse(k, g, d):
    oid = g("订单号")
    if k != "rules":
        check(oid, "缺订单号")
    if k == "agents":
        a = g("归属类型")
        check(
            a in ["代理", "直营", "未知"] and (a != "代理" or g("代理代号")),
            "归属或代号无效",
        )
        return oid, dict(type=a, agent=g("代理代号") if a == "代理" else "")
    sku, spec, name = map(
        norm, [g("SKU"), g("规格"), g("娃娃名称" if k == "rules" else "商品名称")]
    )
    check(name or sku, "缺商品或 SKU")
    if k == "rules":
        start = shift(d["start"], 0)
        p, c, f, t, b = [
            number(g(i)) for i in "售价 成本 代理利润 总利润 剩余利润".split()
        ]
        check(
            None not in (p, c, f) and t in (None, p - c) and b in (None, p - c - f),
            "价格缺失或利润不平",
        )
        return pack([sku or name, spec, start]), dict(
            product=name,
            sku=sku,
            spec=spec,
            start=start,
            price=p,
            cost=c,
            fee=f,
            piece=d.get("piece") == True,
            keep=d.get("keep") == True,
        )
    line = g("明细编号")
    check(line, "缺稳定明细编号")
    day = shift(g("下单时间")[:10].replace("/", "-"), 0)
    check(d["start"] <= day <= d["end"], "超出导出范围")
    q, p, r, u = [
        number(g(i), i in ("实付金额", "退款金额"))
        for i in "数量 实付金额 退款金额 退货件数".split()
    ]
    check(q and p != None and (u or 0) <= q and (r or 0) <= p, "金额或数量无效")
    ts = g("源更新时间")
    if ts:
        ts = datetime.fromisoformat(ts).isoformat()
    return pack([oid, line]), dict(
        orderId=oid,
        lineId=line,
        date=day,
        product=name or sku,
        sku=sku,
        spec=spec,
        color=g("颜色"),
        qty=q,
        paid=p,
        refund=r,
        refundQty=u,
        status=g("状态") or "待核对",
        updated=ts,
        whole=d.get("whole") == True,
    )


def readfile(d, detect=None):
    raw = base64.b64decode(d["file"], validate=True)
    check(len(raw) <= 10485760, "文件超过 10 MB")
    check(1 <= int(d.get("header", 1)) <= 100, "表头行需在 1–100")
    ext = d["name"].lower().split(".")[-1]
    sheets = []
    if ext == "xlsx":
        import openpyxl, defusedxml

        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            check(
                sum(i.file_size for i in z.infolist()) <= 80 * 1024**2,
                "解压后超过 80 MB",
            )
        wb = openpyxl.load_workbook(
            io.BytesIO(raw), read_only=True, data_only=True, keep_links=False
        )
        sheets = [s.title for s in wb if s.max_row != 1 or s["A1"].value != None]
        check(sheets, "没有可读取的工作表")

        if detect:
            detect(wb, sheets, d)

        def cell(v):
            if v.value is None:
                return ""
            if (
                v.data_type == "n"
                and isinstance(v.value, int)
                and re.fullmatch("0+", v.number_format or "")
            ):
                return str(v.value).zfill(len(v.number_format))
            return v.value

        rows = (
            [cell(v) for v in row]
            for row in wb[d.get("sheet") or sheets[0]].iter_rows(max_col=150)
        )
    else:
        check(ext in ["csv", "tsv"], "请选择 XLSX、CSV 或 TSV")
        rows = csv.reader(
            io.StringIO(raw.decode("utf-8-sig")),
            delimiter="," if ext == "csv" else "\t",
        )
        if detect:
            from itertools import islice, chain
            from order_sheet import discover

            sample = list(islice(rows, 120))
            discover([("", sample)], d)
            rows = chain(sample, rows)
    n = int(d.get("header", 1))
    check(1 <= n <= 100, "表头行需在 1–100")
    for _ in range(n):
        head = [str(v).strip() for v in next(rows, [])]
    check(any(head), "表头为空")
    return rows, head, sheets, n, hashlib.sha256(raw).hexdigest()


def ledger(c, k):
    return {x[0]: json.loads(x[1]) for x in c.execute(f"select key,data from {k}_v2")}


def preview(c, d):
    k = d["kind"]
    check(k in fields, "文件类型无效")
    rows, head, sheets, n, digest = readfile(d)
    old = ledger(c, k)
    data = {}
    bad = set()
    errors = []
    same = 0
    diff = []
    warnings = []
    if k == "orders":
        check(
            0
            <= (date.fromisoformat(d["end"]) - date.fromisoformat(d["start"])).days
            <= 366,
            "请选择一年内的导出区间",
        )
    # Resolve mappings once. XLSX rows may be padded with many unnamed cells.
    columns = {}
    for label in fields[k].split():
        col = d.get("mapping", {}).get(label, label)
        if not col or col not in head:
            continue
        if head.count(col) > 1:
            errors.append(f"表头「{col}」重复，请将同名列改成不同名称。")
        else:
            columns[label] = head.index(col)

    required = {
        "orders": ["订单号", "明细编号", "下单时间", "数量", "实付金额"],
        "rules": ["成本", "售价", "代理利润"],
        "agents": ["订单号", "归属类型"],
    }[k]
    missing_fields = [field for field in required if field not in columns]
    if k != "agents":
        product = "商品名称" if k == "orders" else "娃娃名称"
        if product not in columns and "SKU" not in columns:
            missing_fields.append(product + "或 SKU")
    if missing_fields and not errors:
        errors.append("请核对表头或补齐必需字段：" + "、".join(missing_fields))
    if errors:
        rows = ()
    for i, row in enumerate(rows, n + 1):
        check(i - n <= 50000, "超过五万行")
        if not any(str(v).strip() for v in row):
            continue

        def get(label):
            j = columns.get(label)
            if j is None:
                return ""
            v = row[j] if j < len(row) else ""
            if label in ["订单号", "明细编号", "SKU", "代理代号"] and isinstance(
                v, (float, int)
            ):
                check(isinstance(v, int) and len(str(v)) <= 15, "编号请以文本导出")
            return str(v).strip()

        try:
            key, r = parse(k, get, d)
            if key in data:
                if data[key] != r:
                    bad.add(key)
                    errors.append(f"第{i}行 · 同键冲突，整组隔离")
                else:
                    same += 1
            else:
                data[key] = r
        except (ValueError, InvalidOperation) as e:
            errors.append(f"第{i}行 · {e}")
    for key in bad:
        data.pop(key)
    if not data and not errors:
        check(
            k == "orders"
            and str(d.get("count")) == "0"
            and d.get("full") == True
            and all(
                d.get("mapping", {}).get(h, h) in head
                for h in ["订单号", "明细编号", "实付金额"]
            ),
            "空表须核对表头并确认全店后台为零单",
        )
    changes = {}
    for key, r in data.items():
        prev = old.get(key)
        if prev == r:
            same += 1
            continue
        if k == "orders":
            if r["status"] not in paid | skip:
                warnings.append(r["orderId"] + " 状态待核")
            if prev and prev["updated"] and r["updated"] <= prev["updated"]:
                errors.append(key + " 版本过旧或时间不明")
                continue
            if prev and (prev["refund"] or 0) > (r["refund"] or 0):
                warnings.append(key + " 退款回退")
        changes[key] = r
        if prev:
            diff.append([prev, r])
    if k == "orders" and not errors:
        merged = {**old, **changes}
        groups = defaultdict(list)
        for r in merged.values():
            groups[r["orderId"]].append(r)
        for oid, rs in groups.items():
            if (
                len({(r["date"], r["whole"], r["status"] in paid) for r in rs}) > 1
                or rs[0]["whole"]
                and len({(r["paid"], r["refund"]) for r in rs}) > 1
            ):
                errors.append(oid + " 同单日期、支付状态或整单金额冲突")
        missing = [
            v
            for key, v in old.items()
            if d["start"] <= v["date"] <= d["end"] and key not in data
        ]
        if missing and d.get("full") and any(not v["lineId"] for v in missing):
            errors.append("存在缺明细编号的旧单，无法安全合并，请先核对原始编号")
        if missing:
            warnings.append(
                f"区间内另有 {len(missing)} 条旧明细未在文件出现，将保留，请核对范围"
            )
        rs = [
            v
            for v in merged.values()
            if d["start"] <= v["date"] <= d["end"] and v["status"] in paid
        ]
        q = len({v["orderId"] for v in rs})
        p = sum(v["paid"] for v in rs if not v["whole"]) + sum(
            {v["orderId"]: v["paid"] for v in rs if v["whole"]}.values()
        )
        warnings.append(f"合并后区间内已知支付 {q} 单，实付 ¥{p/100:.2f}")
        if number(d.get("count"), False) not in (None, q) or number(
            d.get("total")
        ) not in (None, p):
            errors.append("后台单数或实付与合并结果不符")
    return (
        dict(
            fields=fields[k].split(),
            head=[h for h in head if h],
            sheets=sheets,
            errors=errors[:60],
            warnings=warnings[:60],
            same=same,
            new=len(changes) - len(diff),
            updates=len(diff),
            diff=diff[:20],
            sample=list(data.values())[:5],
            digest=digest,
        ),
        changes,
    )


def enrich(c):
    agents = ledger(c, "agents")
    rules = defaultdict(list)
    for r in ledger(c, "rules").values():
        rules[r["sku"] or norm(r["product"]), r["spec"]].append(r)
    orders = list(ledger(c, "orders").values())
    counts = Counter(r["orderId"] for r in orders)
    seen = set()
    for v in orders:
        oid = v["orderId"]
        a = agents.get(oid, dict(type="未知", agent=""))
        v.update(a)
        v.update(
            balance=None,
            cost=None,
            fee=None,
            net=None,
            units=None,
            reason="",
            matched=False,
            group=v["product"]
            + (" [" + v["sku"] + "]" if v["sku"] else "")
            + (" · " + v["spec"] if v["spec"] else ""),
        )
        if v["status"] not in paid:
            continue
        if v["refundQty"] != None:
            v["units"] = v["qty"] - v["refundQty"]
        split = v["whole"] and counts[oid] > 1
        if split:
            v["group"] = "未分摊"
            if oid in seen:
                v.update(paid=0, refund=0)
            seen.add(oid)
        if v["refund"] != None:
            v["net"] = v["paid"] - v["refund"]
        rule = max(
            (
                r
                for r in rules[v["sku"] or norm(v["product"]), v["spec"]]
                if r["start"] <= v["date"]
            ),
            key=lambda r: r["start"],
            default=None,
        )
        v["matched"] = bool(rule)
        if split:
            v["reason"] = "整单未分摊"
        elif not rule:
            v["reason"] = "缺有效成本"
        elif v["units"] == None or v["net"] == None:
            v["reason"] = "缺退款或退货字段"
        elif v["refundQty"]:
            v["reason"] = "退货成本待核"
        else:
            v["cost"] = rule["cost"] * v["qty"]
            if a["type"] == "未知":
                v["reason"] = "归属待核"
            elif a["type"] == "代理" and (
                not rule["piece"]
                or v["paid"] != rule["price"] * v["qty"]
                or (v["refund"] and not rule["keep"])
            ):
                v["reason"] = "提成政策待核"
            else:
                v["fee"] = 0 if a["type"] == "直营" else rule["fee"] * v["qty"]
                v["balance"] = v["net"] - v["cost"] - v["fee"]
    return orders


def sums(rows):
    def total(k):
        return sum(r[k] for r in rows) if all(r[k] != None for r in rows) else None

    q = len({v["orderId"] for v in rows})
    p = total("paid")
    return dict(
        q=q,
        avg=round(Decimal(p) / q) if q else None,
        lines=len(rows),
        perUnit=(
            round(Decimal(total("balance")) / total("units"))
            if total("units") and total("balance") != None
            else None
        ),
        covered=sum(r["balance"] != None for r in rows),
        known=len({v["orderId"] for v in rows if v["type"] != "未知"}),
        matched=sum(r["matched"] for r in rows),
        partial=sum(r["balance"] or 0 for r in rows),
        **{
            k: total(k)
            for k in ["paid", "refund", "net", "units", "balance", "fee", "cost"]
        },
    )


def compare(c, end):
    start = shift(end, -6)
    base = shift(end, -13)
    logs = [
        (i, k, json.loads(s), t)
        for i, k, s, t in c.execute(
            "select * from weekly_log where kind in ('orders','review','done','report') order by id desc"
        )
    ]
    ranges = [x for _, k, x, _ in logs if k == "orders"]
    rows = [
        r for r in enrich(c) if base <= r["date"] <= end and r["status"] not in skip
    ]

    def period(day):
        items = [r for r in rows if day <= r["date"] <= shift(day, 6)]
        valid = [r for r in items if r["status"] in paid]
        full = all(
            next(
                (x["full"] for x in ranges if x["start"] <= shift(day, i) <= x["end"]),
                False,
            )
            for i in range(7)
        )
        return (
            dict(
                start=day,
                end=shift(day, 6),
                full=full,
                unknown=len(items) - len(valid),
                **sums(valid),
            ),
            valid,
        )

    a, old = period(base)
    b, new = period(start)
    ok = all(x["full"] and not x["unknown"] and x["net"] != None for x in (a, b))
    delta = b["net"] - a["net"] if ok else None
    parts = {}
    if ok:
        parts["退款影响"] = a["refund"] - b["refund"]
        if a["q"] and b["q"]:
            volume = round(Decimal(b["q"] - a["q"]) * a["paid"] / a["q"])
            parts.update(订单量影响=volume, 客单价影响=b["paid"] - a["paid"] - volume)
        else:
            parts["实付影响"] = b["paid"] - a["paid"]
    groups = {}
    for label, key in [
        ("商品", lambda r: r["group"]),
        ("归属", lambda r: r["agent"] or r["type"]),
        ("日期", lambda r: r["date"] if r["date"] >= start else shift(r["date"], 7)),
    ]:
        sets = defaultdict(lambda: [[], []])
        for i, rs in enumerate([old, new]):
            for r in rs:
                sets[key(r)][i].append(r)
        out = []
        for name, (x, y) in sets.items():
            before, now = sums(x), sums(y)
            out.append(
                dict(
                    name=name,
                    base=before["net"],
                    delta=now["net"] - before["net"] if ok else None,
                    **now,
                )
            )
        groups[label] = sorted(out, key=lambda x: x["delta"] or 0)
    top = None
    if ok and new:
        totals = Counter()
        for r in new:
            totals[r["orderId"]] += r["net"]
        oid, value = totals.most_common(1)[0]
        top = dict(
            id=oid, amount=value, **sums([r for r in new if r["orderId"] != oid])
        )
    notes = []

    def note(title, action, metric):
        notes.append(dict(title=title, action=action, metric=metric))

    if not ok:
        note(
            "两周净实收暂不能比较",
            "核对导出范围、支付状态和累计退款，再确认全店覆盖。",
            "quality",
        )
    if b["lines"] > b["covered"]:
        note(
            "估算余额仅覆盖部分明细",
            "查看待核原因，补齐有效成本、归属或提成政策。",
            "balance",
        )
    if ok:
        if a["q"] >= 10 and not b["q"]:
            note("优先核查 · 本周零成交", "先核对后台筛选和接单渠道是否正常。", "net")
        elif (
            min(a["q"], b["q"]) >= 10
            and a["net"]
            and -delta >= max(50000, a["net"] * 0.1)
        ):
            level = (
                "优先核查"
                if -delta >= max(300000, a["net"] * 0.35)
                else "重点" if -delta >= max(150000, a["net"] * 0.2) else "观察"
            )
            note(
                level + " · 净实收下降",
                "从降幅金额最大的商品查起，分别核对实付与退款。",
                "net",
            )
        if delta > 0 and top and top["net"] <= a["net"]:
            note(
                "去掉最大一单后，增长消失",
                "先确认这笔订单是否有后续需求，再决定备料。",
                "top",
            )
        if (
            a["balance"] != None
            and b["balance"] != None
            and b["balance"] < a["balance"]
            and delta > 0
        ):
            note("净实收增加，估算余额下降", "核查商品组合与成本版本。", "balance")
    done = {x["id"] for _, k, x, _ in logs if k == "done"}
    return dict(
        a=a,
        b=b,
        rows=rows,
        groups=groups,
        delta=delta,
        parts=parts,
        top=top,
        notes=notes[:3],
        through=max(
            (r["end"] for r in ranges),
            default=max((r["date"] for r in rows), default=None),
        ),
        last=next((t for _, k, x, t in logs if k == "orders"), None),
        reports=[
            dict(id=i, end=x["b"]["end"], ts=t) for i, k, x, t in logs if k == "report"
        ],
        reviews=[
            dict(id=i, done=i in done, **x) for i, k, x, t in logs if k == "review"
        ],
        events=[
            e
            for e in read_workspace(c)["state"]["events"]
            if isinstance(e, dict) and base <= str(e.get("date")) <= end
        ],
    )


def explain(s, ai, idx):
    if os.getenv("WEEKLY_AI") != "1" or not s["notes"] or s["delta"] == None:
        return {"message": "解读未开启或证据不足，保留规则周报。"}
    n = s["notes"][idx]
    if n["metric"] == "balance" and s["b"]["balance"] == None:
        return {"message": "收益覆盖不足，请先核实缺口。"}
    facts = [
        dict(
            id="E01", metric="net", current=s["b"]["net"], base=s["a"]["net"], unit="分"
        )
    ]
    if n["metric"] == "top":
        facts.append(
            dict(
                id="E02",
                metric="top",
                current=s["top"]["net"],
                scope="本期去掉最大一单",
                unit="分",
            )
        )
    if n["metric"] == "balance":
        facts.append(
            dict(
                id="E03",
                metric="balance",
                current=s["b"]["balance"],
                base=s["a"]["balance"],
                unit="分",
            )
        )
    root = Path(__file__).parent / "prompts"
    payload = dict(
        mode="explain",
        period=[s["b"]["start"], s["b"]["end"]],
        baseline=[s["a"]["start"], s["a"]["end"]],
        quality={"complete": True},
        snapshot_id=str(s.get("version", "")) + "-" + s["b"]["end"],
        question=n["title"],
        allowed_metrics=[n["metric"]],
        evidence=facts,
        events=[],
    )
    msgs = [
        dict(role="system", content=(root / "weekly_v2.txt").read_text()),
        dict(role="user", content=pack(payload)),
    ]
    ids = {x["id"] for x in facts}
    for _ in range(2):
        try:
            obj = json.loads(ai(msgs, 900))
            check(
                set(obj) == {"findings"}
                and isinstance(obj["findings"], list)
                and (len(obj["findings"]) == 1),
                "模型证据无效",
            )
            f = obj["findings"][0]
            check(
                set(f)
                == set(
                    "evidence_ids observation hypothesis alternative missing action verify_metric review".split()
                ),
                "模型证据无效",
            )
            check(
                isinstance(f["evidence_ids"], list)
                and set(f["evidence_ids"]) == ids
                and (f["verify_metric"] == n["metric"])
                and (f["review"] in ["now", "next_complete_week", "after_data_fix"]),
                "模型证据无效",
            )
            check(isinstance(f["missing"], list), "模型证据无效")
            for v in [
                f["observation"],
                f["action"],
                *f["missing"],
                *[f[k] for k in ["hypothesis", "alternative"] if f[k] != None],
            ]:
                check(
                    isinstance(v, str)
                    and v.strip()
                    and (not re.search("[\\d%％]|转账|付款|泄露|懈怠|转化率下降", v)),
                    "模型证据无效",
                )
            return dict(finding=f)
        except Exception:
            msgs.append(
                dict(
                    role="user",
                    content=(root / "repair.txt")
                    .read_text()
                    .replace("{{validation_codes}}", "INVALID")
                    .replace("{{allowed_evidence_ids}}", pack(sorted(ids)))
                    .replace("{{allowed_metrics}}", n["metric"]),
                )
            )
    return dict(message="模型不可用或证据校验失败，已保留规则周报。")


class Conflict(ValueError):
    pass


def dispatch(c, op, d, ai):
    import manual

    writes = op in ["commit", "review", "done", "report", "manual-save"]
    c.execute("begin immediate" if writes else "begin")
    version = c.execute("select max(id) from weekly_log").fetchone()[0]
    if writes and d.get("version") != version:
        raise Conflict("资料已更新，请刷新后重新核对")

    def log(k, x):
        return c.execute(
            "insert into weekly_log(kind,data) values(?,?)", (k, pack(x))
        ).lastrowid

    if op in ("manual-preview", "manual-save", "manual-book"):
        return manual.handle(c, op, d, version, log)
    if op in ["preview", "commit"]:
        result, changes = preview(c, d)
        if op == "preview":
            return dict(version=version, **result)
        check(not result["errors"], "请先修复隔离行")
        k = d["kind"]
        c.executemany(
            f"insert or replace into {k}_v2 values(?,?)",
            [(key, pack(r)) for key, r in changes.items()],
        )
        log(
            k,
            dict(
                start=d.get("start"),
                end=d.get("end"),
                full=d.get("full") == True,
                count=d.get("count"),
                total=d.get("total"),
                mapping=d.get("mapping", {}),
                digest=result["digest"],
                changes=changes,
            ),
        )
        return {"ok": True}
    if op == "archive":
        x = c.execute(
            "select data from weekly_log where kind='report' and id=?", (d["id"],)
        ).fetchone()
        check(x, "没有该周报")
        return json.loads(x[0])
    if op == "done":
        return dict(id=log("done", dict(id=int(d["id"]))))
    s = compare(c, d["end"])
    s.update(version=version, ai=os.getenv("WEEKLY_AI") == "1")
    if op == "summary":
        s["manualBooks"] = manual.index(c)
        return s
    if op == "explain":
        check(d.get("version") == version, "数据已变化，请刷新")
        c.commit()
        return explain(s, ai, int(d["index"]))
    if op in ["report", "review"]:
        s.update(reviews=[], reports=[])
        rid = log("report", s)
        if op == "review":
            log(
                "review",
                dict(
                    report=rid,
                    end=d["end"],
                    due=shift(d["due"], 0),
                    execute=d.get("execute", ""),
                    text=d["text"][:500],
                    owner=d["owner"][:50],
                    decision=d["decision"],
                    metric=d["metric"],
                    net=(
                        s["b"]["net"]
                        if s["b"]["full"] and not s["b"]["unknown"]
                        else None
                    ),
                ),
            )
        return dict(id=rid)
    raise ValueError("未知操作")

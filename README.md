# Berrabai 2.0 · 莓莓兔经营工作台

**[打开莓莓兔 2.0 在线工作台 ↗](https://berrabai-workbench.pages.dev/)**　无需登录，点「查看变化拆解」，切换自营渠道并勾选「两周各剔除最大一单」。

一家小店本周多卖了一单，实付金额却减少了 3,922 元。是客单价变了，还是上周恰好有一笔大单？Berrabai 从订单明细出发，把这样的变化拆开，让店主能回到原表验证判断。

这个例子来自模拟订单。项目面向每周复盘的小型电商团队，支持本机导入 Excel、核对退款、比较商品与渠道，并通过只读助手追问数据。

**[2.0 使用指南](莓莓兔2.0-使用说明.md) · [分析流程与验证记录](docs/V2.md) · [商城台账与周报](周度工作台.md)**

## 选择运行方式

| 想做什么 | 入口 | 可用范围 |
| --- | --- | --- |
| 分析自己的表格 | 按下方步骤启动本机 2.0 | 自动识别、六页联动、订单档案、可选 Ollama |
| 快速了解界面 | 下载仓库后直接打开 `dist/weekly.html` | 只读模拟数据，可查看明细和下载周报 |
| 在线体验 2.0 | [Cloudflare Pages](https://berrabai-workbench.pages.dev/) | 免登录，六页联动、浏览器内导表、量价拆解和报告下载 |

![周度经营总览的只读示例，图中均为模拟数据](docs/images/weekly-preview.jpg)

## 在 Mac 上启动

需要 Python 3.9 或以上版本。在新目录中执行以下命令。已有项目和历史订单时，请先阅读[备份与更新说明](docs/DEPLOYMENT.md)。

```sh
git clone --branch main --single-branch https://github.com/joyyy622/berrabai-workbench.git
cd berrabai-workbench
/usr/bin/python3 -m pip install --target .deps -r requirements.txt
./启动莓莓兔.command
```

使用终端窗口显示的本次管理员密码登录 [本机工作台](http://127.0.0.1:8765/)。保留终端窗口，以后可从访达双击启动器。也可以在 Python 虚拟环境中安装依赖后执行 `python3 launcher.py`。其他系统可参照[手动启动说明](docs/USAGE.md)。

首次试用可上传 [70 行模拟明细](examples/sample-orders.csv)，核对 48 单和 53,264 元实付。试用文件默认临时分析，点「保存到订单档案」才会写入本机 SQLite。静态成本表可以试用 [商品成本样例](examples/weekly/rules.csv)。

## 六个页面如何配合

| 页面 | 店主能核对的问题 |
| --- | --- |
| 经营总览 | 有多少笔有效订单？统计覆盖了多少行？ |
| 商品收益 | 哪些商品贡献了实付？成本表中哪款单件参考余额更高？ |
| 代理归属 | 自营和各代理分别贡献多少？哪些明细缺少渠道？ |
| 异动中心 | 变化来自单量还是客单价？两周各剔除最大一单后，方向是否改变？ |
| 每周报告 | 哪些发现值得带到复盘会上？可按当前期间下载 Markdown。 |
| 行动复查 | 哪些问题已核实？当前文件的核查勾选保存在浏览器中。 |

没有订单号时保留行数和件数。缺少用户标识时不推算复购。仅有商品成本表时计算单件参考余额，不能据此判断销量或历史净利润。

## 可选的本机经营助手

先启动 Ollama，并在本机准备 `qwen3:4b`。未安装模型也能使用常规统计。选择一个可比较的周，在「异动中心」输入「只看自营，两期各剔除最大一单后怎样？」。助手展示筛选条件、工具执行结果和证据编号。请核对它理解的期间与筛选条件。

本机 2.0 的经营助手固定访问本机 Ollama。原工作台和商城周报的可选模型配置单独管理。请勿提交密钥、真实订单、数据库或导出备份。

## 开发与验证

```sh
PYTHONPATH=.deps python3 -m unittest discover -s tests
node --test tests/analytics.test.cjs tests/compare.test.cjs
```

- [2.0 技术结构、数据边界与测试记录](docs/V2.md)
- [早期产品案例与设计取舍](PRODUCT_CASE_STUDY.md)
- [原工作台操作说明](docs/USAGE.md)
- [本地运行与 Cloudflare 静态构建](docs/DEPLOYMENT.md)

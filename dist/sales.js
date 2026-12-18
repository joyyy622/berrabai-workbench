'use strict'

const sales = (() => {
  const fmt=n=>n==null?'—':n.toLocaleString('zh-CN')
  const percent=(v,n)=>n?Number((100*v/n).toFixed(2))+'%':'—'
  const total=rs=>rs.reduce((n,r)=>n+r.amount,0)
  const unique=rs=>new Set(rs.map(r=>r.order||r.line)).size
  const avg=rs=>rs.length?money(Math.round(total(rs)/unique(rs))):'—'
  function groups(rs,key){
    const map=new Map()
    for(const r of rs){
      const k=typeof key==='function'?key(r):r[key]
      if(!map.has(k))map.set(k,[])
      map.get(k).push(r)
    }
    return [...map].map(([label,rows])=>({label,rows,n:unique(rows),amount:total(rows)})).sort((a,b)=>b.amount-a.amount)
  }
  function metrics(rs){
    const known=rs.length&&rs.every(r=>r.buyer!=null&&r.order)
    const people=known?groups(rs,'buyer'):[]
    return {lines:rs.length,orders:rs[0]?.order?unique(rs):null,amount:total(rs),users:known?people.length:null,
      repeats:known?people.filter(p=>p.n>1).length:null,units:rs.every(r=>r.qty!=null)?rs.reduce((s,r)=>s+r.qty,0):null}
  }
  function cards(b,m=b.stats){
    const n=m.orders??m.lines
    const fields=[
      [b.basis+'合计',money(m.amount),b.simulated?'模拟订单 · 单独统计':'按所选文件独立汇总'],
      [m.orders==null?'明细行数':'订单数',fmt(n),m.units==null?'未提供商品件数':fmt(m.units)+' 件'],
      [m.orders==null?'每行均额':'客单价',n?money(Math.round(m.amount/n)):'—',m.orders==null?'金额 ÷ 记录行数':'金额 ÷ 去重订单数'],
      ...(m.users!=null?[
        ['用户数',fmt(m.users),'按用户标识去重'],
        ['复购用户',fmt(m.repeats),'期间内购买至少两次'],
        ['用户复购率',percent(m.repeats,m.users),'复购用户 ÷ 用户数'],
        ['复购订单',fmt(n-m.users),'每位用户扣除首单'],
        ['人均订单',Number((n/m.users).toFixed(2))+' 单','所选期间']
      ]:[m.orders==null?['购买用户','—','未提供完整用户和订单标识']:['明细行数',fmt(m.lines),'未提供完整用户信息']])
    ]
    if(m.refund!=null)fields.push(['退款金额',money(m.refund),'按明细汇总'],['净实收',money(m.amount-m.refund),'实付减退款'])
    if(m.returned!=null)fields.push(['退货件数',fmt(m.returned),'按明细汇总'],['净件数',fmt(m.units-m.returned),'件数减退货件数'])
    return '<div class="metrics book-stats">'+fields.map(([t,v,h])=>`<div class="tile">${esc(t)}<strong>${v}</strong><small>${h}</small></div>`).join('')+'</div>'
  }
  function list(rs){
    const refund=rs.some(r=>r.refund!=null),returned=rs.some(r=>r.returned!=null)
    return table('原表行 订单号 日期 商品 类型 渠道 金额 购买类型'+(refund?' 退款金额':'')+(returned?' 退货件数':''),rs.map(r=>[r.line,r.order||'—',r.day||'—',r.product,r.category,r.channel,money(r.amount),r.buyType||'—',...(refund?[r.refund==null?'—':money(r.refund)]:[]),...(returned?[fmt(r.returned)]:[])]))
  }
  let book,period='',evidence=[],notes=[],textReport,sections=[]
  function link(title,rows,text='查看订单'){
    const i=evidence.push({title,rows})-1
    return btn(text,'sales.detail('+i+')','outline')
  }
  function detail(i){
    const {title,rows}=evidence[i]
    modal(title,`<p class="hint">${rows.length} 行　合计 ${money(total(rows))}</p><input type="search" id="salesQuery" placeholder="搜索订单、产品、日期或渠道"><div id="salesRows"></div>`)
    const filter=()=>{
      const q=$('#salesQuery').value.trim().toLowerCase()
      const result=rows.filter(r=>[r.order,r.day,r.channel,r.product,r.category].join(' ').toLowerCase().includes(q))
      $('#salesRows').innerHTML='<p class="hint">匹配 '+result.length+' 行</p>'+list(result.slice(0,500))+(result.length>500?"仅显示前 500 行，请搜索缩小范围。":"")
    }
    $('#salesQuery').oninput=filter
    filter()
  }
  const week=d=>d?shift(d,-((new Date(d).getUTCDay()+6)%7)):''
  const month=r=>r.day.slice(0,7)
  const when=w=>w+' 至 '+shift(w,6)
  function tableGroup(title,gs,amount){
    const idx=sections.push(gs)-1
    return box(title,table('分组 '+(book.stats.orders==null?'明细行':'订单数')+' 金额 占比 平均金额 明细',gs.map(g=>[g.label||'日期待核',fmt(g.n),money(g.amount),percent(g.amount,amount),avg(g.rows),'查看 ↗']),'sales.group.bind(null,'+idx+')'))
  }
  function findings(){
    return box('经营发现',notes.map(n=>`<div class="finding"><b>${esc(n.title)}</b><p>${esc(n.detail)}</p><p class="hint">${esc(n.action)}</p><div class="row">${link(n.title,n.rows)}${btn('去复查','render(5)')}</div></div>`).join('')||'当前没有可比较的分组。')
  }
  function trend(rs){
    const key=period||rs.every(r=>month(r)===month(rs[0]))?r=>r.day:month
    const points=groups(rs.filter(r=>r.day),key).sort((a,b)=>a.label.localeCompare(b.label))
    if(points.length<2)return box('时间趋势','当前时间分组不足两个，保留已知合计和商品分布。')
    const peak=points.reduce((a,b)=>a.amount>=b.amount?a:b)
    return box(key!==month?'每日金额':'月度金额',`<p class="hint">峰值 ${peak.label} · ${money(peak.amount)}。仅显示有记录的日期。</p><div class="journal-chart">${points.map(g=>{
      const i=evidence.push({title:g.label,rows:g.rows})-1
      return `<button onclick="sales.detail(${i})" title="${g.label} · ${money(g.amount)}"><span style="height:${Math.max(1,145*g.amount/(peak.amount||1))}px"></span>${g.label.slice(key!==month?5:2)}</button>`
    }).join('')}</div>`)
  }
  let pairs=[],pair,dimension='product'
  const signed=n=>n==null?'—':(n>0?'+':'')+money(n)
  const ratio=p=>p.ratio==null?'基期为零':(p.ratio*100).toFixed(2)+'%'
  const dimensions={product:'商品系列',channel:'成交渠道',category:'商品类型',buyType:'原表购买类型',day:'星期'}
  function lineItems(p){
    const {a,b}=p
    const lines=[`${p.natural?'自然周':'最近七天'} · ${p.prior} 至 ${shift(p.start,-1)} → ${p.start} 至 ${p.end} · ${p.level}`,
      `${a.q} → ${b.q} 单，${book.basis} ${money(a.paid)} → ${money(b.paid)}，变化 ${signed(p.delta)}（${ratio(p)}）。`,
      `客单价 ${money(a.avg)} → ${money(b.avg)}。订单量影响 ${signed(p.volume)}，客单价影响 ${signed(p.price)}。`]
    if(p.net!=null)lines.push(`退款 ${money(a.refund)} → ${money(b.refund)}，净实收 ${money(a.net)} → ${money(b.net)}，变化 ${signed(p.net)}。`)
    if(p.mean!=null)lines.push('前四个完整周期平均金额 '+money(p.mean)+'。')
    if(!p.valid)lines.push('样本较小、金额待核或日期覆盖不完整，仅对比观察值。')
    const x=compareWeeks.drop(a.rows),y=compareWeeks.drop(b.rows)
    if(x.q&&y.q)lines.push(`两期各剔除最大一单（${money(x.removed[0][1])} / ${money(y.removed[0][1])}），剩 ${x.q} / ${y.q} 单，差额 ${signed(y.paid-x.paid)}，${Math.sign(y.paid-x.paid)===Math.sign(p.delta)?'变化方向不变':'变化方向改变'}。`)
    return lines
  }
  function analysis(){
    if(!pair)return box('周期对比','这段记录没有两个可比较的连续周期。已保留可用的商品、渠道和时间分布。')
    const p=pair
    const lines=lineItems(p)
    const gs=compareWeeks.contributions(p,dimension)
    const parts=[['订单量',p.volume],['客单价',p.price],...(p.net!=null?[['退款影响',p.a.refund-p.b.refund]]:[])]
    const peak=Math.max(1,...parts.map(x=>Math.abs(x[1])))
    const bars=parts.map(([label,v])=>`<div class="bridge"><span>${label}</span><span><i class="${v<0?'down':''}" style="width:${Math.abs(v)*100/peak}%"></i></span><b>${signed(v)}</b></div>`).join('')
    const idx=sections.push(gs)-1
    const detail=box('变化拆解　<span class="badge">'+p.level+'</span>',`<p>${lines[0]}</p><h3>${lines[1]}</h3>${bars}<p class="hint">${lines.slice(2).join('<br>')}</p>
      <details class="auto-check"><summary>查看公式与计算范围</summary>上期客单价 × 订单数变化 ＋ 本期订单数 × 客单价变化 ＝ ${book.basis}变化。先量后价，未四舍五入的均价参与计算。净实收变化另扣退款变化。上期有记录 ${p.a.days} 天，本期 ${p.b.days} 天。</details>`+link('两期订单',[...p.a.rows,...p.b.rows],'核对原始行'))
    const group=box('贡献与抵消',`<div class="row">${Object.entries(dimensions).map(([k,t])=>btn(t,"sales.dimension('"+k+"')",k===dimension?'solid':'outline')).join('')}</div><p class="hint">各维度分别解释同一差额，不能相加。点选一行核对明细。</p>`+
      table('分组 上期 本期 变化 贡献占比',gs.map(g=>[g.label,money(g.a),money(g.b),signed(g.d),Math.abs(p.delta)<100?'—':percent(g.d,p.delta)]),'sales.group.bind(null,'+idx+')'))
    const last=box('历史周与最近七天 · 点选查看',table('本期开始 周期 等级 单数 金额变化 变化率',pairs.map(v=>[v.start,v.recent?'最近七天':'自然周',v.level,v.b.q,signed(v.delta),ratio(v)]),'sales.jump'))
    return detail+group+last
  }

  function draw(b){
    if(book!==b){
      book=b;period='';dimension='product'
      pairs=compareWeeks.scan(b.rows,!(b.issues||[]).some(r=>r[1]==='待核'))
    }
    sections=[];evidence=[];notes=[]
    const months=groups(b.rows.filter(r=>r.day),month).sort((a,b)=>a.label.localeCompare(b.label))
    const weeks=groups(b.rows.filter(r=>r.day),r=>week(r.day)).sort((a,b)=>a.label.localeCompare(b.label))
    const rolling=pairs.find(p=>p.recent&&!p.natural)
    const selected=period==='recent'?{rows:rolling.b.rows,label:rolling.start}:[...months,...weeks].find(g=>g.label===period)
    pair=period==='recent'?rolling:period.length===10?pairs.find(p=>p.natural&&p.start===period):period?compareWeeks.best(pairs.filter(p=>p.start.startsWith(period)&&p.end.startsWith(period))):compareWeeks.best(pairs)
    const rs=selected?selected.rows:b.rows
    const m=metrics(rs), label=m.orders==null?'行':'单'
    for(const k of ['refund','returned'])if(b.stats[k]!=null)m[k]=rs.reduce((s,r)=>s+r[k],0)
    if(m.refund>0)notes.push({id:'refund',title:'退款 '+money(m.refund)+' · 净实收 '+money(m.amount-m.refund),detail:'商品、渠道和趋势按退款前实付统计。',action:'逐行核对退款和退货情况。',rows:rs.filter(r=>r.refund>0)})
    const p=groups(rs,'product'),c=groups(rs,'channel'),t=groups(rs,'category')
    const focus=period==='recent'?when(rolling.start):period?(period.length===7?period:when(period)):(b.start?b.start+' 至 '+b.end:'整表')
    const stamp=b.simulated?'模拟数据':'独立订单表'
    if(pair){
      const z=pair
      const lines=lineItems(z)
      const lead=compareWeeks.contributions(z,'product')[0]
      notes.unshift({id:'week-'+z.start,title:z.start+' · '+z.level+' · '+b.basis+' '+signed(z.delta),
        detail:lines[1]+' '+lines[2],
        action:'变化金额最大的分组为 '+lead.label+'（'+signed(lead.d)+'）。先核对商品组合与活动安排，无法仅凭订单确定原因。',rows:[...z.a.rows,...z.b.rows]})
    }
    if(p.length>1&&m.amount)notes.push({id:'product',title:p[0].label+' 贡献 '+percent(p[0].amount,m.amount),detail:`${p[0].n} ${label}，合计 ${money(p[0].amount)}，其余商品合计 ${money(m.amount-p[0].amount)}。`,action:'先核对主力款的供货与单位成本。',rows:p[0].rows})
    if(m.users)notes.push({id:'repeat',title:'期间用户复购率 '+percent(m.repeats,m.users),detail:`${fmt(m.users)} 位用户中有 ${fmt(m.repeats)} 位购买至少两次，共产生 ${fmt(m.orders-m.users)} 笔首单以外的订单。`,action:'查看复购用户购买过的系列，区分同款复购与跨款购买。',rows:groups(rs,'buyer').filter(g=>g.n>1).flatMap(g=>g.rows)})
    if(c.length>1)notes.push({id:'channel',title:c[0].label+' 是记录金额最高的渠道',detail:`共 ${c[0].n} ${label}，金额 ${money(c[0].amount)}。`,action:'对照渠道订单量和平均金额，不凭销售额推断转化率。',rows:c[0].rows})
    if(!notes.length)notes.push({id:'review',title:'核对数据覆盖范围',detail:`本期共 ${rs.length} 行。`,action:'核对文件是否覆盖完整期间。',rows:rs})
    notes=notes.slice(0,3)
    const overview=()=>cards(b,m)+(pair?'<div class="bet focus-week"><div><b>'+esc(notes[0].title)+'</b><p>'+esc(notes[0].detail)+'</p></div>'+btn('查看变化拆解','render(3)','solid')+'</div>':'')+'<div class="split journal-split"><div>'+trend(rs)+tableGroup('产品贡献',p.slice(0,8),m.amount)+'</div><div>'+findings()+'</div></div>'
    const report=()=>{
      const lines=arr=>arr.map(g=>`- ${g.label}　${g.n} ${label}　${money(g.amount)}　${percent(g.amount,m.amount)}`)
      textReport=['# '+stamp+' · '+b.name,focus,`${fmt(m.orders??m.lines)} ${label} · ${b.basis} ${money(m.amount)} · 平均 ${avg(rs)}`,...b.notes,...(pair?['## 周度拆解',...lineItems(pair),'## 商品变化',...compareWeeks.contributions(pair,'product').map(g=>g.label+' '+signed(g.d))]:[]),'## 经营发现',...notes.map(n=>n.title+'\n'+n.detail+'\n'+n.action),'## 产品',...lines(p),'## 渠道',...lines(c)].join('\n\n')
      return box('经营报告',`<div class="row">${btn('下载报告','sales.download()','solid')}${btn('打印','print()')}</div><pre>${esc(textReport)}</pre>`)+tableGroup('按自然周查看 · 周一开始',period?groups(rs.filter(r=>r.day),r=>week(r.day)):weeks,m.amount)
    }
    const views=[overview,()=>tableGroup('商品系列 · 未提供分款成本，暂不计算利润',p,m.amount)+tableGroup('商品类型',t,m.amount),
      ()=>tableGroup('成交渠道 · 按原表归属',c,m.amount)+box('归属明细',link('全部渠道明细',rs,'搜索全部记录')+list(rs.slice(0,100))),
      ()=>analysis()+findings()+trend(rs)+tableGroup('按日期拆解',groups(rs,'day'),m.amount),report,
      ()=>box('复查清单',notes.map((n,i)=>`<div class="finding"><b>${esc(n.title)}</b><p>${esc(n.action)}</p><div class="bet">${link(n.title,n.rows)}<label><input type="checkbox" onchange="sales.check(${i},this)" ${localStorage.getItem(checkKey(n))?'checked':''}> 已核对</label></div></div>`).join('')+'<p class="hint">勾选状态仅保存在当前浏览器。</p>')]
    const options=(gs,title)=>`<optgroup label="${title}">${gs.map(g=>`<option value="${g.label}" ${g.label===period?'selected':''}>${title==='按周'?when(g.label):g.label}</option>`).join('')}</optgroup>`
    $('#content').innerHTML=`<div class="page-head"><div><div class="eyebrow">${stamp}　/　${esc(b.name)}</div><h1>${labels[page]}</h1><p class="sub">${focus} · ${esc(b.sheet)} · ${b.basis}口径</p></div><div class="row"><select id="salesPeriod" aria-label="分析期间"><option value="">整张订单表</option>${rolling?'<option value="recent" '+(period==='recent'?'selected':'')+'>最近七天 · '+rolling.start+'</option>':''}${options(months,'按月')}${options(weeks,'按周')}</select>${link('对应订单',rs,'查看明细 · '+fmt(m.lines)+' 行')}</div></div>${b.notes.length?'<p class="hint">'+esc(b.notes.join(' '))+'</p>':''}${views[page]()}`
    const bounds=pair?[[pair.prior,shift(pair.start,-1)],[pair.start,pair.end]]:selected?[[rs[0].day,rs.at(-1).day]]:[]
    studio.decorate(b,bounds)
    $('#salesPeriod').onchange=e=>{period=e.target.value;draw(book)}
  }
  function checkKey(n){return 'sales-'+book.signature+'-'+period+'-'+n.id}
  return {draw,cards,list,detail,
    reset(){book=null;pairs=[];pair=null;evidence=[];notes=[];sections=[];textReport=''},
    dimension(k){dimension=k;draw(book)},
    jump(i){const p=pairs[i];period=p.natural?p.start:'recent';draw(book);window.scrollTo(0,0)},
    group(idx,i){const g=sections[idx][i];detail(evidence.push({title:g.label,rows:g.rows})-1)},
    check(i,el){const key=checkKey(notes[i]);if(el.checked)localStorage.setItem(key,'1');else localStorage.removeItem(key)},
    download(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([textReport],{type:'text/markdown;charset=utf-8'}));a.download='订单分析-'+(period||'整表')+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}}
})()

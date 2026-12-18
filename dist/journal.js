'use strict'

// The manual book is already a versioned, authenticated snapshot. Never mix its rows
// with the store's paid-order ledger or infer missing days, refunds or unit costs.
const journal = (() => {
  const product = r => r.product.replace(/\s*[➕+]\s*/g,'+')
  const sum = (rows,k='amount') => rows.reduce((total,r)=>total+r[k],0)
  const share = (v,total) => total ? (v*100/total).toFixed(2)+'%' : '—'
  const unit = r => Math.round(r.amount/(r.qty||r.units))
  const short = d => d.slice(5).replace('-','/')
  const span = p => short(p.start)+' – '+short(p.end)
  const signed = n => (n>0?'+':'')+money(n)
  let active, loadedId, book, windows, selection=-1, generation=0
  let evidence=[], flags=[], changes=[], reportText='', scoped=[], issues=[]

  function periods(x) {
    const result=[]
    for(const r of [...x.rows].sort((a,b)=>a.day.localeCompare(b.day))){
      if(!r.day)continue
      const offset=Math.floor((Date.parse(r.day)-Date.parse(x.start))/604800000)
      const start=shift(x.start,7*offset)
      if(result.at(-1)?.start!==start){
        const last=shift(start,6)
        result.push({start,end:last<x.end?last:x.end,rows:[],dates:new Set(),amount:0,units:0})
      }
      const p=result.at(-1)
      p.rows.push(r);p.dates.add(r.day);p.amount+=r.amount;p.units+=r.qty
    }
    return result
  }
  function products(rows) {
    const items=new Map()
    for(const r of rows){
      const key=product(r)
      if(!items.has(key))items.set(key,{label:key,rows:[],units:0,amount:0,flagged:0})
      const g=items.get(key)
      g.rows.push(r);g.units+=r.qty;g.amount+=r.amount;g.flagged+=Number(r.flag)
    }
    return [...items.values()].sort((a,b)=>b.amount-a.amount)
  }
  function analyze(){
    scoped=selection<0?book.rows:windows[selection].rows
    const current=new Set(scoped.map(r=>r.line))
    flags=scoped.filter(r=>r.flag)
    changes=[]
    issues=[]
    const total=sum(scoped), items=products(scoped)
    for(const g of products(book.rows)){
      const singles=g.rows.filter(r=>r.qty===1).map(r=>r.amount).sort((a,b)=>a-b)
      if(singles.length<3)continue
      const median=(singles[Math.floor((singles.length-1)/2)]+singles[Math.floor(singles.length/2)])/2
      for(const r of g.rows){
        if(current.has(r.line)&&median>0&&Math.abs(r.amount/r.qty/median-1)>=0.25){
          issues.push({r,median:Math.round(median),rows:g.rows})
        }
      }
    }
    issues.sort((a,b)=>Math.abs(unit(b.r)-b.median)-Math.abs(unit(a.r)-a.median))
    if(issues.length){
      const {r,rows,median}=issues[0]
      changes.push({id:'price',title:`第 ${r.line} 行 · 核对${product(r)}售价`,
        detail:`${short(r.day)} 记录 ${r.qty} 件共 ${money(r.amount)}，每件 ${money(unit(r))}。全表同款单件记录的中位价为 ${money(median)}。`,
        action:'核对收款凭证，确认是整行总额、单价还是优惠价。',rows:[r,...rows.filter(v=>v!==r)]})
    }
    const idx=selection<0?1:selection
    const prev=windows[idx-1],now=windows[idx]
    if(prev&&now&&prev.dates.size===7&&now.dates.size===7&&shift(prev.end,1)===now.start&&prev.amount){
      const delta=now.amount-prev.amount
      const grouped=new Map()
      for(const [window,sign] of [[prev,-1],[now,1]]){
        for(const r of window.rows) grouped.set(product(r),(grouped.get(product(r))||0)+sign*r.amount)
      }
      const [name,diff]=[...grouped].sort((a,b)=>delta<0?a[1]-b[1]:b[1]-a[1])[0]
      const before=prev.rows.filter(r=>product(r)===name), after=now.rows.filter(r=>product(r)===name)
      const movement=before.length&&after.length?`该款件数 ${sum(before,'qty')} → ${sum(after,'qty')}，每件均价 ${money(Math.round(sum(before)/sum(before,'qty')))} → ${money(Math.round(sum(after)/sum(after,'qty')))}。`:''
      if(delta!==0)changes.push({id:'period',title:`${span(now)} 记录销售额${delta<0?'下降':'增长'} ${share(Math.abs(delta),prev.amount)}`,
        detail:`对比 ${span(prev)}，${prev.units} 件 → ${now.units} 件，${money(prev.amount)} → ${money(now.amount)}。${name} ${signed(diff)}，其余产品合计 ${signed(delta-diff)}。${movement}`,
        action:'对照这两段的接单、供货和活动记录，再决定下一批备料。',rows:[...prev.rows,...now.rows]})
    }
    if(flags.length)changes.push({id:'flags',title:`${flags.length} 行特殊情况需要核对`,
      detail:`这些行的原表售价合计 ${money(sum(flags))}，无法据此确定退款金额。${book.totals['总成本']!=null?'原表成本可能已含售后，避免重复扣减。':''}`,
      action:'按行号核对原表的退款、补寄和退货，再与成本中的售后项对账。',rows:flags})
    if(total&&items.length>1&&items[0].amount*2>total)changes.push({id:'top',title:`${items[0].label} 占记录销售额 ${share(items[0].amount,total)}`,
      detail:`共 ${items[0].units} 件，金额 ${money(items[0].amount)}，其他产品 ${money(total-items[0].amount)}。`,
      action:'优先核对主力款交期与单件成本，避免用全表平均成本估计单款收益。',rows:items[0].rows})
  }

  function openRows(rows,title){
    modal(title,'<p class="hint">按原表行号核对 · '+rows.length+' 行，'+sum(rows,'qty')+' 件，记录金额 '+money(sum(rows))+'</p>'+manualRows(rows))
  }
  function link(rows,title,text='查看明细'){
    const index=evidence.push({rows,title})-1
    return btn(text,'journal.detail('+index+')','outline')
  }
  function kpis(){
    const amount=sum(scoped),qty=sum(scoped,'qty'),cost=book.totals['总成本']
    const cards=[['记录销售额',money(amount),scoped.length+' 行 · 含特殊情况'],['记录件数',qty+' 件','每件均价 '+money(Math.round(amount/qty))]]
    if(cost!=null&&selection<0){
      cards.push(['原表总成本',money(cost),'占记录销售额 '+share(cost,amount)],
        ['表内收支差额',money(amount-cost),'差额率 '+share(amount-cost,amount)])
    }else cards.push(['有记录的日期',new Set(scoped.map(r=>r.day)).size+' 天','未记录日不计零成交'],['特殊情况',flags.length+' 行','退款金额待核对'])
    return '<div class="metrics book-stats">'+cards.map(([title,v,note])=>`<div class="tile">${title}<strong>${v}</strong><small>${note}</small></div>`).join('')+'</div>'
  }
  function attribution(){
    return box('归属待核对 · '+scoped.length+' 行',`<p class="hint">这份记录没有逐行的代理代号或直营标记。以下 ${sum(scoped,'qty')} 件共 ${money(sum(scoped))}，已计入产品与日期分析。无法从总代理费推算每笔归属。</p>`+
      table('原表行 日期 产品 件数 金额 归属',scoped.map(r=>[r.line,r.day,r.product,r.qty,money(r.amount),'待核对'])))
  }
  function productInfo(){
    const total=sum(scoped)
    return box('产品销售贡献', '<p class="hint">按记录金额排序。原表未提供每款对应的成本，暂不计算单款利润。</p>'+table('产品 件数 记录金额 金额占比 每件均价 特殊情况 明细',products(scoped).map((g,i)=>[g.label,g.units,money(g.amount),share(g.amount,total),money(unit(g)),g.flagged,'查看 ↗']),'journal.productRows'))
  }
  function trend(){
    const days=book.days.filter(d=>selection<0||(d.label>=windows[selection].start&&d.label<=windows[selection].end))
      .filter(d=>d.label)
    if(days.length<2)return box('日期覆盖','不足两个日期，保留商品与件数分析。')
    const peak=days.reduce((a,b)=>a.amount>=b.amount?a:b)
    return box('每日记录销售额',`<p class="hint">峰值 ${short(peak.label)} · ${money(peak.amount)}，共 ${peak.units} 件。只列有记录的日期。</p><div class="journal-chart">${days.map(d=>`<button type="button" onclick="journal.day('${d.label}')" title="${d.label} · ${money(d.amount)} · ${d.units} 件"><span style="height:${Math.max(1,d.amount/(peak.amount||1)*145)}px"></span>${short(d.label)}</button>`).join('')}</div>`)
  }
  function findings(all=false){
    return box(all?'需核对的变化':'先看这几项',changes.slice(0,all?changes.length:3).map(c=>`<div class="finding"><b>${esc(c.title)}</b><p>${esc(c.detail)}</p><p class="hint">${esc(c.action)}</p><div class="row">${link(c.rows,c.title)}${btn('去复查','render(5)')}</div></div>`).join('')||'<p class="hint">这段记录没有触发核对项。</p>')
  }
  function timeline(){
    return box('每七天汇总', '<p class="hint">从首条记录起每七天分组。只比较相邻且每天都有记录的两段，未记录日期不代表零成交。点击行查看该段。</p>'+table('日期 有记录天数 件数 记录金额 每件均价 占整表金额',windows.map(w=>[span(w),w.dates.size,w.units,money(w.amount),money(unit(w)),share(w.amount,book.stats.amount)]),'journal.period'))
  }
  function anomalies(){
    return findings(true)+box('价格核对','<p class="hint">同款至少有三行单件记录时，列出每件价格偏离其中位价至少 25% 的明细。优惠和组合装可能造成差异。</p>'+(issues.length?table('原表行 日期 产品 件数 记录金额 每件均价 同款中位价',issues.map(({r,median})=>[r.line,r.day,r.product,r.qty,money(r.amount),money(unit(r)),money(median)])):'暂无符合条件的记录'))+box('特殊情况 · '+flags.length+' 行',manualRows(flags))
  }
  function report(){
    const cost=book.totals['总成本'], amount=sum(scoped)
    reportText=['# '+book.name+' · '+(selection<0?'项目复盘':'周度复盘'),rangeText(),
      `共 ${scoped.length} 行、${sum(scoped,'qty')} 件，记录销售额 ${money(amount)}。特殊情况 ${flags.length} 行。`,
      selection<0&&cost!=null?`表内总成本 ${money(cost)}，收支差额 ${money(amount-cost)}，差额率 ${share(amount-cost,amount)}。`:'',
      '按原表售价统计，未推定支付、退款或无记录日的成交情况。',
      '## 产品表现',...products(scoped).map(g=>`- ${g.label} · ${g.units} 件 · ${money(g.amount)} · ${share(g.amount,amount)}`),
      ...(selection<0?['## 从首条记录起每七天汇总',...windows.map(w=>`- ${span(w)} · 有记录 ${w.dates.size} 天 · ${w.units} 件 · ${money(w.amount)}`)]:[]),
      '## 核查建议',...changes.map(c=>c.title+'\n'+c.detail+'\n'+c.action),
      flags.length?'特殊情况原表行号　'+flags.map(r=>r.line).join('、'):''].filter(Boolean).join('\n\n')
    return box('经营复盘',`<div class="row">${link(scoped,'报告对应订单','查看订单')}${btn('下载报告','journal.download()','solid')}${btn('打印','print()')}</div><pre>${esc(reportText)}</pre>`)
  }
  function checkKey(c){return 'berrabai-check-'+book.signature+'-'+selection+'-'+c.id}
  function actions(){
    return box('复查清单','<p class="hint">按当前记录表版本和所选期间生成。勾选状态仅保存在当前浏览器。</p>'+changes.map((c,i)=>`<div class="finding"><b>${esc(c.title)}</b><p>${esc(c.action)}</p><div class="bet">${link(c.rows,c.title)}<label><input type="checkbox" onchange="journal.check(${i},this)" ${localStorage.getItem(checkKey(c))?'checked':''}> 已核对</label></div></div>`).join('')+(changes.length?'':'当前没有待核项。'))
  }
  function rangeText(){
    return selection<0?(book.start?book.start+' 至 '+book.end:'日期待核'):windows[selection].start+' 至 '+windows[selection].end
  }
  function draw(){
    if(book.catalog)return portfolio.draw(book)
    if(book.orderSheet)return sales.draw(book)
    evidence=[]
    analyze()
    const section=page
    const headings=['经营总览','商品收益','代理归属','异动中心','每周报告','行动复查']
    const views=[
      ()=>kpis()+'<div class="split journal-split"><div>'+trend()+timeline()+'</div><div>'+findings()+'</div></div>'+productInfo(),
      ()=>kpis()+productInfo()+trend(),
      attribution,
      anomalies,report,actions
    ]
    $('#content').innerHTML=`<div class="page-head"><div><div class="eyebrow">BERRABAI　/　${esc(book.name)}</div><h1>${headings[section]}</h1><p class="sub">${rangeText()}　·　按原表售价统计</p></div><div class="row"><select aria-label="分析期间" id="salesPeriod"><option value="-1">整张记录表</option>${windows.map((w,i)=>`<option value="${i}" ${i===selection?'selected':''}>${span(w)} · 有记录 ${w.dates.size} 天</option>`).join('')}</select>${link(scoped,'订单明细','查看订单 · '+scoped.length+' 行')}</div></div>${views[section]()}`
    $('#salesPeriod').onchange=e=>period(Number(e.target.value))
    studio.decorate(book,selection<0?[]:[[windows[selection].start,windows[selection].end]])
  }
  function period(i){selection=i;draw();window.scrollTo(0,0)}
  function select(id){
    studio.cancel()
    active=Number(id)
    if(active)manualSelection=active
    selection=-1
    render(page===6&&active===0?0:page)
  }
  function mount(i){
    const seq=++generation,books=S.manualBooks||[]
    if(active===undefined&&i===0){studio.home();return true}
    if(active===undefined)active=books[0]?.id||0
    if(active>0&&!books.some(b=>b.id===active))active=books[0]?.id||0
    if(i===6){
      active=books.some(b=>b.id===manualSelection)?manualSelection:books[0]?.id||0
      manualSelection=active
      selection=-1
    }
    $('#info').innerHTML=`<label>分析对象　<select id="journalSource" aria-label="分析对象"><option value="0">商城订单</option>${books.map(b=>`<option value="${b.id}" ${active===b.id?'selected':''}>${esc(b.name)} · ${esc(b.sheet)}</option>`).join('')}</select></label>`
    $('#journalSource').onchange=e=>select(e.target.value)
    if(studio.temp?.signature&&!studio.temp?.pendingYear&&!studio.temp?.pendingPrice&&!studio.temp?.errors?.length){
      $('#journalSource').add(new Option('本次 · '+studio.temp.name,'-1',false,active===-1))
    }
    if(!active||i===6)return false
    $('#end').hidden=true
    window.scrollTo(0,0)
    if(active===-1){book=studio.temp;loadedId=-1;windows=book.orderSheet?[]:periods(book);draw()}
    else if(loadedId===active)draw()
    else{
      $('#content').innerHTML='<p class="box">正在读取手工记录…</p>'
      api('manual-book',{id:active,analysisV2:true}).then(x=>{
        if(generation!==seq)return
        loadedId=active;book=x;windows=book.orderSheet?[]:periods(book);selection=-1;draw();window.scrollTo(0,0)
      }).catch(e=>{if(generation===seq)$('#content').textContent=e.message})
    }
    return true
  }
  return {mount,select,period,
    reset(){generation++;active=undefined;book=undefined;loadedId=undefined;windows=[];evidence=[];scoped=[];flags=[];changes=[];issues=[];reportText='';selection=-1},
    activate(id){active=id;selection=-1},
    store(){active=0;selection=-1},
    productRows(i){const g=products(scoped)[i];openRows(g.rows,g.label)},
    day(d){openRows(scoped.filter(r=>r.day===d),d)},
    detail(i){const e=evidence[i];openRows(e.rows,e.title)},
    check(i,el){const k=checkKey(changes[i]);if(el.checked)localStorage.setItem(k,'1');else localStorage.removeItem(k)},
    download(){
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([reportText],{type:'text/markdown;charset=utf-8'}))
      a.download=book.name+'-'+rangeText()+'-复盘.md'
      a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
    }
  }
})()

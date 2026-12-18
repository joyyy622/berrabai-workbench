'use strict'
// A manual book has no order identifiers or payment states. Keep it separate.
let manualSelection = null
function manualCards(x) {
  if(x.orderSheet)return sales.cards(x)
  const stats = x.stats
  const items = [
    ['记录销售额', money(stats.amount), x.pricing==='unit'?'单价 × 件数':'按每行售价加总'],
    ['记录件数', stats.units+' 件', stats.lines+' 行明细'],
    ['特殊情况', stats.flagged+' 行', '仅标记，未扣退款']
  ]
  const cost=x.totals['总成本']
  if(cost!=null)items.push(['原表总成本', money(cost), '整表口径，不分摊到单品'])
  return '<div class="metrics book-stats">'+items.map(([name,value,note])=>
    `<div class="tile">${name}<strong>${value}</strong><small>${note}</small></div>`).join('')+'</div>'
}

function manualRows(rows) {
  if(rows[0]?.order!==undefined)return sales.list(rows)
  return table('原表行 日期 产品 数量 记录金额 特殊情况',
    rows.map(r=>[r.line,r.day,r.product,r.qty,money(r.amount),r.flag?'请核对原表':'—']))
}
function manualOverview(){
  const b=S.manualBooks?.[0]
  if(!b)return ''
  return `<div class="box bet"><div><b>手工记录　·　${esc(b.name)}</b><div class="hint">${b.start} 至 ${b.end}　${b.orderSheet?(b.stats.orders??b.stats.lines)+(b.stats.orders==null?" 行":" 单"):b.stats.units+" 件"}　记录金额 ${money(b.stats.amount)}　未计入商城实收</div></div>${btn('查看手工记录','render(6)')}</div>`
}
function manualPage() {
  const books=S.manualBooks||[]
  if(!books.length)$('#info').textContent='手工记录 · 独立保存'
  $('#content').innerHTML=`<div class="page-head"><div><div class="eyebrow">BERRABAI　/　SALES JOURNAL</div><h1>订单档案</h1><p class="sub">不同文件各自分析，不重复合计。</p></div>${books.length?btn('分析这张表','render(0)','solid'):''}${btn('上传新订单',"uploadForm()",'solid')}</div>`
  if(!books.length){
    $('#content').innerHTML+=box('直接上传原表','<p class="sub">支持下单时间、产品、数量、售价四列。日期可以只写在当天第一行，表底的合计与成本会分开处理。无需补订单号。</p>')
    return
  }
  if(!books.some(b=>b.id===manualSelection))manualSelection=books[0].id
  $('#content').insertAdjacentHTML('beforeend',`<label>已保存的记录表　<select id="bookSelector">${books.map(b=>`<option value="${b.id}" ${b.id===manualSelection?'selected':''}>${esc(b.name)} · ${esc(b.sheet)}　${b.start} — ${b.end}</option>`).join('')}</select></label><div id="bookBody"></div>`)
  $('#bookSelector').onchange=e=>{journal.select(e.target.value)}
  showBook(manualSelection)
}
async function showBook(id) {
  const body=$('#bookBody')
  const x=await api('manual-book',{id})
  if(!body.isConnected||manualSelection!==id)return
  if(x.catalog){body.innerHTML=portfolio.table(x);return}
  if(x.orderSheet){
    body.innerHTML=`<p class="hint">${x.simulated?'模拟订单':'订单表'} · ${esc(x.sheet)} · ${x.start} — ${x.end}</p>${sales.cards(x)}${box('订单明细',sales.list(x.rows))}`
    return
  }
  const groups=(name,rows)=>table(name+' 记录行数 件数 记录金额 特殊情况',rows.map(r=>[r.label,r.lines,r.units,money(r.amount),r.flagged]))
  body.innerHTML=`<div class="bet book-caption"><b>${esc(x.name)} · ${x.start} — ${x.end}</b>${x.previous?btn('查看上一版','showPrevious('+x.previous+')'):''}</div>${manualCards(x)}
    <div class="split">${box('产品汇总',groups('产品',x.products))}${box('按日期查看',groups('日期',x.days))}</div>
    ${box('销售明细',`<div class="row"><label><input id="flagsOnly" type="checkbox"> 只看特殊情况</label><input type="search" id="bookSearch" placeholder="搜索产品或日期"></div><div id="bookRows"></div>`)}`
  function filter(){
    const query=$('#bookSearch').value.trim().replaceAll('➕','+').toLowerCase()
    $('#bookRows').innerHTML=manualRows(x.rows.filter(r=>(!$('#flagsOnly').checked||r.flag)&&(r.product.replaceAll('➕','+')+' '+r.day).toLowerCase().includes(query)))
  }
  $('#bookSearch').oninput=filter
  $('#flagsOnly').onchange=filter
  filter()
}
async function showPrevious(id){
  const x=await api('manual-book',{id})
  modal('历史版本 · '+x.name,manualCards(x)+manualRows(x.rows))
}

function setupManual(f,out){
  const fieldset=$('#standardImport'), panel=$('#manualImport')
  let revision=0,choose={}
  function switchMode(manual) {
    fieldset.hidden=fieldset.disabled=manual
    panel.hidden=!manual
    $('#regularSubmit').hidden=manual
  }
  async function inspect(reset=true){
    const seq=++revision
    const file=$('#file').files[0]
    const explicit=f.kind.value==='manual'
    if(reset){panel.innerHTML='';choose={}}
    switchMode(explicit||f.kind.value==='auto')
    out.textContent=''
    if(!file||(!explicit&&f.kind.value!=='auto'))return
    if(file.size>10485760){out.textContent='文件超过 10 MB';return}
    const year=$('#bookYear')?.value||new Date(file.lastModified||Date.now()).getFullYear()
    const params={choose,name:file.name,kind:f.kind.value,sheet:f.sheet.value,header:f.header.value,year,
      scope:panel.querySelector('[name=multiAmount]')?.value||'',pricing:$('#bookPricing')?.value,dates:Object.fromEntries([...panel.querySelectorAll('[data-day]')].map(el=>[el.dataset.day,el.value]))}
    out.textContent='正在识别原表…'
    $('#regularSubmit').disabled=true
    try{
      params.file=encode(new Uint8Array(await file.arrayBuffer()))
      const x=await api('manual-preview',params)
      if(seq!==revision||!f.isConnected)return
      f.header.value=x.header||params.header
      $('#sheetBox').hidden=x.sheets.length<2
      f.sheet.innerHTML=x.sheets.map(h=>`<option ${x.sheet===h?'selected':''}>${esc(h)}</option>`).join('')
      if(x.amountOptions?.length){
        panel.innerHTML=`<p class="hint">已找到工作表「${esc(x.sheet||file.name)}」。请确认哪列是每行销售总额，其他列会自动分析。</p><label>销售金额<select id="amountChoice"><option value="">请选择</option>${x.amountOptions.map(c=>`<option value="${c.index}">${esc(c.title)}（第 ${c.index+1} 列）</option>`).join('')}</select></label>`
        out.textContent=''
        $('#amountChoice').onchange=e=>{if(e.target.value){choose={recorded:e.target.value};inspect(false)}}
        return
      }
      if(!x.manual){
        out.textContent='没有找到明确的订单金额列。请核对工作表和表头行，或选择合并至商城台账进行字段匹配。'
        return
      }
      switchMode(true)
      if(x.orderSheet){
        panel.innerHTML=`<div class="book-caption"><span class="badge green">${x.simulated?'模拟订单':'已识别订单'}</span>　${esc(x.sheet||file.name)} · 第 ${x.header} 行为表头　${x.start} — ${x.end}</div><details class="auto-check"><summary>已识别 ${x.recognized.length} 列 · ${x.basis}口径</summary><p>${esc(x.recognized.join('、'))}</p></details>`
        if(x.needScope){
          panel.insertAdjacentHTML('beforeend','<label>同单的金额是<select name="multiAmount"><option value="">请选择</option><option value="line">每行各自的实付</option><option value="whole">重复显示的整单实付</option></select></label>')
          panel.querySelector('[name=multiAmount]').onchange=()=>inspect(false)
        }
      }else{
      const dates=x.inferred.map(v=>`<label>第 ${v.line} 行 · 原值 ${esc(v.raw)}<input type="date" data-day="${v.line}" value="${v.day}"></label>`).join('')
      panel.innerHTML=`<div class="book-caption"><span class="badge green">已识别订单 · 无需改表</span>　${x.start} — ${x.end}　·　沿用上方日期 ${x.filled} 行</div>
        <details class="auto-check"><summary>核对自动识别结果 · ${x.year} 年 · ${x.pricing==='unit'?'单价乘数量':'每行总额'}${x.inferred.length?' · '+x.inferred.length+' 处日期已补零':''}</summary><div class="formgrid"><label>缺少年份时使用<input type="number" id="bookYear" min="1900" max="2100" value="${x.year}"></label>
        <label>售价口径<select id="bookPricing"><option value="line">每行总额</option><option value="unit" ${x.pricing==='unit'?'selected':''}>单件价格 × 数量</option></select></label>${dates}</div>
        <p class="hint">${dates?'根据前后日期补回可能被省略的末尾 0，请核对。':''}只保存销售明细、特殊情况标记和核对合计，不保存地址、快递单号或备注。</p></details>`
      panel.querySelectorAll('input,select').forEach(el=>el.onchange=()=>{
        if(el.id==='bookYear')panel.querySelectorAll('[data-day]').forEach(v=>v.removeAttribute('data-day'))
        inspect(false)
      })
      }
      if(x.errors.length){panel.querySelector('details').open=true;out.innerHTML='<pre class="warn">'+esc(x.errors.join('\n'))+'</pre>';return}
      x.books=x.books.filter(b=>!!b.orderSheet===!!x.orderSheet&&!!b.simulated===!!x.simulated)
      const totals=x.totals||{}
      const checked=totals['表内件数']===x.stats.units&&totals['表内售价']===x.stats.amount
      let mode=''
      if(x.duplicate){
        mode='<p>已保存过这张表，可以直接查看分析，不会重复计入。</p>'
      }else if(x.books.length){
        mode=`<label>保存方式　<select id="bookTarget"><option value="0">作为独立记录表保存</option>${x.books.map(b=>`<option value="${b.id}" ${x.existing?.id===b.id?'selected':''}>更新 ${esc(b.name)} · ${b.start} 至 ${b.end}（保留旧版）</option>`).join('')}</select></label>`
      }
      out.innerHTML=manualCards(x)+`<p class="hint">${checked?'已与原表数量、售价合计核对一致。':''}确认后将自动分析整张表，左侧各页会同步切换。</p>
        <p class="warn">${esc(x.notes.join(' '))}</p>${mode}
        <div class="bet book-caption"><details><summary>预览前 ${Math.min(20,x.rows.length)} 行</summary>${manualRows(x.rows.slice(0,20))}</details>
        <button class="solid" type="button" id="saveManual">${x.duplicate?'查看订单分析':'确认并分析订单'}</button></div>`
      const saveButton=$('#saveManual')
      saveButton.onclick=async()=>{
        if(seq!==revision)return
        saveButton.disabled=true;saveButton.textContent="正在保存并分析…"
        try{
          const saved=x.duplicate||await api('manual-save',{...params,version:x.version,signature:x.signature,target:$('#bookTarget')?.value})
          manualSelection=saved.id
          $('#pop').close()
          journal.activate(saved.id)
          page=0
          await load()
          toast('已切换到这份订单，左侧各页已同步')
        }finally{saveButton.disabled=false;saveButton.textContent='确认并分析订单'}
      }
    }catch(error){
      if(seq===revision)out.textContent=error.message
    }finally{
      if(seq===revision)$('#regularSubmit').disabled=false
    }
  }
  f.oninput=e=>{
    if(e.target.id==='bookTarget')return
    out.innerHTML=''
  }
  $('#file').onchange=()=>{f.sheet.innerHTML='';if(f.kind.value==='auto')return studio.start($('#file').files[0]);$('#mapping').innerHTML='';inspect()}
  f.sheet.onchange=()=>{f.header.value=1;$('#mapping').innerHTML='';inspect()}
  f.header.onchange=()=>{$('#mapping').innerHTML='';inspect()}
  f.kind.addEventListener('change',()=>inspect())
  if(['auto','manual'].includes(f.kind.value))switchMode(true)
}

'use strict'
const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const labels=['经营总览','商品收益','代理归属','异动中心','每周报告','行动复查']
const money=n=>n==null?'待核':'¥'+(n/100).toLocaleString('zh-CN',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2})
const shift=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
let S,page=0,timer
function toast(t){$('#toast').textContent=t;$('#toast').className='on';clearTimeout(timer);timer=setTimeout(()=>$('#toast').className='',4000)}
function modal(t,h){$('#title').textContent=t;$('#inside').innerHTML=h;$('#pop').showModal();$('#pop').scrollTop=0}
const btn=(t,fn,style='soft')=>`<button type="button" class="${style}" onclick="${fn}">${t}</button>`
const box=(t,h)=>`<section class="box"><h2>${t}</h2>${h}</section>`
const table=(head,rs,fn='')=>`<div class="scroll"><table><thead><tr>${head.split(' ').map(x=>' <th>'+x+'</th>').join('')}</tr></thead><tbody>${rs.map((r,i)=>`<tr ${fn?'data-row onclick="'+fn+'('+i+')"':''}>${r.map(v=>'<td>'+esc(v??'待核')+'</td>').join('')}</tr>`).join('')}</tbody></table>${rs.length?'':'<p class="hint">此期间没有可列明细</p>'}</div>`

// Demonstration fixtures contain no exported orders or customer identifiers.
function example(refunds=false){
  const rows=[]
  const self=[[888,788,688,658,588,528,468,428,358],[888,588,528,468,428,368,318,288]]
  const other=[Array(4).fill([888,788,688,588,458]).flat(),[...Array(5).fill([788,588,428,328]).flat(),318,228]]
  other[0][19]=428
  for(let w=0;w<2;w++){
    const amounts=self[w].concat(other[w])
    amounts.forEach((price,i)=>{
      const id=rows.length+1
      const day=shift('2026-05-11',7*w+i%7)
      const channel=i<self[w].length?'自营':'代理 '+(1+(i%3))
      const product=price>=700?'玫瑰兔礼盒':price>=550?'云朵花束':price>=400?'草莓兔挂件':'花园胸针'
      const buyer='D'+((id-1)%43+1)
      const row={line:id+1,order:'BB-'+String(id).padStart(3,'0'),day,channel,product,
        category:price>=550?'礼赠':'配饰',buyer,buyType:id>43?'复购':'首购',amount:price*100,qty:1}
      if(refunds){
        row.refund=[5,37,42,49,51].includes(id)?row.amount:0
        row.returned=Number(row.refund>0)
      }
      rows.push(row)
    })
  }
  return {simulated:true,signature:'demo2-'+refunds,name:refunds?'售后与净实收':'初夏花礼 · 两周经营复盘',
    sheet:'订单明细',start:'2026-05-11',end:'2026-05-24',basis:'实付',issues:[],notes:[],rows,
    stats:refunds?{orders:59,refund:0,returned:0}:{orders:59}}
}

function render(i){
  page=i
  $('#nav').innerHTML=labels.map((l,j)=>btn('<i>'+['◈','✿','◎','↗','▤','✓'][j]+'</i>'+l,'render('+j+')',j===i?'active':'')).join('')
  $('#nav .active').setAttribute('aria-current','page')
  $('#info').innerHTML='<b>莓莓兔 2.0</b>'+(S.signature.startsWith('demo2-')?'在线体验　·　模拟数据':'临时分析　·　文件仅在本页读取')
  sales.draw(S)
  window.scrollTo(0,0)
}
function openBook(book){
  S=book
  sales.reset()
  $('#pop').close()
  $('#inside').replaceChildren()
  render(0)
}
function guide(){
  modal('从一笔变化开始',`<p>先看经营总览，点「查看变化拆解」了解单量与客单价的影响。切换到成交渠道，点表格中的一行回查订单。</p>
    <p>在每周报告里下载 Markdown，去行动复查勾选核对结果。勾选保存在当前浏览器。</p>
    <p class="hint">线上仅在浏览器内做规则计算，内置案例均为模拟数据。导入文件替换当前视图，刷新后恢复示例。本机完整版另有历史档案、复杂表格识别和 Ollama 只读问答。</p>`+btn('查看异动中心',"document.querySelector('dialog').close();render(3)",'solid'))
}
function useExample(){
  modal('选择一组模拟订单',`<div class="choices">
    <button class="outline" onclick="openBook(example())">初夏花礼 · 两周经营复盘<small>多卖了一单，实付为什么少了 3,922 元？</small></button>
    <button class="outline" onclick="openBook(example(true))">售后与净实收<small>同一批订单发生 5 笔退款后，净实收变了多少？</small></button></div>
    <p class="hint">切换后将替换当前视图，各份订单分开计算。</p>`)
}

const studio={
  decorate(book,bounds){
    if(page!==3||bounds.length!==2)return
    const periods=bounds.map(([start,end])=>book.rows.filter(r=>r.day>=start&&r.day<=end))
    const channels=[...new Set(periods.flat().map(r=>r.channel))]
    $('.page-head').insertAdjacentHTML('afterend',box('两周复算',`<div class="row">
      <select aria-label="渠道范围" id="channel"><option value="">全部渠道</option>${channels.map((c,i)=>`<option value="${i}">${esc(c)}</option>`).join('')}</select>
      <label><input type="checkbox" id="trim"> 两周各剔除最大一单</label>
      </div><div id="answer" class="hint" aria-live="polite"></div>`))
    function calculate(){
      const idx=$('#channel').value
      const filter=periods.map(rows=>rows.filter(r=>idx===''||r.channel===channels[idx]))
      const [a,b]=filter.map(rs=>$('#trim').checked?compareWeeks.drop(rs):compareWeeks.totals(rs))
      $('#answer').textContent=`${bounds[0][0]} 起 ${a.q} 单，${money(a.paid)}　→　${bounds[1][0]} 起 ${b.q} 单，${money(b.paid)}。差额 ${money(b.paid-a.paid)}。`
    }
    $('#trim').onchange=$('#channel').onchange=calculate
    calculate()
  }
}

function choose(){
  modal('导入订单',`<p>选择有日期、商品和金额的 XLSX、CSV 或 TSV 文件。支持单独明细页和常见手工记录。请使用脱敏样本。</p>
    <input type="file" aria-label="订单文件" id="file" accept=".xlsx,.csv,.tsv">
    <p class="hint" id="progress" role="status">文件仅在浏览器内分析，最多 10 MB。切换示例或刷新后清除临时数据。</p><div id="question"></div>`)
  $('#file').onchange=async e=>{
    const file=e.target.files[0]
    if(!file)return
    const msg=$('#progress'),question=$('#question')
    question.replaceChildren()
    msg.textContent='正在查找订单明细…'
    e.target.disabled=true
    try{
      const candidates=await publicImport.read(file)
      if(!msg.isConnected||!$('#pop').open)return
      msg.textContent='已找到明细区域，确认后将替换当前视图。'
      question.innerHTML=candidates.map((c,i)=>`<section class="box"><b>${esc(c.name)} · 第 ${c.at+1} 行表头</b>
        <p class="hint">${esc(c.headers.filter(Boolean).join(' / '))}</p>
        ${c.short?'<label>简写日期年份 <input type="number" min="1900" max="2099" value="'+new Date().getFullYear()+'"></label><p>相邻日期中 5.9 后的 5.1 按 5 月 10 日处理，空白日期沿用上一行。请核对原表。</p>':''}
        ${c.manual?'<label>售价口径 <select><option>整行合计</option><option>单价乘数量</option></select></label>':''}
        <button class="solid" type="button">分析这张表</button></section>`).join('')
      question.querySelectorAll('section').forEach((section,i)=>{
        const analyze=()=>{
          try{
            const book=publicImport.prepare(candidates[i],file.name,section.querySelector('input')?.value,section.querySelector('select')?.selectedIndex)
            openBook(book)
          }catch(err){msg.textContent=err.message}
        }
        section.querySelector('button').onclick=analyze
        if(candidates.length===1&&!candidates[i].manual&&!candidates[i].short)analyze()
      })
    }catch(err){msg.textContent=err.message}
    finally{e.target.disabled=false;e.target.value=''}
  }
}
openBook(example())

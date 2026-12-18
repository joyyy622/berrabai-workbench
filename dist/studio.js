'use strict'
const studio=(()=>{
  let temp=null, params=null, active=null, epoch=0, abort, scheduled, agentRun=0
  const replies=new Map()
  const back=()=>'<p class="hint">仅在本机处理 · 文件 10 MB 以内 · 每表最多 5 万行</p>'
  function home(){
    $('#end').hidden=true
    const books=S.manualBooks||[]
    $('#content').innerHTML=`<div class="eyebrow">BERRABAI　 /　 BUSINESS REVIEW　 2.0</div><h1>这周，生意有什么变化？</h1>
      <p class="sub">上传一份销售记录、订单明细或商品成本表，查看变化和对应的原始行。</p>
      <section class="drop-zone" id="dropZone"><div class="spark">✧</div><h2>把原表拖到这里</h2>
      <p>支持 Excel（.xlsx）、CSV 和 TSV</p><label class="solid pick">选择文件<input type="file" id="quickFile" accept=".xlsx,.csv,.tsv"></label>${back()}</section>
      <div class="bet"><span class="hint">分析后可另存档案。临时文件刷新后不保留。</span>${btn('打开商城台账','journal.select(0)','outline')}</div>
      ${books.length?box('最近保存',books.slice(0,5).map(b=>`<div class="bet finding"><div><b>${esc(b.name)}</b><p class="hint">${esc(b.sheet)}　${b.stats.lines} 行　${b.simulated?'模拟数据':b.start||'商品资料'}</p></div>${btn('查看分析 ↗','journal.select('+b.id+')')}</div>`).join('')):''}`
    $('#quickFile').onchange=e=>start(e.target.files[0])
    $('#info').innerHTML='<span class="badge">本机分析 · Ollama 可选</span>'
  }
  function forget(x){
    if(x?.snapshot)api('forget',{snapshot:x.snapshot}).catch(()=>{})
  }
  function reset(){
    epoch++;agentRun++;abort?.abort();forget(temp)
    if(active!==temp)forget(active)
    temp=null;params=null;active=null;clearTimeout(scheduled);replies.clear()
    sales.reset();journal.reset()
  }
  function clear(){reset();render(0)}
  function start(file){
    if(!file)return
    if(file.size>10485760)return toast('文件超过 10 MB')
    if($('#pop').open)$('#pop').close()
    $('#inside').replaceChildren()
    reset()
    params={name:file.name,analysisV2:true,kind:'auto',year:new Date().getFullYear(),header:1}
    const seq=epoch
    pending('正在读取文件…')
    file.arrayBuffer().then(raw=>{
      if(epoch!==seq)return
      params.file=encode(new Uint8Array(raw))
      inspect()
    }).catch(()=>{if(seq===epoch)pending('无法读取文件，请重新选择。')})
  }
  function pending(msg){
    $('#content').innerHTML=box('本机分析',`<p role="status">${esc(msg)}</p>${btn('取消并返回','studio.clear()')}`)
    $('#info').textContent='莓莓兔 2.0 · 本机处理'
    $('#end').hidden=true
  }
  async function inspect(){
    const seq=++epoch
    abort?.abort();abort=new AbortController()
    pending('正在识别数据区域、核对明细并计算指标…')
    try{
      const x=await api('manual-preview',params,abort.signal)
      if(seq!==epoch){forget(x);return}
      forget(temp)
      temp=x
      if(x.errors?.length&&!x.needScope||x.pendingYear||x.pendingPrice||!x.manual||x.needScope){resolve(x);return}
      journal.activate(-1);render(0);toast('已分析本次文件，六个页面已同步')
    }catch(e){if(epoch===seq)pending(e.message)}
  }
  function regions(x){
    if(!(x.regions?.length>1))return ''
    return `<label>查看区域　<select id="regionPick" onchange="studio.region(this.value)">${x.regions.map((s,i)=>`<option value="${i}" ${i===x.region?'selected':''}>${esc(s)}</option>`).join('')}</select></label>`
  }
  function region(i){
    params={file:params.file,name:params.name,kind:'auto',analysisV2:true,year:new Date().getFullYear(),region:Number(i)}
    inspect()
  }
  function resolve(x){
    const roles={id:'订单号',day:'日期',product:'商品',qty:'件数',recorded:'销售总额',buyer:'用户编号',channel:'渠道'}
    const proposed=Object.entries(x.suggested||{}).map(([k,j])=>roles[k]+' ← '+x.candidates.find(c=>c.index===j)?.label)
    const usable=x.rows||[], units=usable.reduce((s,r)=>s+(r.qty||0),0)
    const counts=new Map()
    for(const r of usable)counts.set(r.product,(counts.get(r.product)||0)+(r.qty||0))
    $('#content').innerHTML=`<div class="eyebrow">${esc(params.name)}</div><h1>核对原表</h1>${regions(x)}`+
      box('先看已识别的内容',
        (x.profile?'<p>暂未找到销售明细。以下为列分布，未推算营业额。</p>'+table('字段 有值 空白 不同值 数值范围',x.profile):'')+
        (units&&!x.needScope?`<p>${usable.length} 行 · ${units} 件 · ${counts.size} 种产品 ${x.pendingPrice?'': ' · 记录金额 '+money(x.stats.amount)}</p>`+table('商品 件数',[...counts]):'')+
        (x.errors?.length?'<p class="warn">'+esc(x.errors.join(' '))+'</p>':'')+
        (proposed.length?'<div class="finding"><b>本机 Ollama 提议 · 请核对后使用</b><p>'+esc(proposed.join('　'))+'</p><button class="solid" id="useProposal">按这些字段分析</button></div>':'')+
        '<form id="resolve">'+
        (x.pendingYear?`<p>日期缺少年份，请确认活动年份和简写日期。空白行沿用上一组日期。</p><label>年份<input required name="year" type="number" min="1900" max="2100" value="${params.year}"></label><div class="formgrid">${(x.inferred||[]).map(v=>`<label>第 ${v.line} 行 · ${esc(v.raw)}<input type="date" required data-row="${v.line}" value="${v.day}"></label>`).join('')}</div>`:'')+
        (x.ambiguousPrice?`<label>售价 ${x.pendingPrice?'含义待核':'合计与整行金额一致'}<select name="pricing" required>${x.pendingPrice?'<option value="">请选择</option>':''}<option value="line">整行合计</option><option value="unit">每件单价 × 数量</option></select></label>`:'')+
        (x.amountOptions?.length?`<label>哪一列是销售总额？<select required name="amount"><option value="">请选择</option>${x.amountOptions.map(v=>`<option value="${v.index}">${esc(v.title)} · 第 ${v.index+1} 列</option>`).join('')}</select></label>`:'')+
        (x.needScope?'<label>同一订单多行金额<select required name="scope"><option value="">请选择</option><option value="line">每行各自的金额</option><option value="whole">每行重复显示整单金额</option></select></label>':'')+
        '<div class="row">'+(x.pendingYear||x.pendingPrice||x.needScope||x.amountOptions?.length?'<button class="solid">确认并继续分析</button>':'')+btn('清空本次','studio.clear()')+btn('更多导入选项','uploadForm()','outline')+'</div></form>')
    const f=$('#resolve')
    if($('#useProposal'))$('#useProposal').onclick=()=>{params.choose=x.suggested;inspect()}
    if(f.year)f.year.onchange=()=>f.querySelectorAll('[data-row]').forEach(v=>v.value=f.year.value+v.value.slice(4))
    f.onsubmit=e=>{
      e.preventDefault()
      if(f.year){
        params.year=f.year.value;params.yearConfirmed=true
        params.dates=Object.fromEntries([...f.querySelectorAll('[data-row]')].map(v=>[v.dataset.row,v.value]))
      }
      if(f.pricing)params.pricing=f.pricing.value
      if(f.scope)params.scope=f.scope.value
      if(f.amount)params.choose={recorded:f.amount.value}
      inspect()
    }
  }
  async function keep(el){
    const seq=epoch,x=temp
    if(!x)return
    el.disabled=true
    try{
      const saved=x.duplicate||await api('manual-save',{...params,signature:x.signature,version:x.version})
      if(seq!==epoch)return
      reset();journal.activate(saved.id);page=0;await load();toast(x.duplicate?'已打开相同档案，没有重复保存':'已保存为独立档案')
    }catch(e){toast(e.message)}finally{el.disabled=false}
  }
  function download(name,text,type='text/plain'){
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([text],{type:type+';charset=utf-8'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  function issues(x){
    const entries=x.issues||[]
    const cnt=entries.reduce((m,r)=>(m.set(r[1],(m.get(r[1])||0)+1),m),new Map())
    const fields=x.recognized||[]
    return `<details class="quality"><summary>数据核对 · 纳入 ${x.stats.lines} 行 ${[...cnt].map(([k,v])=>'　'+esc(k)+' '+v).join('')}　⌄</summary>
     <p class="hint">${esc(x.sheet||'文本文件')}　${x.header?'表头第 '+x.header+' 行':''}　${esc(fields.join('、'))}</p>
     ${(x.notes||[]).map(n=>'<p class="hint">'+esc(n)+'</p>').join('')}
     ${entries.length?btn('下载全部异常行 CSV','studio.csv()')+table('原表行 分类 原因',entries.slice(0,100)):''}</details>`
  }
  function csv(){
    const val=s=>'"'+String(s).replace(/^\s*[=+@-]/,"'$&").replaceAll('"','""')+'"'
    download('莓莓兔-数据核对.csv','\ufeff'+[['原表行','分类','原因'],...active.issues].map(r=>r.map(val).join(',')).join('\r\n'),'text/csv')
  }
  function decorate(x,bounds=[]){
    clearTimeout(scheduled)
    active=x
    const node=$('#content .page-head')
    if(!node)return
    const transient=x===temp
    const buttons=transient?regions(x)+btn(x.duplicate?'打开相同档案':'保存到订单档案','studio.keep(this)','solid')+btn('清空本次','studio.clear()','outline'):''
    node.insertAdjacentHTML('afterend',`<div class="bet sourcebar">${issues(x)}<div class="row">${buttons}</div></div>`)
    if(!x.snapshot||![0,3,4].includes(page))return
    const area=document.createElement('section')
    area.className='box assistant-card'
    area.innerHTML=`<div class="bet"><h2>✧　经营助手 <span class="badge">本机 Ollama</span></h2>
      <small class="hint">${bounds.length?bounds.map(r=>r.join(' 至 ')).join('　对比　'):'整份文件'}</small></div>
      <div id="answer" role="status"></div>
      <form id="askForm" class="row"><input required maxlength="250" autocomplete="off" aria-label="追问本机助手" placeholder="${x.catalog?'哪款单件余额最高？':x.orderSheet?'只看自营，两期各剔除最大一单后怎样？':'哪些售后记录需要核对？'}"><button class="solid">追问</button></form>
      <p class="hint">只读查询 · 仅分析上方范围，不修改原表。具体金额以程序计算为准。</p>`
    if(page===3)$('#content .box')?.after(area)
    else $('#content').appendChild(area)
    const key=x.snapshot+JSON.stringify(bounds)
    const answer=area.querySelector('#answer'),form=area.querySelector('form')
    const ask=async(question='')=>{
      const seq=++agentRun
      const k=key+'|'+question
      if(!replies.has(k)){
        answer.textContent='正在本机选择分析工具并核对数据…'
        const periods=/整表|全期|全部时间/.test(question)?[]:bounds
        replies.set(k,api('local-ask',{periods,question,snapshot:x.snapshot}).catch(()=>({errorText:'本机模型暂不可用，已保留规则分析。'})))
      }
      const result=await replies.get(k)
      if(result.errorText)replies.delete(k)
      if(seq!==agentRun||!area.isConnected)return
      const args={all:'全部渠道',direct:'自营',agent:'代理',both:'两期各剔除',current:'仅当期剔除',product:'商品',channel:'渠道',category:'品类',buyType:'购买类型'}
      answer.innerHTML=result.errorText?esc(result.errorText):(/整表|全期|全部时间/.test(question)?'<b>查询范围 · 整份文件</b>':'')+result.evidence.map(e=>`<p><b>${esc(e.id)} · ${esc(e.title)}</b>　${esc(Object.values(e.params).map(v=>args[v]||v+' 笔').join(' · '))}</p><p>${esc(e.result)}</p>`).join('')+(result.action?'<p class="hint">模型建议　'+esc(result.action)+'</p>':'')
    }
    form.onsubmit=e=>{e.preventDefault();clearTimeout(scheduled);ask(form.querySelector('input').value.trim())}
    answer.textContent='正在准备本机分析…'
    scheduled=setTimeout(()=>{if(area.isConnected)ask()},850)
  }
  return {home,clear,start,keep,region,csv,download,decorate,get temp(){return temp},cancel(){if(abort)abort.abort();epoch++}}
})()

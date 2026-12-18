'use strict'
const $=s=>document.querySelector(s),esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const demo=location.protocol==='file:'||location.search==='?demo'
const labels=['经营总览','商品收益','代理归属','异动中心','每周报告','行动复查']
const money=n=>n==null?'待核':'¥'+(n/100).toLocaleString('zh-CN',{minimumFractionDigits:n%100?2:0,maximumFractionDigits:2})
const shift=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
const today=new Date(Date.now()+28800000).toISOString().slice(0,10)
if(!demo)labels.push('订单档案')
let S,page=0,timer
function toast(t){$('#toast').textContent=t;$('#toast').className='on';clearTimeout(timer);timer=setTimeout(()=>$('#toast').className='',4000)}
function modal(t,h){$('#title').textContent=t;$('#inside').innerHTML=h;$('#pop').showModal();$('#pop').scrollTop=0}
async function api(op,d={},signal){
 if(S&&!['summary','preview','commit'].includes(op)&&S.b.end!==$('#end').value)throw Error('请等待期间更新');const r=await fetch('/api/v2/'+op,{method:'POST',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({end:$('#end').value,version:S?.version,...d})})
 if(r.status===401){location.replace('index.html');throw Error('请先登录')}
 const x=await r.json();if(!r.ok)throw Error(x.error);return x
}
window.addEventListener('unhandledrejection',e=>{if($('#pop').open)alert(e.reason.message);else toast(e.reason.message)})
async function load(){
 const s=demo?window.sampleWeek:await api('summary')
 if(!demo&&s.b.end!==$('#end').value)return
 S=s;render(page)
}
const btn=(t,fn,style='soft')=>`<button type="button" class="${style}" onclick="${fn}">${t}</button>`
const box=(t,h)=>`<section class="box"><h2>${t}</h2>${h}</section>`
const table=(head,rs,fn='')=>`<div class="scroll"><table><thead><tr>${head.split(' ').map(x=>' <th>'+x+'</th>').join('')}</tr></thead><tbody>${rs.map((r,i)=>`<tr ${fn?'data-row onclick="'+fn+'('+i+')"':''}>${r.map(v=>'<td>'+esc(v??'待核')+'</td>').join('')}</tr>`).join('')}</tbody></table>${rs.length?'':'<p class="hint">此期间没有可列明细</p>'}</div>`
const val=(x,k)=>(!x.full||x.unknown)&&!x.lines?'未确认':k==='balance'&&x.covered<x.lines?x.covered?'部分 '+money(x.partial):'待核':['units','q'].includes(k)?x[k]??'待核':k==='avg'&&!x.q?'—':money(x[k])
function metrics({a,b,delta}){
 return '<div class="metrics">'+Object.entries({net:'净实收',paid:'实付金额',refund:'累计退款',balance:'估算余额',q:'支付订单',avg:'实付客单价',units:'净销量',covered:'收益覆盖'}).map(([k,t])=>`<button class="tile" onclick="details()"><span>${t} ↗</span><strong>${k==='covered'?b.covered+' / '+b.lines+' 行':val(b,k)}</strong><small>${k==='covered'?'规则匹配 '+b.matched+' 行':delta==null?'已知数据 · 暂无对比':k==='net'?'较上周 '+(delta>0?'+':'')+money(delta):'上周 '+val(a,k)}</small></button>`).join('')+'</div>'
}
function chart(){
 if(S.delta==null)return box('两周净实收','<p class="sub">确认两个完整周期后，可在这里逐日查看净实收变化。</p>'+(!demo?btn('核对数据','uploadForm()'):''))
 const days=Array.from({length:7},(_,i)=>{let d=shift(S.b.start,i);return S.groups.日期.find(x=>x.name===d)||{name:d,base:0,net:0}})
 let max=Math.max(1,...days.flatMap(x=>[x.net,x.base]))
 return box('两周净实收','<span class="hint">🟤 本期　<span style="color:#cda9b8">● 上期</span>　·　点击日期查订单</span>'.replace('🟤','<span style="color:#b65779">●</span>')+'<div class="plot">'+days.map(x=>`<button class="pair" title="上周 ${money(x.base)} → 本周 ${money(x.net)}" onclick="dayRows('${x.name}')"><div class="bars"><i style="height:${100*x.base/max}%"></i><i style="height:${100*x.net/max}%"></i></div>${x.name.slice(5).replace('-','/')}</button>`).join('')+'</div>')
}
function findings(){
 return box('本周先看什么 <span class="badge">规则周报</span>',S.notes.map((n,i)=>`<div class="finding"><b>0${i+1}　${esc(n.title)}</b><p>${esc(n.action)}</p><div class="row">${btn('查看证据',n.metric==='balance'?'details(S.rows.filter(r=>r.reason))':n.metric==='quality'?'details()':'render(3)')}${demo?'':btn('记录行动','review('+i+')','outline')+(S.ai?btn('解释这项','explain('+i+')'):'')}</div></div>`).join('')||'<p class="sub">暂未触发优先核查项。可在异动中心查看各项变化。</p>')
}
function details(rows=S.rows){
 modal('订单证据 · 金额单位为元','<p class="hint">本期与上期明细，待核状态不计入支付合计。未分摊整单仅首行列金额。</p>'+table('日期 订单号 明细 商品 颜色 状态 归属 件数 净件数 实付 退款 净实收 成本 提成 余额 待核原因',rows.map(r=>[r.date,r.orderId,r.lineId,r.group,r.color,r.status,r.agent||r.type,r.qty,r.units,money(r.paid),money(r.refund),money(r.net),money(r.cost),money(r.fee),money(r.balance),r.reason])))
}
function dayRows(d){details(S.rows.filter(r=>[d,shift(d,-7)].includes(r.date)))}
function groupRows(k,i){const v=S.groups[k][i].name;if(k==='日期')return dayRows(v);details(S.rows.filter(r=>(k==='商品'?r.group:r.agent||r.type)===v))}
function groups(k){
 return box(k+'贡献 · 点击行查看证据',table(k+' 上期净实收 本期净实收 变动 净销量 成本 提成 估算余额 单件余额 覆盖',S.groups[k].map(r=>[r.name,!S.a.full&&!r.base?'—':money(r.base),!S.b.full&&!r.lines?'—':money(r.net),r.delta==null?'—':money(r.delta),r.units,money(r.cost),money(r.fee),val(r,'balance'),r.perUnit==null?'—':money(r.perUnit),r.covered+'/'+r.lines]),"groupRows.bind(null,'"+k+"')"))
}
function agents(){
 const rows=[...new Map(S.rows.map((r,i)=>[r.orderId,i])).values()]
 return box('归属核对　'+S.b.known+' / '+S.b.q+' 单已确认',rows.map(i=>{const r=S.rows[i];return `<div class="bet finding"><span>${esc(r.orderId)}　${r.date}　<b>${esc(r.agent||r.type)}</b></span>${demo?'':btn('修改归属','assign('+i+')')}</div>`}).join('')||'暂无订单')+groups('归属')
}
function changes(){
 const t=S.top
 return box('净实收变化　'+(S.delta==null?'暂不可比':money(S.delta)),Object.entries(S.parts).map(([k,v])=>`<p>${k}　<b>${money(v)}</b></p>`).join('')+(t?`<p class="hint">上期保持 ${money(S.a.net)}。本期去掉最大净实收订单 ${esc(t.id)}（${money(t.amount)}）后，剩余 ${t.q} 单，净实收 ${money(t.net)}，净销量 ${t.units??'待核'} 件。</p>${btn('查看最大单','topOrder()')}`:'')+'<p class="hint">按订单量、客单价、退款依次拆解。下方各维度独立查看，不能相加。日期按本周对应日排列。</p>')+Object.keys(S.groups).map(groups).join('')
}
function topOrder(){details(S.rows.filter(r=>r.orderId===S.top.id))}
function report(s){
 const {a,b,notes,top}=s
 return [`# 莓莓兔经营周报 · ${b.start} 至 ${b.end}${demo?'（模拟）':''}`,`对照 ${a.start} 至 ${a.end}　·　人民币 / 北京时间`,...[b,a].map(x=>`${x.start} 起（${x.full?'人工确认范围':'范围待核'}，状态待核 ${x.unknown} 行）\n已知支付 ${val(x,'q')} 单，实付 ${val(x,'paid')}，退款 ${val(x,'refund')}，净实收 ${val(x,'net')}，净销量 ${val(x,'units')} 件。估算余额 ${val(x,'balance')}，收益覆盖 ${x.covered}/${x.lines} 行。`),s.delta==null?'暂不可比':'净实收变化 '+money(s.delta),...Object.entries(s.parts).map(([k,v])=>k+' '+money(v)),top?'仅剔除本期最大单后净实收 '+money(top.net):'',...notes.map(n=>'## '+n.title+'\n'+n.action),...s.events.map(e=>e.date+' 同期记录 · '+e.title+'（因果待核）')].join('\n\n')
}
function download(){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([report(S)],{type:'text/markdown'}));a.download='莓莓兔-'+S.b.end+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}
async function archive(id){const s=await api('archive',{id});modal('保存时的周报','<pre>'+esc(report(s))+'</pre>')}
async function save(op,d){await api(op,d);$('#pop').close();await load();toast('已保存')}
function weekly(){return findings()+box('周报正文','<div class="row">'+(demo?'':btn('保存版本',"save('report')"))+btn('下载 Markdown','download()')+btn('打印','print()')+'</div><pre>'+esc(report(S))+'</pre>')+(S.reports.length?box('历史版本',S.reports.map(x=>btn(x.end+' · '+x.ts,'archive('+x.id+')')).join(' ')):'')}
function actions(){
 return box('复查记录',S.reviews.map(r=>`<div class="finding"><b>${esc(r.decision)} · ${esc(r.owner)}　${r.execute?'执行 '+esc(r.execute):'未记录执行'}　复查 ${r.due} ${r.done?'已复查':r.due<=today?'到期':''}</b><p>${esc(r.text)}</p><p>${esc(r.metric)}　当时净实收 ${money(r.net)}　当前 ${S.delta==null?'待核':money(S.b.net)}</p>${btn('回看周报','archive('+r.report+')')} ${r.done?'':btn('完成复查',"save('done',{id:"+r.id+"})")}</div>`).join('')||'<p class="sub">尚无复查事项。可从周报的发现中记录下一步。</p>')+(demo?'':btn('新建行动','review(-1)'))
}
function render(i){
 if(!demo)studio.cancel()
 page=i;const {a,b}=S
 $('#nav').innerHTML=labels.map((l,j)=>btn('<i>'+['◈','✿','◎','↗','▤','✓','✎'][j]+'</i>'+l,'render('+j+')',j===i?'active':'')).join('')+btn('原工作台 ↗',"location.href='index.html?classic'","")
 if(!demo)$('#nav').insertAdjacentHTML('beforeend',btn('退出登录','logoutWeekly()',''));$('#info').textContent=(demo?'模拟数据 · 只读':'数据截至 '+(S.through||'待导入')+'　上次导入 '+(S.last||'暂无'))+'　·　人民币 / 北京时间'
 if(!demo)$('#end').hidden=i===6
 if(!demo&&journal.mount(i))return
 if(i===6){manualPage();window.scrollTo(0,0);return}
 const due=S.reviews.filter(r=>!r.done&&r.due<=today).length
 $('#content').innerHTML=`<div class="page-head"><div><div class="eyebrow">BERRABAI　/　WEEKLY REVIEW</div><h1>${labels[i]}</h1><p class="sub">${b.start} — ${b.end}　<span style="display:inline-block">对比　${a.start} — ${a.end}</span></p></div><span class="badge ${S.delta==null?'amber':'green'}">${S.delta==null?'范围或字段待核 · 仅列已知值':'两周范围已确认'} · 状态待核 ${a.unknown+b.unknown} 行</span></div>`+(due?btn(due+' 项行动到期','render(5)'):'')+[()=>manualOverview()+metrics(S)+'<div class="split">'+chart()+findings()+'</div>'+groups('商品'),()=>groups('商品')+btn('查看待核明细','details(S.rows.filter(r=>r.reason))'),agents,changes,weekly,actions][i]()
 window.scrollTo(0,0)
}
async function explain(index){
 modal('辅助解读','正在核对聚合证据…')
 const {message,finding:f}=await api('explain',{index})
 $('#inside').innerHTML='<pre>'+esc(message||[S.notes[index].title, ...f.evidence_ids.map(id=>id==='E01'?'E01 净实收 '+money(S.a.net)+' → '+money(S.b.net):id==='E02'?'E02 剔除后 '+money(S.top.net):'E03 余额 '+money(S.a.balance)+' → '+money(S.b.balance)),f.observation,f.hypothesis,f.alternative,'待补 '+f.missing.join('、'),f.action,'模型建议，请人工核对'].filter(Boolean).join('\n'))+'</pre>'
}
function review(i){
 const n=S.notes[i]
 modal('记录行动',`<form id="review"><label>依据与下一步<textarea name="text" required>${esc(n?n.title+' · '+n.action:'')}</textarea></label><div class="formgrid"><label>决定<select name="decision"><option>采纳</option><option>观察</option><option>忽略</option></select></label><label>负责人<input required name="owner" value="主理人"></label><label>目标指标<input required name="metric" value="${n?.metric==='balance'?'估算余额':n?.metric==='quality'?'数据覆盖':'净实收'}"></label><label>执行日<input type="date" name="execute"></label><label>复查日<input required type="date" name="due" value="${shift(today,7)}"></label></div><button class="solid">保存行动与当周快照</button></form>`)
 $('#review').onsubmit=e=>{e.preventDefault();save('review',Object.fromEntries(new FormData(e.target)))}
}
const encode=bytes=>{let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s)}
function assign(i){
 const r=S.rows[i]
 modal('归属 · '+r.orderId,'<form id="assignment"><select id="atype"><option>未知</option><option>代理</option><option>直营</option></select><input id="code" placeholder="代理代号"><button class="solid">确认归属</button></form>')
 $('#atype').value=r.type;$('#code').value=r.agent
 $('#assignment').onsubmit=e=>{e.preventDefault()
 const csv='订单号,归属类型,代理代号\n'+[r.orderId,$('#atype').value,$('#code').value].map(v=>'"'+v.replaceAll('"','""')+'"').join(',')
 save('commit',{kind:'agents',name:'manual.csv',file:encode(new TextEncoder().encode(csv))})}
}
function uploadForm(mode='auto'){
 modal('导入与设置',`<form id="importer"><div class="formgrid"><label>资料类型<select name="kind"><option value="auto">自动识别订单</option><option value="orders">合并至商城台账</option><option value="manual">手工记录表</option><option value="rules">成本与固定提成</option><option value="agents">订单归属</option></select></label><label>CSV / TSV / XLSX<input type="file" required id="file" accept=".csv,.tsv,.xlsx"></label><label>表头行<input type="number" name="header" min="1" max="100" value="1"></label><label id="sheetBox" hidden>工作表<select name="sheet"></select></label></div>
<div id="manualImport" hidden></div><fieldset id="standardImport"><div class="formgrid"><label id="startBox"><span>导出起日</span><input type="date" name="start" required value="${S.b.start}"></label><label id="endBox">导出截止<input type="date" name="end" value="${S.b.end}"></label></div>
<div id="orders"><div class="formgrid"><label>金额口径<select name="scope" required><option value="">请选择</option><option value="line">明细实付</option><option value="whole">整单实付及退款</option></select></label><label>后台支付单数（可选）<input name="count" type="number" min="0"></label><label>后台实付元（可选）<input name="total" type="number" step=".01" min="0"></label></div><label><input type="checkbox" name="full"> 已确认全店完整导出，未填后台合计时仅作人工确认</label></div>
<div id="rules" hidden><p>新版本自生效日起替代同款旧规则。按 SKU 或名称及规格精确匹配。</p><label><input type="checkbox" name="piece"> 普通代理订单按件提成</label>　<label><input type="checkbox" name="keep"> 仅退款未退货时保留原提成</label></div>
<div id="mapping"></div><p class="hint">请先将公式转为值，编号保存为文本。预览金额单位为分。确认更新将重算原周，已保存周报不变。</p></fieldset><button id="regularSubmit" class="solid">预览导入</button><div id="result"></div></form>`)
 const f=$('#importer'),out=$('#result')
 f.kind.onchange=()=>{
 const k=f.kind.value
 $('#orders').hidden=$('#endBox').hidden=k!=='orders';f.scope.required=k==='orders'
 $('#rules').hidden=k!=='rules';$('#startBox').hidden=k==='agents';f.start.required=k!=='agents'
 $('#startBox span').textContent=k==='rules'?'生效日':'导出起日';f.start.value=k==='rules'?'':S.b.start;$('#mapping').innerHTML=''
 }
 if(mode==='manual')f.kind.value='manual'
 setupManual(f,out)
 f.onsubmit=async e=>{
 e.preventDefault();if($('#standardImport').disabled||$('#regularSubmit').disabled)return;const file=$('#file').files[0]
 if(file.size>10485760)return alert('文件超过 10 MB')
 const d=Object.fromEntries(new FormData(f));d.name=file.name;d.file=encode(new Uint8Array(await file.arrayBuffer()));d.whole=d.scope==='whole'
 for(const k of ['piece','keep','full'])d[k]=f.elements[k].checked
 d.mapping=Object.fromEntries([...f.querySelectorAll('[data-field]')].map(x=>[x.dataset.field,x.value||null]))
 out.textContent='正在核对…'
 let x;try{x=await api('preview',d)}catch(e){out.textContent=e.message;return}
 $('#sheetBox').hidden=!x.sheets.length;f.sheet.innerHTML=x.sheets.map(h=>`<option ${d.sheet===h?'selected':''}>${esc(h)}</option>`).join('')
 // Use the same selection for the dropdown and the preview diagnostics.
 const selected=k=>Object.hasOwn(d.mapping,k)?d.mapping[k]:(x.head.includes(k)?k:null)
 const required={orders:['订单号','明细编号','下单时间','数量','实付金额'],rules:['成本','售价','代理利润'],agents:['订单号','归属类型']}[d.kind]
 const missing=required.filter(k=>!selected(k))
 const product=d.kind==='orders'?'商品名称':'娃娃名称'
 const alias=d.kind==='orders'&&x.head.includes('产品')&&!selected(product)&&!selected('SKU')
 if(d.kind!=='agents'&&!selected(product)&&!selected('SKU'))missing.push(product+'或 SKU')
 const repeated=[...new Set(x.head.filter((h,i)=>x.head.indexOf(h)!==i&&x.fields.some(k=>selected(k)===h)))]
 const issues=[]
 if(repeated.length)issues.push('这些列名确实重复，请先区分：'+repeated.join('、'))
 if(missing.length)issues.push('尚未匹配：'+missing.join('、'))
 if(alias)issues.push('可以把「商品名称」对应到「产品」。')
 if(d.kind==='orders'&&missing.includes('实付金额')&&x.head.includes('售价'))issues.push('「售价」可能是标价或单价。请核对实际收款，不能直接用售价代替实付。')
 if(missing.includes('订单号')||missing.includes('明细编号'))issues.push('请使用包含稳定订单号和明细编号的订单导出表，避免重复计单。')
 const errors=issues.length?issues:[...new Set(x.errors)]
 const dates=errors.filter(e=>e.endsWith('超出导出范围'))
 const message=dates.length?['部分订单不在所选日期内，请核对导出起日和截止日。'+dates[0],...errors.filter(e=>!dates.includes(e))]:errors
 $('#mapping').innerHTML='<details '+(issues.length?'open':'')+'><summary>核对字段映射</summary><div class="formgrid">'+x.fields.map(k=>`<label>${k}<select data-field="${k}"><option value="">未映射</option>${x.head.map(h=>`<option ${selected(k)===h?'selected':''}>${esc(h)}</option>`).join('')}</select></label>`).join('')+'</div></details>'
 const heading=issues.length?'先核对表头，再预览':'新增 '+x.new+'　更新 '+x.updates+'　相同 '+x.same
 out.innerHTML=box(heading,`<pre class="warn">${esc([...message,...(issues.length?[]:x.warnings)].join('\n'))}</pre>${issues.length?'':'<details><summary>前五条样本与前二十项变更（旧 → 新）</summary><pre>'+esc(JSON.stringify([x.sample,x.diff],null,2))+'</pre></details>'}${errors.length?'修改后请再次点击「预览导入」。':btn('确认合并并重算','commitPreview()','solid')}`)
 window.commitPreview=async()=>{await api('commit',{...d,version:x.version});$('#pop').close();journal.store();if(d.kind==='orders'){$('#end').value=d.end;page=0}else if(page===6)page=0;await load();toast('已合并，受影响的历史数据已重算')}
 out.scrollIntoView({block:'nearest'})
 }
}
$('#end').value=shift(today,-((new Date(today).getUTCDay()||7)))
$('#end').onchange=()=>{if($('#end').value)load();else $('#end').value=S.b.end};$('#upload').onclick=()=>uploadForm()
if(!demo){
  document.addEventListener('dragover',e=>e.preventDefault())
  document.addEventListener('drop',e=>{e.preventDefault();if(S)studio.start(e.dataTransfer.files[0])})
}
if(demo)$('#controls').innerHTML=btn('下载样例周报','download()','solid')
load()

async function logoutWeekly(){
 await fetch('/api/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})
 location.replace('index.html')
}

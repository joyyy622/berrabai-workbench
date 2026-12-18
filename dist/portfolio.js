'use strict'
const portfolio=(()=>{
  const rate=r=>r.balance==null?'—':(r.balance/r.price*100).toFixed(2)+'%'
  const sorted=b=>[...b.rows].sort((a,b)=>(b.balance??-Infinity)-(a.balance??-Infinity))
  function grid(b){
    const prices=new Map([...b.rows].sort((a,b)=>b.price-a.price).map((r,i)=>[r.line,i+1]))
    return table('原表行 商品 标价 成本 固定提成 单件参考余额 占标价 标价排名 余额排名',sorted(b).map((r,i)=>[r.line,r.product,money(r.price),money(r.cost),money(r.fee),money(r.balance),rate(r),prices.get(r.line),r.balance==null?'—':i+1]))
  }
  function draw(b){
    const rows=sorted(b).filter(r=>r.balance!=null),peak=rows[0]
    const priced=[...rows].sort((a,b)=>b.price-a.price)[0]
    const summary=peak?`${peak.product} 的单件参考余额最高，${money(peak.balance)}，占标价 ${rate(peak)}。${priced.balance<peak.balance?'最高价款 '+priced.product+' 的参考余额低 '+money(peak.balance-priced.balance)+'。':''}`:'缺少提成，暂不推算余额。'
    const report=['# 商品成本复核',summary,...b.notes,...rows.map(r=>`- 第 ${r.line} 行　${r.product}　${money(r.price)} − ${money(r.cost)} − ${money(r.fee)} = ${money(r.balance)}`)].join('\n\n')
    const k='cost-'+b.signature
    const panels=[
      ()=>box('先看余额与售价',esc(summary))+grid(b),
      ()=>box('按单件参考余额排序',grid(b)),
      ()=>box('代理提成规则','以下为单件固定提成，没有实际成交归属。'+grid(b)),
      ()=>box('高价与高余额',esc(summary)+'<p class="hint">静态成本表没有成交日期，无法比较历史周。</p>'+grid(b)),
      ()=>box('成本复核报告','<button class="solid" id="costSave">下载报告</button><pre>'+esc(report)+'</pre>'),
      ()=>box('复查清单',`<label><input type="checkbox" id="costCheck" ${localStorage.getItem(k)?'checked':''}> 核对成本与提成的生效日期及缺失值</label>`+grid(b))
    ]
    $('#content').innerHTML=`<div class="page-head"><div><div class="eyebrow">商品成本　/　${esc(b.name)}</div><h1>${labels[page]}</h1><p class="sub">${rows.length} / ${b.rows.length} 款可计算余额 · 标价减成本和固定提成，不代表历史净利润</p></div></div>`+panels[page]()
    if($('#costSave'))$('#costSave').onclick=()=>studio.download('商品成本复核.md',report)
    if($('#costCheck'))$('#costCheck').onchange=e=>e.target.checked?localStorage.setItem(k,'1'):localStorage.removeItem(k)
    studio.decorate(b)
  }
  return {draw,table:grid}
})()

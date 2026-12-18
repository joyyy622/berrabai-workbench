'use strict'
// All amounts are integer fen. Periods, exports and evidence share this engine.
const compareWeeks = (() => {
  const add=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
  const sum=(rs,k='amount')=>rs.reduce((n,r)=>n+r[k],0)
  const count=rs=>new Set(rs.map(r=>r.order)).size
  const hasRefund=rs=>rs.length&&rs.every(r=>Number.isSafeInteger(r.refund)&&r.refund>=0&&r.refund<=r.amount)
  function totals(rows){
    const q=count(rows),paid=sum(rows),refund=hasRefund(rows)?sum(rows,'refund'):null
    return {rows,q,paid,avg:q?Math.round(paid/q):null,refund,net:refund==null?null:paid-refund,
      days:new Set(rows.map(r=>r.day)).size}
  }
  function drop(rows,n=1){
    const orders=new Map()
    for(const r of rows)orders.set(r.order,(orders.get(r.order)||0)+r.amount)
    const removed=[...orders].sort((a,b)=>b[1]-a[1]||(a[0]<b[0]?-1:1)).slice(0,n)
    const ids=new Set(removed.map(x=>x[0]))
    return {...totals(rows.filter(r=>!ids.has(r.order))),removed}
  }
  function change(base,current,reliable=true){
    const a=totals(base),b=totals(current)
    const delta=b.paid-a.paid,ratio=a.paid?delta/a.paid:null
    const valid=reliable&&a.days===7&&b.days===7&&a.q>=10&&b.q>=10&&ratio!=null
    const volume=a.q&&b.q?Math.round((b.q-a.q)*a.paid/a.q):null
    const price=volume==null?null:delta-volume
    const net=a.net==null||b.net==null?null:b.net-a.net
    let level='观察值'
    if(valid){
      level='平稳'
      for(const [rate,amount,name] of [[10,500,'关注'],[20,1500,'重点'],[35,3000,'优先核查']]){
        if(-delta*100>=a.paid*rate&&-delta>=amount*100)level=name
      }
      if(delta*100>=20*a.paid&&delta>=150000)level='增长'
    }
    return {a,b,delta,ratio,volume,price,net,valid,level,alert:valid&&level!=='平稳'}
  }
  function contributions(p,key){
    const out=new Map()
    for(const [side,rs] of [['a',p.a.rows],['b',p.b.rows]])for(const r of rs){
      const label=key==='day'?'周'+'日一二三四五六'[new Date(r.day).getUTCDay()]:r[key]||'未知'
      if(!out.has(label))out.set(label,{label,a:0,b:0,rows:[]})
      const g=out.get(label)
      g[side]+=r.amount
      g.rows.push(r)
    }
    return [...out.values()].map(g=>({...g,d:g.b-g.a})).sort((a,b)=>Math.abs(b.d)-Math.abs(a.d))
  }
  function scan(rows,reliable=true){
    if(!rows.length||rows.some(r=>!r.order))return []
    const days=new Map()
    for(const r of rows){
      if(!r.day){reliable=false;continue}
      if(!days.has(r.day))days.set(r.day,[])
      days.get(r.day).push(r)
    }
    const dates=[...days.keys()].sort()
    if(dates.length<2||add(dates[0],13)>dates.at(-1))return []
    const monday=d=>add(d,-((new Date(d).getUTCDay()+6)%7))
    const recent=add(dates.at(-1),-6)
    const starts=new Set(dates.map(monday))
    starts.add(recent)
    const window=d=>Array.from({length:7},(_,i)=>days.get(add(d,i))||[]).flat()
    const pairs=[]
    for(const start of [...starts].sort()){
      const prior=add(start,-7),end=add(start,6)
      if(prior<dates[0]||end>dates.at(-1))continue
      const a=window(prior),b=window(start)
      if(!a.length||!b.length)continue
      const previous=[1,2,3,4].map(k=>totals(window(add(start,-7*k))))
      const mean=previous.every(t=>t.days===7)&&reliable?Math.round(sum(previous,'paid')/4):null
      pairs.push({...change(a,b,reliable),start,end,prior,mean,recent:start===recent,natural:monday(start)===start})
    }
    return pairs
  }
  function best(ps){
    const alerts=ps.filter(p=>p.alert)
    return alerts.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta))[0]||ps.at(-1)
  }
  return {scan,change,drop,totals,contributions,best}
})()
if(typeof module!=='undefined')module.exports=compareWeeks

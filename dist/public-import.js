'use strict'
// Browser-only intake. Read workbook parts by their relationships, never follow external links.
const publicImport=(()=>{
  const fail=msg=>{throw Error(msg)}
  const limit='文件太大，请选择较小的明细表或使用本机版。'
  const broken='无法读取工作簿，请检查是否加密或改用 CSV。'
  const nodes=(el,tag)=>Array.from(el.getElementsByTagNameNS('*',tag))
  async function workbook(file){
    const bytes=await file.arrayBuffer(),view=new DataView(bytes)
    const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true)
    let end=bytes.byteLength-22
    while(end>=0&&u32(end)!==0x06054b50)end--
    if(end<0)fail(broken)
    const parts=new Map(),decoder=new TextDecoder()
    let pos=u32(end+16),budget=24*1024*1024
    for(let i=0;i<u16(end+10);i++){
      if(i>2000||u32(pos)!==0x02014b50)fail(broken)
      const n=u16(pos+28),name=decoder.decode(bytes.slice(pos+46,pos+46+n))
      parts.set(name,{offset:u32(pos+42),method:u16(pos+10),size:u32(pos+20)})
      pos+=46+n+u16(pos+30)+u16(pos+32)
    }
    async function xml(path){
      const f=parts.get(path)
      if(!f||![0,8].includes(f.method))fail(broken)
      const j=f.offset,start=j+30+u16(j+26)+u16(j+28)
      let stream=file.slice(start,start+f.size).stream()
      if(f.method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'))
      const reader=stream.getReader(),chunks=[]
      while(true){
        const {done,value}=await reader.read()
        if(done)break
        budget-=value.length
        if(budget<0){reader.cancel();fail(limit)}
        chunks.push(value)
      }
      const text=await new Blob(chunks).text()
      if(/<!DOCTYPE/i.test(text))fail(broken)
      const doc=new DOMParser().parseFromString(text,'application/xml')
      if(nodes(doc,'parsererror').length)fail(broken)
      return doc
    }
    const wb=await xml('xl/workbook.xml')
    if(/^(1|true)$/.test(nodes(wb,'workbookPr')[0]?.getAttribute('date1904')))fail('此文件使用 1904 年日期系统，请用本机版核对。')
    const rels=new Map(nodes(await xml('xl/_rels/workbook.xml.rels'),'Relationship').map(r=>[r.getAttribute('Id'),r.getAttribute('Target')]))
    const rich=el=>nodes(el,'t').map(n=>n.textContent).join('')
    const strings=parts.has('xl/sharedStrings.xml')?nodes(await xml('xl/sharedStrings.xml'),'si').map(rich):[]
    const result=[]
    for(const sheet of nodes(wb,'sheet')){
      const to=rels.get(sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id'))
      if(!to||!/^((\/)?xl\/)?worksheets\/[^/]+\.xml$/.test(to))continue
      const doc=await xml(to.startsWith('/')?to.slice(1):to.startsWith('xl/')?to:'xl/'+to)
      const rows=[]
      for(const row of nodes(doc,'row')){
        const cells=[],i=Number(row.getAttribute('r'))||rows.length+1
        if(i>50001)fail(limit)
        for(const cell of nodes(row,'c')){
          const letters=cell.getAttribute('r')?.match(/^[A-Z]+/)?.[0]
          if(!letters)continue
          const col=[...letters].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)-1
          if(col>=150)continue
          const type=cell.getAttribute('t'),v=nodes(cell,'v')[0]?.textContent||''
          cells[col]=String(type==='s'?strings[v]??'':type==='inlineStr'?rich(cell):v).trim()
        }
        rows[i-1]=cells
      }
      result.push({name:sheet.getAttribute('name'),rows})
    }
    return result
  }
  function csv(text,sep){
    let rows=[],row=[],s='',quoted=false
    for(let i=0;i<text.length;i++){
      const c=text[i]
      if(c==='"'){
        if(quoted&&text[i+1]==='"'){s+='"';i++}else quoted=!quoted
      }else if(!quoted&&c===sep){row.push(s.trim());s=''}
      else if(!quoted&&/[\n\r]/.test(c)){
        if(c==='\r'&&text[i+1]==='\n')i++
        row.push(s.trim());rows.push(row);row=[];s=''
        if(rows.length>50001)fail(limit)
      }else s+=c
    }
    if(quoted)fail('文件引号未闭合。')
    if(row.length||s){row.push(s.trim());rows.push(row)}
    return rows
  }
  const keys={
    order:'订单号 订单编号 主订单号 模拟订单号 交易单号 orderid',item:'明细编号 子订单号 明细ID',
    day:'下单日期 下单时间 订单时间 日期 支付时间 成交时间 时间 date',
    amount:'实付金额 买家实付 实付 支付金额 成交金额 实收金额 售价 金额 销售额',
    product:'商品系列 商品名称 商品名 商品 产品名称 产品 品名 款式',
    category:'商品类型 品类 类目',channel:'成交渠道 渠道 代理 代理名称 订单来源',
    buyer:'用户ID 买家ID 客户编号 会员编号',buyType:'购买类型',qty:'件数 数量 商品数量 购买数量',
    refund:'退款金额 退款',returned:'退货件数 退货数量',status:'订单状态 状态 交易状态',flag:'特殊情况'
  }
  const norm=s=>s.toLowerCase().replace(/[\s_]+|[（(]元[)）]/g,'')
  const shortDate=/^(\d{1,2})[.\/月-](\d{1,2})日?$/
  async function read(file){
    if(file.size>10*1024*1024)fail(limit)
    const sheets=/\.xlsx$/i.test(file.name)?await workbook(file):[{name:'文本明细',rows:csv(await file.text(),/\.tsv$/i.test(file.name)?'\t':',')}]
    const out=[]
    for(const {rows,name} of sheets){
      rows.slice(0,100).forEach((headers,at)=>{
        const names=headers.map(norm),index={}
        for(const [k,options] of Object.entries(keys)){
          index[k]=options.split(' ').map(s=>names.indexOf(norm(s))).find(i=>i>=0)
        }
        if([index.day,index.product,index.amount].includes(undefined))return
        const short=rows.slice(at+1).some(r=>shortDate.test(r[index.day]))
        out.push({name,at,index,rows,headers,short,manual:index.order==null||names[index.amount]==='售价'})
      })
    }
    if(!out.length)fail('没有找到同时包含日期、商品和金额的明细区域。复杂表格可用本机版查看。')
    return out
  }
  function date(s,year,last){
    if(!s)return last
    if(/^\d{5}(\.\d+)?$/.test(s))return new Date((Math.floor(+s)-25569)*86400000).toISOString().slice(0,10)
    const short=s.match(shortDate),full=s.match(/^(\d{4})[./年-](\d{1,2})[./月-](\d{1,2})(?:日|T|\s|$)/)
    if(!short&&!full)fail('日期无法确认，请用本机版核对。')
    let [y,m,d]=short?[year,short[1],short[2]]:full.slice(1)
    if(short&&last&&+m===+last.slice(5,7)&&d.length===1&&+d<+last.slice(-2)&&+d*10>=+last.slice(-2))d+='0'
    const result=[y,m.padStart(2,'0'),d.padStart(2,'0')].join('-')
    if(!/^(19|20)\d\d-\d\d-\d\d$/.test(result)||!Number.isFinite(Date.parse(result))||new Date(result).toISOString().slice(0,10)!==result)fail('请核对日期和年份。')
    return result
  }
  function prepare(c,name,year,unit){
    const {index,manual}=c,rows=[],seen=new Set(),orders=new Map()
    let last='',skipped=0,flags=0
    for(let i=c.at+1;i<c.rows.length;i++){
      const cells=c.rows[i]
      if(!cells||!cells.some(Boolean))continue
      const get=k=>cells[index[k]]||''
      const problem=msg=>fail('第 '+(i+1)+' 行'+msg+'，请用本机版核对。')
      if(/^(成本|合计|总计|小计|自营项目总账)$/.test(get('day'))||(!get('product')&&!get('day')&&!get('order')&&get('amount')))break
      if(!get('product')&&!get('amount'))continue
      if(['已取消','已关闭','交易关闭','未支付','未付款','待付款','已作废'].includes(get('status'))){skipped++;continue}
      if(get('status')&&!/^(已支付|已付款|待发货|已发货|已完成|交易成功|部分退款|已退款|退款成功)$/.test(get('status')))problem('状态待核')
      const order=get('order'),item=get('item')
      if(index.order!=null&&!order)problem('缺少订单号')
      if(!get('product')||!get('amount')||(!manual&&!get('day')))problem('缺少商品、金额或日期')
      last=date(get('day'),year,last)
      if(!last)problem('缺少日期')
      const cents=k=>{
        const value=get(k).replace(/[¥￥,\s]/g,'')
        if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(value))problem('金额格式待核')
        return Math.round(+value*100)
      }
      const qty=get('qty')?Number(get('qty')):null
      if((qty!=null||unit)&&(!Number.isSafeInteger(qty)||qty<=0))problem('数量待核')
      const amount=cents('amount')*(unit?qty:1)
      if(!Number.isSafeInteger(amount))problem('金额过大')
      if(order){
        const key=JSON.stringify([order,item])
        if(seen.has(key)||orders.has(order)&&(!item||orders.get(order)!==last))problem('订单重复或多行口径不明')
        seen.add(key);orders.set(order,last)
      }
      const refund=get('refund')?cents('refund'):null,returned=get('returned')?Number(get('returned')):null
      if(refund>amount||returned!=null&&(!Number.isInteger(returned)||returned<0||returned>qty))problem('退款或退货待核')
      if(get('flag'))flags++
      rows.push({order,line:i+1,day:last,product:get('product').replace(/[➕＋]/g,'+'),category:get('category')||'未提供类型',
        channel:get('channel')||'未提供渠道',buyer:get('buyer')||null,buyType:get('buyType'),qty,amount,refund,returned})
    }
    if(!rows.length)fail('没有可计入的销售明细。')
    rows.sort((a,b)=>a.day.localeCompare(b.day))
    const stats={orders:orders.size||null}
    for(const k of ['refund','returned'])if(rows.every(r=>r[k]!=null))stats[k]=0
    const notes=[]
    if(skipped)notes.push('已排除 '+skipped+' 行未成交记录。')
    if(manual)notes.push((unit?'按单价乘数量':'按整行金额')+'，特殊情况 '+flags+' 行，未按文字扣减退款。')
    if(!orders.size)notes.push('缺少订单号，仅按明细行汇总。')
    if(index.refund!=null&&stats.refund==null)notes.push('退款数据不完整，暂不计算净实收。')
    return {name,sheet:c.name,start:rows[0].day,end:rows.at(-1).day,signature:crypto.randomUUID(),stats,rows,notes,
      basis:manual?'记录金额':'实付',simulated:/模拟/.test(name+c.name)}
  }
  return {read,prepare}
})()

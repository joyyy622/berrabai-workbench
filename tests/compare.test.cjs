const test=require('node:test'),assert=require('node:assert/strict'),engine=require('../dist/compare.js')
const period=(n,sum,start)=>Array.from({length:n},(_,i)=>({order:'A'+i,day:new Date(Date.UTC(2026,4,start+i%7)).toISOString().slice(0,10),amount:i?100:sum-100*(n-1),product:i%2?'花':'兔'}))
test('volume price and contribution identity',()=>{
 const z=engine.scan([...period(29,1900200,11),...period(30,1508000,18)])[0]
 assert.equal(z.level,'重点')
 assert.equal(z.volume,65524)
 assert.equal(z.price,-457724)
 assert.equal(engine.contributions(z,'product').reduce((s,g)=>s+g.d,0),z.delta)
 assert.equal(z.net,null)
})
test('largest is selected per order, stable ties',()=>{
 const rows=[{order:'A',amount:100},{order:'B',amount:160},{order:'A',amount:60}]
 assert.equal(engine.drop(rows).rows[0].order,'B')
 assert.equal(rows.length,3)
})
test('rolling and zero periods remain explicit',()=>{
 const ps=engine.scan([...period(10,200000,12),...period(10,140000,19)])
 assert.equal(ps.length,1);assert.equal(ps[0].recent,true)
 assert.equal(engine.change([{order:'A',amount:0}],[]).ratio,null)
 assert.equal(engine.scan([{order:'A',day:'',amount:1}]).length,0)
})

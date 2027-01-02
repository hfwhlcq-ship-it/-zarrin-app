'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {calculateGoldInventory}=require('../../app/src/main/assets/inventory-reports.js');
const movement=(id,sourceId,quantityMilli,createdAt,extra={})=>({id,sourceId,kind:'gold',unit:'mg_18k_equivalent',quantityMilli,createdAt,operation:'create',...extra});
test('values remaining stock at FIFO purchase cost',()=>{
 const tx=[{id:'b1',total:100000},{id:'b2',total:120000},{id:'s1',total:150000}];
 const m=[movement('m1','b1',10000,'2025-01-01'),movement('m2','b2',10000,'2025-01-02'),movement('m3','s1',-12000,'2025-01-03')];
 const r=calculateGoldInventory(tx,m);
 assert.equal(r.quantityMilli,8000);assert.equal(r.inventoryCostToman,96000);
 assert.equal(r.costOfGoodsSoldToman,124000);assert.equal(r.valuedSalesToman,150000);
 assert.equal(r.knownGrossProfitToman,26000);assert.equal(r.valuationComplete,true);
});
test('excludes reversed movements and includes replacement movement',()=>{
 const tx=[{id:'b1',total:100000},{id:'b2',total:80000}];
 const m=[movement('old','b1',10000,'2025-01-01'),movement('undo','b1',-10000,'2025-01-02',{operation:'reverse',reversalOf:'old'}),movement('new','b2',8000,'2025-01-03')];
 const r=calculateGoldInventory(tx,m);assert.equal(r.quantityMilli,8000);assert.equal(r.inventoryCostToman,80000);
});
test('flags sales beyond available stock without inventing cost',()=>{
 const tx=[{id:'s1',total:200000}];const r=calculateGoldInventory(tx,[movement('s1m','s1',-5000,'2025-01-01')]);
 assert.equal(r.quantityMilli,-5000);assert.equal(r.unmatchedOutflowMilli,5000);assert.equal(r.valuationComplete,false);
});
test('flags missing purchase cost and keeps quantity visible',()=>{
 const r=calculateGoldInventory([],[movement('m1','missing',7000,'2025-01-01')]);
 assert.equal(r.quantityMilli,7000);assert.equal(r.unvaluedQuantityMilli,7000);assert.equal(r.inventoryCostToman,0);assert.equal(r.valuationComplete,false);
});
test('keeps currency movements outside the gold valuation',()=>{
 const r=calculateGoldInventory([{id:'b1',total:100000}],[{...movement('m1','b1',5000,'2025-01-01'),kind:'currency',unit:'currency_milli'}]);
 assert.equal(r.quantityMilli,0);assert.equal(r.inventoryCostToman,0);assert.equal(r.valuationComplete,true);
});
test('allocates the final remainder exactly and ignores duplicate reversals',()=>{
 const tx=[{id:'b1',total:101}];const m=[movement('m1','b1',3,'2025-01-01'),movement('s1','none',-1,'2025-01-02'),movement('s2','none',-2,'2025-01-03')];
 const r=calculateGoldInventory(tx,m);assert.equal(r.quantityMilli,0);assert.equal(r.costOfGoodsSoldToman,101);
});

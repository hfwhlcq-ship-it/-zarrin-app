(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.ZarrinInventoryReports=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 function safeInt(v){return Number.isSafeInteger(v)}
 function calculateGoldInventory(transactions,movements){
  const txById=new Map((Array.isArray(transactions)?transactions:[]).filter(t=>t&&t.id!=null).map(t=>[String(t.id),t]));
  const rows=Array.isArray(movements)?movements:[];
  const reversed=new Set(rows.filter(m=>m&&m.reversalOf!=null).map(m=>String(m.reversalOf)));
  const active=rows.filter(m=>m&&m.kind==='gold'&&m.unit==='mg_18k_equivalent'&&m.operation!=='reverse'&&!reversed.has(String(m.id))&&safeInt(m.quantityMilli)&&m.quantityMilli!==0);
  active.sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||''))||String(a.id).localeCompare(String(b.id)));
  const lots=[];let onHand=0,invalid=0,unmatched=0,costOfGoodsSold=0n,valuedSales=0n,unknownSaleRevenue=0,overflow=false;
  for(const m of active){
   const qty=m.quantityMilli,tx=txById.get(String(m.sourceId));
   if(qty>0){
    const cost=tx&&safeInt(Math.round(Number(tx.total)))&&Number(tx.total)>0?Math.round(Number(tx.total)):null;
    lots.push({remaining:qty,costRemaining:cost});
    onHand+=qty;
    if(cost===null)invalid++;
    continue;
   }
   let need=-qty,matched=0,matchedCost=0;
   while(need>0&&lots.length){
    const lot=lots[0],take=Math.min(need,lot.remaining);
    let allocated=0;
    if(lot.costRemaining!==null){
     allocated=take===lot.remaining?lot.costRemaining:Number((BigInt(lot.costRemaining)*BigInt(take))/BigInt(lot.remaining));
     lot.costRemaining-=allocated;
    }
    lot.remaining-=take;need-=take;matched+=take;
    if(lot.costRemaining!==null)matchedCost+=allocated;
    if(lot.remaining===0)lots.shift();
   }
   onHand+=qty;
   if(need>0)unmatched+=need;
   if(matched>0&&matchedCost>0){
    costOfGoodsSold+=BigInt(matchedCost);
    if(tx&&safeInt(Math.round(Number(tx.total)))&&Number(tx.total)>0&&need===0){
     valuedSales+=BigInt(Math.round(Number(tx.total)));
    }else if(tx&&safeInt(Math.round(Number(tx.total)))&&Number(tx.total)>0){
     valuedSales+=(BigInt(Math.round(Number(tx.total)))*BigInt(matched))/BigInt(-qty);
    }else unknownSaleRevenue++;
   }else if(matched>0)invalid++;
  }
  let remainingCost=0n,unvaluedQuantity=0;
  for(const lot of lots){if(lot.costRemaining===null)unvaluedQuantity+=lot.remaining;else remainingCost+=BigInt(lot.costRemaining)}
  const knownProfit=valuedSales-costOfGoodsSold;
  const safeNumber=value=>value<=BigInt(Number.MAX_SAFE_INTEGER)&&value>=BigInt(Number.MIN_SAFE_INTEGER)?Number(value):null;
  const inventoryCost=safeNumber(remainingCost),cogs=safeNumber(costOfGoodsSold),sales=safeNumber(valuedSales),profit=safeNumber(knownProfit);
  overflow=inventoryCost===null||cogs===null||sales===null||profit===null;
  return Object.freeze({
   quantityMilli:onHand,
   quantityGrams:onHand/1000,
   inventoryCostToman:inventoryCost,
   unvaluedQuantityMilli:unvaluedQuantity,
   costOfGoodsSoldToman:cogs,
   valuedSalesToman:sales,
   knownGrossProfitToman:profit,
   unmatchedOutflowMilli:unmatched,
   invalidCostLots:invalid,
   unknownSaleRevenueCount:unknownSaleRevenue,
   valuationComplete:unmatched===0&&unvaluedQuantity===0&&invalid===0&&unknownSaleRevenue===0&&onHand>=0&&!overflow,
   overflow
  });
 }
 return Object.freeze({calculateGoldInventory});
});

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
  const lots=[];let onHand=0n,invalid=0,unmatched=0n,costOfGoodsSold=0n,valuedSales=0n,unknownSaleRevenue=0,overflow=false;
  for(const m of active){
   const qty=m.quantityMilli,tx=txById.get(String(m.sourceId));
   if(qty>0){
    const cost=tx&&safeInt(Math.round(Number(tx.total)))&&Number(tx.total)>0?Math.round(Number(tx.total)):null;
    lots.push({remaining:qty,costRemaining:cost});
    onHand+=BigInt(qty);
    if(cost===null)invalid++;
    continue;
   }
   let need=-qty,matched=0,matchedCost=0n;
   while(need>0&&lots.length){
    const lot=lots[0],take=Math.min(need,lot.remaining);
    let allocated=0;
    if(lot.costRemaining!==null){
     allocated=take===lot.remaining?lot.costRemaining:Number((BigInt(lot.costRemaining)*BigInt(take))/BigInt(lot.remaining));
     lot.costRemaining-=allocated;
    }
    lot.remaining-=take;need-=take;matched+=take;
    if(lot.costRemaining!==null)matchedCost+=BigInt(allocated);
    if(lot.remaining===0)lots.shift();
   }
   onHand+=qty;
   if(need>0)unmatched+=BigInt(need);
   if(matched>0&&matchedCost>0n){
    costOfGoodsSold+=matchedCost;
    if(tx&&safeInt(Math.round(Number(tx.total)))&&Number(tx.total)>0&&need===0){
     valuedSales+=BigInt(Math.round(Number(tx.total)));
    }else if(tx&&safeInt(Math.round(Number(tx.total)))&&Number(tx.total)>0){
     valuedSales+=(BigInt(Math.round(Number(tx.total)))*BigInt(matched))/BigInt(-qty);
    }else unknownSaleRevenue++;
   }else if(matched>0)invalid++;
  }
  let remainingCost=0n,unvaluedQuantity=0n;
  for(const lot of lots){if(lot.costRemaining===null)unvaluedQuantity+=BigInt(lot.remaining);else remainingCost+=BigInt(lot.costRemaining)}
  const knownProfit=valuedSales-costOfGoodsSold;
  const safeNumber=value=>value<=BigInt(Number.MAX_SAFE_INTEGER)&&value>=BigInt(Number.MIN_SAFE_INTEGER)?Number(value):null;
  const quantity=safeNumber(onHand),unmatchedQuantity=safeNumber(unmatched),unvalued=safeNumber(unvaluedQuantity);
  const inventoryCost=safeNumber(remainingCost),cogs=safeNumber(costOfGoodsSold),sales=safeNumber(valuedSales),profit=safeNumber(knownProfit);
  overflow=quantity===null||unmatchedQuantity===null||unvalued===null||inventoryCost===null||cogs===null||sales===null||profit===null;
  return Object.freeze({
   quantityMilli:quantity,
   quantityGrams:quantity===null?null:quantity/1000,
   inventoryCostToman:inventoryCost,
   unvaluedQuantityMilli:unvaluedQuantity,
   costOfGoodsSoldToman:cogs,
   valuedSalesToman:sales,
   knownGrossProfitToman:profit,
   unmatchedOutflowMilli:unmatchedQuantity,
   invalidCostLots:invalid,
   unknownSaleRevenueCount:unknownSaleRevenue,
   valuationComplete:unmatched===0&&unvaluedQuantity===0&&invalid===0&&unknownSaleRevenue===0&&onHand>=0&&!overflow,
   overflow
  });
 }
 return Object.freeze({calculateGoldInventory});
});

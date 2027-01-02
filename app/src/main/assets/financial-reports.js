(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.ZarrinFinancialReports=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const DAY=86400000;
 const BUCKETS=['0-30','31-60','61-90','90+','future','undated'];
 function parseIsoDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const [year,month,day]=value.split('-').map(Number);
  const ms=Date.UTC(year,month-1,day),date=new Date(ms);
  if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return null;
  return ms;
 }
 function createSide(){return {total:0,invoiceCount:0,buckets:Object.fromEntries(BUCKETS.map(k=>[k,0])),parties:[],_parties:new Map()}}
 function calculateAging(transactions,asOfDate){
  const asOf=parseIsoDate(asOfDate);
  if(asOf===null)throw new TypeError('تاریخ گزارش باید معتبر و به شکل YYYY-MM-DD باشد.');
  const report={asOfDate,receivables:createSide(),payables:createSide(),invalidDateCount:0,invalidPaymentCount:0,invalidAmountCount:0};
  for(const t of Array.isArray(transactions)?transactions:[]){
   if(!t||!['sale','buy','molten','currency'].includes(t.kind))continue;
   const total=t.total;
   if(!Number.isSafeInteger(total)||total<=0)continue;
   const receipt=t.kind==='sale'||((t.kind==='molten'||t.kind==='currency')&&t.direction==='sale');
   const side=receipt?report.receivables:report.payables;
   const paid=t.paidAmount==null?total:t.paidAmount;
   if(!Number.isSafeInteger(paid)||paid<0||paid>total){report.invalidPaymentCount++;continue}
   const remaining=total-paid;
   if(remaining<=0)continue;
   const dateMs=parseIsoDate(t.date);
   let bucket,age;
   if(dateMs===null){bucket='undated';age=null;report.invalidDateCount++}
   else if(dateMs>asOf){bucket='future';age=-Math.floor((dateMs-asOf)/DAY)}
   else{age=Math.floor((asOf-dateMs)/DAY);bucket=age<=30?'0-30':age<=60?'31-60':age<=90?'61-90':'90+'}
   // Keep all displayed integer-toman totals exact; never allow Number overflow.
   if(!Number.isSafeInteger(side.total+remaining)||!Number.isSafeInteger(side.buckets[bucket]+remaining)){
    report.invalidAmountCount++;continue;
   }
   side.total+=remaining;side.invoiceCount++;side.buckets[bucket]+=remaining;
   const name=typeof t.name==='string'&&t.name.trim()?t.name.trim():'بدون نام';
   const phone=typeof t.phone==='string'?t.phone.trim():'';
   const identity=phone?'phone:'+phone:'name:'+name.toLocaleLowerCase('fa-IR');
   let party=side._parties.get(identity);
   if(!party){party={name,phone,total:0,invoiceCount:0,buckets:Object.fromEntries(BUCKETS.map(k=>[k,0]))};side._parties.set(identity,party)}
   party.total+=remaining;party.invoiceCount++;party.buckets[bucket]+=remaining;
  }
  for(const side of [report.receivables,report.payables]){
   side.parties=[...side._parties.values()].sort((a,b)=>b.total-a.total);
   delete side._parties;
  }
  return report;
 }
 return Object.freeze({calculateAging,parseIsoDate});
});
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {calculateAging,parseIsoDate}=require('../../app/src/main/assets/financial-reports.js');

test('aging report separates receivables and payables into 30/60/90 day buckets',()=>{
 const rows=[
  {id:1,kind:'sale',date:'2026-10-01',name:'مشتری الف',phone:'09120000001',total:1000,paidAmount:200},
  {id:2,kind:'sale',date:'2026-12-10',name:'مشتری ب',total:500,paidAmount:0},
  {id:3,kind:'buy',date:'2026-10-01',name:'تأمین‌کننده',total:2000,paidAmount:500},
  {id:4,kind:'molten',direction:'buy',date:'2026-11-15',name:'تأمین‌کننده',total:400,paidAmount:100},
  {id:5,kind:'currency',direction:'sale',date:'2027-01-03',name:'آینده',total:300,paidAmount:0}
 ];
 const report=calculateAging(rows,'2027-01-01');
 assert.equal(report.receivables.total,1600);
 assert.equal(report.receivables.buckets['90+'],800);
 assert.equal(report.receivables.buckets['0-30'],500);
 assert.equal(report.receivables.buckets.future,300);
 assert.equal(report.payables.total,1800);
 assert.equal(report.payables.buckets['90+'],1500);
 assert.equal(report.payables.buckets['31-60'],300);
 assert.equal(report.payables.parties[0].name,'تأمین‌کننده');
 assert.equal(report.payables.parties[0].invoiceCount,2);
});

test('aging report preserves totals while isolating invalid dates and payment values',()=>{
 const report=calculateAging([
  {kind:'sale',date:'not-a-date',total:100,paidAmount:0,name:'نامعتبر'},
  {kind:'buy',date:'2026-12-01',total:200,paidAmount:250},
  {kind:'sale',date:'2026-12-01',total:300,paidAmount:300}
 ],'2027-01-01');
 assert.equal(report.receivables.total,100);
 assert.equal(report.receivables.buckets.undated,100);
 assert.equal(report.invalidDateCount,1);
 assert.equal(report.invalidPaymentCount,1);
});

test('aging report validates dates and treats legacy records without paidAmount as settled',()=>{
 assert.equal(parseIsoDate('2027-02-29'),null);
 assert.notEqual(parseIsoDate('2027-01-01'),null);
 const report=calculateAging([{kind:'sale',date:'2026-01-01',total:100}], '2027-01-01');
 assert.equal(report.receivables.total,0);
 assert.throws(()=>calculateAging([],'2027-02-30'),/تاریخ گزارش/);
});

test('aging report rejects additions that would overflow exact integer-toman totals',()=>{
 const report=calculateAging([
  {kind:'sale',date:'2027-01-01',total:Number.MAX_SAFE_INTEGER,paidAmount:0,name:'مشتری اول'},
  {kind:'sale',date:'2027-01-01',total:1,paidAmount:0,name:'مشتری دوم'}
 ],'2027-01-01');
 assert.equal(report.receivables.total,Number.MAX_SAFE_INTEGER);
 assert.equal(report.invalidAmountCount,1);
 assert.equal(report.receivables.invoiceCount,1);
});

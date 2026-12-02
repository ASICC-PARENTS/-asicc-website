import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lossCost,lossTotal,profitWithLoss} from '../firebase-functions-bazaar/bazaar/event-losses.mjs';
import {orderPaymentSummary} from '../firebase-functions-bazaar/bazaar/order-payments.mjs';
import {pickupNext,pickupOrderView} from '../firebase-functions-bazaar/bazaar/pickup.mjs';
test('loss is recorded at purchase cost and deducted only once from gross profit',()=>{
 assert.equal(lossCost({boxPriceTtcCents:1300,packQty:12},3),325);
 assert.equal(lossCost({boxPriceTtcCents:1300,packQty:0},3),null);
 assert.equal(lossTotal([{amountCents:325},{amountCents:60,voidedAt:'past'}]),325);
 assert.deepEqual(profitWithLoss({sales:10000,purchase:6000,loss:900,donation:100,other:0,expenses:500}),{soldCost:5100,gross:4900,net:3600});
});
test('HelloAsso card payments count as received exactly once, including legacy sales',()=>{
 const order={source:'onsite',totalCents:1500,depositedCents:0,helloAssoCardPaidAt:'2026-12-01',helloAssoCardCents:1500};
 for(const value of [order,{...order,depositedCents:1500},{...order,helloAssoPayoutAt:'2026-12-02',bankConfirmedAt:'2026-12-02',depositedCents:1500}]){
  const summary=orderPaymentSummary(value);
  assert.deepEqual([summary.cardPaid,summary.cardReceivable,summary.deposited,summary.net,summary.additionalDue,summary.refundDue,summary.settled],[1500,0,1500,1500,0,0,true]);
 }
 const refunded=orderPaymentSummary({...order,totalCents:1000,refundedCents:500});
 assert.deepEqual([refunded.deposited,refunded.net,refunded.refundDue],[1500,1000,0]);
 const bank=orderPaymentSummary({totalCents:1500,depositedCents:0});
 assert.deepEqual([bank.cardPaid,bank.deposited,bank.additionalDue,bank.settled],[0,0,1500,false]);
});
test('pickup shortage selection cannot exceed quantity left after handover',()=>{
 const order={id:'fixture',eventId:'bazaar-fixture',bankConfirmedAt:'2026-12-01',totalCents:1500,items:[{id:'p',qty:3,priceCents:500}]};
 const input={revision:0,orderRevision:0,note:'',followupDate:'',items:[{id:'p',qty:2,shortageQty:2,confirmed:true}]};
 const fail=(c,m)=>{throw Error(m)};
 assert.throws(()=>pickupNext(order,null,input,'fixture','2026-12-01',fail));
 const next=pickupNext(order,null,{...input,items:[{...input.items[0],shortageQty:1}]},'fixture','2026-12-01',fail);
 assert.equal(pickupOrderView(order,next).remaining,1);
});
test('onsite and loss controls are routed from both main screen and dialog',async()=>{
 const {readFile}=await import('node:fs/promises');
 const app=await readFile(new URL('../src/lib/bazaar/admin/app.js',import.meta.url),'utf8');
 const screen=app.slice(app.indexOf('function handleScreenAction('),app.indexOf('function handleModalAction('));
 assert.match(screen,/\['onsite-sale','loss-add','loss-void','loss-excel'\]\.includes\(action\)\)return handleModalAction/);
 assert.ok(!app.includes('data-action="hello-payout"'));
 assert.match(app,/HelloAsso 카드결제 완료/);
 for(const key of ['onsite-sale','loss-add','loss-void','loss-excel'])assert.ok(app.slice(app.indexOf('function handleModalAction(')).includes("action==='"+key+"'"));
});

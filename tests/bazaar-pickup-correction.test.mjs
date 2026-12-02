import test from 'node:test';
import assert from 'node:assert/strict';
import {pickupOrderView,pickupCorrected,pickupNext} from '../firebase-functions-bazaar/bazaar/pickup.mjs';
const line=(id,qty)=>({id,titleKo:id,titleFr:id,qty});
const order={id:'synthetic-order-id',eventId:'synthetic-event',bankConfirmedAt:'2026-12-01',revision:4,totalCents:3000,depositedCents:3000,items:[line('a',2),line('b',1),line('c',5)]};
const previous={orderId:order.id,eventId:order.eventId,revision:1,orderRevision:4,items:[{id:'a',qty:2},{id:'b',qty:1},{id:'c',qty:5}],note:'previous note',followupDate:''};
const input={revision:1,orderRevision:4,items:[{id:'a',qty:0},{id:'b',qty:0},{id:'c',qty:5}],reason:'현장재고 부족'};
const fail=(code,message)=>{throw Object.assign(Error(message),{code});};
const correct=(fields=input)=>pickupCorrected(order,previous,fields,'admin','2026-12-02',fail);
test('absolute correction preserves order and old receipt, audit records before and after',()=>{
 const old=structuredClone(previous),customer=structuredClone(order);
 const {record,audit}=correct();
 assert.deepEqual(previous,old);assert.deepEqual(order,customer);
 assert.equal(record.revision,2);assert.equal(record.note,old.note);
 assert.deepEqual(audit.previousItems,old.items);
 assert.equal(audit.reason,input.reason);assert.equal(audit.updatedBy,'admin');
 const view=pickupOrderView(order,record);
 assert.equal(view.status,'partial');assert.equal(view.remaining,3);assert.equal(view.received,5);
 assert.equal(view.lastCorrection.reason,input.reason);
});
test('rejects stale, out-of-range, duplicate, missing, and unchanged corrections',()=>{
 for(const bad of [{revision:0},{orderRevision:3},{reason:' '},{items:[]},
  {items:[{id:'a',qty:-1},...input.items.slice(1)]},{items:[{id:'a',qty:3},...input.items.slice(1)]},
  {items:[input.items[0],input.items[0],input.items[2]]},{items:previous.items}]){
  assert.throws(()=>correct({...input,...bad}));
 }
});
test('refund cancellation after receipt correction retains canceled quantities without creating discrepancy or pickup demand',()=>{
 const {record}=correct();
 const next={...order,revision:5,items:[line('c',5)],totalCents:900,reservedRefundCents:2100,canceledItems:[line('a',2),line('b',1)]};
 const view=pickupOrderView(next,record);
 assert.equal(view.status,'complete');assert.equal(view.received,5);assert.equal(view.remaining,0);assert.equal(view.discrepancy,false);
 assert.deepEqual(view.canceledItems.map(x=>[x.id,x.qty]),[['a',2],['b',1]]);
 assert.equal(pickupOrderView(next,previous).discrepancy,true);
});
test('normal later pickup retains correction metadata',()=>{
 const {record}=correct();
 const updated=pickupNext(order,record,{revision:2,orderRevision:4,note:'followup',followupDate:'',items:[{id:'a',qty:2,confirmed:true},{id:'b',qty:1,confirmed:true}]},'admin','2026-12-03',fail);
 assert.deepEqual(updated.lastCorrection,record.lastCorrection);
 assert.equal(pickupOrderView(order,updated).status,'complete');
});

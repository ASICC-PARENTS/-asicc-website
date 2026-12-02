import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pickupOrderView,pickupNext,pickupCorrection,validatePickupShortage} from '../firebase-functions-bazaar/bazaar/pickup.mjs';
import {balanceRefundRequest,partialRefundRequest,partialRefundKey} from '../firebase-functions-bazaar/bazaar/partial-refunds.mjs';
const at='2026-12-01T16:30:00Z';
const items=[{id:'dumplings',titleKo:'왕교자',titleFr:'Raviolis',qty:3,priceCents:500},{id:'rolls',titleKo:'김말이튀김',titleFr:'Rouleaux',qty:2,priceCents:400}];
const order={id:'syntheticOrder00001',eventId:'synthetic-bazaar',orderRef:'BZTEST0001',name:'Fixture',email:'fixture@example.test',items,originalItems:items,bankConfirmedAt:at,totalCents:2300,depositedCents:2300,revision:0};
const record={revision:1,items:items.map(i=>({id:i.id,qty:i.qty})),note:'old',followupDate:''};
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};
const input={revision:1,orderRevision:0,items:[{id:'dumplings',qty:1,confirmed:true},{id:'rolls',qty:1,confirmed:true}],reason:'Short delivery',note:'shortage',followupDate:''};
test('completed handover can be corrected to actual cumulative quantities without modifying the original order or prior record',()=>{
 assert.equal(pickupOrderView(order,record).status,'complete');
 const old=structuredClone(record),before=structuredClone(order);
 const corrected=pickupCorrection(order,record,input,'admin',at,fail);
 assert.deepEqual(corrected.items,[{id:'dumplings',qty:1},{id:'rolls',qty:1}]);
 assert.equal(corrected.revision,2);assert.equal(corrected.correctionReason,'Short delivery');
 assert.equal(corrected.updatedBy,'admin');assert.deepEqual(order,before);assert.deepEqual(record,old);
 const view=pickupOrderView(order,corrected);
 assert.equal(view.status,'partial');assert.equal(view.remaining,3);assert.equal(view.received,2);
 assert.deepEqual(view.items.map(i=>[i.original,i.ordered,i.delivered]),[[3,3,1],[2,2,1]]);
});
test('correction validates stale revisions, reason, bounds and each confirmation',()=>{
 for(const bad of [{...input,revision:0},{...input,orderRevision:1},{...input,reason:''},{...input,items:input.items.slice(1)},{...input,items:[{...input.items[0],qty:4},input.items[1]]},{...input,items:[{...input.items[0],confirmed:false},input.items[1]]}])
  assert.throws(()=>pickupCorrection(order,record,bad,'admin',at,fail));
 assert.throws(()=>pickupCorrection(order,null,input,'admin',at,fail));
});
test('non-delivery credit checks selected quantities against the saved undelivered quantities and cannot restore stock',()=>{
 const picked=pickupCorrection(order,record,input,'admin',at,fail),next=new Map([['dumplings',1],['rolls',1]]);
 const args={pickupRevision:2,revision:0,restoreStock:false};
 assert.equal(validatePickupShortage(order,picked,args,next,fail).remaining,3);
 assert.doesNotThrow(()=>validatePickupShortage(order,picked,args,new Map([['dumplings',2],['rolls',2]]),fail));
 assert.throws(()=>validatePickupShortage(order,picked,args,new Map([['dumplings',3],['rolls',2]]),fail));
 for(const bad of [{...args,pickupRevision:1},{...args,revision:1},{...args,restoreStock:true}])assert.throws(()=>validatePickupShortage(order,picked,bad,next,fail));
 assert.throws(()=>validatePickupShortage(order,picked,args,new Map([['dumplings',0],['rolls',1]]),fail));
 assert.throws(()=>validatePickupShortage(order,null,args,next,fail));
 const afterItems=items.map(i=>({...i,qty:1})),removed=items.map((i,n)=>({...i,qty:n?1:2}));
 const changed={...order,items:afterItems,canceledItems:removed,totalCents:900,revision:1};
 const view=pickupOrderView(changed,picked);
 assert.equal(view.status,'complete');assert.equal(view.remaining,0);
 assert.deepEqual(view.items.map(i=>[i.original,i.ordered,i.delivered]),[[3,1,1],[2,1,1]]);
 assert.equal(partialRefundRequest(order,{revision:1,at,items:afterItems,totalCents:900,removed}).estimatedCents,1400);
 assert.throws(()=>validatePickupShortage(changed,picked,{...args,revision:1},next,fail));
});
test('fully removed lines remain visible and full cancellation retains the manual refund candidate',()=>{
 const delivered={revision:1,items:[{id:'dumplings',qty:1},{id:'rolls',qty:0}]};
 const changed={...order,items:[{...items[0],qty:1}],canceledItems:[{...items[0],qty:2},items[1]],totalCents:500,revision:1};
 assert.deepEqual(pickupOrderView(changed,delivered).items.map(i=>[i.id,i.original,i.ordered,i.delivered]),[['dumplings',3,1,1],['rolls',2,0,0]]);
 const canceled={...order,items:[],totalCents:0,canceledAt:at,canceledItems:items};
 const view=pickupOrderView(canceled,{revision:1,items:[]});
 assert.equal(view.status,'complete');assert.equal(view.resolved,true);assert.equal(view.remaining,0);
 const refund=balanceRefundRequest(canceled,at);
 assert.equal(refund.estimatedCents,2300);assert.deepEqual(refund.items,items);
});
test('an older incorrect record is blocked but an administrator can correct it after a quantity reduction',()=>{
 const changed={...order,items:[{...items[0],qty:1}],canceledItems:[items[1]],revision:1,totalCents:500};
 assert.equal(pickupOrderView(changed,record).status,'blocked');
 const corrected=pickupCorrection(changed,record,{...input,orderRevision:1,items:[input.items[0],{...input.items[1],qty:0}]},'admin',at,fail);
 assert.equal(pickupOrderView(changed,corrected).status,'complete');
 assert.throws(()=>pickupNext(changed,record,input,'guest',at,fail));
});

import {createBazaar} from '../firebase-functions-bazaar/bazaar/service.mjs';
import {mailFields} from '../worker/bazaar/mail.mjs';
test('pickup shortage transaction retains inventory, settled payment, initial order and previous pickup record; RIB mail remains manual',async()=>{
 const orderPath='bazaarOrders/'+order.id, pickupPath='bazaarPickupRecords/'+order.id, productPath='bazaarEventProjects/'+order.eventId+'/products/';
 const picked=pickupCorrection(order,record,input,'admin',at,fail);
 const event={eventId:order.eventId,status:'closed',reconciledAt:at};
 const values=new Map([[orderPath,order],[pickupPath,picked],['bazaarEvents/'+order.eventId,{event}],['members/admin',{role:'admin',status:'approved'}],
  ...items.map(i=>[productPath+i.id,{soldQty:i.qty,visible:true}])]);
 const doc=path=>({path,id:path.split('/').at(-1),collection:name=>({doc:key=>doc(path+'/'+name+'/'+key)})});
 const snapshot=ref=>({id:ref.id,ref,exists:values.has(ref.path),data:()=>structuredClone(values.get(ref.path))});
 let deliveries=0;
 const db={doc,collection:name=>({doc:key=>doc(name+'/'+key)}),getAll:async(...refs)=>refs.map(snapshot),runTransaction:async fn=>{
  const writes=[];const tx={get:async ref=>snapshot(ref),create:(ref,value)=>writes.push(()=>values.set(ref.path,value)),
   update:(ref,patch)=>writes.push(()=>values.set(ref.path,{...values.get(ref.path),...patch}))};
  const result=await fn(tx);writes.forEach(write=>write());return result;
 }};
 const svc=createBazaar({db,FieldValue:{increment:n=>({increment:n})},queueFields:mailFields,sendQueuedMail:async()=>{deliveries++;},siteUrl:()=> 'https://test.example.test'});
 const admin=(extra={})=>svc.bazaarAdmin({auth:{uid:'admin',token:{email_verified:true}},data:{op:'correctOrder',eventId:order.eventId,id:order.id,revision:0,reason:'Stock shortage',confirm:true,pickupShortage:true,pickupRevision:2,restoreStock:false,
 items:[{id:'dumplings',qty:1},{id:'rolls',qty:1}],...extra}});
 await assert.rejects(admin({pickupRevision:1}),{code:'failed-precondition'});
 await assert.rejects(admin({restoreStock:true}),{code:'invalid-argument'});
 await assert.rejects(admin({items:[{id:'dumplings',qty:0},{id:'rolls',qty:1}]}),{code:'invalid-argument'});
 assert.deepEqual(values.get(orderPath),order);
 values.set('bazaarEventFinancials/'+order.eventId,{finalizedAt:at});
 await assert.rejects(admin(),{code:'failed-precondition'});
 values.delete('bazaarEventFinancials/'+order.eventId);
 const result=await admin();
 assert.equal(result.totalCents,900);assert.equal(result.refundDueCents,1400);
 const updated=values.get(orderPath);assert.equal(updated.depositedCents,2300);assert.equal(updated.refundedCents,0);assert.deepEqual(updated.originalItems,items);
 assert.deepEqual(values.get(pickupPath),picked);assert.equal(values.get(productPath+'dumplings').soldQty,3);
 assert.equal(pickupOrderView(updated,picked).status,'complete');
 assert.equal(updated.canceledItems?.length||0,0);
 assert.deepEqual(updated.shortageItems.map(i=>[i.id,i.qty]),[['dumplings',2],['rolls',1]]);
 const view=pickupOrderView(updated,picked);
 assert.equal(view.shortage,3); assert.equal(view.remaining,0); assert.equal(view.received,2);
 assert.deepEqual(view.items.map(i=>[i.requested,i.delivered,i.shortage]),[[3,1,2],[2,1,1]]);
 assert.equal(values.get(orderPath+'/partialRefundRequests/'+partialRefundKey(order.id,1)).pickupShortage,true);
 const audit=values.get(orderPath+'/corrections/1');assert.equal(audit.pickupRevision,2);assert.equal(audit.pickupShortage,true);assert.equal(audit.shortageClassification,true);assert.equal(audit.reason,'Stock shortage');
 const job=values.get('bazaarOutbox/'+order.id+'_partialRefund-1');assert.equal(job.type,'partialRefund');assert.equal(job.change.estimatedCents,1400);assert.equal(deliveries,0);
 assert.equal([...values.keys()].filter(k=>k.startsWith('bazaarOutbox/')).length,1);
 await assert.rejects(admin(),{code:'failed-precondition'});
 // Legacy case: only reclassify the audited shortage, not other actual cancellations or the amount.
 const legacyOrder={...updated,canceledItems:updated.shortageItems.map(({reason,revision,...item})=>item)};
 delete legacyOrder.shortageItems;
 const legacyAudit={...audit};delete legacyAudit.shortageClassification;
 const key=partialRefundKey(order.id,1),reqPath=orderPath+'/partialRefundRequests/'+key,jobPath='bazaarOutbox/'+order.id+'_partialRefund-1';
 const legacyRequest={...values.get(reqPath)};delete legacyRequest.pickupShortage;delete legacyRequest.reason;
 values.set(orderPath,legacyOrder);values.set(orderPath+'/corrections/1',legacyAudit);values.set(reqPath,legacyRequest);
 const legacyJob=structuredClone(job);delete legacyJob.change.pickupShortage;delete legacyJob.change.shortageItems;legacyJob.change.canceledItems=legacyRequest.items;values.set(jobPath,legacyJob);
 const classify=(extra={})=>admin({op:'reclassifyPickupShortage',revision:1,pickupRevision:2,reason:'Correct non-delivery classification',...extra});
 await assert.rejects(classify({pickupRevision:1}),{code:'failed-precondition'});
 await classify();const migrated=values.get(orderPath);
 assert.equal(migrated.revision,2);assert.equal(migrated.totalCents,900);assert.equal(migrated.depositedCents,2300);assert.deepEqual(migrated.items,legacyOrder.items);
 assert.equal(migrated.canceledItems.length,0);assert.equal(migrated.shortageItems.reduce((n,i)=>n+i.qty,0),3);
 assert.deepEqual(migrated.partialRefundIds,legacyOrder.partialRefundIds);
 assert.equal(values.get(reqPath).estimatedCents,1400);assert.equal(values.get(reqPath).pickupShortage,true);
 assert.equal(values.get(jobPath).change.pickupShortage,true);assert.equal(values.get(jobPath).change.canceledItems.length,0);
 assert.deepEqual(values.get(pickupPath),picked);await assert.rejects(classify(),{code:'failed-precondition'});
 assert.equal(deliveries,0);
 // Full non-delivery is not a cancellation; all requested items remain visible.
 values.set(orderPath,order);values.set(pickupPath,{...picked,items:items.map(i=>({id:i.id,qty:0}))});
 const full=await admin({items:items.map(i=>({id:i.id,qty:0}))});
 assert.equal(full.totalCents,0);assert.equal(full.refundDueCents,2300);
 const canceled=values.get(orderPath);
 assert.equal(pickupOrderView(canceled,values.get(pickupPath)).resolved,false);
 assert.equal(pickupOrderView(canceled,values.get(pickupPath)).shortage,5);assert.equal(canceled.canceledAt,undefined);
 assert.deepEqual(canceled.originalItems,items);assert.equal(balanceRefundRequest(canceled,at).estimatedCents,2300);
 assert.equal(deliveries,0);
});

import {renderOrderEmail} from '../firebase-functions-bazaar/bazaar/order-email.mjs';
import {orderPaymentSummary} from '../firebase-functions-bazaar/bazaar/order-payments.mjs';
test('non-delivery credit is not an overpayment and customer notice identifies the non-delivered items',()=>{
 const shortageItems=[{...items[0],qty:2},{...items[1],qty:1}];
 const changed={...order,originalTotalCents:1900,totalCents:900,items:items.map(i=>({...i,qty:1})),shortageItems,buyerToken:'test-token'};
 const p=orderPaymentSummary(changed);assert.equal(p.refundDue,1400);assert.equal(p.overpayment,0);
 const notice=renderOrderEmail({order:changed,type:'partialRefund',site:'https://test.example.test',change:{pickupShortage:true,shortageItems,canceledItems:[],requestId:'test',estimatedCents:1400,bankConfirmed:true}});
 assert.match(notice.subject,/미수령 상품 환불/);assert.match(notice.text,/미수령 상품/);assert.doesNotMatch(notice.text,/취소된 상품/);
 const french=renderOrderEmail({order:{...changed,lang:'fr'},type:'refundRequest',site:'https://test.example.test',change:{pickupShortage:true,shortageItems,canceledItems:[],requestId:'test',estimatedCents:1400,bankConfirmed:true}});
 assert.match(french.subject,/articles non remis/);assert.doesNotMatch(french.text,/Articles annulés/);
});

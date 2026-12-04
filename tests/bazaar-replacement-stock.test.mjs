import {test} from 'node:test';
import assert from 'node:assert/strict';
import {replacementStock,normalizeReplacement,reserveReplacement,approveReplacement} from '../firebase-functions-bazaar/bazaar/replacement-stock.mjs';
import {pickupAdmin} from '../firebase-functions-bazaar/bazaar/pickup.mjs';
const at='2026-12-04T10:00:00Z',eventId='bazaar-stock-test',orderId='order123456789012345';
const product={id:'rice',titleKo:'쌀',titleFr:'Riz',supplier:'Supplier',packQty:5,boxPriceTtcCents:1000,retailCents:500,limitMode:'manual',manualLimit:100,soldQty:6};
const purchase={vendor:'Supplier',confirmed:true,lines:[{id:'rice-u-5-1000',qty:2,per:5,unit:'BOX'}]};
const fail=(code,message)=>{throw Object.assign(Error(message),{code});};
test('confirmed purchase, allocated orders, losses and reservations share one stock balance; own reservation is available only in its review',()=>{
 const book={losses:[{productId:'rice',qty:1},{productId:'rice',qty:10,voidedAt:at}]};
 const stock=f=>replacementStock([product],[purchase],f);
 assert.equal(stock(book)[0].available,3);
 const selected=normalizeReplacement([{id:'rice',qty:2}],stock(book),fail);
 const reserved=reserveReplacement(book,'a',orderId,selected);
 assert.equal(stock(reserved)[0].available,1);
 assert.equal(replacementStock([product],[purchase],reserved,'a')[0].available,3);
 assert.throws(()=>normalizeReplacement([{id:'rice',qty:2}],stock(reserved),fail),{code:'failed-precondition'});
 const actual=approveReplacement(reserved,'a',{id:orderId,orderRef:'BZTEST'},selected,{at,actor:'admin',reason:'Stock',operator:'Fixture'},fail);
 assert.equal(stock(actual)[0].available,1);assert.equal(actual.replacementReservations.length,0);assert.equal(actual.losses.at(-1).amountCents,400);
 const duplicate=approveReplacement(actual,'a',{id:orderId,orderRef:'BZTEST'},selected,{at,actor:'admin',reason:'Stock',operator:'Fixture'},fail);
 assert.equal(duplicate.losses.length,actual.losses.length);
 assert.equal(replacementStock([{...product,limitMode:'unlimited'}],[],{})[0].available,null);
});
for(const immediate of [false,true])test('mixed pickup shortage creates separate decisions, keeps follow-up and '+(immediate?'immediately deducts actual replacement stock':'reserves stock for older clients'),async()=>{
 const orderPath='bazaarOrders/'+orderId,recordPath='bazaarPickupRecords/'+orderId,financialPath='bazaarEventFinancials/'+eventId;
 const items=['a','b','c'].map(id=>({id,titleKo:id,titleFr:id,priceCents:500,qty:2}));
 const order={id:orderId,eventId,orderRef:'BZTEST',name:'Fixture',bankConfirmedAt:at,depositedCents:3000,totalCents:3000,items,revision:0};
 const values=new Map([[orderPath,order],['event',{eventId,status:'closed'}],['bazaarEventProjects/'+eventId+'/products/rice',product],['bazaarPurchaseOrders/po',{...purchase,eventId}]]);
 const doc=path=>({path,id:path.split('/').at(-1),collection:name=>({doc:id=>doc(path+'/'+name+'/'+id)})});
 const collection=path=>({path,doc:id=>doc(path+'/'+id),where:()=>({path,query:true}),query:true});
 const snap=ref=>({id:ref.id,data:()=>structuredClone(values.get(ref.path))});
 const db={doc,collection,runTransaction:async fn=>{
  const writes=[];const tx={get:async ref=>{assert.equal(writes.length,0);return ref.query?{docs:[...values.keys()].filter(k=>k.startsWith(ref.path+'/')&&k.slice(ref.path.length+1).split('/').length===1).map(k=>snap(doc(k)))}:snap(ref);},
    create:(r,v)=>writes.push(()=>{assert.ok(!values.has(r.path));values.set(r.path,structuredClone(v));}),set:(r,v)=>writes.push(()=>values.set(r.path,structuredClone(v))),update:(r,v)=>writes.push(()=>values.set(r.path,{...values.get(r.path),...structuredClone(v)}))};
  const result=await fn(tx);writes.forEach(w=>w());return result;
 }};
 const data={eventId,confirm:true,orders:[{id:orderId,revision:0,orderRevision:0,note:'',followupDate:'',items:[
  {id:'a',qty:0,confirmed:false,disposition:'replacement',shortageQty:2,...(immediate?{replacementDelivered:true}:{}),replacementItems:[{id:'rice',qty:2}]},
  {id:'b',qty:1,confirmed:true,disposition:'refund',shortageQty:1},
  {id:'c',qty:0,confirmed:false,disposition:'followup',shortageQty:0}]}]};
 const run=data=>pickupAdmin({db,orders:collection('bazaarOrders'),eventRef:doc('event'),archiveRef:doc('archive'),op:'pickupCommit',data,actor:'fixture',now:()=>at,fail});
 const tooMuch=structuredClone(data);tooMuch.orders[0].items[0].replacementItems[0].qty=5;
 await assert.rejects(run(tooMuch),{code:'failed-precondition'});assert.deepEqual(values.get(orderPath),order);
 const saved=await run(data);assert.equal(saved.shortageRequests,2);
 const changed=values.get(orderPath);
 assert.equal(changed.totalCents,1500);assert.deepEqual(changed.items.map(i=>[i.id,i.qty]),[['b',1],['c',2]]);
 assert.equal(changed.canceledItems,undefined);assert.equal(changed.partialRefundIds.length,2);
 const requests=changed.partialRefundIds.map(id=>values.get(orderPath+'/partialRefundRequests/'+id));
 assert.deepEqual(requests.map(r=>[r.resolution.disposition,r.estimatedCents]),[['replacement',1000],['refund',500]]);
 if(immediate){
  assert.equal(values.get(financialPath).replacementReservations.length,0);
  assert.equal(values.get(financialPath).losses[0].qty,2);
  assert.equal(values.get(financialPath).losses[0].amountCents,400);
  assert.equal(values.get(financialPath).losses[0].replacementRequestId,requests[0].id);
  assert.equal(requests[0].replacementDeliveredAt,at);assert.equal(requests[0].resolution.fulfilled,true);
  assert.equal(values.get(orderPath).replacementCents,undefined);
 }else assert.equal(values.get(financialPath).replacementReservations[0].items[0].qty,2);
 assert.equal(values.get(recordPath).items.find(i=>i.id==='b').qty,1);
 await assert.rejects(run(data),{code:'failed-precondition'});
});

test('actual receipts replace confirmed quantities; sale limits are never used as inventory',()=>{
 assert.equal(replacementStock([product],[],{})[0].available,null);
 const receipt={productId:'rice',qty:7,kind:'supplierShort'};
 const row=replacementStock([product],[purchase],{inventoryReceipts:[receipt]})[0];
 assert.equal(row.confirmedQty,10);assert.equal(row.receivedQty,7);assert.equal(row.available,1);assert.equal(row.source,'receipt');
 const zero=replacementStock([product],[purchase],{inventoryReceipts:[{...receipt,qty:0}]})[0];
 assert.equal(zero.receivedQty,0);assert.equal(zero.available,0);assert.equal(zero.balance,-6);
 const missing=replacementStock([product],[],{inventoryReceipts:[{...receipt,qty:8}]})[0];
 assert.equal(missing.confirmedQty,null);assert.equal(missing.available,2);
});
test('non-delivery is not silently restored; a physically accounted shortage is not deducted twice',()=>{
 const orders=[{id:orderId,shortageItems:[{id:'rice',qty:2}]}];
 const p={...product,soldQty:8},stock=(book)=>replacementStock([p],[purchase],book,'',orders)[0];
 assert.equal(stock({}).available,2);
 const receipt={productId:'rice',qty:9};
 const booked=stock({inventoryReceipts:[receipt]});
 assert.equal(booked.coveredShortageQty,1);assert.equal(booked.allocatedQty,7);assert.equal(booked.available,2);
 const lost=stock({inventoryReceipts:[receipt],losses:[{productId:'rice',qty:1,kind:'lost',orderId}]});
 assert.equal(lost.coveredShortageQty,2);assert.equal(lost.allocatedQty,6);assert.equal(lost.available,2);
 const unrelated=stock({inventoryReceipts:[receipt],losses:[{productId:'rice',qty:1,kind:'lost'}]});
 assert.equal(unrelated.coveredShortageQty,1);assert.equal(unrelated.available,1);
});

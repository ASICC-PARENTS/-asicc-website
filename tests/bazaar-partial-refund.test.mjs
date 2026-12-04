import {test} from 'node:test';
import assert from 'node:assert/strict';
import {balanceRefundRequest,partialRefundRequest,normalizeRefundAccount,publicRefundRequest} from '../firebase-functions-bazaar/bazaar/partial-refunds.mjs';
import {reviewAmount,resolveRefund,approvedRefund,openCandidate} from '../firebase-functions-bazaar/bazaar/refund-resolution.mjs';
import {orderPaymentSummary} from '../firebase-functions-bazaar/bazaar/order-payments.mjs';
import {renderOrderEmail} from '../firebase-functions-bazaar/bazaar/order-email.mjs';
const items=[{id:'rice',titleKo:'쌀',titleFr:'Riz',qty:1,priceCents:2300}];
const removed=[{id:'hotdog',titleKo:'비건 핫도그',titleFr:'Hot-dog végétalien',qty:2,priceCents:2000}];
const at='2026-11-27T12:00:00Z';
const original={id:'testorder1234567890',buyerToken:'a'.repeat(64),orderRef:'BZTEST01',eventId:'bazaar-test-refund',items:[...items,...removed],totalCents:6300,name:'Fixture',bankConfirmedAt:at,depositedCents:6300,refundedCents:0};
const change={revision:1,at,items,totalCents:2300,removed};
const valid={beneficiary:'Synthetic Account',iban:'FR1420041010050500013M02606',bic:'PSSTFRPPMON',confirm:true};
test('partial refund estimates are capped by actual unreserved funds and do not create refunds for unpaid orders',()=>{
 assert.equal(partialRefundRequest({...original,bankConfirmedAt:null,transferReportedAt:null,depositedCents:0},change),null);
 assert.equal(partialRefundRequest({...original,depositedCents:2300},change),null);
 const request=partialRefundRequest({...original,depositedCents:4300,reservedRefundCents:500},change);assert.equal(request.estimatedCents,1500);
 assert.equal(normalizeRefundAccount({...valid,confirm:false}),null);
 assert.equal(normalizeRefundAccount({...valid,bic:'BAD'}),null);
 assert.equal(normalizeRefundAccount({...valid,iban:'FR0012'}),null);
 assert.deepEqual(normalizeRefundAccount(valid),{beneficiary:valid.beneficiary,iban:valid.iban,bic:valid.bic});
});
function fixture({legacy=false,account=true,synthetic=false}={}){
 const order={...original,items,totalCents:2300,revision:1,email:'fixture@example.test'};
 const request=synthetic?balanceRefundRequest(order,at):{...partialRefundRequest(original,change),...(account?{account:normalizeRefundAccount(valid),status:'registered'}:{})};
 order.partialRefundIds=synthetic?[]:[request.id];
 const records=new Map([['order',order]]);
 const requestPath='order/partialRefundRequests/'+request.id,refundPath='order/refunds/'+request.id;
 if(!synthetic)records.set(requestPath,request);
 if(legacy){order.reservedRefundCents=4000;request.status='reserved';records.set(refundPath,{id:request.id,createdAt:at,status:'pending',createdBy:'customer-rib',amountCents:4000});}
 const doc=path=>({path,collection:name=>({doc:id=>doc(path+'/'+name+'/'+id)})});
 const db={runTransaction:async fn=>{
  const writes=[];const tx={get:async ref=>{assert.equal(writes.length,0,'Firestore reads precede writes');return {data:()=>structuredClone(records.get(ref.path))};},
   create:(ref,v)=>writes.push(()=>{assert.ok(!records.has(ref.path));records.set(ref.path,structuredClone(v));}),
   set:(ref,v)=>writes.push(()=>records.set(ref.path,structuredClone(v))),
   update:(ref,v)=>writes.push(()=>{assert.ok(records.has(ref.path));records.set(ref.path,{...records.get(ref.path),...structuredClone(v)});})};
  const result=await fn(tx);writes.forEach(write=>write());return result;
 }};
 const decide=(extra={})=>resolveRefund({db,ref:doc('order'),financialRef:doc('financial'),orderId:order.id,eventId:order.eventId,actor:'admin',at,
  loadStock:async()=>[{id:'rice',titleKo:'쌀',titleFr:'Riz',available:5,priceCents:2000,packQty:2,boxPriceTtcCents:1000}],
  fail:(code,message)=>{throw Object.assign(new Error(message),{code});},data:{requestId:request.id,action:'approve',orderRevision:1,reviewRevision:0,disposition:'refund',amountCents:4000,operator:'Fixture',reason:'Inventory shortage',confirm:true,...extra}});
 return {records,requestPath,refundPath,request,decide,order};
}
test('RIB registration alone is not approval; draft reserves nothing; approval is idempotent and only reserves actual refund',async()=>{
 const f=fixture();
 assert.equal(reviewAmount(f.order,f.request,null),4000);
 assert.equal(publicRefundRequest(f.order,f.request,null).status,'awaitingBalance');
 assert.ok(openCandidate(f.request,null));
 assert.ok(!JSON.stringify(publicRefundRequest(f.order,f.request,null)).includes(valid.iban));
 await f.decide({action:'draft'});
 assert.equal(f.records.has(f.refundPath),false);
 assert.equal(orderPaymentSummary(f.records.get('order')).reservedRefund,0);
 await assert.rejects(f.decide(),{code:'failed-precondition'});
 const approved=await f.decide({reviewRevision:1});
 assert.equal(approved.payment.reservedRefund,4000);
 assert.equal(approved.payment.refunded,0);
 assert.ok(approvedRefund(f.records.get(f.refundPath)));
 assert.equal(f.records.get(f.refundPath).iban,valid.iban);
 assert.equal(f.records.get(f.requestPath).resolution.status,'approved');
 await f.decide({reviewRevision:1});
 assert.equal(orderPaymentSummary(f.records.get('order')).reservedRefund,4000);
 assert.equal([...f.records.keys()].filter(k=>k.includes('/refunds/')).length,1);
});
test('internal decisions require consent, evidence and completion, preserve actual receipts and do not produce refund ledger entries',async()=>{
 for(const [disposition,field] of [['donation','donationCents'],['replacement','replacementCents'],['other','otherResolutionCents']]){
  const f=fixture({synthetic:true,account:false});
  await assert.rejects(f.decide({disposition}),{code:'invalid-argument'});
  const data={disposition,consent:true,fulfilled:true,evidence:'Customer agreement',replacementItems:[{id:'rice',qty:2}]};
  await f.decide({...data,action:'draft'});
  assert.equal(orderPaymentSummary(f.records.get('order')).internalResolved,0);
  const approved=await f.decide({...data,reviewRevision:1});
  assert.equal(approved.payment.internalResolved,4000);
  assert.equal(approved.payment.net,6300);assert.equal(approved.payment.refunded,0);assert.equal(approved.payment.refundDue,0);
  assert.equal(f.records.get('order')[field],4000);
  if(disposition==='replacement'){assert.equal(f.records.get('financial').losses[0].amountCents,1000);assert.equal(f.records.get('financial').replacementReservations.length,0);}
  assert.equal(f.records.has(f.refundPath),false);
  assert.equal(publicRefundRequest(f.records.get('order'),f.records.get(f.requestPath),null).status,'internal');
  await f.decide({reviewRevision:2,action:'reopen'});
  assert.equal(orderPaymentSummary(f.records.get('order')).refundDue,4000);
  assert.equal(f.records.get('order')[field],0);
  assert.ok(f.records.has(f.requestPath+'/resolutionHistory/3'));
 }
});
test('legacy automatic RIB reservation requires approval; can be promoted or released without duplication',async()=>{
 const f=fixture({legacy:true});
 assert.equal(approvedRefund(f.records.get(f.refundPath)),false);
 assert.equal(reviewAmount(f.order,f.request,f.records.get(f.refundPath)),4000);
 assert.equal((await f.decide()).payment.reservedRefund,4000);
 assert.equal(approvedRefund(f.records.get(f.refundPath)),true);
 const g=fixture({legacy:true});
 const result=await g.decide({disposition:'donation',consent:true,fulfilled:true,evidence:'Consent from customer'});
 assert.equal(result.payment.reservedRefund,0);assert.equal(result.payment.internalResolved,4000);
 assert.equal(g.records.get(g.refundPath).status,'void');assert.equal(approvedRefund(g.records.get(g.refundPath)),false);
});
test('bank approval requires RIB and finalized financial records cannot be changed',async()=>{
 const f=fixture({account:false});
 await assert.rejects(f.decide(),{code:'failed-precondition'});
 f.records.set('financial',{finalizedAt:at});
 await assert.rejects(f.decide({disposition:'refund',method:'cash'}),{code:'failed-precondition'});
 assert.equal(f.records.has(f.refundPath),false);
});
test('partial refund email uses bilingual change table and protected refund link; no account data',()=>{
 for(const lang of ['ko','fr']){
  const request=partialRefundRequest(original,change);
  const mail=renderOrderEmail({order:{...original,lang,items,totalCents:2300},type:'partialRefund',site:'https://test.example.test',event:{},testMode:true,
   change:{requestId:request.id,canceledItems:removed,estimatedCents:4000,previousTotalCents:6300},template:lang==='ko'?{introKo:'개별 문구'}:{introFr:'Texte personnalisé'}});
  assert.match(mail.subject,/\[TEST\]/);assert.ok(mail.text.includes(lang==='ko'?'비건 핫도그':'Hot-dog végétalien'));
  assert.ok(mail.text.includes(lang==='ko'?'개별 문구':'Texte personnalisé'));
  assert.ok(mail.text.includes(lang==='ko'?'변경된 주문내역':'Commande mise à jour'));
  assert.ok(mail.text.includes('/'+lang+'/bazaar/remboursement/?id='+original.id+'&request='+request.id+'#token='+original.buyerToken));
  assert.ok(!mail.text.includes(valid.iban));assert.match(mail.html,/40[,.]00/);
 }
});

test('balance requests include overpayment, historical correction, canceled orders and exclude zero balances',()=>{
 const paid={...original,items,totalCents:2300,originalTotalCents:6300,email:'fixture@example.test',canceledItems:removed};
 const request=balanceRefundRequest(paid,at);
 assert.equal(request.estimatedCents,4000);assert.equal(request.items.length,1);
 assert.equal(balanceRefundRequest({...paid,bankConfirmedAt:null},at),null);
 assert.equal(balanceRefundRequest({...paid,reservedRefundCents:4000},at),null);
 const canceled={...paid,canceledAt:at};
 const cancellation=balanceRefundRequest(canceled,at);
 assert.equal(cancellation.estimatedCents,6300);assert.equal(cancellation.totalCents,0);
 assert.equal(reviewAmount(canceled,cancellation,null),6300);
 assert.equal(publicRefundRequest(canceled,cancellation,null).currentItems.length,0);
 const overpaid={...paid,originalTotalCents:2300,canceledItems:[],depositedCents:2800};
 const excess=balanceRefundRequest(overpaid,at);
 assert.equal(excess.estimatedCents,500);assert.equal(excess.items.length,0);
 const rendered=renderOrderEmail({order:{...overpaid,lang:'ko'},type:'refundRequest',site:'https://test.example.test',change:{requestId:excess.id,estimatedCents:500,previousTotalCents:2300}});
 assert.match(rendered.text,/반환 필요액/);assert.match(rendered.html,/5[,.]00/);assert.ok(!rendered.text.includes('취소된 상품'));
});

test('unified manual kinds follow policy and hide the legacy refund alias',async()=>{
 const {mailKinds,manualMailKinds,policyMode}=await import('../worker/bazaar/mail-policy.mjs');
 const modes=Object.fromEntries(Object.keys(mailKinds).map(k=>[k,'manual']));
 assert.deepEqual(manualMailKinds({modes}),Object.keys(mailKinds).filter(k=>k!=='partialRefund'));
 assert.equal(manualMailKinds({modes:{...modes,receipt:'auto',confirmed:'off',partialRefund:'off'}}).includes('refundRequest'),false);
 assert.equal(policyMode({modes:{refundRequest:'off'}},'partialRefund'),'off');
});
test('reported but unconfirmed partial cancellation never sends a RIB link',()=>{
 const order={...original,bankConfirmedAt:null,transferReportedAt:at,items,totalCents:2300};
 for(const lang of ['ko','fr']){
  const mail=renderOrderEmail({order:{...order,lang},type:'partialRefund',site:'https://test.example.test',change:{requestId:'fixture',estimatedCents:4000,previousTotalCents:6300,canceledItems:removed,bankConfirmed:false}});
  assert.ok(!mail.text.includes('/bazaar/remboursement/'));
  assert.ok(mail.text.includes(lang==='ko'?'실제 입금이 확인되지 않았습니다':'Le virement n’est pas encore confirmé'));
 }
});

test('replacement plus cash difference: exact split, explicit separate approval, idempotency and safe reopening',async()=>{
 const f=fixture(),replacement={disposition:'replacement',replacementCreditCents:2000,replacementItems:[{id:'rice',qty:1}],consent:true,fulfilled:true,evidence:'Customer agreed to replacement and refund of EUR 20'};
 await f.decide({...replacement,action:'draft'});
 assert.equal(orderPaymentSummary(f.records.get('order')).refundDue,4000);
 assert.equal(f.records.get(f.requestPath).resolution.differenceRefundCents,2000);
 assert.equal(f.records.get('financial').replacementReservations.length,1);
 const result=await f.decide({...replacement,reviewRevision:1});
 assert.equal(result.payment.internalResolved,2000);
 assert.equal(result.payment.refundDue,2000);
 assert.equal(result.payment.reservedRefund,0);
 assert.equal(f.records.get('financial').losses.length,1);
 const differencePath='order/partialRefundRequests/'+result.differenceRequestId;
 const difference=f.records.get(differencePath);
 assert.equal(difference.estimatedCents,2000);assert.equal(difference.replacementDifference,true);
 assert.equal(difference.sourceReplacementRequestId,f.request.id);assert.equal(difference.items.length,0);
 assert.equal(difference.status,'registered');
 assert.equal(publicRefundRequest(f.records.get('order'),difference,null).estimatedCents,2000);
 assert.equal(f.records.get(f.requestPath).settlementCapCents,2000);
 assert.equal([...f.records.keys()].filter(k=>k.includes('/refunds/')).length,0);
 assert.equal((await f.decide({...replacement,reviewRevision:1})).differenceRequestId,result.differenceRequestId);
 assert.equal(f.records.get('order').partialRefundIds.length,2);
 await assert.rejects(f.decide({...replacement,requestId:difference.id,amountCents:2000}),{code:'invalid-argument'});
 const cash=await f.decide({requestId:difference.id,amountCents:2000,disposition:'refund',method:'cash'});
 assert.equal(cash.payment.reservedRefund,2000);assert.equal(cash.payment.refunded,0);
 assert.equal(f.records.get('order/refunds/'+difference.id).replacementDifference,true);
 await f.decide({action:'reopen',reviewRevision:2});
 assert.equal(reviewAmount(f.records.get('order'),f.records.get(f.requestPath),null),2000);
 await f.decide({...replacement,amountCents:2000,reviewRevision:3});
 assert.equal(f.records.get('order').partialRefundIds.length,2);
 assert.equal(f.records.get('financial').losses.length,1);
 assert.equal(orderPaymentSummary(f.records.get('order')).reservedRefund,2000);
});
test('higher priced or fully agreed replacements never create extra charges; invalid credits are rejected',async()=>{
 for(const qty of [1,3]){
  const f=fixture({account:false}),replacement={disposition:'replacement',replacementItems:[{id:'rice',qty}],consent:true,fulfilled:true,evidence:'Customer agreed to full replacement'};
  for(const amount of [0,4001,2000.5])await assert.rejects(f.decide({...replacement,replacementCreditCents:amount}),{code:'invalid-argument'});
  const result=await f.decide({...replacement,replacementCreditCents:4000});
  assert.equal(result.payment.internalResolved,4000);assert.equal(result.payment.additionalDue,0);assert.equal(result.payment.refundDue,0);
  assert.equal(result.differenceRequestId,null);assert.equal(f.records.get(f.requestPath).resolution.retailTotalCents,qty*2000);
 }
});
test('difference RIB notification never describes replacement as a cancellation',()=>{
 for(const lang of ['ko','fr']){
  const mail=renderOrderEmail({order:{...original,lang,items,totalCents:2300},type:'refundRequest',site:'https://test.example.test',event:{},change:{requestId:'a'.repeat(32),estimatedCents:2000,replacementDifference:true}});
  assert.ok(mail.subject.includes(lang==='ko'?'대체품 차액':'solde après remplacement'));
  assert.ok(!mail.text.includes(lang==='ko'?'취소된 상품':'Articles annulés'));
 }
});

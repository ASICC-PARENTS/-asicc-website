import {test} from 'node:test';
import assert from 'node:assert/strict';
import {balanceRefundRequest,partialRefundRequest,reservePartialRefund,normalizeRefundAccount,publicRefundRequest} from '../firebase-functions-bazaar/bazaar/partial-refunds.mjs';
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
test('confirmed bank payment + customer account is reserved once and never writes actual refund',()=>{
 const request={...partialRefundRequest(original,change),account:normalizeRefundAccount(valid),status:'registered'};
 const writes=[];const ref={collection:name=>({doc:id=>name+'/'+id})};
 const tx={create:(p,v)=>writes.push([p,v]),update:(p,v)=>writes.push([p,v])};
 const order={...original,items,totalCents:2300,reservedRefundCents:2000};
 const reserved=reservePartialRefund(tx,ref,order,request,null,at,2000);
 assert.equal(reserved,4000);assert.equal(writes.length,2);assert.equal(writes[0][1].amountCents,2000);assert.equal(writes[0][1].status,'pending');
 assert.equal(writes[0][1].iban,valid.iban);assert.equal(order.refundedCents,0);
 assert.equal(reservePartialRefund(tx,ref,order,request,writes[0][1],at,reserved),reserved);
 assert.equal(writes.length,2);
 const view=publicRefundRequest(order,request,writes[0][1]);
 assert.equal(view.status,'pending');assert.ok(!JSON.stringify(view).includes(valid.iban));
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
 const writes=[],ref={collection:name=>({doc:id=>name+'/'+id})},tx={create:(p,v)=>writes.push(v),update:(p,v)=>writes.push(v)};
 assert.equal(reservePartialRefund(tx,ref,canceled,{...cancellation,account:normalizeRefundAccount(valid)},null,at,0),6300);
 assert.equal(writes[0].status,'pending');assert.equal(publicRefundRequest(canceled,cancellation,null).currentItems.length,0);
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

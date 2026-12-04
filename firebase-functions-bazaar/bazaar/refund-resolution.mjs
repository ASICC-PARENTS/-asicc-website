import {readReplacementStock,normalizeReplacement,replacementText,reserveReplacement,approveReplacement,writeReplacementFinancial} from './replacement-stock.mjs';
import {createHash} from 'node:crypto';
import {orderPaymentSummary} from './order-payments.mjs';
import {balanceRefundRequest,partialRefundRef,normalizeRefundAccount} from './partial-refunds.mjs';

export const dispositionFields={donation:'donationCents',replacement:'replacementCents',other:'otherResolutionCents'};
export const approvedRefund=record=>!!record&&(record.createdBy!=='customer-rib'||!!record.approvedAt||record.status==='completed');
export const legacyReservation=record=>record?.status==='pending'&&!approvedRefund(record);
export const linkedRefundKey=request=>request.refundRecordId||request.id;
export const openCandidate=(request,refund)=>!!request&&!['superseded','resolved'].includes(request.status)&&
  request.resolution?.status!=='approved'&&(!refund||legacyReservation(refund)||refund.status==='void');
export function reviewAmount(order,request,refund){
 const p=orderPaymentSummary(order);
 return Math.max(0,Math.min(request.settlementCapCents??request.estimatedCents,p.refundDue-p.reservedRefund+(legacyReservation(refund)?refund.amountCents:0)));
}
export function balanceReviewCandidate(order,at){return balanceRefundRequest(order,at,{allowNoEmail:true});}
export async function readReviewRequests(tx,ref,order){
 return Promise.all((order.partialRefundIds||[]).map(async key=>{
  const request=(await tx.get(partialRefundRef(ref,key))).data();
  return {request,refund:request?(await tx.get(ref.collection('refunds').doc(linkedRefundKey(request)))).data():null};
 }));
}
export function reviewView(order,request,refund){
 const open=openCandidate(request,refund);
 return {supportsReplacementDifference:true,replacementDeliveredAt:request.replacementDeliveredAt||null,orderRevision:order.revision||0,reviewRevision:request.reviewRevision||0,
  availableCents:open?reviewAmount(order,request,refund):0,canReview:open&&!!order.bankConfirmedAt,
  resolution:request.resolution||null,legacyReservation:legacyReservation(refund),refundRecordId:refund&&approvedRefund(refund)?refund.id:null};
}
const trim=(v,max)=>typeof v==='string'?v.trim().slice(0,max+1):'';
const fingerprint=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

// All mutations are admin-only and run in the same transaction as the order and refund liability.
export async function resolveRefund({db,ref,orderId,financialRef,eventId,data,actor,at,fail,loadStock=readReplacementStock}){
 const key=String(data.requestId||''),action=data.action;
 if(!/^[a-f0-9]{32}$/.test(key)||!['draft','approve','reopen'].includes(action)||data.confirm!==true)
  fail('invalid-argument','처리 방식과 확인 여부를 확인해 주세요.');
 return db.runTransaction(async tx=>{
  const requestRef=partialRefundRef(ref,key);
  const [orderSnap,requestSnap,financial]=await Promise.all([tx.get(ref),tx.get(requestRef),tx.get(financialRef)]);
  const order=orderSnap.data();let request=requestSnap.data();
  if(!order||order.eventId!==eventId||order.id!==orderId||!order.bankConfirmedAt)fail('failed-precondition','입금 확인 주문을 선택하세요.');
  if(financial.data()?.finalizedAt)fail('failed-precondition','확정 결산을 정정 상태로 전환한 뒤 처리하세요.');
  const newRequest=!request;
  if(newRequest){
   const entries=await readReviewRequests(tx,ref,order);
   request=balanceReviewCandidate(order,at);
   if(!request||request.id!==key||entries.some(({request,refund})=>openCandidate(request,refund)))
    fail('failed-precondition','환불 검토 목록을 다시 불러와 주세요.');
  }
  if(request.eventId!==eventId||!newRequest&&!order.partialRefundIds?.includes(key))fail('not-found','처리 요청을 찾을 수 없습니다.');
  const ledgerRef=ref.collection('refunds').doc(linkedRefundKey(request));
  const refund=(await tx.get(ledgerRef)).data();
  const current=request.resolution||null,revision=request.reviewRevision||0,payment=orderPaymentSummary(order);
  const disposition=String(data.disposition||''),reason=trim(data.reason,500),operator=trim(data.operator,120),evidence=trim(data.evidence,500),replacement=trim(data.replacement,500);
  const method=String(data.method||'bank');
  const amount=data.amountCents;
  const decision={disposition,amountCents:amount,reason,operator,evidence,replacement,method,...(disposition==='replacement'?{replacementItems:data.replacementItems||[],...(data.replacementCreditCents!==undefined?{replacementCreditCents:data.replacementCreditCents}:{})}:{}),
   consent:data.consent===true,fulfilled:data.fulfilled===true};
  const account=data.iban||data.beneficiary?normalizeRefundAccount({...data,confirm:true}):request.account||null;
  const hash=fingerprint({action,decision,account:disposition==='refund'&&method==='bank'?account:null,revision:data.reviewRevision,orderRevision:data.orderRevision});
  if(request.reviewFingerprint===hash)return {requestId:key,payment,review:reviewView(order,request,refund),differenceRequestId:request.resolution?.differenceRefundRequestId||null};
  if((order.revision||0)!==data.orderRevision||revision!==data.reviewRevision)fail('failed-precondition','주문 또는 처리 내역이 변경됐습니다. 새로고침해 주세요.');
  const auditRef=requestRef.collection('resolutionHistory').doc(String(revision+1));
  const changes={reviewRevision:revision+1,reviewFingerprint:hash};
  const patch={};
  let differenceRequestId=null;
  if(action==='reopen'){
   if(!reason||reason.length>500||!operator||operator.length>120||current?.status!=='approved'||current.disposition==='refund')
    fail('failed-precondition','내부처리 정정 사유와 담당자를 확인하세요.');
   const field=dispositionFields[current.disposition];
   if(!field||!Number.isSafeInteger(order[field])||order[field]<current.amountCents)fail('failed-precondition','내부처리 장부가 일치하지 않습니다.');
   patch[field]=order[field]-current.amountCents;
   Object.assign(changes,{status:request.account?'registered':'awaitingAccount',resolution:current.replacementItems?.length?{...current,status:'draft',fulfilled:false,consent:false,reviewTotalCents:current.amountCents,replacementCreditCents:current.amountCents,differenceRefundCents:0,differenceRefundRequestId:null,at,by:actor}:null});
  }else{
   if(!openCandidate(request,refund))fail('failed-precondition','이미 처리되었거나 종료된 요청입니다.');
   if(!['refund','donation','replacement','other'].includes(disposition)||!Number.isSafeInteger(amount)||amount<=0||amount!==reviewAmount(order,request,refund)||
      reason.length>500||operator.length>120||evidence.length>500||replacement.length>500)
    fail('invalid-argument','현재 처리 가능 금액 및 처리 방식을 확인하세요.');
   if(request.replacementDifference&&disposition!=='refund')fail('invalid-argument','대체품 차액은 환불로 처리하세요.');
   if(disposition==='refund'&&!['bank','cash','other'].includes(method))fail('invalid-argument','환불 방식을 확인하세요.');
   if(action==='approve'&&(!reason||!operator))fail('invalid-argument','사유와 담당자는 필수입니다.');
   if(action==='approve'&&disposition!=='refund'&&(!decision.consent||!evidence||!decision.fulfilled||disposition==='replacement'&&!Array.isArray(data.replacementItems)))
    fail('invalid-argument','고객 동의·증빙 및 실제 내부처리 완료를 확인하세요. 대체 상품은 품목과 수량을 기록하세요.');
   if(action==='approve'&&disposition==='refund'&&method==='bank'&&!account)fail('failed-precondition','은행 환불을 승인하려면 확인된 RIB가 필요합니다.');
   if((data.iban||data.beneficiary)&&!account)fail('invalid-argument','예금주와 IBAN을 확인하세요.');
   const book=financial.data()||{eventId,revision:0,expenses:[],finalizedAt:null};
   let next=book;
   if(disposition!=='replacement'&&(book.losses||[]).some(l=>!l.voidedAt&&l.replacementRequestId===key))fail('failed-precondition','실제 전달한 대체품은 먼저 대체 정산으로 처리해 주세요. 잘못 기록된 경우 제품 손실 장부부터 정정하세요.');
   if(disposition==='replacement'){
    const credit=data.replacementCreditCents??amount;
    if(!Number.isSafeInteger(credit)||credit<=0||credit>amount)fail('invalid-argument','합의한 대체 인정액을 확인하세요.');
    const stock=await loadStock(tx,db,eventId,book,key);
    const replacementItems=normalizeReplacement(data.replacementItems,stock,fail);
    const delivered=(book.losses||[]).filter(l=>!l.voidedAt&&l.replacementRequestId===key);
    if(delivered.length&&(delivered.length!==replacementItems.length||replacementItems.some(i=>!delivered.some(l=>l.productId===i.id&&l.qty===i.qty))))fail('failed-precondition','이미 전달 기록된 대체품은 변경할 수 없습니다. 실제 손실 장부부터 확인해 주세요.');
    decision.replacementItems=replacementItems;
    decision.replacement=replacementText(replacementItems,credit);
    Object.assign(decision,{amountCents:credit,replacementCreditCents:credit,reviewTotalCents:amount,retailTotalCents:replacementItems.reduce((sum,i)=>sum+i.qty*i.priceCents,0),differenceRefundCents:amount-credit});
    next=action==='approve'?approveReplacement(book,key,order,replacementItems,{at,actor,reason,operator},fail):reserveReplacement(book,key,order.id,replacementItems);
   }else if(book.replacementReservations?.some(r=>r.requestId===key)){
    next=reserveReplacement(book,key,order.id,[]);
   }
   writeReplacementFinancial(tx,financialRef,book,next,at,actor);
   changes.resolution={...decision,status:action==='approve'?'approved':'draft',at,by:actor};
   if(action==='approve'){
    const legacy=legacyReservation(refund);
    if(disposition==='refund'){
     // Old auto-reservation is promoted, not duplicated. Voided records retain their own identifier and history.
     const ledgerId=refund&&!legacy?fingerprint([key,revision+1,'approval']).slice(0,32):linkedRefundKey(request);
     const record={id:ledgerId,eventId,kind:'balance',status:'pending',amountCents:amount,createdAt:legacy?refund.createdAt:at,
      createdBy:legacy?refund.createdBy:actor,approvedAt:at,approvedBy:actor,reason,operator,method,publicReason:'',note:evidence,
      beneficiary:method==='bank'?account.beneficiary:'',iban:method==='bank'?account.iban:'',bic:method==='bank'?account.bic||'':'',
      restoreStock:false,calculatedCents:request.settlementCapCents??request.estimatedCents,differenceReason:'',items:request.items,revision:request.revision,partialRefundRequestId:key,
      ...(request.pickupShortage?{pickupShortage:true}:{}),...(request.replacementDifference?{replacementDifference:true,sourceReplacementRequestId:request.sourceReplacementRequestId}:{})};
     if(legacy)tx.update(ledgerRef,record);
     else tx.create(ref.collection('refunds').doc(ledgerId),record);
     patch.reservedRefundCents=payment.reservedRefund+(amount-(legacy?refund.amountCents:0));
     Object.assign(changes,{status:'reserved',amountCents:amount,refundRecordId:ledgerId,...(method==='bank'?{account,accountUpdatedAt:request.accountUpdatedAt||at}:{})});
    }else{
     const field=dispositionFields[disposition],applied=decision.amountCents;patch[field]=(order[field]||0)+applied;
     if(disposition==='replacement'&&decision.differenceRefundCents>0){
      // Split the liability atomically: approved replacement credit + a separate, unapproved cash-refund request.
      const remaining=decision.differenceRefundCents;
      differenceRequestId=fingerprint([key,revision+1,'replacement-difference']).slice(0,32);
      const differenceReason='대체품 차액 환불 / Solde après remplacement';
      tx.create(partialRefundRef(ref,differenceRequestId),{id:differenceRequestId,eventId,revision:order.revision||0,createdAt:at,estimatedCents:remaining,
       previousTotalCents:request.previousTotalCents,totalCents:order.totalCents,items:[],balanceRequest:true,replacementDifference:true,sourceReplacementRequestId:key,
       status:request.account?'registered':'awaitingAccount',reason:differenceReason,...(request.account?{account:request.account,accountUpdatedAt:request.accountUpdatedAt||at}:{}),
       resolution:{status:'draft',disposition:'refund',amountCents:remaining,reason:differenceReason,at,by:actor}});
      // A reopened source may only settle its own portion, never the independent refund remainder.
      changes.settlementCapCents=applied;
      changes.resolution.differenceRefundRequestId=differenceRequestId;
     }
     if(legacy){patch.reservedRefundCents=payment.reservedRefund-refund.amountCents;tx.update(ledgerRef,{status:'void',voidAt:at,voidBy:actor,voidReason:'Internal resolution approved'});}
     Object.assign(changes,{status:'resolved',amountCents:applied});
    }
   }
  }
  if(newRequest)tx.create(requestRef,{...request,...changes});
  else tx.update(requestRef,changes);
  if(newRequest||differenceRequestId)patch.partialRefundIds=[...(order.partialRefundIds||[]),...(newRequest?[key]:[]),...(differenceRequestId?[differenceRequestId]:[])];
  tx.create(auditRef,{action,at,by:actor,reason,operator,before:current,after:changes.resolution??null,amountCents:current?.amountCents??amount??0});
  if(Object.keys(patch).length)tx.update(ref,patch);
  return {requestId:key,payment:orderPaymentSummary({...order,...patch}),reviewRevision:revision+1,differenceRequestId};
 });
}

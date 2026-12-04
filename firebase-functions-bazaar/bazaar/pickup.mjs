import {readReplacementStock,normalizeReplacement,replacementText,reserveReplacement,approveReplacement,writeReplacementFinancial} from './replacement-stock.mjs';
import {orderPaymentSummary} from './order-payments.mjs';
import {partialRefundRequest,partialRefundRef} from './partial-refunds.mjs';

export function pickupEligible(order){
  return !!(order?.bankConfirmedAt||order?.helloAssoCardPaidAt)&&!order.canceledAt&&orderPaymentSummary(order).additionalDue===0;
}
export function pickupOrderView(order,record){
  const delivered=new Map((record?.items||[]).map(row=>[row.id,row.qty]));
  const initial=new Map((order.originalItems||order.items||[]).map(item=>[item.id,item]));
  const current=new Map((order.canceledAt?[]:order.items||[]).map(item=>[item.id,item]));
  const historical=new Map((order.canceledItems||[]).map(item=>[item.id,item]));
  const shortages=new Map();
  for(const item of order.shortageItems||[]){const old=shortages.get(item.id);shortages.set(item.id,{...item,qty:(old?.qty||0)+item.qty});}
  const ids=[...new Set([...current.keys(),...initial.keys(),...historical.keys(),...shortages.keys(),...delivered.keys()])];
  const items=ids.map(id=>{
    const item=current.get(id)||initial.get(id)||historical.get(id)||shortages.get(id)||{titleKo:id};
    return {id,titleKo:item.titleKo,titleFr:item.titleFr||item.titleKo,original:initial.get(id)?.qty||0,ordered:current.get(id)?.qty||0,requested:(current.get(id)?.qty||0)+(shortages.get(id)?.qty||0),shortage:shortages.get(id)?.qty||0,delivered:delivered.get(id)||0};
  });
  const eligible=pickupEligible(order);
  const remaining=items.reduce((sum,item)=>sum+Math.max(0,item.ordered-item.delivered),0);
  const shortage=items.reduce((sum,item)=>sum+item.shortage,0);
  const received=items.reduce((sum,item)=>sum+item.delivered,0);
  const discrepancy=items.some(item=>item.delivered>item.ordered);
  const resolved=!!order.canceledAt&&!discrepancy;
  return {id:order.id,ref:order.orderRef,name:order.name,phoneLast4:String(order.phone||'').replace(/\D/g,'').slice(-4),phone:String(order.phone||''),email:String(order.email||''),buyerNote:order.pickupNote||'',eligible,discrepancy,resolved,orderRevision:order.revision??0,revision:record?.revision??0,items,remaining,received,shortage,status:discrepancy||(!eligible&&!resolved)?'blocked':remaining===0?'complete':received?'partial':'pending',note:record?.note||'',followupDate:record?.followupDate||'',updatedAt:record?.updatedAt||null};
}
export function pickupNext(order,old,input,actor,now,fail){
  const view=pickupOrderView(order,old);
  if(!view.eligible||view.discrepancy)fail('failed-precondition','주문 또는 전달 기록을 확인해 주세요.');
  if(input.revision!==view.revision||input.orderRevision!==view.orderRevision)fail('failed-precondition','다른 운영진이 주문 또는 수령 기록을 변경했습니다. 새로고침해 주세요.');
  if(!Array.isArray(input.items)||input.items.length!==view.items.filter(row=>row.ordered>row.delivered).length)fail('invalid-argument','남은 모든 상품 수량을 직접 입력해 주세요.');
  const quantities=new Map();
  for(const row of input.items){
    const item=view.items.find(item=>item.id===row?.id);
    if(!item||quantities.has(row.id)||!Number.isSafeInteger(row.qty)||row.qty<0||row.qty>item.ordered-item.delivered||row.qty>0&&row.confirmed!==true||row.shortageQty!==undefined&&(!Number.isSafeInteger(row.shortageQty)||row.shortageQty<0||row.shortageQty>item.ordered-item.delivered-row.qty))fail('invalid-argument','실제 전달 수량과 상품별 확인을 다시 확인해 주세요.');
    quantities.set(row.id,row.qty);
  }
  if(view.items.some(item=>item.ordered>item.delivered&&!quantities.has(item.id)))fail('invalid-argument','남은 모든 상품 수량을 입력해 주세요.');
  if(typeof input.note!=='string'||input.note.length>500||typeof input.followupDate!=='string'||input.followupDate&&!/^\d{4}-\d{2}-\d{2}$/.test(input.followupDate))fail('invalid-argument','비고 또는 후속 일정을 확인해 주세요.');
  return {eventId:order.eventId,orderId:order.id,revision:view.revision+1,orderRevision:view.orderRevision,items:view.items.map(item=>({id:item.id,qty:item.delivered+(quantities.get(item.id)||0)})),note:input.note.trim(),followupDate:input.followupDate,updatedAt:now,updatedBy:actor};
}

// Correction uses absolute quantities, never additive handover. Prior revisions stay intact.
export function pickupCorrection(order,old,input,actor,now,fail){
  const view=pickupOrderView(order,old);
  if(!view.eligible||!old)fail('failed-precondition','정정할 픽업 기록을 확인해 주세요.');
  if(input.revision!==view.revision||input.orderRevision!==view.orderRevision)fail('failed-precondition','주문 또는 픽업 기록이 변경되었습니다. 새로고침해 주세요.');
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  if(!reason||reason.length>500||!Array.isArray(input.items)||input.items.length!==view.items.length)fail('invalid-argument','정정 사유와 모든 상품의 실제 누적 전달 수량을 입력해 주세요.');
  const quantities=new Map();
  for(const row of input.items){
    const item=view.items.find(item=>item.id===row?.id);
    if(!item||quantities.has(row.id)||!Number.isSafeInteger(row.qty)||row.qty<0||row.qty>item.ordered||row.confirmed!==true)fail('invalid-argument','실제 전달 수량 및 상품별 확인을 다시 확인해 주세요.');
    quantities.set(row.id,row.qty);
  }
  if(typeof input.note!=='string'||input.note.length>500||typeof input.followupDate!=='string'||input.followupDate&&!/^\d{4}-\d{2}-\d{2}$/.test(input.followupDate))fail('invalid-argument','비고 또는 후속 일정을 확인해 주세요.');
  return {eventId:order.eventId,orderId:order.id,revision:view.revision+1,orderRevision:view.orderRevision,items:view.items.map(item=>({id:item.id,qty:quantities.get(item.id)})),note:input.note.trim(),followupDate:input.followupDate,updatedAt:now,updatedBy:actor,correctionReason:reason};
}

// A non-delivery credit may remove only explicitly selected undelivered quantities from billable fulfillment. Keep shortageItems as distinct order history.
export function validatePickupShortage(order,record,input,quantities,fail){
  const view=pickupOrderView(order,record);
  if(!record||!view.eligible||view.discrepancy||view.remaining<=0||input.pickupRevision!==view.revision||input.revision!==view.orderRevision)
    fail('failed-precondition','픽업 기록이 변경되었거나 미수령 수량이 없습니다. 다시 확인해 주세요.');
  if(input.restoreStock!==false||quantities.size!==(order.items||[]).length||order.items.some(item=>{const qty=quantities.get(item.id),line=view.items.find(row=>row.id===item.id);return !Number.isSafeInteger(qty)||qty<line.delivered||qty>line.ordered;})||!order.items.some(item=>quantities.get(item.id)<item.qty))
    fail('invalid-argument','실제 미수령 상품만 반환 대상으로 기록할 수 있습니다. 재고 복원은 허용되지 않습니다.');
  return view;
}

export async function pickupAdmin({db,orders,eventRef,archiveRef,op,data,actor,now,fail,authorize=async()=>{}}){
  const eventId=data.eventId;
  const records=db.collection('bazaarPickupRecords');
  function ensureEvent(active,archive){const event=active.data()||archive.data()?.event;if(!event||!['published','closed'].includes(event.status))fail('not-found','픽업 행사를 찾을 수 없습니다.');}
  if(op==='pickupList'){
    return db.runTransaction(async tx=>{
      await authorize(tx);
      const [active,archive,orderDocs,recordDocs]=await Promise.all([tx.get(eventRef),tx.get(archiveRef),tx.get(orders.where('eventId','==',eventId)),tx.get(records.where('eventId','==',eventId))]);
      ensureEvent(active,archive);
      const byId=new Map(recordDocs.docs.map(doc=>[doc.data().orderId,doc.data()]));
      const eligible=orderDocs.docs.map(doc=>doc.data()).filter(order=>pickupEligible(order)||byId.has(order.id));
      const result=await Promise.all(eligible.map(async order=>{
        const view=pickupOrderView(order,byId.get(order.id));
        if(order.revision>0&&order.canceledItems?.length&&!order.shortageItems?.length&&!order.canceledAt){
          const audit=(await tx.get(orders.doc(order.id).collection('corrections').doc(String(order.revision)))).data();
          if(audit?.pickupShortage===true&&!audit.shortageClassification) view.legacyShortage=true;
        }
        return view;
      }));
      const financial=(await tx.get(db.doc('bazaarEventFinancials/'+eventId))).data()||{};
      // Display actual handovers from the authoritative loss ledger, not a second editable copy.
      const substitutes=new Map();
      for(const loss of financial.losses||[])if(!loss.voidedAt&&loss.kind==='replacement'&&loss.replacementRequestId&&loss.orderId){
        const list=substitutes.get(loss.orderId)||[];
        list.push({id:loss.productId,titleKo:loss.titleKo,titleFr:loss.titleFr,qty:loss.qty});
        substitutes.set(loss.orderId,list);
      }
      for(const row of result)row.replacementDeliveries=substitutes.get(row.id)||[];
      return {orders:result,immediateReplacement:true,stock:financial.finalizedAt?[]:(await readReplacementStock(tx,db,eventId,financial,'',orderDocs.docs.map(doc=>doc.data()))).map(({id,titleKo,titleFr,priceCents,available,source})=>({id,titleKo,titleFr,priceCents,available,source}))};
    },{readOnly:true});
  }
  if(!['pickupCommit','pickupCorrect'].includes(op)||data.confirm!==true||!Array.isArray(data.orders)||data.orders.length<1||data.orders.length>12)fail('invalid-argument','최종 전달 확인이 필요합니다.');
  const ids=data.orders.map(row=>row?.id);
  if(ids.some(id=>typeof id!=='string'||!/^[a-zA-Z0-9]{15,40}$/.test(id))||new Set(ids).size!==ids.length)fail('invalid-argument','주문을 확인해 주세요.');
  return db.runTransaction(async tx=>{
    await authorize(tx);
    const refs=ids.map(id=>records.doc(id));
    const [active,archive,...snapshots]=await Promise.all([tx.get(eventRef),tx.get(archiveRef),...ids.map(id=>tx.get(orders.doc(id))),...refs.map(ref=>tx.get(ref))]);
    ensureEvent(active,archive);
    const updated=ids.map((id,index)=>{
      const order=snapshots[index].data(),old=snapshots[ids.length+index].data();
      if(!order||order.eventId!==eventId||old&&old.eventId!==eventId)fail('not-found','해당 행사 주문을 찾을 수 없습니다.');
      return (op==='pickupCorrect'?pickupCorrection:pickupNext)(order,old,data.orders[index],actor,now(),fail);
    });
    const plans=updated.map((record,index)=>{
      const order=snapshots[index].data(),input=data.orders[index],old=snapshots[ids.length+index].data();
      const view=pickupOrderView(order,old);
      const groups=new Map();
      for(const row of input.items){
        const line=view.items.find(i=>i.id===row.id);
        const remaining=line.ordered-record.items.find(i=>i.id===row.id).qty;
        const choice=row.disposition;
        if(choice!==undefined&&!['followup','refund','replacement'].includes(choice))fail('invalid-argument','미수령 처리 방식을 확인하세요.');
        if(choice==='followup'&&row.shortageQty>0||choice&&choice!=='followup'&&(!remaining||row.shortageQty!==remaining))fail('invalid-argument','미수령 수량과 처리 방식을 확인하세요.');
        if((row.replacementItems!==undefined||row.replacementDelivered!==undefined)&&choice!=='replacement')fail('invalid-argument','대체품 처리 방식을 선택하세요.');
        const qty=choice==='followup'?0:row.shortageQty||0;
        if(!qty)continue;
        if(!Number.isSafeInteger(qty)||qty<1||qty>remaining)fail('invalid-argument','미수령 수량을 확인하세요.');
        const key=choice==='replacement'?'replacement-'+row.id:'refund';
        const group=groups.get(key)||{kind:choice==='replacement'?'replacement':'refund',missing:new Map(),replacementItems:row.replacementItems,replacementDelivered:row.replacementDelivered===true};
        group.missing.set(row.id,qty);groups.set(key,group);
      }
      return {order,record,groups:[...groups.entries()]};
    });
    const financialRef=db.doc('bazaarEventFinancials/'+eventId);
    let financial,originalFinancial,stock;
    if(plans.some(p=>p.groups.length)){
      financial=originalFinancial=(await tx.get(financialRef)).data()||{eventId,revision:0,expenses:[],finalizedAt:null};
      if(financial.finalizedAt)fail('failed-precondition','결산 확정 후에는 운영진이 결산을 정정해야 합니다.');
      if(plans.some(p=>p.groups.some(([,g])=>g.kind==='replacement')))stock=await readReplacementStock(tx,db,eventId,financial);
    }
    const shortagePatches=plans.map(({order,record,groups},index)=>{
      if(!groups.length)return null;
      if(!order.bankConfirmedAt)fail('failed-precondition','입금 확인 주문의 미수령만 등록할 수 있습니다.');
      const reason=op==='pickupCorrect'?data.orders[index].reason.trim():'현장 제품 부족',revision=(order.revision||0)+1;
      const missing=new Map(groups.flatMap(([,g])=>[...g.missing]));
      const removed=order.items.filter(i=>missing.has(i.id)).map(i=>({...i,qty:missing.get(i.id)}));
      const items=order.items.map(i=>({...i,qty:i.qty-(missing.get(i.id)||0)})).filter(i=>i.qty>0);
      const totalCents=order.totalCents-removed.reduce((n,i)=>n+i.qty*i.priceCents,0);
      if(totalCents<0)fail('failed-precondition','기존 가격 정정과 미수령 금액을 확인해 주세요.');
      const payment=orderPaymentSummary(order);
      let balance=orderPaymentSummary({...order,totalCents}).refundDue-payment.reservedRefund;
      const requests=groups.map(([key,g])=>{
        const groupRemoved=removed.filter(i=>g.missing.has(i.id));
        const decrease=groupRemoved.reduce((n,i)=>n+i.qty*i.priceCents,0);
        const request=partialRefundRequest(order,{revision,at:record.updatedAt,items,totalCents:order.totalCents-decrease,removed:groupRemoved,pickupShortage:true,reason,group:groups.length===1?undefined:key});
        if(!request||request.estimatedCents>balance||request.estimatedCents!==decrease)fail('failed-precondition','반환 가능 금액을 확인해 주세요.');
        balance-=request.estimatedCents;
        request.totalCents=totalCents;
        if(g.kind==='replacement'){
          const replacementItems=normalizeReplacement(g.replacementItems,stock,fail);
          for(const i of replacementItems)stock.find(p=>p.id===i.id).available-=i.qty;
          financial=g.replacementDelivered?approveReplacement(financial,request.id,order,replacementItems,{at:record.updatedAt,actor,reason,operator:actor},fail):reserveReplacement(financial,request.id,order.id,replacementItems);
          if(g.replacementDelivered)request.replacementDeliveredAt=record.updatedAt;
          request.resolution={status:'draft',disposition:'replacement',amountCents:request.estimatedCents,replacementItems,replacement:replacementText(replacementItems,request.estimatedCents),reason,operator:'',evidence:'',method:'other',consent:false,fulfilled:g.replacementDelivered,at:record.updatedAt,by:actor};
        }else request.resolution={status:'draft',disposition:'refund',amountCents:request.estimatedCents,reason,at:record.updatedAt,by:actor};
        return request;
      });
      record.orderRevision=revision;
      return {order,requests,revision,items,totalCents,removed,reason,payment};
    });
    if(financial&&financial!==originalFinancial)writeReplacementFinancial(tx,financialRef,originalFinancial,financial,now(),actor);
    updated.forEach((record,index)=>{
      const change=shortagePatches[index];
      if(change){
        const {order,requests,revision,items,totalCents,removed,reason,payment}=change,ref=orders.doc(order.id);
        for(const request of requests)tx.create(partialRefundRef(ref,request.id),request);
        tx.create(ref.collection('corrections').doc(String(revision)),{revision,at:record.updatedAt,by:actor,reason,pickupRevision:record.revision,pickupShortage:true,shortageClassification:true,
          before:{items:order.items,totalCents:order.totalCents},after:{items,totalCents}});
        tx.update(ref,{items,totalCents,revision,modifiedAt:record.updatedAt,originalItems:order.originalItems||order.items,originalTotalCents:payment.original,depositedCents:payment.deposited,
          refundedCents:payment.refunded,shortageItems:[...(order.shortageItems||[]),...removed.map(i=>({...i,reason,revision}))],partialRefundIds:[...(order.partialRefundIds||[]),...requests.map(r=>r.id)],
          productHistoryIds:[...new Set([...(order.productHistoryIds||[]),...order.items.map(i=>i.id)])]});
      }
      tx.set(refs[index],record);
      tx.create(refs[index].collection('revisions').doc(String(record.revision)),record);
    });
    return {records:updated,shortageRequests:shortagePatches.reduce((n,p)=>n+(p?.requests.length||0),0)};
  });
}

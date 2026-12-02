import {orderPaymentSummary} from './order-payments.mjs';

export function pickupEligible(order){
  return !!order?.bankConfirmedAt&&!order.canceledAt&&orderPaymentSummary(order).additionalDue===0;
}
export function pickupOrderView(order,record){
  const delivered=new Map((record?.items||[]).map(row=>[row.id,row.qty]));
  const items=(order.items||[]).map(item=>({id:item.id,titleKo:item.titleKo,titleFr:item.titleFr||item.titleKo,ordered:item.qty,delivered:delivered.get(item.id)||0}));
  // Canceled quantities remain visible as historical lines, but never count as stock to hand over.
  const canceled=new Map();
  for(const item of order.canceledItems||[]){
    const row=canceled.get(item.id)||{id:item.id,titleKo:item.titleKo,titleFr:item.titleFr||item.titleKo,qty:0};
    row.qty+=item.qty;canceled.set(item.id,row);
  }
  const canceledItems=[...canceled.values()];
  const unmatchedDelivered=(record?.items||[]).filter(row=>row.qty>0&&!items.some(item=>item.id===row.id))
    .map(row=>({id:row.id,titleKo:canceled.get(row.id)?.titleKo||row.id,titleFr:canceled.get(row.id)?.titleFr||row.id,ordered:0,delivered:row.qty}));
  const eligible=pickupEligible(order);
  const remaining=items.reduce((sum,item)=>sum+Math.max(0,item.ordered-item.delivered),0);
  const received=items.reduce((sum,item)=>sum+item.delivered,0);
  const discrepancy=items.some(item=>item.delivered>item.ordered)||(record?.items||[]).some(item=>item.qty>0&&!items.some(row=>row.id===item.id));
  return {id:order.id,ref:order.orderRef,name:order.name,phoneLast4:String(order.phone||'').replace(/\D/g,'').slice(-4),phone:String(order.phone||''),email:String(order.email||''),buyerNote:order.pickupNote||'',eligible,discrepancy,orderRevision:order.revision??0,revision:record?.revision??0,items,canceledItems,unmatchedDelivered,lastCorrection:record?.lastCorrection||null,remaining,received,status:discrepancy?'blocked':order.canceledAt?'canceled':!eligible?'blocked':remaining===0?'complete':received?'partial':'pending',note:record?.note||'',followupDate:record?.followupDate||'',updatedAt:record?.updatedAt||null};
}
export function pickupNext(order,old,input,actor,now,fail){
  const view=pickupOrderView(order,old);
  if(!view.eligible||view.discrepancy)fail('failed-precondition','주문 또는 전달 기록을 확인해 주세요.');
  if(input.revision!==view.revision||input.orderRevision!==view.orderRevision)fail('failed-precondition','다른 운영진이 주문 또는 수령 기록을 변경했습니다. 새로고침해 주세요.');
  if(!Array.isArray(input.items)||input.items.length!==view.items.filter(row=>row.ordered>row.delivered).length)fail('invalid-argument','남은 모든 상품 수량을 직접 입력해 주세요.');
  const quantities=new Map();
  for(const row of input.items){
    const item=view.items.find(item=>item.id===row?.id);
    if(!item||quantities.has(row.id)||!Number.isSafeInteger(row.qty)||row.qty<0||row.qty>item.ordered-item.delivered||row.qty>0&&row.confirmed!==true)fail('invalid-argument','실제 전달 수량과 상품별 확인을 다시 확인해 주세요.');
    quantities.set(row.id,row.qty);
  }
  if(view.items.some(item=>item.ordered>item.delivered&&!quantities.has(item.id)))fail('invalid-argument','남은 모든 상품 수량을 입력해 주세요.');
  if(typeof input.note!=='string'||input.note.length>500||typeof input.followupDate!=='string'||input.followupDate&&!/^\d{4}-\d{2}-\d{2}$/.test(input.followupDate))fail('invalid-argument','비고 또는 후속 일정을 확인해 주세요.');
  return {eventId:order.eventId,orderId:order.id,revision:view.revision+1,orderRevision:view.orderRevision,items:view.items.map(item=>({id:item.id,qty:item.delivered+(quantities.get(item.id)||0)})),note:input.note.trim(),followupDate:input.followupDate,updatedAt:now,updatedBy:actor,...(old?.lastCorrection?{lastCorrection:old.lastCorrection}:{})};
}

// Absolute quantities, not increments. The original pickup revisions and customer order are preserved.
export function pickupCorrected(order,old,input,actor,at,fail){
  const view=pickupOrderView(order,old);
  if(!old||!view.eligible)fail('failed-precondition','입금 확인 및 기존 픽업 기록을 확인해 주세요.');
  if(input.revision!==view.revision||input.orderRevision!==view.orderRevision)
    fail('failed-precondition','다른 운영진이 주문 또는 수령 기록을 변경했습니다. 새로고침해 주세요.');
  const reason=typeof input.reason==='string'?input.reason.trim():'';
  if(!reason||reason.length>500)fail('invalid-argument','수령 수량 정정 사유를 입력해 주세요.');
  const lines=[...view.items,...view.unmatchedDelivered];
  if(!Array.isArray(input.items)||input.items.length!==lines.length)fail('invalid-argument','모든 상품의 실제 수령 수량을 확인해 주세요.');
  const quantities=new Map();
  for(const row of input.items){
    const line=lines.find(item=>item.id===row?.id);
    if(!line||quantities.has(row.id)||!Number.isSafeInteger(row.qty)||row.qty<0||row.qty>line.ordered)
      fail('invalid-argument','정정할 수령 수량을 확인해 주세요.');
    quantities.set(row.id,row.qty);
  }
  if(lines.every(item=>quantities.get(item.id)===item.delivered))fail('invalid-argument','변경된 수령 수량이 없습니다.');
  const record={...old,revision:view.revision+1,orderRevision:view.orderRevision,
    items:lines.map(item=>({id:item.id,qty:quantities.get(item.id)})),
    updatedAt:at,updatedBy:actor,lastCorrection:{reason,at}};
  // Keep the full before state in the immutable audit revision, never overwrite prior revisions.
  return {record,audit:{...record,action:'correct',reason,previousItems:old.items,previousRevision:view.revision}};
}

export async function pickupAdmin({db,orders,eventRef,archiveRef,op,data,actor,now,fail,authorize=async()=>{},requireOpenAccounting}){
  const eventId=data.eventId;
  const records=db.collection('bazaarPickupRecords');
  function ensureEvent(active,archive){const event=active.data()||archive.data()?.event;if(!event||!['published','closed'].includes(event.status))fail('not-found','픽업 행사를 찾을 수 없습니다.');}
  if(op==='pickupList'){
    return db.runTransaction(async tx=>{
      await authorize(tx);
      const [active,archive,orderDocs,recordDocs]=await Promise.all([tx.get(eventRef),tx.get(archiveRef),tx.get(orders.where('eventId','==',eventId)),tx.get(records.where('eventId','==',eventId))]);
      ensureEvent(active,archive);
      const byId=new Map(recordDocs.docs.map(doc=>[doc.data().orderId,doc.data()]));
      return {orders:orderDocs.docs.map(doc=>doc.data()).filter(order=>pickupEligible(order)||byId.has(order.id)).map(order=>pickupOrderView(order,byId.get(order.id)))};
    },{readOnly:true});
  }
  if(data.confirm!==true||!Array.isArray(data.orders)||data.orders.length<1||data.orders.length>12)fail('invalid-argument','최종 전달 확인이 필요합니다.');
  const ids=data.orders.map(row=>row?.id);
  if(ids.some(id=>typeof id!=='string'||!/^[a-zA-Z0-9]{15,40}$/.test(id))||new Set(ids).size!==ids.length)fail('invalid-argument','주문을 확인해 주세요.');
  return db.runTransaction(async tx=>{
    await authorize(tx);
    const refs=ids.map(id=>records.doc(id));
    const [active,archive,...snapshots]=await Promise.all([tx.get(eventRef),tx.get(archiveRef),...ids.map(id=>tx.get(orders.doc(id))),...refs.map(ref=>tx.get(ref))]);
    ensureEvent(active,archive);
    if(op==='pickupCorrect'){
      if(typeof requireOpenAccounting!=='function')fail('permission-denied','운영진만 수령 기록을 정정할 수 있습니다.');
      if(ids.length!==1)fail('invalid-argument','한 주문씩 수령 수량을 정정해 주세요.');
      await requireOpenAccounting(tx,eventId);
    }else if(op!=='pickupCommit')fail('invalid-argument','픽업 요청을 확인해 주세요.');
    const updated=ids.map((id,index)=>{
      const order=snapshots[index].data(),old=snapshots[ids.length+index].data();
      if(!order||order.eventId!==eventId||old&&old.eventId!==eventId)fail('not-found','해당 행사 주문을 찾을 수 없습니다.');
      if(op==='pickupCorrect')return pickupCorrected(order,old,data.orders[index],actor,now(),fail);
      return {record:pickupNext(order,old,data.orders[index],actor,now(),fail)};

    });
    updated.forEach(({record,audit},index)=>{
      tx.set(refs[index],record);
      tx.create(refs[index].collection('revisions').doc(String(record.revision)),audit||record);
    });
    return {records:updated.map(({record})=>record)};
  });
}

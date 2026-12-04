import {createHash} from 'node:crypto';
import {lossCost} from './event-losses.mjs';

// A confirmed PO is the starting quantity. A recorded delivery replaces it, never a sales limit.
// An explained shortage reduces the historical allocation only when the physical deficit has
// already been deducted from receipt or loss; an unexplained non-delivery remains unavailable.
export function replacementStock(products,purchases,financial={},excludeRequest='',orders=[]){
 const confirmed=purchases.filter(p=>p.confirmed);
 const sorted=[...products].sort((a,b)=>b.id.length-a.id.length);
 const ordered=new Map(),receipts=new Map((financial.inventoryReceipts||[]).map(r=>[r.productId,r]));
 const shortages=new Map(),linkedShortages=new Map();
 for(const order of orders)for(const item of order.shortageItems||[]){
  shortages.set(item.id,(shortages.get(item.id)||0)+item.qty);
  const key=order.id+':'+item.id;linkedShortages.set(key,(linkedShortages.get(key)||0)+item.qty);
 }
 for(const po of confirmed)for(const l of po.lines||[]){
  let p=sorted.find(p=>l.id===p.id||l.id?.startsWith(p.id+'-')&&/^-(k|n|u)-\d+-\d+$/.test(l.id.slice(p.id.length)));
  if(!p){
   const matches=sorted.filter(p=>p.supplier===po.vendor&&(p.titleKo===l.name||p.titleFr===l.name));
   if(matches.length===1)p=matches[0];
  }
  if(!p||!Number.isSafeInteger(l.qty)||l.qty<0)continue;
  const per=['BOX','박스'].includes(l.unit)?l.per:1;
  if(!Number.isSafeInteger(per)||per<1)continue;
  ordered.set(p.id,(ordered.get(p.id)||0)+l.qty*per);
 }
 return products.map(p=>{
  const confirmedQty=ordered.get(p.id)??(p.inventoryOnly?0:null), receipt=receipts.get(p.id);
  const receivedQty=receipt?.qty??confirmedQty;
  const known=Number.isSafeInteger(receivedQty)&&receivedQty>=0;
  const physicalLosses=(financial.losses||[]).filter(l=>!l.voidedAt&&l.productId===p.id);
  const ownLossQty=excludeRequest?physicalLosses.filter(l=>l.replacementRequestId===excludeRequest).reduce((n,l)=>n+l.qty,0):0;
  const lossQty=physicalLosses.reduce((n,l)=>n+l.qty,0);
  const ownReserved=(financial.replacementReservations||[]).filter(r=>r.requestId!==excludeRequest).flatMap(r=>r.items).filter(i=>i.id===p.id).reduce((n,i)=>n+i.qty,0);
  // Losses linked to non-delivery of the same original SKU are not a second order obligation.
  const linked=new Map();
  for(const l of physicalLosses.filter(l=>l.orderId&&['lost','misdelivery','damaged'].includes(l.kind))){
   const key=l.orderId+':'+p.id;linked.set(key,(linked.get(key)||0)+l.qty);
  }
  const explainedByLoss=[...linked].reduce((n,[key,qty])=>n+Math.min(qty,linkedShortages.get(key)||0),0);
  const explainedByReceipt=receipt&&confirmedQty!==null?Math.max(0,confirmedQty-receipt.qty):0;
  const covered=Math.min(shortages.get(p.id)||0,explainedByReceipt+explainedByLoss);
  const allocatedQty=Math.max(0,(p.soldQty||0)-covered);
  const balance=known?receivedQty-allocatedQty-lossQty+ownLossQty-ownReserved:null;
  const selectable=lossCost(p,1)!==null&&Number.isSafeInteger(p.retailCents)&&p.retailCents>=0;
  const available=selectable?(known?Math.max(ownLossQty,balance):ownLossQty||null):null;
  return {id:p.id,titleKo:p.titleKo||p.id,titleFr:p.titleFr||p.titleKo||p.id,supplier:p.supplier||'',priceCents:p.retailCents??null,boxPriceTtcCents:p.boxPriceTtcCents??null,packQty:p.packQty??null,
   available,source:receipt?'receipt':confirmedQty!==null?'purchase':'missing',confirmedQty,receivedQty,receipt:receipt||null,
   allocatedQty,coveredShortageQty:covered,lossQty,reservedQty:ownReserved,balance,inventoryOnly:p.inventoryOnly===true,selectable};
 });
}
export async function readReplacementStock(tx,db,eventId,financial,excludeRequest='',knownOrders){
 const [products,purchases,orderDocs]=await Promise.all([tx.get(db.collection('bazaarEventProjects/'+eventId+'/products')),tx.get(db.collection('bazaarPurchaseOrders').where('eventId','==',eventId)),knownOrders?null:tx.get(db.collection('bazaarOrders').where('eventId','==',eventId))]);
 return replacementStock(products.docs.map(d=>({...d.data(),id:d.id})),purchases.docs.map(d=>d.data()),financial,excludeRequest,knownOrders||orderDocs.docs.map(d=>d.data()));
}
export function normalizeReplacement(items,stock,fail){
 if(!Array.isArray(items)||!items.length||items.length>30||new Set(items.map(i=>i?.id)).size!==items.length)
  fail('invalid-argument','재고에서 대체 상품과 수량을 선택하세요.');
 return items.map(i=>{
  const p=stock.find(p=>p.id===i?.id);
  if(!p||!Number.isSafeInteger(i.qty)||i.qty<1||i.qty>10000||!Number.isSafeInteger(p.available)||i.qty>p.available)
   fail('failed-precondition','대체 상품 재고가 부족하거나 확인되지 않습니다. 다시 선택하세요.');
  return {id:p.id,titleKo:p.titleKo,titleFr:p.titleFr,qty:i.qty,priceCents:p.priceCents,boxPriceTtcCents:p.boxPriceTtcCents,packQty:p.packQty};
 });
}
export const replacementText=(items,amount)=>(items.map(i=>i.titleKo+' × '+i.qty).join(', ')+' · '+(amount/100).toFixed(2)+' €');
export function reserveReplacement(financial,requestId,orderId,items){
 // A previously delivered physical replacement remains a loss even when the financial approval is reopened.
 if(items?.length&&(financial.losses||[]).some(l=>!l.voidedAt&&l.replacementRequestId===requestId))items=[];
 return {...financial,replacementReservations:[...(financial.replacementReservations||[]).filter(r=>r.requestId!==requestId),...(items?.length?[{requestId,orderId,items}]:[])]};
}
export function approveReplacement(financial,requestId,order,items,{at,actor,reason,operator},fail){
 const linked=(financial.losses||[]).filter(l=>!l.voidedAt&&l.replacementRequestId===requestId);
 if(linked.length){
  if(linked.length!==items.length||items.some(i=>!linked.some(l=>l.productId===i.id&&l.qty===i.qty)))
   fail('failed-precondition','이미 전달 기록된 대체품은 변경할 수 없습니다. 실제 손실 장부부터 확인해 주세요.');
  return reserveReplacement(financial,requestId,order.id,[]);
 }
 if((financial.losses||[]).some(l=>!l.voidedAt&&!l.replacementRequestId&&l.orderId===order.id&&l.kind==='replacement'&&items.some(i=>i.id===l.productId)))
  fail('failed-precondition','해당 주문의 기존 대체품 손실 기록이 있습니다. 중복 기록되지 않도록 먼저 확인하세요.');
 const losses=items.map(i=>({id:createHash('sha256').update(requestId+':replacement:'+i.id+':'+at).digest('hex').slice(0,32),
  productId:i.id,titleKo:i.titleKo,titleFr:i.titleFr,qty:i.qty,boxPriceTtcCents:i.boxPriceTtcCents,packQty:i.packQty,amountCents:lossCost(i,i.qty),
  kind:'replacement',actualDate:at.slice(0,10),reason,operator,orderId:order.id,orderRef:order.orderRef,createdAt:at,createdBy:actor,replacementRequestId:requestId}));
 return {...reserveReplacement(financial,requestId,order.id,[]),losses:[...(financial.losses||[]),...losses]};
}
export function writeReplacementFinancial(tx,ref,original,next,at,actor){
 if(next===original)return;
 const financial={...next,revision:(original.revision||0)+1,updatedAt:at,updatedBy:actor};
 if(new TextEncoder().encode(JSON.stringify(financial)).length>800000)throw Object.assign(new Error('손실 및 대체품 기록 한도에 도달했습니다.'),{code:'resource-exhausted'});
 tx.set(ref,financial);
}

import {createHash} from 'node:crypto';
import {lossCost} from './event-losses.mjs';

// Prefer confirmed procurement quantities. Otherwise use the existing finite inventory limit;
// neither is a physical count, so actual stock must be checked before handover.
export function replacementStock(products,purchases,financial={},excludeRequest=''){
 const confirmed=purchases.filter(p=>p.confirmed);
 const sorted=[...products].sort((a,b)=>b.id.length-a.id.length);
 const received=new Map();
 for(const po of confirmed)for(const l of po.lines||[]){
  const p=sorted.find(p=>l.id===p.id||l.id?.startsWith(p.id+'-')&&/^-(k|n|u)-\d+-\d+$/.test(l.id.slice(p.id.length)));
  if(!p||!Number.isSafeInteger(l.qty)||l.qty<0)continue;
  const per=['BOX','박스'].includes(l.unit)?l.per:1;
  if(!Number.isSafeInteger(per)||per<1)continue;
  received.set(p.id,(received.get(p.id)||0)+l.qty*per);
 }
 return products.filter(p=>lossCost(p,1)!==null&&Number.isSafeInteger(p.retailCents)).map(p=>{
  const purchased=received.get(p.id),cap=p.limitMode==='box'?p.plannedBoxes*p.packQty:p.limitMode==='manual'?p.manualLimit:null;
  const total=purchased??(confirmed.some(po=>po.vendor===p.supplier)?null:cap);
  const ownLossQty=excludeRequest?(financial.losses||[]).filter(l=>!l.voidedAt&&l.productId===p.id&&l.replacementRequestId===excludeRequest).reduce((n,l)=>n+l.qty,0):0;
  const losses=(financial.losses||[]).filter(l=>!l.voidedAt&&l.productId===p.id&&(!excludeRequest||l.replacementRequestId!==excludeRequest)).reduce((n,l)=>n+l.qty,0);
  const reserved=(financial.replacementReservations||[]).filter(r=>r.requestId!==excludeRequest).flatMap(r=>r.items).filter(i=>i.id===p.id).reduce((n,i)=>n+i.qty,0);
  const available=Number.isSafeInteger(total)&&total>=0?Math.max(ownLossQty,total-(p.soldQty||0)-losses-reserved):ownLossQty||null;
  return {id:p.id,titleKo:p.titleKo||p.id,titleFr:p.titleFr||p.titleKo||p.id,priceCents:p.retailCents,boxPriceTtcCents:p.boxPriceTtcCents,packQty:p.packQty,available,source:purchased!==undefined?'purchase':'limit'};
 });
}
export async function readReplacementStock(tx,db,eventId,financial,excludeRequest=''){
 const [products,purchases]=await Promise.all([tx.get(db.collection('bazaarEventProjects/'+eventId+'/products')),tx.get(db.collection('bazaarPurchaseOrders').where('eventId','==',eventId))]);
 return replacementStock(products.docs.map(d=>({...d.data(),id:d.id})),purchases.docs.map(d=>d.data()),financial,excludeRequest);
}
export function normalizeReplacement(items,stock,fail){
 if(!Array.isArray(items)||!items.length||items.length>30||new Set(items.map(i=>i?.id)).size!==items.length)
  fail('invalid-argument','재고에서 대체 상품과 수량을 선택하세요.');
 return items.map(i=>{
  const p=stock.find(p=>p.id===i?.id);
  if(!p||!Number.isSafeInteger(i.qty)||i.qty<1||i.qty>10000||p.available===null||i.qty>p.available)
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

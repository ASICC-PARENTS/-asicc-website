import {createHash} from 'node:crypto';
import {orderIntakeState} from './order-intake.mjs';
import {readReplacementStock} from './replacement-stock.mjs';

export const receiptKinds=['receipt','supplierShort','supplierExtra','supplierReplacement','correction'];
const trim=(v,max)=>typeof v==='string'?v.trim().slice(0,max+1):'';
const qty=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000;
const cents=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000;
export async function saveInventoryReceipt({db,eventRef,archiveRef,financialRef,eventId,data,actor,at,fail}){
 const key=typeof data.requestId==='string'?data.requestId:'',reason=trim(data.reason,500),operator=trim(data.operator,120);
 const kind=data.kind,items=data.items,newItems=data.newItems||[],actualDate=data.actualDate;
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date(at));
 const parsedDate=new Date(String(actualDate)+'T00:00:00Z');
 if(!/^[a-f0-9]{32}$/.test(key)||data.confirm!==true||!receiptKinds.includes(kind)||typeof actualDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(actualDate)||!Number.isFinite(parsedDate.getTime())||parsedDate.toISOString().slice(0,10)!==actualDate||actualDate>day||!reason||reason.length>500||!operator||operator.length>120||
  !Array.isArray(items)||!Array.isArray(newItems)||items.length+newItems.length<1||items.length+newItems.length>100||
  new Set(items.map(i=>i?.id)).size!==items.length||items.some(i=>typeof i?.id!=='string'||!qty(i.qty))||newItems.length>10)
  fail('invalid-argument','입고 수량, 사유, 담당자를 확인하세요.');
 const fingerprint=createHash('sha256').update(JSON.stringify({kind,reason,operator,actualDate,items,newItems})).digest('hex');
 return db.runTransaction(async tx=>{
  const auditRef=financialRef.collection('inventoryReceipts').doc(key);
  const [active,archive,financial,existing]=await Promise.all([tx.get(eventRef),tx.get(archiveRef),tx.get(financialRef),tx.get(auditRef)]);
  const event=active.data()||archive.data()?.event,old=financial.data()||{eventId,revision:0,expenses:[],finalizedAt:null};
  if(!event||!['published','closed'].includes(event.status)||orderIntakeState(event)!=='closed'||old.finalizedAt)fail('failed-precondition','행사 또는 결산 정정 상태를 확인하세요.');
  if(existing.exists){if(existing.data().fingerprint!==fingerprint)fail('already-exists','같은 입고 기록 번호가 사용되었습니다.');return {revision:old.revision,replayed:true};}
  if((old.revision||0)!==data.revision)fail('failed-precondition','재고 또는 정산 장부가 변경되었습니다. 새로고침해 주세요.');
  const stock=await readReplacementStock(tx,db,eventId,old);
  const changes=[],newProducts=[];
  for(const row of items){
   const p=stock.find(p=>p.id===row.id);
   if(!p)fail('not-found','해당 행사 상품을 확인하세요.');
   if(p.receipt&&p.receivedQty===row.qty)continue;
   changes.push({productId:p.id,titleKo:p.titleKo,titleFr:p.titleFr,confirmedQty:p.confirmedQty,beforeQty:p.receivedQty,qty:row.qty,kind,reason,operator,actualDate,at,by:actor,requestId:key});
  }
  for(const [index,row] of newItems.entries()){
   const titleKo=trim(row?.titleKo,120),titleFr=trim(row?.titleFr,120),supplier=trim(row?.supplier,120);
   if(!titleKo||titleKo.length>120||!titleFr||titleFr.length>120||!supplier||supplier.length>120||
     !qty(row.qty)||row.qty<1||!cents(row.unitCostCents)||!cents(row.retailCents)||!['ambient','chilled','frozen'].includes(row.storage))
    fail('invalid-argument','추가 입고 상품의 이름, 실제 입고량과 개당 매입가를 확인하세요.');
   const duplicate=stock.some(p=>p.titleKo===titleKo||p.titleFr===titleFr)||newProducts.some(p=>p.titleKo===titleKo||p.titleFr===titleFr);
   if(duplicate)fail('invalid-argument','이미 행사에 등록된 상품은 기존 상품의 입고량을 수정하세요.');
   const id='stock-'+key.slice(0,24)+'-'+index;
   const p={id,titleKo,titleFr,supplier,storage:row.storage,packQty:1,boxPriceTtcCents:row.unitCostCents,retailCents:row.retailCents,
    purchaseUnit:'EA',limitMode:'manual',manualLimit:0,plannedBoxes:0,visible:false,inventoryOnly:true,soldQty:0,bazaarEventId:eventId,descriptionKo:'',descriptionFr:'',imageUrl:'',displayOrder:999+index};
   newProducts.push(p);
   changes.push({productId:id,titleKo,titleFr,confirmedQty:null,beforeQty:null,qty:row.qty,kind,reason,operator,actualDate,at,by:actor,requestId:key});
  }
  if(!changes.length)fail('invalid-argument','변경하거나 실제 입고를 확인할 상품이 없습니다.');
  if(kind==='supplierShort'&&changes.some(c=>c.beforeQty===null||c.qty>c.beforeQty))fail('invalid-argument','미입고는 수량을 줄이는 경우에만 선택하세요.');
  if(kind==='supplierExtra'&&changes.some(c=>c.beforeQty!==null&&c.qty<c.beforeQty))fail('invalid-argument','초과입고는 수량을 늘리는 경우에만 선택하세요.');
  if(kind==='supplierReplacement'&&(!changes.some(c=>c.beforeQty!==null&&c.qty<c.beforeQty)||!changes.some(c=>c.qty>(c.beforeQty??0))))
   fail('invalid-argument','대체 납품은 원래 상품 입고 감소와 대체 상품 입고 증가를 함께 기록하세요.');
  const ids=new Set(changes.map(c=>c.productId));
  const next={...old,revision:(old.revision||0)+1,inventoryReceipts:[...(old.inventoryReceipts||[]).filter(r=>!ids.has(r.productId)),...changes],updatedAt:at,updatedBy:actor};
  if(new TextEncoder().encode(JSON.stringify(next)).length>800000)fail('resource-exhausted','입고 기록 한도에 도달했습니다.');
  for(const {id,...p} of newProducts)tx.create(db.doc('bazaarEventProjects/'+eventId+'/products/'+id),p);
  tx.create(auditRef,{id:key,eventId,kind,reason,operator,actualDate,at,by:actor,revision:next.revision,changes,fingerprint});
  tx.set(financialRef,next);
  return {revision:next.revision,changes};
 });
}

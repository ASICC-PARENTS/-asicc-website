export const lossKinds=['lost','misdelivery','replacement','damaged','other'];
export const lossTotal=rows=>(rows||[]).filter(r=>!r.voidedAt).reduce((sum,r)=>sum+r.amountCents,0);
export function lossCost(product,qty){
 if(!product||!Number.isSafeInteger(qty)||qty<1||qty>10000||!Number.isSafeInteger(product.boxPriceTtcCents)||product.boxPriceTtcCents<0||!Number.isSafeInteger(product.packQty)||product.packQty<1)return null;
 return Math.round(product.boxPriceTtcCents*qty/product.packQty);
}
// All procurement costs already include the goods that were lost. Reclassify the loss from cost of goods to a separate line, never deduct twice.
export function profitWithLoss({sales,purchase,donation=0,other=0,expenses,loss}){
 const soldCost=purchase-loss;
 return {soldCost,gross:sales-soldCost,net:sales-soldCost-loss+donation+other-expenses};
}

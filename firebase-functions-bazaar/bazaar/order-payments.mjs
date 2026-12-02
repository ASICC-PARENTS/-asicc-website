export function orderPaymentSummary(order){
 const original=order.originalTotalCents??order.totalCents;
 // HelloAsso has already collected the card payment. A later transfer from
 // HelloAsso to the association is not a second customer payment.
 const cardPaid=order.helloAssoCardPaidAt?Math.max(0,order.helloAssoCardCents||0):0;
 const deposited=Math.max(order.depositedCents??(order.bankConfirmedAt?original:0),cardPaid);
 const refunded=order.refundedCents??0;
 const due=order.canceledAt?0:order.totalCents;
 const net=deposited-refunded;
 const donation=order.donationCents||0,replacement=order.replacementCents||0,otherResolution=order.otherResolutionCents||0;
 const internalResolved=donation+replacement+otherResolution;
 const refundDue=Math.max(0,net-due-internalResolved);
 const additionalDue=Math.max(0,due+internalResolved-net);
 const state=refundDue?'refund-due':additionalDue?(deposited?'additional-due':'unpaid'):
   refunded?(net===0?'refunded':'partially-refunded'):'paid';
 return {original,deposited,refunded,due,net,refundDue,additionalDue,state,donation,replacement,otherResolution,internalResolved,cardPaid,cardReceivable:0,
  overpayment:order.canceledAt?0:Math.max(0,net-internalResolved-Math.max(original,due+(order.shortageItems||[]).reduce((sum,item)=>sum+item.qty*item.priceCents,0))),
  settled:!order.canceledAt&&deposited>0&&additionalDue===0,reservedRefund:order.reservedRefundCents||0};
}

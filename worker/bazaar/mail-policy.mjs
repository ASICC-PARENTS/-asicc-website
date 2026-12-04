export const mailKinds = {receipt:'auto',confirmed:'auto',buyerCancel:'auto',adminCancel:'auto',reminderFinal:'manual',reminderOverdue:'manual',bulkCancel:'manual',pickup:'manual',other:'manual',orderChanged:'auto',additionalPayment:'auto',refundCompleted:'auto',partialRefund:'manual',refundRequest:'manual'};
export const mailKind = (type,order) => type==='cancel' ? (order.cancelReason==='buyer'?'buyerCancel':'adminCancel') : type;
export const reminderKinds=['reminderFinal','reminderOverdue'];
export const isReminderKind=kind=>reminderKinds.includes(kind);
export const refundKinds=['partialRefund','refundRequest'];
export const canonicalMailKind=kind=>refundKinds.includes(kind)?'refundRequest':kind;
export const policyMode = (policy,kind) => refundKinds.includes(kind)
  ? (refundKinds.some(key=>policy?.modes?.[key]==='off')?'off':'manual')
  : policy?.modes?.[kind] ?? mailKinds[kind];
export const manualMailKinds=policy=>Object.keys(mailKinds).filter(kind=>canonicalMailKind(kind)===kind&&policyMode(policy,kind)==='manual');
export function autoMailAllowed(policy,job,order){
  const kind=mailKind(job.type,order);
  if(job.mode==='manual')return policyMode(policy,kind)!=='off'&&(!policy?.enabledSince?.[kind]||job.requestedAt>=policy.enabledSince[kind]);
  if(isReminderKind(job.type)||['refundRequest','partialRefund'].includes(job.type))return false;
  if(!policy?.modes)return true;
  const since=policy.autoSince?.[kind];
  return policyMode(policy,kind)==='auto'&&(!since||(job.createdAt||job.dueAt||'')>=since);
}

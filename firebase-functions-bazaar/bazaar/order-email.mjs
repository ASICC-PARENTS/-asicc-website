import {displayIban} from './iban.mjs';
import {defaultPaymentHours,formatParisPickupTime,formatParisDateTime,formatParisPaymentDeadline,paymentGuidance,transferIdentification} from './payment-window.mjs';
import {orderTerms,pickupContact,pickupTerms} from './order-terms.mjs';

const palette={background:'#EFF2F5',white:'#FFFFFF',navy:'#233D55',text:'#334155',muted:'#64748B',
  line:'#E2E8F0',soft:'#F4F6F8',success:'#397653',pending:'#A25232',canceled:'#A04D4D'};
const font="'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',Arial,sans-serif";
const html=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const multiline=value=>html(value).replace(/\r?\n/g,'<br>');
const eur=cents=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format((cents??0)/100);
const table=(content,style='',attributes='')=>`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;${style}" ${attributes}>${content}</table>`;
const row=content=>'<tr>'+content+'</tr>';
const td=(content,style='',attributes='')=>`<td style="${style}" ${attributes}>${content}</td>`;
const paragraph=(text,style='')=>`<p class="${style.includes('font-size:')?'mail-small':'mail-copy'}" style="margin:0 0 9px;font-size:12px;line-height:1.45;${style}">${multiline(text)}</p>`;
const heading=(text,style='')=>`<h2 class="mail-heading" style="margin:0 0 9px;color:${palette.navy};font-size:15px;line-height:1.3;word-break:keep-all;${style}">${html(text)}</h2>`;
const section=(title,content)=>table(row(td((title?heading(title):'')+content,'padding:18px 0 0;','class="mail-section"')));
const panel=(content,background=palette.soft)=>table(row(td(content,'padding:10px;background:'+background+';','class="mail-panel"')));
const muted='color:'+palette.muted+';font-size:12px;';
const emphasis='font-size:18px;line-height:1.2;font-weight:700;color:'+palette.navy+';';
const referenceStyle='font-size:16px;line-height:1.2;font-weight:700;color:'+palette.navy+';white-space:nowrap;word-break:normal;overflow-wrap:normal;';

function parisPickup(value,lang,end){
  const time=Date.parse(value??'');
  if(!Number.isFinite(time))return [];
  const date=formatParisDateTime(value,lang,{dateOnly:true});
  const clock=end?formatParisPickupTime(value,end,lang):new Intl.DateTimeFormat(lang==='fr'?'fr-FR':'ko-KR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(time);
  return lang==='fr'?[['Date',date],['Heure de Paris',clock]]:[['수령 날짜',date],['시간 (파리)',clock]];
}

function facts(rows){
  return table(rows.map(([label,value,style=''])=>row(
    td(html(label),'padding:6px 6px 6px 0;vertical-align:top;word-break:keep-all;'+muted,'class="mail-fact-label" width="32%"')+
    td(multiline(value),'padding:6px 0;vertical-align:top;font-size:12px;line-height:1.45;overflow-wrap:break-word;word-break:normal;'+style,'class="'+(style.includes('white-space:nowrap')?'mail-reference':style.includes(emphasis)?'mail-amount':'mail-copy')+'"')
  )).join(''));
}

function productTable(items,labels,title){
  const style='padding:8px 3px;border-bottom:1px solid '+palette.line+';font-size:12px;line-height:1.45;';
  const th=(label,align,width='',quantity=false)=>`<th scope="col" class="mail-product-label${quantity?' mail-qty-label':''}" ${width} align="${align}" nowrap="nowrap" style="${style}${muted}text-align:${align};white-space:nowrap;word-break:keep-all;overflow-wrap:normal;${quantity?'min-width:36px;':''}">${html(label)}</th>`;
  return '<table class="mail-products" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;border-collapse:collapse;">'+
    '<thead>'+row(th(labels.name,'left','width="54%"')+th(labels.qty,'center','width="16%"',true)+th(labels.amount,'right','width="30%"'))+'</thead><tbody>'+
    items.map(item=>row(td(multiline(title(item)),style+'overflow-wrap:break-word;word-break:keep-all;','class="mail-product-name"')+
      td(html(item.qty),style+'text-align:center;white-space:nowrap;word-break:normal;overflow-wrap:normal;min-width:36px;','class="mail-product-qty" nowrap="nowrap"')+td(html(eur(item.priceCents*item.qty)),style+'text-align:right;white-space:nowrap;','class="mail-product-price"'))).join('')+
    '</tbody></table>';
}

function button(label,url,variant='primary'){
  const primary=variant==='primary', color=variant==='danger'?palette.canceled:palette.navy;
  return table(row(td(`<a href="${html(url)}" style="display:block;padding:13px 8px;font:700 14px/20px ${font};text-align:center;color:${primary?'#FFFFFF':color};text-decoration:none;mso-padding-alt:0;">${html(label)}</a>`,
    'border:1px solid '+color+';background:'+(primary?color:palette.white)+';border-radius:6px;mso-padding-alt:13px 8px;','align="center"')));
}

function actionTable({view,report,cancel}){
  if(!view&&!report&&!cancel)return '';
  const primary=report?button(...report):'';
  if(!cancel&&!report)return view?button(...view):'';
  if(!cancel)return primary+table(row(td(button(...view,'secondary'),'padding-top:10px;')));
  return primary+table(row(td(button(...view,'secondary'),'padding:10px 5px 0 0;','class="mail-button-col" width="50%"')+
    td(button(...cancel,'danger'),'padding:10px 0 0 5px;','class="mail-button-col" width="50%"')));
}

function mailLayout({lang,logoUrl,title,brand,body,footer,testNotice}){
  const header=td(`<img src="${html(logoUrl)}" width="160" height="59" alt="ASICC · 꾸르브부아 한국어 국제섹션 학부모협회" style="display:block;width:160px;max-width:100%;height:auto;margin:0 auto;border:0;color:#08254D;">
    <p class="mail-brand" style="margin:6px 0 0;color:#08254D;font-size:10px;line-height:1.4;word-break:keep-all;">${brand.map(html).join('<br>')}</p>`,
    'padding:12px 12px;text-align:center;background:#FFFFFF;','class="mail-header" align="center" bgcolor="#FFFFFF"');
  const ribbon=testNotice?row(td(paragraph(testNotice,'color:'+palette.pending+';font-size:11px;margin:0;'),
    'padding:8px 12px;background:#F9F2EA;text-align:center;')):'';
  const contents=table(row(header)+ribbon+row(td(body,'padding:12px;font-size:12px;line-height:1.45;','class="mail-content"'))+
    row(td(footer,'padding:14px 12px;background:'+palette.navy+';color:#FFFFFF;text-align:center;font-size:11px;line-height:1.45;')),
    'max-width:600px;background:#FFFFFF;color:'+palette.text+';font:12px/1.45 '+font+';width:100%;');
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${html(title)}</title><style>
    html,body,table,td,p,a{-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;text-size-adjust:100%}
    .mail-qty-label,.mail-product-qty{white-space:nowrap!important;word-break:keep-all!important;overflow-wrap:normal!important}
    @media only screen and (min-width:481px){
    .mail-content{padding:24px!important;font-size:14px!important;line-height:1.6!important}
    .mail-copy{font-size:14px!important}.mail-heading{font-size:18px!important}.mail-title{font-size:24px!important}
    .mail-reference{font-size:22px!important}.mail-amount{font-size:22px!important}
    .mail-panel{padding:16px!important}.mail-section{padding-top:24px!important}
    .mail-products td{font-size:14px!important;padding:10px 4px!important}}
    @media only screen and (max-width:480px){
    .mail-content{padding:10px!important;font-size:12px!important;line-height:1.45!important}
    .mail-copy{font-size:12px!important}.mail-small,.mail-product-label,.mail-fact-label{font-size:12px!important}
    .mail-brand{font-size:10px!important}
    .mail-title{font-size:17px!important}.mail-heading{font-size:15px!important}
    .mail-reference{font-size:16px!important;white-space:nowrap!important;word-break:normal!important;overflow-wrap:normal!important}
    .mail-amount{font-size:18px!important}
    .mail-panel{padding:10px!important}.mail-section{padding-top:16px!important}
    .mail-products td{font-size:12px!important;padding:7px 2px!important}
    .mail-products th{padding:7px 2px!important}
    .mail-qty-label,.mail-product-qty{min-width:36px!important;white-space:nowrap!important}
    .mail-button-col{display:block!important;width:auto!important;padding-left:0!important;padding-right:0!important}}
    </style></head>
    <body style="padding:0;margin:0;background:${palette.background};font-size:12px;line-height:1.45;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;text-size-adjust:100%;">
    ${table(row(td('<!--[if mso]><table role="presentation" align="center" width="600"><tr><td><![endif]-->'+
      contents+'<!--[if mso]></td></tr></table><![endif]-->','padding:10px 4px;','align="center" valign="top"')))}
    </body></html>`;
}

export function defaultMailCopy(type,lang){
  const t=(ko,fr)=>lang==='fr'?fr:ko;
  return ({
    receipt:[t('주문 접수 안내','Commande reçue'),t('바자회에 참여해 주셔서 감사합니다. 입금 확인 후 주문이 최종 확정됩니다.','Merci de participer au bazar. Votre commande sera confirmée après réception du virement.'),'pending'],
    reported:[t('송금 신고 접수','Virement signalé'),t('송금 신고가 접수되었습니다. 협회의 입금 확인을 기다려 주세요.','Votre signalement a été reçu. L’association doit encore confirmer la réception du paiement.'),'pending'],
    confirmed:[t('주문 확정 안내','Commande confirmée'),t('입금을 확인했습니다. 지정된 장소와 시간에 상품을 수령해 주세요.','Votre paiement a bien été reçu. Retrouvez ci-dessous les informations de retrait.'),'success'],
    reminder3:[t('송금 기한 안내','Rappel de paiement'),t('아직 송금 신고가 접수되지 않았습니다.','Votre virement n’a pas encore été signalé.'),'pending'],
    reminderFinal:[t('송금 기한 안내','Rappel de paiement'),t('송금 기한이 다가오고 있습니다. 송금 후 주문 페이지에서 알려 주세요.','La date limite approche. Une fois le virement effectué, signalez-le depuis votre commande.'),'pending'],
    reminderOverdue:[t('송금 기한 경과 및 입금 요청','Rappel de paiement – échéance dépassée'),t('송금 기한이 지났으나 현재까지 입금이 확인되지 않았습니다. 아직 송금하지 않으셨다면 아래 계좌로 가능한 한 빨리 송금해 주시기 바랍니다. 이미 송금하셨다면 중복 송금하지 마시고 협회에 주문번호와 송금일을 알려 주세요.','La date limite de virement est dépassée et nous n’avons pas encore pu confirmer la réception de votre paiement. Si vous n’avez pas encore effectué le virement, merci de le faire dans les meilleurs délais aux coordonnées bancaires ci-dessous. Si vous avez déjà payé, ne faites pas de second virement ; veuillez nous communiquer la référence de votre commande et la date du virement.'),'pending'],
    additionalPayment:[t('추가 입금 안내','Complément de paiement'),t('변경된 주문의 추가 송금 금액을 확인해 주세요.','Veuillez vérifier le complément à verser pour votre commande.'),'pending'],
    refundRequest:[t('환불 및 RIB 등록 안내','Remboursement et enregistrement du RIB'),t('주문 변경 또는 초과 입금으로 반환할 금액이 확인되었습니다. 차액 환불을 위해 계좌정보를 등록해 주세요.','Un solde est à vous rembourser à la suite d’une modification de commande ou d’un trop-perçu. Veuillez enregistrer vos coordonnées bancaires.'),'pending'],
    partialRefund:[t('주문 부분 취소 및 환불 안내','Annulation partielle et remboursement'),t('주문하신 상품 중 일부가 취소되었습니다. 이용에 불편을 드려 죄송합니다. 아래 변경된 주문내역을 확인해 주세요.','Une partie de votre commande a été annulée. Nous vous prions de nous excuser pour la gêne occasionnée. Veuillez vérifier la commande mise à jour.'),'pending'],
    orderChanged:[t('주문 변경 안내','Commande modifiée'),t('변경이 반영된 주문과 금액을 확인해 주세요.','Consultez les articles et le montant de votre commande mise à jour.'),'navy'],
    cancel:[t('주문 취소 안내','Commande annulée'),t('주문이 취소되었습니다. 문의가 있으면 협회에 연락해 주세요.','Votre commande a été annulée. Contactez l’association si vous avez une question.'),'canceled'],
    bulkCancel:[t('주문 취소 안내','Commande annulée faute de paiement'),t('기한 내 입금이 확인되지 않았습니다. 이미 송금했다면 협회에 주문번호와 송금일을 알려 주세요.','Le paiement n’a pas été confirmé à temps. Si vous avez déjà payé, communiquez à l’association la référence et la date du virement.'),'canceled'],
    refundPending:[t('환불 안내','Remboursement'),t('환불을 처리 중입니다.','Votre remboursement est en cours.'),'pending'],
    refundCompleted:[t('환불 안내','Remboursement'),t('환불 처리가 완료되었습니다.','Votre remboursement a été effectué.'),'success'],
    pickup:[t('상품 수령 안내','Retrait de votre commande'),t('아래 수령 일정과 준비물을 확인해 주세요.','Vérifiez la date, le lieu et les consignes de retrait ci-dessous.'),'success'],
    pickupCompleted:[t('상품 수령 완료','Commande retirée'),t('상품 수령이 완료되었습니다. 참여해 주셔서 감사합니다.','Votre retrait est enregistré. Merci d’avoir participé au bazar.'),'success'],
  })[type]||[t('바자회 안내','Informations sur la vente solidaire'),t('주문 관련 안내를 확인해 주세요.','Retrouvez les informations relatives à votre commande.'),'navy'];
}

export function renderOrderEmail({order,type,event={},template={},change={},site,canCancel=false,canReport=true,testMode=false,pilot=false}){
  const lang=order.lang==='fr'?'fr':'ko',t=(ko,fr)=>lang==='fr'?fr:ko;
  const eventName=t(event.nameKo,event.nameFr)||event.nameKo||event.nameFr||'';
  const [defaultTitle,introDefault,tone]=defaultMailCopy(type,lang);
  const shortage=['partialRefund','refundRequest'].includes(type)&&change.pickupShortage===true;
  const difference=['partialRefund','refundRequest'].includes(type)&&change.replacementDifference===true;
  const title=difference?t('대체품 차액 환불 안내','Remboursement du solde après remplacement'):shortage?t('미수령 상품 환불 안내','Remboursement des articles non remis'):t(template.subjectKo,template.subjectFr)||(type==='partialRefund'&&!order.bankConfirmedAt&&(change.bankConfirmed===false||order.transferReportedAt)?t('주문 부분 취소 및 변경 안내','Annulation partielle et modification'):defaultTitle);
  const intro=difference?t('합의한 대체품 제공 후 남은 차액에 대해 환불을 안내합니다.','Nous vous informons du remboursement du solde convenu après remplacement.'):shortage?t('주문하셨으나 현장에서 전달되지 못한 상품의 환불을 안내드립니다. 주문 취소가 아닌 미수령 환불입니다.','Nous vous informons du remboursement des articles commandés mais non remis. Il ne s’agit pas d’une annulation de votre commande.'):t(template.introKo,template.introFr)||introDefault;
  const subject=(testMode?'[TEST] ':'')+'[ASICC] '+title+' · '+order.orderRef;
  const testNotice=testMode?t('ASICC 테스트 — 검수 주문이며 송금할 필요가 없습니다.',
    'TEST ASICC — Commande de test. Aucun virement n’est nécessaire.'):'';
  const url=new URL('/'+lang+'/bazaar/commande/',site);
  url.searchParams.set('id',order.id);
  if(pilot)url.searchParams.set('pilot','1');
  url.hash='token='+encodeURIComponent(order.buyerToken);
  const anchor=focus=>url.href+'&focus='+focus;
  const viewLabels={
    receipt:[t('주문내역 확인하기','Voir ma commande')],
    confirmed:[t('확정 주문 확인하기','Voir ma commande confirmée')],
    reminder3:[t('주문내역 확인하기','Voir ma commande')],
    reminderFinal:[t('주문내역 확인하기','Voir ma commande')],
    reminderOverdue:[t('주문내역 확인하기','Voir ma commande')],
    additionalPayment:[t('추가 입금 내역 확인하기','Voir le complément à verser')],
    refundRequest:[t('주문내역 확인하기','Voir ma commande')],
    partialRefund:[t('변경된 주문내역 확인하기','Voir la commande mise à jour')],
    orderChanged:[t('변경내역 확인하기','Voir les modifications')],
    cancel:[t('취소내역 확인하기','Voir les détails de l’annulation')],
    buyerCancel:[t('취소내역 확인하기','Voir les détails de l’annulation')],
    adminCancel:[t('취소내역 확인하기','Voir les détails de l’annulation')],
    bulkCancel:[t('취소내역 확인하기','Voir les détails de l’annulation')],
    refundPending:[t('환불내역 확인하기','Voir mon remboursement')],
    refundCompleted:[t('환불내역 확인하기','Voir mon remboursement')],
    pickupCompleted:[t('확정 주문 확인하기','Voir ma commande confirmée')],
  };
  const view=viewLabels[type]?[viewLabels[type][0],url.href]:null;
  const receipt=type==='receipt';
  const reminders=['reminder3','reminderFinal','reminderOverdue'].includes(type);
  const balance=type==='additionalPayment';
  const pending=!(order.transferReportedAt||order.bankConfirmedAt||order.canceledAt);
  const report=pending&&(receipt||reminders)&&(type!=='reminderOverdue'||canReport)?[t('송금 완료 알리기','Signaler mon virement'),anchor('report')]:null;
  const cancel=report&&canCancel&&type!=='reminderOverdue'?[t('주문 취소하기','Annuler ma commande'),anchor('cancel')]:null;
  const notice=type==='other';
  const choice=field=>!notice||template.fields?.includes(field);
  const items=order.items||[];
  const productName=item=>t(item.titleKo||item.titleFr,item.titleFr||item.titleKo);
  const amountTitle=shortage?t('정산 대상 금액','Montant facturé'):t('총 주문 금액','Total de la commande');
  const paymentTitle=t('송금 정보','Coordonnées bancaires');
  const pickupTitle=t('상품 수령 안내','Retrait de la commande');
  const deadlineTitle=type==='reminderOverdue'?t('기존 송금 기한','Échéance initiale'):t('송금 마감','Date limite de virement');
  const deadline=formatParisPaymentDeadline(order.paymentDeadline||event.transferCutoff,lang);
  const plain=[...(testNotice?[testNotice,'']:[]),title,choice('event')?eventName:undefined,intro].filter(line=>line!==undefined);
  const body=[];
  const addFacts=(title,rows,boxed=true)=>{
    const visible=rows.filter(([,value])=>value!==undefined&&value!==null&&value!=='');
    if(!visible.length)return;
    body.push(section(title,boxed?panel(facts(visible)):facts(visible)));
    plain.push('',...(title?[title]:[]),...visible.map(([label,value])=>label+': '+value));
  };
  const addNotes=(title,lines,boxed=false)=>{
    if(!lines.length)return;
    const content=lines.map(line=>paragraph(line)).join('');
    body.push(section(title,boxed?panel(content):content));
    plain.push('',title,...lines);
  };

  body.push(`<div style="text-align:center;">
    <p style="margin:0 0 6px;color:${palette[tone]};font-size:17px;line-height:1;">${tone==='success'||receipt?'✓':tone==='canceled'?'×':'•'}</p>
    <h1 class="mail-title" style="margin:0 0 8px;color:${palette.navy};font-size:17px;line-height:1.25;word-break:keep-all;">${html(receipt&&!t(template.subjectKo,template.subjectFr)?t('주문이 접수되었습니다','Votre commande a été reçue'):title)}</h1>
    ${choice('event')&&eventName?paragraph(eventName,muted)+'<br>':''}${paragraph(intro)}</div>`);
  const state=type==='reported'?t('입금 확인 대기','Vérification du virement en attente')
    :type==='confirmed'?t('입금 확인 완료','Paiement confirmé')
    :type==='cancel'||type==='bulkCancel'?t('주문 취소','Commande annulée')
    :type==='refundPending'?t('환불 처리 중','Remboursement en cours')
    :type==='refundCompleted'?t('환불 완료','Remboursement effectué')
    :type==='pickupCompleted'?t('수령 완료','Commande retirée')
    :type==='reminderOverdue'?t('송금 기한 초과','Paiement en retard')
    :receipt||reminders||balance?t('송금 대기 중','En attente de virement'):'';
  if(choice('order')){
    const labels=[t('주문번호','Référence de commande'),t('주문자','Nom')];
    body.push(section('',panel(table(row(td(paragraph(labels[0],muted)+`<strong class="mail-reference" style="${referenceStyle}">${html(order.orderRef)}</strong>`,'vertical-align:top;padding-right:8px;','width="60%"')+
      td(paragraph(labels[1],muted)+`<strong class="mail-copy" style="font-size:12px;line-height:1.45;">${html(order.name)}</strong>`,'vertical-align:top;word-break:break-word;')))+
      (state?`<p class="mail-copy" style="margin:8px 0 0;color:${palette[tone]};font-size:12px;font-weight:700;">${html(state)}</p>`:''))));
    plain.push('',labels[0]+': '+order.orderRef,labels[1]+': '+order.name,...(state?[state]:[]));
  }
  if(['partialRefund','refundRequest'].includes(type)&&change.shortageItems?.length){
    const missing=change.shortageItems,label=t('미수령 상품','Articles non remis');
    body.push(section(label,productTable(missing,{name:t('상품명','Article'),qty:t('수량','Qté'),amount:t('금액','Montant')},productName)));
    plain.push('',label,...missing.map(i=>'• '+productName(i)+' × '+i.qty+' = '+eur(i.priceCents*i.qty)));
  }
  if(['partialRefund','refundRequest'].includes(type)&&change.canceledItems?.length){
    const canceled=change.canceledItems;
    const label=t('취소된 상품','Articles annulés');
    body.push(section(label,productTable(canceled,{name:t('상품명','Article'),qty:t('수량','Qté'),amount:t('금액','Montant')},productName)));
    plain.push('',label,...canceled.map(i=>'• '+productName(i)+' × '+i.qty+' = '+eur(i.priceCents*i.qty)));
  }
  if(choice('items')||choice('total')){
    const label=(shortage||difference)?t('정산 대상 상품','Articles facturés'):['partialRefund','refundRequest'].includes(type)?t('변경된 주문내역','Commande mise à jour'):type==='cancel'||type==='bulkCancel'?t('취소된 주문 내역','Articles annulés'):t('주문 내역','Votre commande');
    const list=choice('items')&&items.length?productTable(items,{name:t('상품명','Article'),qty:t('수량','Qté'),amount:t('금액','Montant')},productName):'';
    const total=choice('total')?panel(`<p class="mail-copy" style="margin:0;text-align:right;font-size:12px;line-height:1.45;">${html(amountTitle)}<br><strong class="mail-amount" style="${emphasis}">${html(eur(order.totalCents))}</strong></p>`):'';
    body.push(section(label,list+total));
    plain.push('',label,...(choice('items')?items.map(i=>'• '+productName(i)+' × '+i.qty+' = '+eur(i.priceCents*i.qty)):[]),
      ...(choice('total')?[amountTitle+': '+eur(order.totalCents)]:[]));
  }
  if(receipt&&order.pickupNote)addNotes(t('판매자에게 전달할 사항','Informations complémentaires pour le retrait'),[order.pickupNote],true);
  if(['orderChanged','partialRefund','refundRequest'].includes(type)&&Number.isFinite(change.previousTotalCents)&&change.previousTotalCents!==order.totalCents)
    addFacts(t('주문 금액 변경','Écart de montant'),[[t('이전 금액','Ancien total'),eur(change.previousTotalCents)],
      [t('차액','Différence'),eur(order.totalCents-change.previousTotalCents)]]);
  if(receipt||reminders||balance){
    const amount=balance?(change.amountCents??order.payment?.additionalDue??0):order.totalCents;
    const rows=[[balance?t('추가 송금액','Complément à verser'):t('송금 금액','Montant du virement'),eur(amount),emphasis],
      [t('수취인','Bénéficiaire'),event.beneficiary],[ 'IBAN',displayIban(event.iban)],
      [t('송금 메모','Libellé du virement'),order.orderRef,'background:#E7EEF4;'+referenceStyle],
      ...(!balance?[[deadlineTitle,deadline,'font-weight:700;color:'+palette.pending+';']]:[])];
    addFacts(paymentTitle,rows);
    const instruction=transferIdentification(lang);
    body.push(paragraph(instruction,muted+'margin-top:10px;'));
    plain.push(instruction);
  }else if(notice&&choice('deadline')){
    addFacts('',[[deadlineTitle,deadline]]);
  }
  if(type==='refundPending'||type==='refundCompleted'){
    addFacts(t('환불 정보','Détails du remboursement'),[
      [t('환불액','Montant remboursé'),Number.isFinite(change.amountCents)?eur(change.amountCents):''],
      [t('처리 상태','État'),state],
      [t('처리 일시','Date de traitement'),change.at?formatParisPaymentDeadline(change.at,lang):'']]);
  }
  if(type==='partialRefund'&&!order.bankConfirmedAt&&!change.bankConfirmed){
    const instruction=t('아직 실제 입금이 확인되지 않았습니다. 송금 전이라면 변경된 주문 금액을 송금해 주세요. 이미 송금하셨다면 입금 확인 후 필요한 경우 별도로 환불 안내를 드립니다.','Le virement n’est pas encore confirmé. Si vous n’avez pas payé, versez le nouveau montant. Si vous avez déjà payé, nous vous informerons après vérification si un remboursement est nécessaire.');
    body.push(paragraph(instruction));plain.push('',instruction);
  }else if(['partialRefund','refundRequest'].includes(type)&&change.requestId){
    const ribUrl=new URL('/'+lang+'/bazaar/remboursement/',site);
    ribUrl.searchParams.set('id',order.id);ribUrl.searchParams.set('request',change.requestId);
    if(pilot)ribUrl.searchParams.set('pilot','1');
    ribUrl.hash='token='+encodeURIComponent(order.buyerToken);
    addFacts(t('환불 안내','Remboursement'),[
      [t('실제 입금 확인액','Montant effectivement encaissé'),Number.isFinite(change.depositedCents)?eur(change.depositedCents):''],
      [t('기환불 금액','Déjà remboursé'),Number.isFinite(change.refundedCents)&&change.refundedCents>0?eur(change.refundedCents):''],
      [t('환불 처리 중 금액','Remboursement en cours'),Number.isFinite(change.reservedRefundCents)&&change.reservedRefundCents>0?eur(change.reservedRefundCents):''],
      [(type==='refundRequest'?t('반환 필요액','Montant à rembourser'):t('예상 환불액','Remboursement estimé')),eur(change.estimatedCents||0)],
      [t('상태','État'),order.bankConfirmedAt||change.bankConfirmed?t('계좌정보 등록 대기','Coordonnées bancaires en attente'):t('은행 입금 확인 대기','Virement à vérifier')]]);
    const instruction=type==='refundRequest'?t('아래 버튼에서 환불받으실 예금주명과 IBAN을 등록해 주세요. 계좌정보 확인 후 관리자가 환불을 진행합니다.','Enregistrez le titulaire du compte et votre IBAN ci-dessous. L’association effectuera le remboursement après vérification.'):t('실제 입금액을 확인한 후 환불이 필요한 차액을 확정합니다. 환불을 위해 아래 버튼에서 예금주명과 IBAN을 등록해 주세요.','Le remboursement sera déterminé après vérification du montant effectivement reçu. Veuillez enregistrer le titulaire du compte et votre IBAN via le bouton ci-dessous.');
    const label=t('환불 계좌정보 등록하기 (RIB)','Enregistrer mes coordonnées bancaires (RIB)');
    body.push(paragraph(instruction),section('',button(label,ribUrl.href)));
    plain.push('',instruction,label+': '+ribUrl.href);
  }
  const actions=actionTable({view,report,cancel});
  if(actions)body.push(section('',actions));
  for(const action of [report,view,cancel].filter(Boolean))plain.push('',action[0]+': '+action[1]);
  if(type==='reminderOverdue')addNotes(t('송금 시 유의사항','Conseils pour votre virement'),[
    t('신속한 입금 확인을 위해 즉시 계좌이체를 권장합니다.','Pour faciliter la confirmation de votre paiement, nous recommandons le virement instantané.'),
    canReport?t('송금 후 주문 페이지에서 송금 완료를 알려 주세요.','Une fois le virement effectué, signalez-le depuis votre page de commande.'):t('송금 후 협회에 주문번호와 송금일을 알려 주세요.','Après le virement, communiquez à l’association la référence de commande et la date du virement.')
  ],true);
  else if(receipt||reminders)addNotes(t('송금 시 유의사항','Conseils pour votre virement'),
    paymentGuidance(lang,order.paymentHours??event.paymentHours??defaultPaymentHours).slice(1,5),true);
  if(['receipt','confirmed','reminderFinal','pickup'].includes(type)||notice&&choice('pickup')){
    addFacts(pickupTitle,[...parisPickup(event.pickupAt,lang,event.pickupEndAt),[t('수령 장소','Lieu'),event.pickupPlace],
      [t('추가 안내','Informations complémentaires'),t(event.pickupKo||event.pickupFr,event.pickupFr||event.pickupKo)]],false);
    if(!notice)addNotes(pickupTerms[lang].title,[t('냉장·냉동 상품은 보냉 가방을 준비해 주세요.','Prévoyez un sac isotherme pour les produits réfrigérés ou surgelés.'),
      ...pickupTerms[lang].lines,pickupTerms[lang].contact+': '+pickupContact]);
  }
  if(['receipt','confirmed','reminderFinal','pickup'].includes(type))addNotes(orderTerms[lang].title,orderTerms[lang].lines);
  const together=t('함께 만들어 가는 ASICC 바자회','Ensemble, faisons vivre le bazar de l’ASICC');
  const purpose=t('바자회 수익금은 한국어 국제섹션 학생들의 교육·문화 활동과 학부모협회의 공익 활동에 사용됩니다.',
    'Les bénéfices du bazar soutiennent les activités éducatives et culturelles des élèves de la section internationale coréenne et les actions d’intérêt général de l’association.');
  body.push(section('',`<div style="text-align:center;border-top:1px solid ${palette.line};padding-top:18px;">${heading(together)}${paragraph(purpose,muted)}
    ${paragraph(t('여러분의 참여와 협조에 감사드립니다.','Merci pour votre participation.'),muted)}</div>`));
  plain.push('',together,purpose,t('문의','Contact')+': '+pickupContact,'www.asicc-parents.fr');
  const footer=`ASICC · Association loi 1901<br><a style="color:#FFFFFF;" href="mailto:${pickupContact}">${pickupContact}</a><br>
    <a style="color:#FFFFFF;" href="https://www.asicc-parents.fr">www.asicc-parents.fr</a>`;
  const logoUrl=new URL('/bazaar-email-wordmark.png',site).href;
  return {subject,text:plain.join('\n'),html:mailLayout({lang,logoUrl,title,body:body.join(''),footer,testNotice,
    brand:['Association de la Section Internationale Coréenne à Courbevoie']})};
}

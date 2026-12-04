import './pickup.css';
import {renderPickupInventory} from './pickup-inventory.js';
import {replacementPicker,bindReplacementPicker,readReplacementPicker} from './replacement-picker.js';

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function mountPickup(root,{request,eventId,fr,guest=false,guestUrl='',onLogout,onOrderCorrection,operator=''}){
 const t=(ko,french)=>fr?french:ko,e=escape;
 let stock=[],stockLinked=false,immediateReplacement=false,rows=[],selected=new Set(),tab='orders',query='',filter='all',sort='name-asc',working=false,editor=null,issue='',success='',last='',timer,accessOpen=false,access=null,accessHours=24,accessBusy=false,password='',customPin='';
 const activeGuestUrl=()=>access?.linkKey?guestUrl+'#key='+encodeURIComponent(access.linkKey):guestUrl;
 const buyerNote=r=>r.buyerNote?'<div class="pickup-buyer-note"><strong>'+t('⚠ 고객 요청사항','⚠ Demande du client')+'</strong><p>'+e(r.buyerNote)+'</p></div>':'';
 const label=status=>({pending:t('미수령','À retirer'),partial:t('부분 수령','Partiel'),complete:t('전달 완료','Remis'),blocked:t('확인 필요','À vérifier')}[status]);
 const statuses=()=>rows.reduce((x,r)=>(x[r.status]++,x),{pending:0,partial:0,complete:0,blocked:0});
 // Final confirmed order includes any non-delivery credits; keep actual delivery discrepancies visible.
 const finalQty=i=>i.requested??i.ordered;
 const pickupRelevant=i=>finalQty(i)>0||i.delivered>0;
 const productRows=()=>{
  const map=new Map();
  for(const row of rows.filter(r=>r.eligible||r.resolved))for(const item of row.items.filter(pickupRelevant)){
   const p=map.get(item.id)||{name:fr?item.titleFr:item.titleKo,ordered:0,received:0,shortage:0,remaining:0};
   p.ordered+=finalQty(item);p.shortage+=item.shortage||0;p.received+=item.delivered;p.remaining+=Math.max(0,item.ordered-item.delivered);map.set(item.id,p);
  }
  return [...map.values()].sort((a,b)=>a.name.localeCompare(b.name));
 };
 const button=(action,label,cls='neutral',extra='')=>'<button type="button" class="btn '+cls+'" data-pickup-action="'+action+'" '+extra+'>'+e(label)+'</button>';
 const phoneKey=value=>{let n=String(value||'').replace(/\D/g,'');if(n.startsWith('0033'))n='0'+n.slice(4);else if(n.length===11&&n.startsWith('33'))n='0'+n.slice(2);return n;};
 const emailKey=value=>String(value||'').trim().toLowerCase();
 const canPickup=r=>r.eligible&&!r.discrepancy&&r.status!=='complete';
 const canCorrect=r=>!guest&&r.eligible&&r.revision>0;
 const canShortage=r=>!guest&&r.eligible&&!r.discrepancy&&r.revision>0&&r.remaining>0;
 const itemName=i=>e(fr?i.titleFr:i.titleKo);
 const itemTable=r=>'<div class="pickup-quantity-table"><table><thead><tr>'+[t('상품','Produit'),t('최종 주문','Commande finale'),t('전달','Remis'),t('미수령 처리','Non-remis à traiter'),t('수령 대기','À retirer')].map(x=>'<th scope="col">'+x+'</th>').join('')+'</tr></thead><tbody>'+r.items.filter(pickupRelevant).map(i=>'<tr><th scope="row">'+itemName(i)+'</th><td>'+finalQty(i)+'</td><td>'+i.delivered+'</td><td>'+((i.shortage||0)?'<strong class="shortage-qty">'+i.shortage+'</strong>':'0')+'</td><td><strong class="'+(i.ordered===i.delivered?'done':'')+'">'+Math.max(0,i.ordered-i.delivered)+'</strong></td></tr>').join('')+'</tbody></table></div>';
 const replacementSummary=r=>r.replacementDeliveries?.length?'<div class="notice"><strong>'+t('실제 전달한 대체품 (재고 차감 완료)','Remplacements effectivement remis (stock déduit)')+'</strong><p>'+r.replacementDeliveries.map(i=>itemName(i)+' × '+i.qty).join(' · ')+'</p></div>':'';
 const contactKey=r=>sort.startsWith('phone')?phoneKey(r.phone):sort.startsWith('email')?emailKey(r.email):'';
 const matches=r=>([r.name,r.ref,r.phoneLast4,r.phone,r.email].join(' ').toLowerCase().includes(query.trim().toLowerCase())||(/^[+\d\s().-]+$/.test(query.trim())&&phoneKey(r.phone).includes(phoneKey(query))))&&(filter==='all'||(filter==='open'?['pending','partial'].includes(r.status):r.status===filter));
 const sortOptions=[['name-asc',t('이름 가나다순','Nom A–Z')],['name-desc',t('이름 역순','Nom Z–A')],['ref-asc',t('주문번호 오름차순','Référence croissante')],['ref-desc',t('주문번호 내림차순','Référence décroissante')],['qty-desc',t('남은 수량 많은 순','Quantité restante décroissante')],['qty-asc',t('남은 수량 적은 순','Quantité restante croissante')],['phone-asc',t('전화번호 오름차순 · 묶음','Téléphone croissant · groupé')],['phone-desc',t('전화번호 내림차순 · 묶음','Téléphone décroissant · groupé')],['email-asc',t('이메일 오름차순 · 묶음','E-mail A–Z · groupé')],['email-desc',t('이메일 내림차순 · 묶음','E-mail Z–A · groupé')]];
 const orderedRows=()=>rows.filter(matches).sort((a,b)=>{
  const cmp=(x,y)=>String(x??'').localeCompare(String(y??''),fr?'fr':'ko',{numeric:true,sensitivity:'base'});
  if(sort==='qty-desc'||sort==='qty-asc')return (sort==='qty-desc'?b.remaining-a.remaining:a.remaining-b.remaining)||cmp(a.name,b.name)||cmp(a.ref,b.ref);
  if(sort.startsWith('phone')||sort.startsWith('email')){const x=contactKey(a),y=contactKey(b);return (!x)-(!y)||(sort.endsWith('desc')?-1:1)*cmp(x,y)||cmp(a.ref,b.ref);}
  const key=sort.startsWith('ref')?'ref':'name';return (sort.endsWith('desc')?-1:1)*cmp(a[key],b[key])||cmp(a.ref,b.ref);
 });
 const displayDate=value=>value?new Date(value).toLocaleTimeString(fr?'fr-FR':'ko-KR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'}):'—';
 function table(){
  const ps=productRows();
  return '<div class="sheet"><table><thead><tr><th>'+t('상품명','Produit')+'</th><th>'+t('최종 주문','Commande finale')+'</th><th>'+t('전달','Remis')+'</th><th>'+t('미수령 처리','Non-remis à traiter')+'</th><th>'+t('수령 대기','À retirer')+'</th></tr></thead><tbody>'+ps.map(p=>'<tr><td>'+e(p.name)+'</td><td>'+p.ordered+'</td><td>'+p.received+'</td><td>'+p.shortage+'</td><td><b>'+p.remaining+'</b></td></tr>').join('')+'</tbody></table></div>';
 }
 function cards(){
  const list=orderedRows();
  const card=r=>'<article class="pickup-card"><div class="pickup-card-head"><label><input type="checkbox" data-pickup-select="'+e(r.id)+'" '+(selected.has(r.id)?'checked ':'')+(!r.eligible||r.discrepancy||r.status==='complete'?'disabled':'')+'><b>'+e(r.name)+'</b></label><span class="pickup-state '+r.status+'">'+e(r.resolved?t('취소 처리','Annulée'):r.status==='complete'&&r.shortage?t('미수령 처리 등록','Traitement du non-remis enregistré'):r.status==='complete'&&r.items.some(i=>(i.original??i.ordered)>i.ordered)?t('픽업·취소 처리 완료','Retrait / annulation finalisés'):label(r.status))+'</span></div><div class="pickup-reference">'+e(r.ref)+' · ☎ •••• <b>'+e(r.phoneLast4)+'</b></div>'+(sort.startsWith('phone')?'<div class="pickup-contact">'+e(r.phone||t('전화번호 없음','Sans téléphone'))+'</div>':sort.startsWith('email')?'<div class="pickup-contact">'+e(r.email||t('이메일 없음','Sans e-mail'))+'</div>':'')+ '<div class="pickup-total"><span>'+t('실제 수령 / 최종 주문','Remis / commandés')+'</span><strong>'+r.received+' / '+(r.items.reduce((sum,i)=>sum+finalQty(i),0))+'</strong><small>'+t('수령 대기','À retirer')+' '+r.remaining+' · '+t('현장 미수령','Non remis')+' '+(r.shortage||0)+'</small></div>' +itemTable(r)+replacementSummary(r)+buyerNote(r)+(r.note?'<p>'+e(r.note)+'</p>':'')+(r.followupDate?'<p>'+t('재수령 예정','Prochain retrait')+': '+e(r.followupDate)+'</p>':'')+(canPickup(r)?button('start-one',t('이 주문 전달 처리','Traiter cette commande'),'primary','data-pickup-id="'+e(r.id)+'"'):'')+(!guest?'<div class="pickup-card-actions">'+(canCorrect(r)?button('correct-one',t('픽업 내역 수정','Corriger le retrait'),'neutral','data-pickup-id="'+e(r.id)+'"'):'')+(r.legacyShortage?button('reclassify-shortage',t('미수령으로 분류 정정','Reclasser en non-remis'),'neutral','data-pickup-id="'+e(r.id)+'"'):'')+(canShortage(r)?button('shortage-one',t('미수령 환불 요청','Demander le remboursement du non-remis'),'danger','data-pickup-id="'+e(r.id)+'"'):'')+'</div>':'')+'</article>';
  let html;
  if(sort.startsWith('phone')||sort.startsWith('email')){
   const groups=new Map();
   for(const row of list){const key=contactKey(row)||'missing:'+row.id;const group=groups.get(key)||[];group.push(row);groups.set(key,group);}
   html='<div class="pickup-groups">'+[...groups.values()].map(group=>{
    const key=contactKey(group[0]);const available=group.filter(canPickup);
    if(group.length===1||!key)return '<div class="pickup-cards">'+group.map(card).join('')+'</div>';
    return '<section class="pickup-group"><div class="pickup-group-head"><div><b>'+e(sort.startsWith('phone')?group[0].phone:group[0].email)+'</b><p>'+t('동일 연락처 주문','Commandes du même contact')+' '+group.length+' '+t('건','commandes')+' · '+t('남은 수량','Restant')+' <strong>'+group.reduce((n,r)=>n+r.remaining,0)+'</strong></p></div>'+(available.length>1?button('start-group',t('묶음 전달 처리','Traiter le groupe'),'primary','data-pickup-group="'+e(key)+'"'):'')+'</div><div class="pickup-cards">'+group.map(card).join('')+'</div></section>';
   }).join('')+'</div>';
  }else html='<div class="pickup-cards">'+list.map(card).join('')+'</div>';
  return '<div class="pickup-result-count">'+t('검색 결과','Résultats')+' <b>'+list.length+'</b> '+t('건','commandes')+'</div>'+html+(list.length?'':'<p class="notice">'+t('해당 주문이 없습니다.','Aucune commande.')+'</p>');
 }
 function renderAccess(){
  const panel=root.querySelector('#pickup-access-panel');if(!panel)return;
  if(!accessOpen||editor){panel.hidden=true;return;}
  panel.hidden=false;
  panel.innerHTML='<h3>'+t('현장 도우미 접속 설정','Accès des bénévoles')+'</h3><p>'+t('이 링크와 비밀번호로 픽업 업무만 처리할 수 있습니다. 고객 정보가 포함되므로 현장 도우미에게만 전달하세요.','Ce lien et ce mot de passe donnent uniquement accès aux retraits. Réservez-les aux bénévoles autorisés.')+'</p><label>'+t('접속 링크','Lien d’accès')+'<input readonly value="'+e(access?.enabled?activeGuestUrl():'')+'"></label>'+button('copy-link',t('링크 복사','Copier le lien'))+'<p><b>'+t('접속 상태','Statut')+': </b>'+e(access?.enabled?t('사용 가능','Actif'):t('사용 중지','Désactivé'))+(access?.enabled&&access.expiresAt?' · '+e(new Date(access.expiresAt).toLocaleString(fr?'fr-FR':'ko-KR',{timeZone:'Europe/Paris'})):'')+'</p><label>'+t('새 비밀번호 유효기간','Durée de validité')+'<select id="pickup-access-hours">'+[24,48,72,168].map(h=>'<option value="'+h+'" '+(accessHours===h?'selected':'')+'>'+h+' '+t('시간','heures')+'</option>').join('')+'</select></label><label>'+t('직접 지정할 비밀번호 (숫자 5자리, 선택)','Code PIN à 5 chiffres (facultatif)')+'<input type="password" inputmode="numeric" maxlength="5" autocomplete="new-password" id="pickup-custom-pin" value="'+e(customPin)+'" placeholder="'+t('비워두면 자동 발급','Vide : génération automatique')+'"></label><div class="pickup-access-actions">'+button('access-generate',t('비밀번호 발급 / 재발급','Générer / renouveler'),'primary',accessBusy?'disabled':'')+button('access-revoke',t('접속 중지','Désactiver'),'neutral',accessBusy||!access?.enabled?'disabled':'')+'</div>'+(password?'<div class="pickup-password-result"><strong>'+t('발급된 비밀번호 (지금 복사하세요)','Mot de passe (à copier maintenant)')+'</strong><code>'+e(password)+'</code>'+button('copy-password',t('비밀번호 복사','Copier le mot de passe'))+'</div>':'');
 }
 function render(){
  if(!root.isConnected)return;
  root.classList.toggle('pickup-editing',!!editor);
  const stats=statuses(),all=rows.length,done=stats.complete;
  root.innerHTML='<div class="pickup-top"><h2>'+t('픽업 관리','Gestion des retraits')+'</h2><div class="muted tiny">'+t('마지막 동기화','Dernière synchronisation')+' '+displayDate(last)+'</div>'+button('refresh',t('새로고침','Actualiser'))+(guest?button('guest-logout',t('로그아웃','Déconnexion')):button('inventory',t('입고량 수정 / 재고 관리','Réceptions / stock'),'primary')+button('access',t('도우미 접속 설정','Accès des bénévoles')) )+'</div>'+(!guest?'<section id="pickup-access-panel" class="pickup-access" hidden></section>':'')+'<div class="pickup-metrics">'+[['pending',t('미수령','À retirer')],['partial',t('부분 수령','Partiel')],['complete',t('완료','Remis')],['blocked',t('확인 필요','À vérifier')]].map(([key,title])=>'<button type="button" class="pickup-metric" data-pickup-status="'+key+'"><span>'+e(title)+'</span><strong>'+stats[key]+'</strong></button>').join('')+'</div><div class="pickup-progress"><progress value="'+done+'" max="'+Math.max(1,all)+'"></progress><span>'+done+' / '+all+'</span></div><div class="pickup-tabs">'+[['orders',t('주문 목록','Commandes')],['products',t('상품별 현황','Par produit')],['followup',t('미수령 후속관리','Suivi des retraits')]].map(([key,name])=>button('tab',name,tab===key?'primary':'neutral','data-pickup-tab="'+key+'"')).join('')+'</div><div role="alert" class="pickup-error">'+e(issue)+'</div>'+(success?'<div role="status" class="notice">'+e(success)+'</div>':'')+'<div id="pickup-content"></div>';
  renderAccess();renderContent();
 }
 function renderContent(){
  const c=root.querySelector('#pickup-content');if(!c)return;
  if(editor?.mode==='inventory'){
   if(!editor.book){c.innerHTML='<p class="notice">'+t('재고 불러오는 중…','Chargement du stock…')+'</p>';return;}
   renderPickupInventory(c,{book:editor.book,orders:rows,fr,operator,request,eventId,onSaved:async()=>{
    onOrderCorrection?.(eventId);success=t('재고 장부 저장 완료','Stock enregistré');issue='';
    try{editor.book=await request('replacementStock',{eventId,inventoryDetails:true});render();}catch(err){editor=null;render();showIssue(err.message);await refresh();}
   },onBack:()=>{editor=null;render();void refresh();}});return;
  }
  if(editor){if(editor.mode==='correct')renderCorrection(c);else if(editor.mode==='shortage')renderShortage(c);else renderEditor(c);if(editor.mode!=='shortage')bindDispositions(c);return;}
  if(tab==='products'){c.innerHTML=table()+(guest?'':button('excel',t('픽업 현황 Excel','Exporter les retraits')));return;}
  if(tab==='followup'){filter='open';}
  c.innerHTML='<div class="pickup-search"><label class="pickup-search-field"><span>'+t('주문자 검색','Rechercher une commande')+'</span><input type="search" id="pickup-search" placeholder="'+t('이름 / 전화번호 / 이메일 / 주문번호','Nom / téléphone / e-mail / référence')+'" value="'+e(query)+'" autocomplete="off"></label><div class="pickup-search-options"><label><span>'+t('정렬','Trier')+'</span><select id="pickup-sort">'+sortOptions.map(([key,name])=>'<option value="'+key+'" '+(sort===key?'selected':'')+'>'+e(name)+'</option>').join('')+'</select></label><label><span>'+t('상태','Statut')+'</span><select id="pickup-filter" '+(tab==='followup'?'disabled':'')+'>'+[['open',t('미수령/부분','À retirer / partiel')],['all',t('전체','Tous')],['pending',label('pending')],['partial',label('partial')],['complete',label('complete')],['blocked',label('blocked')]].map(([key,name])=>'<option value="'+key+'" '+(filter===key?'selected':'')+'>'+e(name)+'</option>').join('')+'</select></label></div></div><div id="pickup-list">'+cards()+'</div><div class="pickup-bottom">'+button('start',t('선택 주문 전달 처리','Traiter la sélection')+' ('+selected.size+')','primary',selected.size?'':'disabled')+'</div>';
 }
 function dispositionField(r,i,max,initial){
  return '<div class="pickup-disposition" data-disposition-order="'+e(r.id)+'" data-disposition-item="'+e(i.id)+'" data-disposition-max="'+max+'" '+(initial?'':'hidden')+'><strong data-shortage-label></strong><label>'+t('미수령 처리 방식','Traitement du reliquat')+'<select data-shortage-disposition><option value="">'+t('처리 방식 선택','Choisir le traitement')+'</option><option value="followup" '+(initial?'selected':'')+'>'+t('추후 처리','Suivi ultérieur')+'</option><option value="refund">'+t('환불','Remboursement')+'</option><option value="replacement">'+t('대체 (지금 전달)','Remplacement (remis maintenant)')+'</option></select></label><div data-pickup-replacement hidden>'+replacementPicker(stock,fr,[],{pickup:true})+'</div></div>';
 }
 function bindDispositions(c){
  for(const panel of c.querySelectorAll('[data-disposition-order]')){
   const input=c.querySelector('[data-pickup-qty="'+panel.dataset.dispositionOrder+'"][data-item="'+panel.dataset.dispositionItem+'"]'),select=panel.querySelector('[data-shortage-disposition]'),holder=panel.querySelector('[data-pickup-replacement]');
   bindReplacementPicker(holder.querySelector('.replacement-picker'),stock,fr);
   const update=()=>{
    const missing=Number(panel.dataset.dispositionMax)-Number(input.value);
    panel.hidden=input.value===''||!Number.isInteger(missing)||missing<=0;
    panel.querySelector('[data-shortage-label]').textContent=t('미수령 수량 ','Non remis : ')+missing;
    holder.hidden=select.value!=='replacement';
   };
   input.addEventListener('input',update);select.addEventListener('change',update);update();
  }
 }
 function readDisposition(r,i,remaining){
  if(remaining<=0)return {};
  if(!stockLinked)throw new Error(t('새 픽업 서버와 연결되지 않았습니다. 잠시 후 새로고침하세요.','Le serveur de retrait mis à jour n’est pas encore accessible. Réessayez après actualisation.'));
  const panel=root.querySelector('[data-disposition-order="'+r.id+'"][data-disposition-item="'+i.id+'"]'),disposition=panel?.querySelector('[data-shortage-disposition]').value;
  if(!disposition){panel?.querySelector('select')?.focus();throw new Error(t('미수령 상품의 추후 조치, 환불 또는 제품 대체를 선택하세요.','Choisissez le suivi, le remboursement ou le remplacement pour chaque reliquat.'));}
  if(disposition==='replacement'&&!immediateReplacement)throw new Error(t('새 재고 처리 서버에 연결되지 않았습니다. 잠시 후 새로고침하세요.','Le serveur de stock mis à jour n’est pas encore accessible. Actualisez dans un instant.'));
  return {disposition,shortageQty:disposition==='followup'?0:remaining,...(disposition==='replacement'?{replacementDelivered:true,replacementItems:readReplacementPicker(panel.querySelector('.replacement-picker'),stock,fr)}:{})};
 }
 function renderEditor(c){
  const selectedRows=editor.rows;
  const aggregate=new Map();
  for(const row of selectedRows)for(const i of row.items){const p=aggregate.get(i.id)||{name:fr?i.titleFr:i.titleKo,qty:0};p.qty+=Math.max(0,i.ordered-i.delivered);aggregate.set(i.id,p);}
  c.innerHTML='<div class="pickup-edit-head"><h3>'+t('실제 전달 수량 입력','Saisir les quantités réellement remises')+'</h3>'+button('back',t('목록으로','Retour'))+'</div><div class="notice">'+t('복수 주문 합계 (전달 전 잔량)','Total restant des commandes sélectionnées')+': '+[...aggregate.values()].filter(i=>i.qty).map(i=>e(i.name)+' × '+i.qty).join(' ; ')+'</div>'+selectedRows.map(r=>'<article class="pickup-card"><h3>'+e(r.name)+' · '+e(r.ref)+'</h3><p class="muted">•••• '+e(r.phoneLast4)+'</p>'+buyerNote(r)+r.items.filter(i=>i.ordered>i.delivered).map(i=>'<div class="pickup-line"><h4>'+e(fr?i.titleFr:i.titleKo)+'</h4><div class="pickup-qty-pair"><div class="pickup-qty-cell"><span>'+t('픽업할 수량','À remettre')+'</span><strong class="pickup-qty-value">'+(i.ordered-i.delivered)+'</strong></div><label class="pickup-qty-cell"><span>'+t('실제 전달 수량','Quantité remise')+'</span><input class="pickup-qty-input" inputmode="numeric" type="number" min="0" max="'+(i.ordered-i.delivered)+'" step="1" placeholder="—" data-pickup-qty="'+e(r.id)+'" data-item="'+e(i.id)+'" aria-label="'+e(fr?i.titleFr:i.titleKo)+'"></label></div><label class="pickup-confirm"><input type="checkbox" data-pickup-confirm="'+e(r.id)+'" data-item="'+e(i.id)+'">'+t('이 상품 전달 확인','Confirmer la remise de cet article')+'</label>'+dispositionField(r,i,i.ordered-i.delivered,false)+'</div>').join('')+'<details><summary>'+t('비고 / 후속 일정 (선택)','Note / suivi (facultatif)')+'</summary><label>'+t('운영진 픽업 비고','Note de l’équipe')+'<textarea data-pickup-note="'+e(r.id)+'" maxlength="500">'+e(r.note)+'</textarea></label><label>'+t('후속 수령일','Prochain retrait')+'<input type="date" data-pickup-date="'+e(r.id)+'" value="'+e(r.followupDate)+'"></label></details></article>').join('')+'<div class="pickup-bottom">'+button('review',t('최종 확인','Vérification finale'),'primary')+'</div>';
 }
 function renderCorrection(c){
  const r=editor.rows[0];
  c.innerHTML='<div class="pickup-edit-head"><h3>'+t('픽업 내역 수정 (누적 수량)','Corriger le retrait (quantité cumulée)')+'</h3>'+button('back',t('목록으로','Retour'))+'</div><p class="notice">'+t('실제 전달한 총수량이 다른 상품만 수정하세요. 나머지 상품은 기존 수량 그대로 저장됩니다. 마지막에 정정 사유와 변경 내역을 한 번 확인합니다. 부족 수량은 추후 조치·환불·대체품 중 선택할 수 있습니다. 이미 처리 대상으로 등록한 수량은 환불 관리에서 확인하세요.','Modifiez uniquement les quantités réellement remises qui diffèrent. Les autres restent inchangées. Vérifiez le motif et les modifications une seule fois à la fin. Pour les reliquats, choisissez le suivi, le remboursement ou le remplacement. Vérifiez les traitements déjà enregistrés dans la gestion des remboursements.')+'</p><article class="pickup-card"><h3>'+e(r.name)+' · '+e(r.ref)+'</h3>'+itemTable(r)+replacementSummary(r)+r.items.filter(pickupRelevant).map(i=>'<div class="pickup-line"><h4>'+itemName(i)+'</h4><div class="pickup-qty-pair"><div class="pickup-qty-cell"><span>'+t('기존 전달 수량','Quantité enregistrée')+'</span><strong class="pickup-qty-value">'+i.delivered+'</strong></div><label class="pickup-qty-cell"><span>'+t('수정할 총 전달 수량','Total réel corrigé')+'</span><input class="pickup-qty-input" inputmode="numeric" type="number" min="0" max="'+i.ordered+'" step="1" value="'+Math.min(i.delivered,i.ordered)+'" data-pickup-qty="'+e(r.id)+'" data-item="'+e(i.id)+'"></label></div><small>'+t('입력 가능 수량: 0~','Quantité autorisée : 0–')+i.ordered+(i.shortage?' · '+t('미수령 처리 등록','Non-remis enregistré')+' '+i.shortage:'')+'</small>'+dispositionField(r,i,i.ordered,i.delivered<i.ordered)+'</div>').join('')+'<label>'+t('정정 사유 (필수)','Motif de correction (obligatoire)')+'<textarea id="pickup-reason" maxlength="500" required></textarea></label><label>'+t('운영진 픽업 비고','Note de l’équipe')+'<textarea data-pickup-note="'+e(r.id)+'" maxlength="500">'+e(r.note)+'</textarea></label><label>'+t('후속 수령일','Prochain retrait')+'<input type="date" data-pickup-date="'+e(r.id)+'" value="'+e(r.followupDate)+'"></label></article><div class="pickup-bottom pickup-correction-bottom"><p id="pickup-save-error" class="pickup-save-error" role="alert" hidden></p>'+button('correct-save',t('정정 저장','Enregistrer la correction'),'primary')+'</div>';
 }
 function renderShortage(c){
  const r=editor.rows[0];
  c.innerHTML='<div class="pickup-edit-head"><h3>'+t('미수령 상품 환불 요청','Remboursement des articles non remis')+'</h3>'+button('back',t('목록으로','Retour'))+'</div><article class="pickup-card"><h3>'+e(r.name)+' · '+e(r.ref)+'</h3>'+itemTable(r)+'<p class="notice">'+t('실제 미수령으로 환불할 상품과 수량을 선택하세요. 주문 취소와 구분해 기록하며 재고를 복원하지 않습니다. 고객에게 메일을 자동 발송하거나 송금하지 않습니다.','Choisissez les quantités non remises à rembourser. Aucun article annulé, retour en stock, envoi automatique ni virement.')+'</p>'+r.items.filter(i=>i.ordered>i.delivered).map(i=>'<div class="pickup-line"><h4>'+itemName(i)+'</h4><div class="pickup-qty-pair"><div class="pickup-qty-cell"><span>'+t('미수령','Restant')+'</span><strong class="pickup-qty-value">'+(i.ordered-i.delivered)+'</strong></div><label class="pickup-qty-cell"><span>'+t('환불할 미수령 수량','Quantité non remise à rembourser')+'</span><input class="pickup-qty-input" inputmode="numeric" type="number" min="0" max="'+(i.ordered-i.delivered)+'" step="1" value="'+(i.ordered-i.delivered)+'" data-shortage-item="'+e(i.id)+'"></label></div></div>').join('')+'<label>'+t('미수령 사유 (필수)','Motif de non-remise (obligatoire)')+'<textarea id="pickup-reason" maxlength="500" required>'+t('현장 재고 부족으로 인한 미수령','Articles non remis faute de stock')+'</textarea></label></article><div class="pickup-bottom">'+button('shortage-save',t('미수령 및 반환 필요 등록','Enregistrer les articles non remis et le remboursement dû'),'danger')+'</div>';
 }
 function readCorrection(){
  const r=editor.rows[0],reasonField=root.querySelector('#pickup-reason'),reason=reasonField.value.trim();
  if(!reason){reasonField.focus?.();throw new Error(t('정정 사유를 입력해 주세요.','Saisissez le motif.'));}
  return {id:r.id,revision:r.revision,orderRevision:r.orderRevision,reason,note:root.querySelector('[data-pickup-note="'+r.id+'"]').value,followupDate:root.querySelector('[data-pickup-date="'+r.id+'"]').value,items:r.items.map(i=>{
   // Complete absolute quantities are still validated by the server, including hidden historical lines.
   if(!pickupRelevant(i))return {id:i.id,qty:0,confirmed:true};
   const input=root.querySelector('[data-pickup-qty="'+r.id+'"][data-item="'+i.id+'"]');
   const qty=Number(input.value);
   if(input.value===''||!Number.isSafeInteger(qty)||qty<0||qty>i.ordered){
    input.focus?.();
    throw new Error((fr?i.titleFr:i.titleKo)+' · '+t('수정할 총 전달 수량은 0~','Quantité totale corrigée : entre 0 et ')+i.ordered+t(' 사이의 정수여야 합니다.',' (nombre entier).')+(i.shortage?' '+t('이미 등록한 미수령 처리는 환불 관리에서 별도로 확인해 주세요.','Vérifiez séparément le traitement du non-remis déjà enregistré.'):''));
   }
   // The final confirmation covers all explicitly displayed quantities; unchanged values are retained.
   return {id:i.id,qty,confirmed:true,...readDisposition(r,i,i.ordered-qty)};
  })};
 }
 function showIssue(message){
  issue=message;const el=root.querySelector('.pickup-error');if(el)el.textContent=message;
  const saveError=root.querySelector('#pickup-save-error');
  if(saveError){saveError.textContent=message;saveError.hidden=!message;}
 }
 function readInput(){
  return editor.rows.map(r=>({id:r.id,revision:r.revision,orderRevision:r.orderRevision,note:root.querySelector('[data-pickup-note="'+r.id+'"]').value,followupDate:root.querySelector('[data-pickup-date="'+r.id+'"]').value,items:r.items.filter(i=>i.ordered>i.delivered).map(i=>{
   const input=root.querySelector('[data-pickup-qty="'+r.id+'"][data-item="'+i.id+'"]'),confirmed=root.querySelector('[data-pickup-confirm="'+r.id+'"][data-item="'+i.id+'"]').checked;
   const qty=Number(input.value);if(input.value===''||!Number.isSafeInteger(qty)||qty<0||qty>i.ordered-i.delivered||qty>0&&!confirmed){input.focus();throw new Error(t('모든 상품의 실제 수량을 입력하고 전달을 확인해 주세요.','Saisissez chaque quantité et confirmez la remise.'));}
   return {id:i.id,qty,confirmed,...readDisposition(r,i,i.ordered-i.delivered-qty)};
  })}));
 }
 async function refresh(){
  if(working||editor||!root.isConnected||document.hidden)return;
  working=true;try{const result=await request('pickupList',{eventId});if(!root.isConnected)return;const changed=JSON.stringify(rows)!==JSON.stringify(result.orders)||JSON.stringify(stock)!==JSON.stringify(result.stock||[]);stockLinked=Array.isArray(result.stock);immediateReplacement=result.immediateReplacement===true;stock=result.stock||[];rows=result.orders;last=new Date().toISOString();selected=new Set([...selected].filter(id=>rows.some(r=>r.id===id&&r.eligible&&!r.discrepancy&&r.status!=='complete')));if(changed||!root.querySelector('#pickup-content'))render();else{const el=root.querySelector('.pickup-top .tiny');if(el)el.textContent=t('마지막 동기화','Dernière synchronisation')+' '+displayDate(last);}}catch(err){showIssue(err.message);}finally{working=false;}
 }
 root.addEventListener('input',event=>{if(event.target.id==='pickup-custom-pin'){customPin=event.target.value;}else if(event.target.id==='pickup-search'){query=event.target.value;root.querySelector('#pickup-list').innerHTML=cards();}});
 root.addEventListener('change',event=>{const el=event.target;if(el.id==='pickup-access-hours'){accessHours=Number(el.value);}else if(el.id==='pickup-filter'){filter=el.value;renderContent();}else if(el.id==='pickup-sort'){sort=el.value;root.querySelector('#pickup-list').innerHTML=cards();}else if(el.dataset.pickupSelect){if(el.checked)selected.add(el.dataset.pickupSelect);else selected.delete(el.dataset.pickupSelect);const b=root.querySelector('[data-pickup-action="start"]');b.textContent=t('선택 주문 전달 처리','Traiter la sélection')+' ('+selected.size+')';b.disabled=!selected.size;}});
 root.addEventListener('click',async event=>{
  const status=event.target.closest('[data-pickup-status]');if(status&&!editor){tab='orders';filter=status.dataset.pickupStatus;render();return;}
  const b=event.target.closest('[data-pickup-action]');if(!b)return;const action=b.dataset.pickupAction;
  if(action==='guest-logout'&&guest){onLogout?.();return;}
  if(action==='inventory'&&!guest&&!editor&&!working){
   editor={mode:'inventory',book:null};issue='';success='';working=true;render();
   try{editor.book=await request('replacementStock',{eventId,inventoryDetails:true});render();}catch(err){editor=null;render();showIssue(err.message);}finally{working=false;}return;
  }
  if(action==='access'&&!guest&&!editor){accessOpen=!accessOpen;if(!accessOpen){password='';customPin='';renderAccess();return;}try{access=await request('pickupAccessStatus',{eventId});renderAccess();}catch(err){showIssue(err.message);}return;}
  if(!guest&&['copy-link','copy-password'].includes(action)){try{await navigator.clipboard.writeText(action==='copy-link'?(access?.enabled?activeGuestUrl():''):password);b.textContent=t('복사 완료','Copié');}catch{showIssue(t('직접 복사해 주세요.','Copiez le texte manuellement.'));}return;}
  if(!guest&&['access-generate','access-revoke'].includes(action)&&!accessBusy){
   if(action==='access-generate'&&customPin&&!/^\d{5}$/.test(customPin)){showIssue(t('숫자 5자리 비밀번호를 입력해 주세요.','Saisissez un code PIN à 5 chiffres.'));return;}
   if(!confirm(action==='access-generate'?t('새 비밀번호를 발급하면 기존 도우미 접속이 종료됩니다. 계속할까요?','Le nouveau mot de passe fermera les sessions existantes. Continuer ?'):t('모든 도우미 접속을 중지할까요?','Désactiver toutes les sessions bénévoles ?')))return;
   accessBusy=true;password='';renderAccess();
   try{const result=await request(action==='access-generate'?'pickupAccessGenerate':'pickupAccessRevoke',{eventId,hours:accessHours,...(action==='access-generate'&&customPin?{password:customPin}:{})});customPin='';password=result.password||'';access=result;delete access.password;issue='';}catch(err){showIssue(err.message);}finally{accessBusy=false;renderAccess();}return;
  }
  if(action==='refresh'){if(editor){showIssue(t('입력 중에는 목록으로 돌아가 새로고침해 주세요.','Revenez à la liste pour actualiser.'));return;}await refresh();}
  if(action==='tab'&&!editor){tab=b.dataset.pickupTab;filter=tab==='followup'?'open':filter;render();}
  if(action==='start-group'&&!working){const candidates=orderedRows().filter(r=>contactKey(r)===b.dataset.pickupGroup&&canPickup(r));if(candidates.length>12){showIssue(t('묶음이 12건을 초과합니다. 일부 주문을 선택해 주세요.','Plus de 12 commandes : sélectionnez-en une partie.'));return;}if(candidates.length){editor={rows:candidates};issue='';render();}return;}
  if(action==='start-one'&&!working){const candidate=rows.find(r=>r.id===b.dataset.pickupId&&r.eligible&&!r.discrepancy&&r.status!=='complete');if(candidate){editor={rows:[candidate]};issue='';render();}return;}
  if(action==='start'&&!working){const candidates=rows.filter(r=>selected.has(r.id)&&r.eligible&&!r.discrepancy&&r.status!=='complete');if(!candidates.length||candidates.length>12){showIssue(t('최대 12건을 선택해 주세요.','Sélectionnez au maximum 12 commandes.'));return;}editor={rows:candidates};issue='';render();}
   if(!guest&&!working&&['correct-one','shortage-one'].includes(action)){
    const candidate=rows.find(r=>r.id===b.dataset.pickupId&&(action==='correct-one'?canCorrect(r):canShortage(r)));
    if(candidate){editor={rows:[candidate],mode:action==='correct-one'?'correct':'shortage'};issue='';success='';render();}return;
   }
   if(!guest&&!working&&action==='reclassify-shortage'){
     const r=rows.find(row=>row.id===b.dataset.pickupId&&row.legacyShortage);
     if(!r)return;
     const reason=t('현장 미수령을 주문 취소와 구분하여 정정','Reclassification de la non-remise, distincte de l’annulation');
     if(!confirm(r.ref+'\n'+reason+'\n'+t('환불액 및 전달 기록은 변경되지 않습니다.','Le remboursement dû et les quantités remises restent inchangés.')))return;
     b.disabled=true;working=true;
     try{await request('reclassifyPickupShortage',{eventId,id:r.id,revision:r.orderRevision,pickupRevision:r.revision,reason,confirm:true});onOrderCorrection?.(eventId);success=t('미수령 분류 정정 완료. 기존 환불 요청과 전달 이력은 유지됩니다.','Non-remis reclassé. La demande de remboursement et l’historique sont conservés.');issue='';working=false;await refresh();}
     catch(err){working=false;b.disabled=false;showIssue(err.message);}return;
   }
   if(!guest&&!working&&editor&&['correct-save','shortage-save'].includes(action)){
    try{
     const r=editor.rows[0],correct=action==='correct-save';
     const input=correct?readCorrection():null,reason=root.querySelector('#pickup-reason').value.trim();
     if(!reason)throw new Error(t('사유를 입력해 주세요.','Saisissez le motif.'));
     const removed=correct?[]:r.items.filter(i=>i.ordered>i.delivered).map(i=>{const el=root.querySelector('[data-shortage-item="'+i.id+'"]'),qty=Number(el.value);if(el.value===''||!Number.isSafeInteger(qty)||qty<0||qty>i.ordered-i.delivered)throw new Error(t('미수령 수량 범위에서 환불할 미수령 수량을 입력하세요.','Saisissez une quantité à rembourser dans la limite du reliquat.'));return {id:i.id,qty};}).filter(i=>i.qty>0);
     if(!correct&&!removed.length)throw new Error(t('환불할 미수령 상품 수량을 선택하세요.','Sélectionnez une quantité non remise à rembourser.'));
     const summary=correct?input.items.filter(i=>i.shortageQty>0||i.qty!==r.items.find(row=>row.id===i.id).delivered).map(i=>{
      const previous=r.items.find(row=>row.id===i.id);
      return (fr?previous.titleFr:previous.titleKo)+' : '+previous.delivered+' → '+i.qty+(i.shortageQty?' · '+i.shortageQty+' × '+(i.disposition==='replacement'?t('대체품','Remplacement'):t('환불 검토','Remboursement')):'')+(i.replacementItems?.length?' · '+i.replacementItems.map(p=>(stock.find(s=>s.id===p.id)?.[fr?'titleFr':'titleKo']||p.id)+' × '+p.qty).join(', '):'');
     }).join('\n')||t('전달 수량 변경 없음 (비고/정정 사유 기록)','Aucune quantité modifiée (note / motif)'):
      removed.map(i=>itemName(r.items.find(row=>row.id===i.id))+' × '+i.qty).join('\n');
     if(!confirm((correct?t('실제 누적 전달 수량을 정정할까요? 변경한 상품만 아래에 표시합니다.','Corriger les quantités cumulées ? Seules les modifications sont affichées.'):t('선택한 상품의 미수령 및 반환 필요액을 기록할까요?','Enregistrer les articles non remis et le remboursement dû ?'))+'\n'+r.ref+'\n'+summary+(correct?'\n'+t('정정 사유: ','Motif : ')+reason:'')))return;
     showIssue('');
     b.disabled=true;working=true;
     if(correct){
      const saved=await request('pickupCorrect',{eventId,confirm:true,orders:[input]});
      if(saved?.records?.[0]?.orderId===r.id){
       const record=saved.records[0],items=r.items.map(i=>{const missing=input.items.find(row=>row.id===i.id)?.shortageQty||0;return {...i,ordered:i.ordered-missing,shortage:(i.shortage||0)+missing,delivered:record.items.find(row=>row.id===i.id)?.qty??i.delivered};});
       const received=items.reduce((sum,i)=>sum+i.delivered,0),remaining=items.reduce((sum,i)=>sum+Math.max(0,i.ordered-i.delivered),0);
       rows=rows.map(row=>row.id===r.id?{...row,items,received,remaining,shortage:items.reduce((sum,i)=>sum+i.shortage,0),discrepancy:false,status:remaining===0?'complete':received?'partial':'pending',revision:record.revision,orderRevision:record.orderRevision,note:record.note,followupDate:record.followupDate,updatedAt:record.updatedAt}:row);
      }
      success=saved.shortageRequests?t('정정 완료 · 미수령 처리 결정 대기에 등록했습니다.','Correction enregistrée · décision en attente.'):t('픽업 내역 정정 완료. 기존 이력은 유지됩니다.','Retrait corrigé. Les révisions précédentes sont conservées.');if(saved.shortageRequests)onOrderCorrection?.(eventId);
     }else{
      const result=await request('correctOrder',{eventId,id:r.id,revision:r.orderRevision,pickupRevision:r.revision,pickupShortage:true,confirm:true,reason,restoreStock:false,items:r.items.filter(i=>i.ordered>0).map(i=>({id:i.id,qty:i.ordered-(removed.find(row=>row.id===i.id)?.qty||0)}))});
      onOrderCorrection?.(eventId);
      success=t('미수령 반환 요청 등록 완료. 정산 → 행사 환불 관리 → 처리 결정 대기에서 확인하세요.','Non-remis et remboursement dû enregistrés. Voir Règlement → Remboursements → Décisions en attente.');
      if(Number.isFinite(result.refundDueCents))success+=' '+t('미등록 반환 필요액: ','Solde à rembourser : ')+new Intl.NumberFormat(fr?'fr-FR':'ko-KR',{style:'currency',currency:'EUR'}).format(result.refundDueCents/100);
     }
     editor=null;selected.clear();issue='';filter='all';tab='orders';working=false;render();await refresh();
     root.querySelector('[role="status"]')?.scrollIntoView?.({block:'center'});
    }catch(err){showIssue(err.message);b.disabled=false;working=false;}return;
   }
  if(action==='back'){editor=null;render();await refresh();}
  if(action==='review'){try{const input=readInput();const summary=input.map(r=>{const order=editor.rows.find(o=>o.id===r.id);return order.ref+' '+order.name+'\n'+r.items.map(i=>{const item=order.items.find(x=>x.id===i.id);return (fr?item.titleFr:item.titleKo)+' × '+i.qty+(i.shortageQty?' · '+(i.disposition==='replacement'?t('대체품 전달 · 후속 정산','Remplacement remis · règlement ultérieur'):t('환불 검토','Remboursement à examiner'))+' × '+i.shortageQty:'')+(i.replacementItems?.length?' · '+i.replacementItems.map(p=>(stock.find(s=>s.id===p.id)?.[fr?'titleFr':'titleKo']||p.id)+' × '+p.qty).join(', '):'');}).join('\n');}).join('\n\n');if(!confirm(t('최종 실제 전달 수량을 확인해 주세요.','Confirmez les quantités remises.')+'\n\n'+summary))return;b.disabled=true;working=true;const result=await request('pickupCommit',{eventId,confirm:true,orders:input});if(result.shortageRequests){success=t('미수령 처리 결정을 환불 관리 검토 대기에 등록했습니다.','Décisions de non-remise soumises à examen.');onOrderCorrection?.(eventId);}filter='all';editor=null;selected.clear();issue='';working=false;render();await refresh();}catch(err){showIssue(err.message);b.disabled=false;working=false;}}
  if(action==='excel'&&!guest){const workbook=XLSX.utils.book_new();const sheet=XLSX.utils.aoa_to_sheet([[t('주문번호','Référence'),t('주문자','Nom'),t('상품','Produit'),t('최종 주문량','Quantité finale commandée'),t('전달량','Remis'),t('미수령 처리량','Non-remis à traiter'),t('수령 대기량','À retirer'),t('상태','Statut'),t('비고','Note'),t('후속일','Date de suivi')],...rows.flatMap(r=>r.items.filter(pickupRelevant).map(i=>[r.ref,r.name,fr?i.titleFr:i.titleKo,finalQty(i),i.delivered,i.shortage||0,Math.max(0,i.ordered-i.delivered),label(r.status),r.note,r.followupDate]))]);XLSX.utils.book_append_sheet(workbook,sheet,'ASICC');XLSX.writeFile(workbook,'ASICC-pickup-status.xlsx');}
 });
 render();void refresh();timer=setInterval(()=>{if(!root.isConnected){clearInterval(timer);return;}void refresh();},5000);
}

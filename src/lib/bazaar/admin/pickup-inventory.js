const e=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=c=>(c/100).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';
const n=v=>v==null?'—':String(v);
const dateParis=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date());
export function renderPickupInventory(container,{book,orders,fr,operator='',request,eventId,onSaved,onBack}){
 const t=(ko,french)=>fr?french:ko;
 const kinds=[['receipt',t('실제 입고 확인','Réception réelle')],['supplierShort',t('공급업체 미입고','Livraison incomplète')],['supplierExtra',t('공급업체 초과 입고','Livraison excédentaire')],['supplierReplacement',t('공급업체 대체 납품','Produit substitué par le fournisseur')],['correction',t('입고 수량 정정','Correction de réception')]];
 const lossKinds=[['lost',t('분실','Perte')],['misdelivery',t('오배송','Remise erronée')],['damaged',t('파손·폐기','Casse / mise au rebut')],['other',t('기타','Autre')]];
 const stock=[...book.stock].sort((a,b)=>(a.supplier||'').localeCompare(b.supplier||'')||(fr?a.titleFr:a.titleKo).localeCompare(fr?b.titleFr:b.titleKo));
 const name=p=>e(fr?p.titleFr:p.titleKo);
 const button=(id,label,primary=false)=>'<button type="button" class="btn '+(primary?'primary':'neutral')+'" id="'+id+'">'+label+'</button>';
 const locked=!!book.finalizedAt;
 const pickupDay=Number.isFinite(Date.parse(book.pickupAt))?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date(book.pickupAt)):dateParis();
 const headers=[t('확인 / 상품','Confirmer / article'),t('확정 발주','Commande fournisseur'),t('실제 입고','Réception réelle'),t('주문 배정','Affecté aux commandes'),t('현장 손실','Pertes'),t('대체품 확보','Réservé'),t('사용 가능','Disponible')];
 container.innerHTML='<div class="pickup-edit-head"><h3>'+t('입고량 / 재고 관리','Réceptions et stock')+'</h3>'+button('inventory-back',t('목록으로','Retour'))+'</div>'+
 '<p class="notice">'+t('확정 발주량을 기준으로 시작합니다. 실제 입고량을 확인하거나 수정하세요. 공급업체 부족·대체 납품은 입고량으로, 현장 분실·오배송·파손은 아래 손실 기록으로 처리합니다. 같은 물량을 두 번 차감하지 마세요.','La commande fournisseur confirmée sert de base. Confirmez ou corrigez la réception réelle. Livraison incomplète ou substitution : réception ; perte, erreur ou casse sur place : registre des pertes. Ne déduisez pas deux fois la même quantité.')+'</p>'+
 (locked?'<p class="notice warning">'+t('결산이 확정되었습니다. 정정 상태로 전환한 뒤 저장할 수 있습니다.','Le règlement est clôturé. Rouvrez-le pour modifier.')+'</p>':'')+
 '<div class="sheet pickup-inventory-sheet"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+stock.map(p=>'<tr><th><label><input type="checkbox" data-receipt-check="'+e(p.id)+'" '+(locked?'disabled':'')+'> '+name(p)+'</label><small>'+e(p.supplier)+(p.inventoryOnly?' · '+t('추가 입고','Réception ajoutée'):'')+'</small>'+(p.receipt?'<small>'+e(kinds.find(k=>k[0]===p.receipt.kind)?.[1]||p.receipt.kind)+' · '+e(p.receipt.operator)+'<br>'+e(p.receipt.reason)+'</small>':'')+'</th><td>'+n(p.confirmedQty)+'</td><td><input data-receipt-qty="'+e(p.id)+'" type="number" inputmode="numeric" min="0" max="100000" step="1" value="'+(p.receivedQty??'')+'" '+(locked?'disabled':'')+'><small>'+t(p.receipt?'확인됨':p.confirmedQty!=null?'발주 기준 · 미확인':'발주 미확인',p.receipt?'Confirmé':p.confirmedQty!=null?'Commande · à vérifier':'Commande non liée')+'</small></td><td>'+p.allocatedQty+(p.coveredShortageQty?'<small>'+t('물리 부족 반영','Reliquat expliqué')+' '+p.coveredShortageQty+'</small>':'')+'</td><td>'+p.lossQty+'</td><td>'+p.reservedQty+'</td><td><strong class="'+(p.balance<0?'stock-negative':'')+'">'+n(p.available)+'</strong>'+(p.balance<0?'<small class="stock-negative">'+t('부족','Manque')+' '+(-p.balance)+'</small>':'')+'</td></tr>').join('')+'</tbody></table></div>'+
 (!locked?'<p class="muted small">'+t('수량을 수정하면 저장 대상으로 선택됩니다. 발주와 동일한 실제 입고도 체크하여 확인할 수 있습니다. 목록에 없는 대체품은 아래에서 추가하세요.','Toute modification sélectionne l’article. Cochez aussi les réceptions conformes pour les confirmer. Ajoutez ci-dessous un article de remplacement absent de la liste.')+'</p><div id="inventory-new-items"></div>'+button('inventory-add-item',t('+ 목록에 없는 추가 입고 상품','+ Nouvel article reçu'))+
 '<label>'+t('입고 처리 구분','Type de réception')+'<select id="inventory-kind">'+kinds.map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join('')+'</select></label>'+
 '<label>'+t('실제 입고일','Date réelle de réception')+'<input type="date" id="inventory-date" max="'+dateParis()+'" value="'+(pickupDay<=dateParis()?pickupDay:dateParis())+'"></label><label>'+t('담당자 (필수)','Responsable (obligatoire)')+'<input id="inventory-operator" maxlength="120" value="'+e(operator)+'"></label><label>'+t('입고 수정 사유 / 공급업체 증빙 (필수)','Motif / preuve fournisseur (obligatoire)')+'<textarea id="inventory-reason" maxlength="500"></textarea></label>'+button('inventory-save',t('실제 입고량 저장','Enregistrer les réceptions'),true):'')+
 '<details class="pickup-inventory-history"><summary>'+t('입고 기록 및 정정 이력','Historique des réceptions et corrections')+' ('+(book.history||[]).length+')</summary>'+
 ((book.history||[]).length?'<div class="sheet pickup-inventory-sheet"><table><thead><tr>'+[t('일시 / 담당자','Date / responsable'),t('처리 구분','Type'),t('상품별 변경','Modifications'),t('사유','Motif')].map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+book.history.map(r=>'<tr><td>'+e(r.actualDate||'')+'<small>'+e(new Date(r.at).toLocaleString(fr?'fr-FR':'ko-KR',{timeZone:'Europe/Paris'}))+'</small><small>'+e(r.operator)+'</small></td><td>'+e(kinds.find(k=>k[0]===r.kind)?.[1]||r.kind)+'</td><td>'+r.changes.map(c=>name(c)+' : '+n(c.beforeQty)+' → '+c.qty).join('<br>')+'</td><td>'+e(r.reason)+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted small">'+t('기록 없음','Aucun historique')+'</p>')+'</details>'+
 '<hr><h3>'+t('현장 분실 · 오배송 · 파손','Pertes, erreurs de remise et casse')+'</h3><p class="muted small">'+t('손실 원가는 기존 제품 손실 장부에 직접 기록됩니다. 고객의 주문·수령·환불은 자동 변경되지 않습니다. 관련 주문이 있다면 지정하세요.','Le coût est inscrit directement au registre existant des pertes. La commande, la remise et le remboursement ne sont pas modifiés automatiquement. Indiquez la commande liée si elle existe.')+'</p>'+
 ((book.losses||[]).length?'<div class="sheet pickup-inventory-sheet"><table><thead><tr>'+[t('상품 / 유형','Article / type'),t('수량','Quantité'),t('원가','Coût'),t('사유 / 담당자','Motif / responsable'),t('관리','Gestion')].map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+book.losses.map(p=>'<tr><th>'+name(p)+'<small>'+e(lossKinds.find(k=>k[0]===p.kind)?.[1]||(p.kind==='replacement'?t('대체품 제공','Remplacement'):p.kind))+'</small></th><td>'+p.qty+'</td><td>'+money(p.amountCents)+'</td><td>'+e(p.reason)+'<small>'+e(p.operator)+' · '+e(p.orderRef||'')+'</small></td><td>'+(p.voidedAt?t('정정 취소','Annulée'):locked||p.replacementRequestId?t('기록 유지','Conservée'):'<button type="button" class="btn neutral" data-inventory-void="'+e(p.id)+'">'+t('정정 취소','Annuler la saisie')+'</button>')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted">'+t('기록된 제품 손실 없음','Aucune perte enregistrée')+'</p>')+
 (!locked?'<label>'+t('손실 상품','Article perdu')+'<select id="inventory-loss-product"><option value="">'+t('상품 선택','Choisir')+'</option>'+stock.filter(p=>p.selectable&&p.receivedQty!=null&&p.receivedQty>0).map(p=>'<option value="'+e(p.id)+'">'+name(p)+'</option>').join('')+'</select></label>'+
 '<label>'+t('손실 유형','Type')+'<select id="inventory-loss-kind">'+lossKinds.map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join('')+'</select></label><label>'+t('실제 소실 수량','Quantité perdue')+'<input id="inventory-loss-qty" type="number" min="1" max="10000" inputmode="numeric" step="1"></label>'+
 '<label>'+t('관련 주문 (선택)','Commande liée (facultatif)')+'<select id="inventory-loss-order"><option value="">—</option>'+orders.map(o=>'<option value="'+e(o.id)+'">'+e(o.ref+' · '+o.name)+'</option>').join('')+'</select></label><label>'+t('발생일','Date')+'<input type="date" id="inventory-loss-date" max="'+dateParis()+'" value="'+dateParis()+'"></label><label>'+t('담당자','Responsable')+'<input id="inventory-loss-operator" maxlength="120" value="'+e(operator)+'"></label>'+
 '<label>'+t('손실 사유 (필수)','Motif (obligatoire)')+'<textarea id="inventory-loss-reason" maxlength="500"></textarea></label><p id="inventory-loss-total"></p>'+button('inventory-loss-save',t('제품 손실 기록 저장','Enregistrer la perte'),true):'')+
 '<p class="pickup-save-error" id="inventory-error" role="alert" hidden></p>';
 const $=s=>container.querySelector(s),field=id=>$('#'+id);
 let busy=false,pending;
 const showError=message=>{const el=field('inventory-error');el.hidden=!message;el.textContent=message;if(message)el.scrollIntoView?.({block:'nearest'});};
 const save=async(button,op,data,key)=>{
  if(busy)return;busy=true;button.disabled=true;showError('');
  try{
   const signature=JSON.stringify({op,data});
   if(pending?.signature!==signature)pending={signature,id:crypto.randomUUID().replaceAll('-','')};
   await request(op,{...data,[key]:pending.id});pending=null;await onSaved(); 
  }catch(err){showError(err.message);button.disabled=false;}finally{busy=false;}
 };
 field('inventory-back').onclick=()=>{if(!busy)onBack();};
 if(locked)return;
 for(const p of stock){
  const input=$('[data-receipt-qty="'+p.id+'"]'),check=$('[data-receipt-check="'+p.id+'"]');
  input.addEventListener('input',()=>{check.checked=true;});
 }
 field('inventory-add-item').onclick=()=>{
  const area=field('inventory-new-items');
  if(area.children.length>=10)return;
  area.insertAdjacentHTML('beforeend','<div class="pickup-inventory-new"><h4>'+t('추가 입고 상품 (온라인 비공개)','Nouvel article reçu (non publié)')+'</h4><label>'+t('한국어 상품명','Nom coréen')+'<input data-new-ko maxlength="120"></label><label>'+t('프랑스어 상품명 (선택)','Nom français (facultatif)')+'<input data-new-fr maxlength="120"></label><label>'+t('공급업체','Fournisseur')+'<input data-new-supplier maxlength="120"></label><label>'+t('실제 입고량','Quantité reçue')+'<input data-new-qty type="number" min="1" max="100000" step="1" inputmode="numeric"></label><label>'+t('실제 개당 매입가 TTC (€)','Coût réel unitaire TTC (€)')+'<input data-new-cost type="number" min="0" step="0.01"></label><label>'+t('개당 판매가 (€·현장판매 시)','Prix unitaire (€·vente sur place)')+'<input data-new-price type="number" min="0" step="0.01" value="0"></label><label>'+t('보관 방식','Conservation')+'<select data-new-storage><option value="ambient">'+t('상온','Ambiante')+'</option><option value="chilled">'+t('냉장','Réfrigéré')+'</option><option value="frozen">'+t('냉동','Congelé')+'</option></select></label><button type="button" class="btn neutral" data-new-remove>'+t('삭제','Supprimer')+'</button></div>');
 };
 field('inventory-new-items').addEventListener('click',ev=>{if(ev.target.closest('[data-new-remove]'))ev.target.closest('.pickup-inventory-new').remove();});
 field('inventory-save').onclick=async ev=>{
  try{
   const items=stock.filter(p=>$('[data-receipt-check="'+p.id+'"]').checked).map(p=>{
    const input=$('[data-receipt-qty="'+p.id+'"]'),qty=Number(input.value);
    if(input.value===''||!Number.isSafeInteger(qty)||qty<0||qty>100000)throw Error(t('정확한 실제 입고량을 입력하세요.','Saisissez une quantité réelle valide.'));
    return {id:p.id,qty};
   });
   const newItems=[...container.querySelectorAll('.pickup-inventory-new')].map(row=>{
    const get=key=>row.querySelector('[data-new-'+key+']').value.trim(),titleKo=get('ko'),qty=Number(get('qty')),cost=get('cost'),price=get('price');
    if(!titleKo||!get('supplier')||!Number.isSafeInteger(qty)||qty<1||cost===''||!Number.isFinite(Number(cost))||Number(cost)<0||!Number.isFinite(Number(price))||Number(price)<0)throw Error(t('추가 상품명, 공급업체, 수량 및 개당 매입가를 확인하세요.','Vérifiez le nom, fournisseur, quantité et coût unitaire.'));
    return {titleKo,titleFr:get('fr')||titleKo,supplier:get('supplier'),qty,unitCostCents:Math.round(Number(cost)*100),retailCents:Math.round(Number(price||0)*100),storage:get('storage')};
   });
   const data={eventId,revision:book.revision,kind:field('inventory-kind').value,actualDate:field('inventory-date').value,operator:field('inventory-operator').value.trim(),reason:field('inventory-reason').value.trim(),items,newItems,confirm:true};
   if(!data.actualDate||!data.operator||!data.reason||!items.length&&!newItems.length)throw Error(t('저장할 입고 상품과 담당자·사유를 확인하세요.','Sélectionnez les articles, le responsable et le motif.'));
   const summary=items.map(i=>{const p=stock.find(p=>p.id===i.id);return (fr?p.titleFr:p.titleKo)+' : '+n(p.receivedQty)+' → '+i.qty;}).concat(newItems.map(i=>(fr?i.titleFr:i.titleKo)+' + '+i.qty)).join('\n');
   if(confirm(t('실제 입고량을 저장할까요? 발주서와 고객 주문은 변경하지 않습니다.','Enregistrer la réception réelle ? Les commandes ne seront pas modifiées.')+'\n'+summary))await save(ev.currentTarget,'savePickupReceipt',data,'requestId');
  }catch(err){showError(err.message);}
 };
 const lossTotal=()=>{const p=stock.find(p=>p.id===field('inventory-loss-product').value),qty=Number(field('inventory-loss-qty').value);field('inventory-loss-total').textContent=p&&qty>0?t('손실 원가 TTC: ','Coût de perte TTC : ')+money(Math.round(p.boxPriceTtcCents*qty/p.packQty)):'';};
 field('inventory-loss-product').addEventListener('change',lossTotal);field('inventory-loss-qty').addEventListener('input',lossTotal);
 field('inventory-loss-save').onclick=async ev=>{
  const data={eventId,revision:book.revision,source:'pickup',action:'add',kind:field('inventory-loss-kind').value,productId:field('inventory-loss-product').value,qty:Number(field('inventory-loss-qty').value),orderId:field('inventory-loss-order').value,actualDate:field('inventory-loss-date').value,operator:field('inventory-loss-operator').value.trim(),reason:field('inventory-loss-reason').value.trim(),confirm:true};
  if(!data.productId||!Number.isSafeInteger(data.qty)||data.qty<1||!data.operator||!data.reason||!data.actualDate){showError(t('손실 상품, 실제 수량, 담당자, 일자와 사유를 확인하세요.','Vérifiez l’article, quantité, responsable, date et motif.'));return;}
  if(confirm(t('실제 현장 손실을 저장할까요? 주문과 환불은 변경하지 않습니다.','Enregistrer la perte réelle ? La commande et le remboursement restent inchangés.')))await save(ev.currentTarget,'saveEventLoss',data,'lossId');
 };
 for(const btn of container.querySelectorAll('[data-inventory-void]'))btn.onclick=async()=>{
  if(busy)return;const reason=prompt(t('손실 기록 정정 취소 사유','Motif d’annulation de la perte'));if(!reason?.trim())return;
  const who=field('inventory-loss-operator').value.trim()||prompt(t('담당자','Responsable'));if(!who?.trim())return;
  if(!confirm(t('해당 손실 기록을 정정 취소할까요?','Annuler cette écriture de perte ?')))return;
  busy=true;btn.disabled=true;try{await request('saveEventLoss',{eventId,revision:book.revision,action:'void',lossId:btn.dataset.inventoryVoid,reason:reason.trim(),operator:who.trim(),confirm:true});await onSaved();}catch(err){showError(err.message);btn.disabled=false;}finally{busy=false;}
 };
}

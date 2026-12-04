const e=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=c=>(c/100).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';
const n=v=>v==null?'—':String(v);
const dateParis=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date());
// Confirmation is derived from saved receipt records, not from prefilled PO quantities.
export function inventorySupplierGroups(stock,fr=false){
 const groups=new Map();
 for(const p of stock){
  const key=p.supplier||'';
  if(!groups.has(key))groups.set(key,{key,stock:[]});
  groups.get(key).stock.push(p);
 }
 return [...groups.values()].sort((a,b)=>a.key.localeCompare(b.key)).map(group=>{
  const expected=group.stock.filter(p=>p.confirmedQty>0||p.allocatedQty>0||p.receipt||p.inventoryOnly);
  const confirmed=expected.filter(p=>!!p.receipt).length;
  return {...group,stock:group.stock.sort((a,b)=>(fr?a.titleFr:a.titleKo).localeCompare(fr?b.titleFr:b.titleKo)),
   expected,confirmed,status:expected.length===0?'none':confirmed===0?'pending':confirmed===expected.length?'complete':'partial',
   discrepancies:group.stock.filter(p=>p.balance<0||p.allocatedQty>0&&p.available==null).length};
 });
}
export function renderInventory(container,{book,orders,fr,operator='',request,eventId,supplier,onSaved,onRefresh}){

 const t=(ko,french)=>fr?french:ko;
 const kinds=[['receipt',t('실제 입고 확인','Réception réelle')],['supplierShort',t('공급업체 미입고','Livraison incomplète')],['supplierExtra',t('공급업체 초과 입고','Livraison excédentaire')],['supplierReplacement',t('공급업체 대체 납품','Produit substitué par le fournisseur')],['correction',t('입고 수량 정정','Correction de réception')]];
 const lossKinds=[['lost',t('분실','Perte')],['misdelivery',t('오배송','Remise erronée')],['damaged',t('파손·폐기','Casse / mise au rebut')],['other',t('기타','Autre')]];
 const groups=inventorySupplierGroups(book.stock,fr);
 // The extra group supports a supplier not yet present in the event catalogue.
 const extra={key:null,stock:[],expected:[],confirmed:0,status:'none',discrepancies:0};
 const active=supplier===null?extra:groups.find(g=>g.key===supplier)||groups.find(g=>g.status==='partial'||g.status==='pending')||groups[0]||extra;
 const stock=active.stock;
 const supplierName=key=>key===null?t('신규 업체 / 추가 입고','Nouveau fournisseur / réception ajoutée'):key||t('공급업체 미지정','Fournisseur non défini');
 const statusLabel=key=>({pending:t('입고 확인 대기','À confirmer'),partial:t('부분 확인','Confirmation partielle'),complete:t('입고 확인 완료','Réception confirmée'),none:t('입고 대상 없음','Aucune réception attendue')}[key]);
 const ids=new Set(stock.map(p=>p.id));
 const history=(book.history||[]).map(r=>({...r,changes:r.changes.filter(c=>ids.has(c.productId))})).filter(r=>r.changes.length);
 const losses=(book.losses||[]).filter(l=>ids.has(l.productId));
 const name=p=>e(fr?p.titleFr:p.titleKo);
 const difference=(received,confirmed)=>{const d=received-confirmed;return '<strong class="'+(d<0?'stock-negative':d>0?'stock-positive':'')+'">'+(d>0?'+':'')+d+'</strong>';};
 const button=(id,label,primary=false)=>'<button type="button" class="btn '+(primary?'primary':'neutral')+'" id="'+id+'">'+label+'</button>';
 const locked=!!book.finalizedAt;
 const pickupDay=Number.isFinite(Date.parse(book.pickupAt))?new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris'}).format(new Date(book.pickupAt)):dateParis();
 const headers=[t('확인 / 상품','Confirmer / article'),t('확정 발주','Commande fournisseur'),t('실제 입고','Réception réelle'),t('차이','Écart'),t('주문 배정','Affecté aux commandes'),t('현장 손실','Pertes'),t('대체품 확보','Réservé'),t('사용 가능','Disponible')];
 container.innerHTML='<div class="pickup-edit-head"><h3>'+t('입고·재고관리','Réceptions et stock')+'</h3>'+button('inventory-refresh',t('새로고침','Actualiser'))+'</div>'+
 '<p class="notice">'+t('확정 발주량을 기준으로 시작합니다. 실제 입고량을 확인하거나 수정하세요. 공급업체 부족·대체 납품은 입고량으로, 현장 분실·오배송·파손은 아래 손실 기록으로 처리합니다. 같은 물량을 두 번 차감하지 마세요.','La commande fournisseur confirmée sert de base. Confirmez ou corrigez la réception réelle. Livraison incomplète ou substitution : réception ; perte, erreur ou casse sur place : registre des pertes. Ne déduisez pas deux fois la même quantité.')+'</p>'+
 (locked?'<p class="notice warning">'+t('결산이 확정되었습니다. 정정 상태로 전환한 뒤 저장할 수 있습니다.','Le règlement est clôturé. Rouvrez-le pour modifier.')+'</p>':'')+
 '<h3>'+t('업체별 입고 확인','Confirmation par fournisseur')+'</h3><div class="inventory-suppliers">'+[...groups,extra].map((g,index)=>'<button type="button" class="inventory-supplier '+(g===active?'active':'')+'" data-inventory-supplier="'+index+'" aria-pressed="'+(g===active)+'"><strong>'+e(supplierName(g.key))+'</strong><span class="inventory-supplier-status '+g.status+'">'+statusLabel(g.status)+(g.expected.length?' · '+g.confirmed+' / '+g.expected.length:'')+'</span>'+(g.discrepancies?'<small class="stock-negative">'+t('재고 확인 필요','Stock à vérifier')+' '+g.discrepancies+'</small>':'')+'</button>').join('')+'</div>'+
 '<h3 class="inventory-selected-heading">'+e(supplierName(active.key))+' · '+statusLabel(active.status)+'</h3>'+
 (!locked&&active.expected.length?'<div class="actions">'+button('inventory-select-unconfirmed',t('미확인 상품 전체 선택','Sélectionner toutes les réceptions non confirmées'))+'</div>':'')+
 (stock.length?'<div class="sheet pickup-inventory-sheet"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+stock.map(p=>'<tr><th><label><input type="checkbox" data-receipt-check="'+e(p.id)+'" '+(locked?'disabled':'')+'> '+name(p)+'</label><small>'+e(p.supplier)+(p.inventoryOnly?' · '+t('추가 입고','Réception ajoutée'):'')+'</small>'+(p.receipt?'<small>'+e(kinds.find(k=>k[0]===p.receipt.kind)?.[1]||p.receipt.kind)+' · '+e(p.receipt.operator)+'<br>'+e(p.receipt.reason)+'</small>':'')+'</th><td>'+n(p.confirmedQty)+'</td><td><input data-receipt-qty="'+e(p.id)+'" type="number" inputmode="numeric" min="0" max="100000" step="1" value="'+(p.receivedQty??'')+'" '+(locked?'disabled':'')+'><small>'+t(p.receipt?'확인됨':p.confirmedQty!=null?'발주 기준 · 미확인':'발주 미확인',p.receipt?'Confirmé':p.confirmedQty!=null?'Commande · à vérifier':'Commande non liée')+'</small></td><td data-receipt-difference="'+e(p.id)+'">'+(p.receipt&&p.confirmedQty!=null?difference(p.receivedQty,p.confirmedQty):'—')+'</td><td>'+p.allocatedQty+(p.coveredShortageQty?'<small>'+t('물리 부족 반영','Reliquat expliqué')+' '+p.coveredShortageQty+'</small>':'')+'</td><td>'+p.lossQty+'</td><td>'+p.reservedQty+'</td><td><strong class="'+(p.balance<0?'stock-negative':'')+'">'+n(p.available)+'</strong>'+(p.balance<0?'<small class="stock-negative">'+t('부족','Manque')+' '+(-p.balance)+'</small>':p.available==null?'<small>'+t('재고 확인 필요','Stock à vérifier')+'</small>':'')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted small">'+t('이 업체의 등록된 상품이 없습니다. 추가 입고 상품을 등록할 수 있습니다.','Aucun article enregistré pour ce fournisseur. Vous pouvez ajouter une réception.')+'</p>')+
 (!locked?'<p class="muted small">'+t('수량을 수정하면 저장 대상으로 선택됩니다. 발주와 동일한 실제 입고도 체크하여 확인할 수 있습니다. 목록에 없는 대체품은 아래에서 추가하세요.','Toute modification sélectionne l’article. Cochez aussi les réceptions conformes pour les confirmer. Ajoutez ci-dessous un article de remplacement absent de la liste.')+'</p><div id="inventory-new-items"></div>'+button('inventory-add-item',t('+ 목록에 없는 추가 입고 상품','+ Nouvel article reçu'))+
 '<label>'+t('입고 처리 구분','Type de réception')+'<select id="inventory-kind">'+kinds.map(([key,label])=>'<option value="'+key+'">'+label+'</option>').join('')+'</select></label>'+
 '<label>'+t('실제 입고일','Date réelle de réception')+'<input type="date" id="inventory-date" max="'+dateParis()+'" value="'+(pickupDay<=dateParis()?pickupDay:dateParis())+'"></label><label>'+t('담당자 (필수)','Responsable (obligatoire)')+'<input id="inventory-operator" maxlength="120" value="'+e(operator)+'"></label><label>'+t('입고 수정 사유 / 공급업체 증빙 (필수)','Motif / preuve fournisseur (obligatoire)')+'<textarea id="inventory-reason" maxlength="500"></textarea></label>'+button('inventory-save',t('실제 입고량 저장','Enregistrer les réceptions'),true):'')+
 '<details class="pickup-inventory-history"><summary>'+t('입고 기록 및 정정 이력','Historique des réceptions et corrections')+' ('+history.length+')</summary>'+
 (history.length?'<div class="sheet pickup-inventory-sheet"><table><thead><tr>'+[t('일시 / 담당자','Date / responsable'),t('처리 구분','Type'),t('상품별 변경','Modifications'),t('사유','Motif')].map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+history.map(r=>'<tr><td>'+e(r.actualDate||'')+'<small>'+e(new Date(r.at).toLocaleString(fr?'fr-FR':'ko-KR',{timeZone:'Europe/Paris'}))+'</small><small>'+e(r.operator)+'</small></td><td>'+e(kinds.find(k=>k[0]===r.kind)?.[1]||r.kind)+'</td><td>'+r.changes.map(c=>name(c)+' : '+n(c.beforeQty)+' → '+c.qty).join('<br>')+'</td><td>'+e(r.reason)+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted small">'+t('기록 없음','Aucun historique')+'</p>')+'</details>'+
 '<hr><h3>'+t('현장 분실 · 오배송 · 파손','Pertes, erreurs de remise et casse')+'</h3><p class="muted small">'+t('손실 원가는 기존 제품 손실 장부에 직접 기록됩니다. 고객의 주문·수령·환불은 자동 변경되지 않습니다. 관련 주문이 있다면 지정하세요.','Le coût est inscrit directement au registre existant des pertes. La commande, la remise et le remboursement ne sont pas modifiés automatiquement. Indiquez la commande liée si elle existe.')+'</p>'+
 (losses.length?'<div class="sheet pickup-inventory-sheet"><table><thead><tr>'+[t('상품 / 유형','Article / type'),t('수량','Quantité'),t('원가','Coût'),t('사유 / 담당자','Motif / responsable'),t('관리','Gestion')].map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+losses.map(p=>'<tr><th>'+name(p)+'<small>'+e(lossKinds.find(k=>k[0]===p.kind)?.[1]||(p.kind==='replacement'?t('대체품 제공','Remplacement'):p.kind))+'</small></th><td>'+p.qty+'</td><td>'+money(p.amountCents)+'</td><td>'+e(p.reason)+'<small>'+e(p.operator)+' · '+e(p.orderRef||'')+'</small></td><td>'+(p.voidedAt?t('정정 취소','Annulée'):locked||p.replacementRequestId?t('기록 유지','Conservée'):'<button type="button" class="btn neutral" data-inventory-void="'+e(p.id)+'">'+t('정정 취소','Annuler la saisie')+'</button>')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted">'+t('기록된 제품 손실 없음','Aucune perte enregistrée')+'</p>')+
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
   await request(op,{...data,[key]:pending.id});pending=null;await onSaved(active.key===null&&data.newItems?.length?data.newItems[0].supplier:active.key);
  }catch(err){showError(err.message);button.disabled=false;}finally{busy=false;}
 };
 const hasUnsaved=()=>!locked&&(container.querySelectorAll('[data-receipt-check]:checked').length>0||container.querySelectorAll('.pickup-inventory-new').length>0||!!field('inventory-reason')?.value.trim()||!!field('inventory-loss-reason')?.value.trim()||!!field('inventory-loss-qty')?.value);
 const mayLeave=()=>!busy&&(!hasUnsaved()||confirm(t('저장하지 않은 입고 입력이 있습니다. 이동할까요?','Des réceptions ne sont pas enregistrées. Continuer ?')));
 field('inventory-refresh').onclick=()=>{if(mayLeave())onRefresh(active.key);};
 for(const btn of container.querySelectorAll('[data-inventory-supplier]'))btn.onclick=()=>{
  const next=[...groups,extra][Number(btn.dataset.inventorySupplier)];
  if(next!==active&&mayLeave())renderInventory(container,{book,orders,fr,operator,request,eventId,supplier:next.key,onSaved,onRefresh});
 };
 if(locked)return;
 const selectAll=field('inventory-select-unconfirmed');
 if(selectAll)selectAll.onclick=()=>{
  for(const p of active.expected.filter(p=>!p.receipt)){
   const input=$('[data-receipt-qty="'+p.id+'"]');
   if(input.value!==''&&Number.isSafeInteger(Number(input.value))&&Number(input.value)>=0)$('[data-receipt-check="'+p.id+'"]').checked=true;
  }
 };
 for(const p of stock){
  const input=$('[data-receipt-qty="'+p.id+'"]'),check=$('[data-receipt-check="'+p.id+'"]');
  input.addEventListener('input',()=>{check.checked=true;const cell=$('[data-receipt-difference="'+p.id+'"]');cell.innerHTML=p.confirmedQty!=null&&input.value!==''&&Number.isSafeInteger(Number(input.value))&&Number(input.value)>=0?difference(Number(input.value),p.confirmedQty):'—';});
 }
 field('inventory-add-item').onclick=()=>{
  const area=field('inventory-new-items');
  if(area.children.length>=10)return;
  area.insertAdjacentHTML('beforeend','<div class="pickup-inventory-new"><h4>'+t('추가 입고 상품 (온라인 비공개)','Nouvel article reçu (non publié)')+'</h4><label>'+t('한국어 상품명','Nom coréen')+'<input data-new-ko maxlength="120"></label><label>'+t('프랑스어 상품명 (선택)','Nom français (facultatif)')+'<input data-new-fr maxlength="120"></label><label>'+t('공급업체','Fournisseur')+'<input data-new-supplier maxlength="120" value="'+e(active.key||'')+'" '+(active.key?'readonly':'')+'></label><label>'+t('실제 입고량','Quantité reçue')+'<input data-new-qty type="number" min="1" max="100000" step="1" inputmode="numeric"></label><label>'+t('실제 개당 매입가 TTC (€)','Coût réel unitaire TTC (€)')+'<input data-new-cost type="number" min="0" step="0.01"></label><label>'+t('개당 판매가 (€·현장판매 시)','Prix unitaire (€·vente sur place)')+'<input data-new-price type="number" min="0" step="0.01" value="0"></label><label>'+t('보관 방식','Conservation')+'<select data-new-storage><option value="ambient">'+t('상온','Ambiante')+'</option><option value="chilled">'+t('냉장','Réfrigéré')+'</option><option value="frozen">'+t('냉동','Congelé')+'</option></select></label><button type="button" class="btn neutral" data-new-remove>'+t('삭제','Supprimer')+'</button></div>');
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
   if(new Set(newItems.map(i=>i.supplier)).size>1)throw Error(t('한 번에 한 업체의 추가 입고만 저장하세요.','Enregistrez les réceptions ajoutées d’un seul fournisseur à la fois.'));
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
  busy=true;btn.disabled=true;try{await request('saveEventLoss',{eventId,revision:book.revision,action:'void',lossId:btn.dataset.inventoryVoid,reason:reason.trim(),operator:who.trim(),confirm:true});await onSaved(active.key);}catch(err){showError(err.message);btn.disabled=false;}finally{busy=false;}
 };
}

const e=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=c=>(c/100).toLocaleString('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';
function itemRow(stock,fr,item={}){
 const t=(ko,french)=>fr?french:ko;
 const choices=stock.filter(p=>p.available>0||p.id===item.id);
 const options='<option value="">'+t('재고 상품 선택','Choisir dans le stock')+'</option>'+choices.map(p=>'<option value="'+e(p.id)+'" '+(p.id===item.id?'selected':'')+'>'+e((fr?p.titleFr:p.titleKo)||p.titleKo)+' · '+t('잔량','Restant')+' '+(p.available??'—')+' · '+(p.source==='receipt'?t('실제 입고','Réception réelle'):t('확정 발주','Commande confirmée'))+' · '+money(p.priceCents)+'</option>').join('');
 return '<div class="replacement-item-row"><select data-replacement-product aria-label="'+t('대체 상품','Article de remplacement')+'">'+options+'</select><label>'+t('수량','Quantité')+' <input data-replacement-qty type="number" inputmode="numeric" min="1" step="1" value="'+(item.qty||1)+'"></label><button type="button" class="btn neutral" data-replacement-remove aria-label="'+t('품목 삭제','Supprimer')+'">×</button></div>';
}
export function replacementPicker(stock,fr,items=[],{pickup=false}={}){
 const t=(ko,french)=>fr?french:ko;
 return '<div class="replacement-picker"><p class="muted small">'+(pickup?t('지금 실제 전달한 대체품만 선택하세요. 저장 즉시 재고에서 차감됩니다. 금액 합의와 환불은 후속 관리에서 처리합니다.','Choisissez uniquement les articles effectivement remis. Le stock est débité à l’enregistrement ; le règlement et le remboursement seront traités ultérieurement.'):t('확정 발주 및 실제 입고·판매·손실·대체품 확보 내역에 연동된 잔량입니다. 실제 재고도 확인해 주세요. 저장하면 수량을 확보하고, 환불 관리에서 실제 전달과 고객 동의를 확인한 뒤 최종 승인합니다.','Solde des commandes fournisseur, réceptions, ventes, pertes et réservations. Vérifiez le stock physique. L’enregistrement réserve la quantité ; validez la remise réelle et le consentement dans la gestion des remboursements.'))+'</p>'+
 '<div data-replacement-rows>'+(items.length?items:[{}]).map(i=>itemRow(stock,fr,i)).join('')+'</div><button type="button" class="btn neutral" data-replacement-add>'+t('+ 대체 상품 추가','+ Ajouter un article')+'</button><p class="muted small" data-replacement-total></p></div>';
}
export function bindReplacementPicker(container,stock,fr){
 const t=(ko,french)=>fr?french:ko;
 const refresh=()=>{
  let total=0;
  for(const row of container.querySelectorAll('.replacement-item-row')){
   const p=stock.find(p=>p.id===row.querySelector('[data-replacement-product]').value),qty=row.querySelector('[data-replacement-qty]');
   qty.max=p?.available??0;if(p)total+=p.priceCents*(Number(qty.value)||0);
  }
  container.querySelector('[data-replacement-total]').textContent=t('대체품 판매가 합계: ','Valeur de vente des remplacements : ')+money(total);
 };
 container.addEventListener('click',ev=>{
  if(ev.target.closest('[data-replacement-add]')){container.querySelector('[data-replacement-rows]').insertAdjacentHTML('beforeend',itemRow(stock,fr));refresh();}
  if(ev.target.closest('[data-replacement-remove]')){ev.target.closest('.replacement-item-row').remove();refresh();}
 });
 container.addEventListener('input',refresh);container.addEventListener('change',refresh);refresh();
}
export function readReplacementPicker(container,stock,fr){
 const t=(ko,french)=>fr?french:ko,items=[];
 for(const row of container.querySelectorAll('.replacement-item-row')){
  const id=row.querySelector('[data-replacement-product]').value,qty=Number(row.querySelector('[data-replacement-qty]').value),p=stock.find(p=>p.id===id);
  if(!p||!Number.isSafeInteger(qty)||qty<1||p.available===null||qty>p.available||items.some(i=>i.id===id))
   throw new Error(t('대체 상품을 중복 없이 선택하고 재고 범위 내 수량을 입력하세요.','Choisissez des articles distincts et des quantités dans la limite du stock.'));
  items.push({id,qty});
 }
 if(!items.length)throw new Error(t('대체 상품을 선택하세요.','Choisissez un article de remplacement.'));
 return items;
}

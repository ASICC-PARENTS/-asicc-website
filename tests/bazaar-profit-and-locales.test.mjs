import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read=path=>readFile(new URL(path,import.meta.url),'utf8');

test('event expenses use an admin-only, revisioned record separate from event closure and purchase orders',async()=>{
  const service=await read('../firebase-functions-bazaar/bazaar/service.mjs');
  assert.match(service,/const eventFinancials=db\.collection\('bazaarEventFinancials'\)/);
  assert.match(service,/op==='saveEventExpenses'/);
  assert.match(service,/op==='finalizeEventFinancials'/);
  assert.match(service,/if\(old\.finalizedAt\)throw new HttpsError\('failed-precondition'/);
  assert.match(service,/eventArchives\.doc\(eventId\)/);
  assert.match(service,/eventFinancials\.doc\(planned\?'planned-'\+eventId:eventId\)/);
});

test('settlement UI keeps vendor purchase orders and adds independent event profit and expense controls',async()=>{
  const app=await read('../src/lib/bazaar/admin/app.js');
  assert.match(app,/전체 바자회 수익 결산/);
  assert.match(app,/예상 매출총이익/);
  assert.match(app,/상품 매입비용 TTC/);
  assert.match(app,/data-action="expense-add"/);
  assert.match(app,/data-action="profit-excel"/);
  assert.match(app,/data-action="profit-pdf"/);
  assert.match(app,/data-action="settlement-finalize"/);
  assert.match(app,/data-action="settlement-reopen"/);
  assert.match(app,/구매발주서 미리보기/);
});

test('French bazaar administrator route has translated shell and dynamic administration labels',async()=>{
  const screen=await read('../src/lib/bazaar/admin/Screen.astro');
  const locale=await read('../src/lib/bazaar/admin/i18n.js');
  assert.match(screen,/fr:'Gestion du bazar en ligne'/);
  assert.match(screen,/data-lang=\{lang\}/);
  assert.match(locale,/observeAdminLocale/);
  assert.match(locale,/Commandes par produit/);
  assert.match(locale,/Résultat global du bazar/);
});

test('product editor uses TTC-only costs, bidirectional selling prices and checks every row before saving',async()=>{
  const app=await read('../src/lib/bazaar/admin/app.js');
  const service=await read('../firebase-functions-bazaar/bazaar/service.mjs');
  assert.match(app,/모든 가격은 TTC 기준입니다/);
  assert.match(app,/매입 단가 TTC/);
  assert.match(app,/발주 단위당 수량/);
  assert.match(app,/발주 단위/);
  assert.match(app,/data-key="sale"/);
  assert.match(app,/if\(k!==\x27roi\x27\)margin\.value/);
  assert.match(app,/updateCalculatedPrice\(p,val\)/);
  assert.match(app,/필수입력 항목이 누락되었거나 유효하지 않은 상품/);
  assert.match(app,/현재 숨겨진 열입니다/);
  assert.match(app,/data-action="product-validation-focus"/);
  assert.match(service,/TTC 판매가격이 없거나 0 이하입니다/);
  assert.doesNotMatch(service,/out\.boxPriceTtcCents=Math\.round\(out\.boxPriceHtCents/);
});

test('product table exposes direct column gestures and buyer-row preview without a real order action',async()=>{
  const app=await read('../src/lib/bazaar/admin/app.js');
  assert.match(app,/h\.oncontextmenu=/);
  assert.match(app,/h\.ondrop=/);
  assert.match(app,/fitColumn\(table,names\[i\],key\)/);
  assert.match(app,/data-col-menu="hide"/);
  assert.match(app,/data-col-menu="pin"/);
  assert.match(app,/renderShopProducts\(products\.map/);
  assert.match(await read('../src/pages/[lang]/bazaar/index.astro'),/renderShopProducts\(products,lang/);
  assert.doesNotMatch(app,/data-action="preview-add"/);
  assert.match(app,/changeCartQuantity\(previewCart/);
  assert.match(app,/class="bz-btn" disabled/);
});


test('CMS bilingual text pairs have a French value and no untranslated Korean UI copy',async()=>{
  const {readdir}=await import('node:fs/promises');
  const {join}=await import('node:path');
  const root=new URL('../src/data/',import.meta.url);
  const {fileURLToPath}=await import('node:url');
  const findings=[];let checked=0;
  async function walk(dir){for(const entry of await readdir(dir,{withFileTypes:true})){
    const path=join(dir,entry.name);if(entry.isDirectory()){await walk(path);continue;}
    if(!entry.name.endsWith('.json'))continue;
    const content=JSON.parse(await readFile(path,'utf8'));
    function check(value,key){if(!value||typeof value!=='object')return;
      if(typeof value.ko==='string'&&value.ko.trim()){
        checked++;
        if(typeof value.fr!=='string'||!value.fr.trim())findings.push(path+': '+key+' missing French');
        else if(/[가-힣]{2,}/.test(value.fr)&&!(entry.name==='navigation.json'&&key==='lang_switch'))findings.push(path+': '+key+' Korean in French');
      }
      for(const [k,v] of Object.entries(value))check(v,key?key+'.'+k:k);
    }check(content,'');
  }}await walk(fileURLToPath(root));
  assert.ok(checked>100,'Expected the CMS bilingual dictionary to be checked');
  assert.deepEqual(findings,[]);
});

test('administrator French labels distinguish cancellation action and status',async()=>{
  const {translateAdminText}=await import('../src/lib/bazaar/admin/i18n.js');
  for(const key of ["지난 바자회 상품 복사","복사하지 않음","송금 신고 접수","주문번호","정정 사유","관리 탭","상품명 · 프랑스어","공급업체명","집계 기준","IBAN (FR · 27자리)","이름 · 주문번호 · 연락처 · 비고 검색","신고 완료","미신고","구매발주서","총 발주금액 TTC","운영진 계정으로 로그인해 주세요."]){
    assert.notEqual(translateAdminText(key),key,key);
    assert.doesNotMatch(translateAdminText(key),/[가-힣]/);
  }
  assert.equal(translateAdminText('취소'),'Annuler');
  assert.equal(translateAdminText('Utilisateur'),'Utilisateur');
  const app=await read('../src/lib/bazaar/admin/app.js');
  assert.ok(app.includes("canceled:[fr?'Annulée':'취소'"));
});

test('French native admin dialogs and test sign-in have explicit translations',async()=>{
  const app=await read('../src/lib/bazaar/admin/app.js');
  assert.doesNotMatch(app,/(?:alert|confirm|prompt)\(['"][^'"]*[가-힣]/);
  assert.ok(app.includes("language('최종 확인','CONFIRMER')"));
  const api=await read('../src/lib/bazaar/api.ts');
  assert.ok(api.includes("t('테스트 로그인','Connexion de test')"));
});


test('legacy purchasing units infer EA for single-unit packs and preserve explicit selection',async()=>{
  const app=await read('../src/lib/bazaar/admin/app.js');
  const line=app.match(/^const purchaseUnit=(.*);$/m)[1];
  const unit=Function('return ('+line+')')();
  assert.equal(unit({pack:1}),'EA');
  assert.equal(unit({pack:12}),'BOX');
  assert.equal(unit({pack:1,purchaseUnit:'BOX'}),'BOX');
  assert.match(app,/unit:p\.purchaseUnit/);
  assert.match(app,/snapshot\?\.purchaseUnit/);
});


test('purchase demand uses active event name but retains snapshot price, quantity and historical names',async()=>{
  const app=await read('../src/lib/bazaar/admin/app.js');
  const source=app.slice(app.indexOf('function demands(){'),app.indexOf('function vendors(){'));
  const orders=[{items:[['불고기 소스',3,12,'sauce',{supplier:'K커머셜',packQty:2,boxPriceTtcCents:1600}]]}];
  const event={products:[{id:'sauce',ko:'불고기 소스 2kg',pack:4,buy:30}]};
  const get=historical=>Function('accepted','selectedEvent','current','finance',source+';return demands()')(()=>orders,()=>event,()=>historical,n=>Math.round(n*100)/100)[0];
  const row=get(false);
  assert.equal(row.ko,'불고기 소스 2kg');
  assert.deepEqual(row.originalNames,['불고기 소스']);
  assert.equal(row.pack,2);assert.equal(row.buy,16);assert.equal(row.ordered,3);assert.equal(row.minimum,2);assert.equal(row.revenue,36);
  assert.equal(orders[0].items[0][0],'불고기 소스');
  assert.equal(get(true).ko,'불고기 소스');
  assert.match(app,/if\(!current\(\)&&!doc\.confirmed\)/);
  assert.match(app,/if\(!line\.manual&&demand\?\.originalNames\.includes\(line\.name\)\)line\.name=demand\.ko/);
});


test('order Excel includes per-order active and canceled items with quantities in both languages',async()=>{
  const app=await read('../src/lib/bazaar/admin/app.js');
  const source=app.slice(app.indexOf('function exportOrderList(){'),app.indexOf('const orderColumns='));
  const item=['불고기 소스 2kg',2,10,'sauce',{titleFr:'Sauce bulgogi 2 kg'}];
  const canceled={titleKo:'총각김치',titleFr:'Kimchi de radis',qty:1};
  const order={ref:'BZTEST',name:'Test',status:'confirmed',items:[item],originalItems:[{qty:2},canceled],canceledItems:[canceled],payment:{original:3000,due:2000,deposited:3000}};
  const get=(fr,status)=>{let result;Function('language','fr','filteredOrders','orderWorkbook',source+';exportOrderList()')((ko,french)=>fr?french:ko,fr,()=>[{...order,status}],(...args)=>result=args);return result;};
  const [,headers,rows,widths]=get(false,'confirmed');
  assert.equal(headers[2],'상품 주문내역');assert.equal(headers[3],'취소 상품내역');
  assert.deepEqual(rows[0].slice(0,9),['BZTEST','Test','불고기 소스 2kg × 2','총각김치 × 1','',3,2,1,0]);
  assert.equal(rows[0].length,headers.length);assert.equal(rows[0][9],30);assert.equal(rows[0][10],20);assert.ok(widths[2]>40);
  assert.equal(get(true,'confirmed')[2][0][2],'Sauce bulgogi 2 kg × 2');
  assert.equal(get(true,'confirmed')[2][0][3],'Kimchi de radis × 1');
  assert.equal(get(false,'canceled')[2][0][2],'');
  assert.equal(get(false,'canceled')[2][0][6],0);
});


test('pickup contacts group exact normalized numbers and email, and sort visible orders',async()=>{
 const app=await read('../src/lib/bazaar/admin/pickup.js');
 const source=app.slice(app.indexOf(' const phoneKey='),app.indexOf(' const displayDate='));
 const rows=[{id:'a',name:'A',ref:'BZ010003',phone:'+33 6 12 34 56 78',phoneLast4:'5678',email:'A@EXAMPLE.TEST',remaining:2,status:'pending'},{id:'b',name:'B',ref:'BZ010001',phone:'06 12 34 56 78',phoneLast4:'5678',email:'a@example.test',remaining:5,status:'pending'},{id:'c',name:'C',ref:'BZ010002',phone:'07 11 11 56 78',phoneLast4:'5678',email:'other@example.test',remaining:1,status:'pending'}];
 const get=(sort,query='')=>Function('rows','sort','query','filter','fr','t',source+';return orderedRows().map(r=>[r.id,contactKey(r)])')(rows,sort,query,'open',false,(ko)=>ko);
 assert.deepEqual(get('phone-asc').map(r=>r[0]),['b','a','c']);
 assert.equal(get('phone-asc')[0][1],get('phone-asc')[1][1]);
 assert.notEqual(get('phone-asc')[0][1],get('phone-asc')[2][1]);
 assert.deepEqual(get('email-asc','a@example.test').map(r=>r[0]),['b','a']);
 assert.deepEqual(get('qty-desc').map(r=>r[0]),['b','a','c']);
 assert.match(app,/pickup-qty-pair/);assert.match(app,/data-pickup-group/);
 assert.match(app,/placeholder="—" data-pickup-qty/);
});

test('pickup displays and exports final quantities without historical-only lines; shortage and discrepancy remain visible',async()=>{
 const app=await read('../src/lib/bazaar/admin/pickup.js');
 const rows=[{id:'one',ref:'BZTEST0001',name:'Fixture',eligible:true,revision:1,orderRevision:2,status:'partial',remaining:1,received:3,shortage:2,note:'',followupDate:'',items:[
  {id:'rice',titleKo:'쌀',titleFr:'Riz',original:1,ordered:3,requested:3,delivered:2,shortage:0},
  {id:'roll',titleKo:'김말이',titleFr:'Rouleaux',original:2,ordered:0,requested:2,delivered:0,shortage:2},
  {id:'canceled',titleKo:'취소된 상품',titleFr:'Article annulé',original:7,ordered:0,requested:0,delivered:0,shortage:0},
  {id:'over',titleKo:'전달 확인 상품',titleFr:'Article à vérifier',original:1,ordered:0,requested:0,delivered:1,shortage:0}
 ]}];
 for(const fr of [false,true]){
  const source=app.replace(/^import .*;$/gm,'').replace('export function mountPickup','function mountPickup');
  const nodes={'#pickup-content':{innerHTML:''},'#pickup-list':{innerHTML:''},'#pickup-reason':{value:'Fixture correction'},'#pickup-save-error':{hidden:true,textContent:''},'[data-pickup-note="one"]':{value:''},'[data-pickup-date="one"]':{value:''}};
  for(const item of rows[0].items.filter(i=>i.requested>0||i.delivered>0)){
   nodes['[data-pickup-qty="one"][data-item="'+item.id+'"]']={value:String(Math.min(item.ordered,item.delivered))};
  }
  nodes['#pickup-content'].querySelectorAll=()=>[];
  nodes['[data-disposition-order="one"][data-disposition-item="rice"]']={querySelector:()=>({value:'followup'})};
  const handlers={},root={isConnected:true,innerHTML:'',classList:{toggle(){}},querySelector:k=>nodes[k]||null,addEventListener:(name,cb)=>handlers[name]=cb};
  let excel,correction,dialog,saveAttempts=0,rejectSave=true,refreshFails=false;
  const XLSX={utils:{book_new:()=>({}),aoa_to_sheet:data=>data,book_append_sheet:(_b,s)=>{excel=s;}},writeFile(){}};
  const request=async(op,data)=>{
   if(op==='pickupList'){if(refreshFails)throw Error('Fixture refresh unavailable');return {orders:rows,stock:[]};}
   if(op==='pickupCorrect'){
    saveAttempts++;
    if(rejectSave)throw Error('Fixture server rejection');
    correction=data;refreshFails=true;
    return {records:[{orderId:'one',revision:2,orderRevision:2,items:data.orders[0].items,note:'',followupDate:''}]};
   }
  };
  Function('document','setInterval','XLSX','confirm','root','options','const replacementPicker=()=>"<div></div>"; const bindReplacementPicker=()=>{}; '+source+';mountPickup(root,options)')({hidden:false},()=>0,XLSX,summary=>{dialog=summary;return true;},root,{request,eventId:'synthetic',fr});
  await new Promise(resolve=>setImmediate(resolve));
  const html=nodes['#pickup-content'].innerHTML;
  const mainHeader=fr?'Commande finale':'최종 주문',historic=fr?'Article annulé':'취소된 상품';
  assert.match(html,new RegExp(mainHeader));assert.doesNotMatch(html,/scope="col">(?:최초|Initial)</);
  assert.ok(!html.includes(historic));
  assert.ok(html.includes(fr?'Rouleaux':'김말이'));assert.ok(html.includes(fr?'Article à vérifier':'전달 확인 상품'));
  const click=async(action,extra={})=>{await handlers.click({target:{closest:selector=>selector==='[data-pickup-action]'?{dataset:{pickupAction:action,...extra}}:null}});};
  await click('tab',{pickupTab:'products'});
  assert.ok(nodes['#pickup-content'].innerHTML.includes(mainHeader));assert.ok(!nodes['#pickup-content'].innerHTML.includes(historic));
  await click('excel');
  assert.equal(excel[0].length,10);assert.ok(excel.every(r=>r.length===10));assert.equal(excel.length,4);
  assert.deepEqual(excel.slice(1).map(r=>r.slice(3,7)),[[3,2,0,1],[2,0,2,0],[0,1,0,0]]);
  await click('tab',{pickupTab:'orders'});
  await click('correct-one',{pickupId:'one'});
  assert.ok(!nodes['#pickup-content'].innerHTML.includes(historic));
  assert.doesNotMatch(nodes['#pickup-content'].innerHTML,/data-pickup-confirm/);
  assert.match(nodes['#pickup-content'].innerHTML,/pickup-save-error/);
  // Invalid correction fields show the error beside Save and never call the server.
  nodes['#pickup-reason'].value='';
  await click('correct-save');
  assert.equal(saveAttempts,0);assert.equal(nodes['#pickup-save-error'].hidden,false);
  nodes['#pickup-reason'].value='Fixture correction';
  const qty=nodes['[data-pickup-qty="one"][data-item="rice"]'];
  qty.value='4';
  await click('correct-save');
  assert.equal(saveAttempts,0);assert.match(nodes['#pickup-save-error'].textContent,fr?/Riz/:/쌀/);
  qty.value='1';
  // A server error must preserve the filled editor and permit retry.
  await click('correct-save');
  assert.equal(saveAttempts,1);assert.equal(nodes['#pickup-save-error'].textContent,'Fixture server rejection');
  assert.equal(qty.value,'1');assert.equal(nodes['#pickup-reason'].value,'Fixture correction');
  rejectSave=false;
  await click('correct-save');
  assert.equal(saveAttempts,2);
  assert.ok(!dialog.includes(historic));
  assert.ok(!dialog.includes(fr?'Rouleaux':'김말이'));
  assert.match(dialog,/2 → 1/);
  assert.deepEqual(correction.orders[0].items,[{id:'rice',qty:1,confirmed:true,disposition:'followup',shortageQty:0},{id:'roll',qty:0,confirmed:true},{id:'canceled',qty:0,confirmed:true},{id:'over',qty:0,confirmed:true}]);
  // Even if the list refresh fails immediately after a successful save, display the saved revision.
  assert.match(nodes['#pickup-content'].innerHTML,/<strong>1 \/ 5<\/strong>/);
 }
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {inventorySupplierGroups,renderInventory} from '../src/lib/bazaar/admin/pickup-inventory.js';
const p=(id,supplier,extra={})=>({id,supplier,titleKo:id,titleFr:id,confirmedQty:10,receivedQty:10,allocatedQty:5,available:5,balance:5,lossQty:0,reservedQty:0,selectable:true,boxPriceTtcCents:1000,packQty:5,...extra});
const stock=[
 p('A-1','Vendor A',{receipt:{kind:'receipt',operator:'Fixture',reason:'Counted'},receivedQty:8,available:3,balance:3}),
 p('A-2','Vendor A'),
 p('B-1','Vendor B',{receipt:{kind:'supplierShort',operator:'Fixture',reason:'Counted'},receivedQty:0,available:0,balance:-5}),
 p('B-unordered','Vendor B',{confirmedQty:null,receivedQty:null,allocatedQty:0,available:null,balance:null}),
 p('C-1','Vendor C',{confirmedQty:null,receivedQty:null,available:null,balance:null}),
 p('D-unordered','Vendor D',{confirmedQty:null,receivedQty:null,allocatedQty:0,available:null,balance:null}),
];
test('supplier status counts only expected products and saved actual receipts, never tentative PO quantity',()=>{
 const groups=inventorySupplierGroups(stock);
 assert.deepEqual(groups.map(g=>[g.key,g.status,g.confirmed,g.expected.length,g.discrepancies]),[
  ['Vendor A','partial',1,2,0],['Vendor B','complete',1,1,1],['Vendor C','pending',0,1,1],['Vendor D','none',0,0,0]]);
 assert.equal(inventorySupplierGroups([p('new','Vendor B',{inventoryOnly:true,confirmedQty:0,receipt:{}})])[0].status,'complete');
});
test('independent Korean and French supplier screen filters stock, losses and receipt audit with confirmed quantities and differences',()=>{
 const book={stock,revision:7,finalizedAt:'fixture',history:[{at:'2026-12-01T10:00:00Z',kind:'receipt',operator:'Fixture',reason:'Check',changes:[{productId:'A-1',titleKo:'AUDIT-A',titleFr:'AUDIT-A',qty:8,beforeQty:10},{productId:'B-1',titleKo:'AUDIT-B',titleFr:'AUDIT-B',qty:0,beforeQty:10}]}],
 losses:[{productId:'A-1',titleKo:'LOSS-A',titleFr:'LOSS-A',qty:1,amountCents:100,kind:'lost',reason:'Fixture'},{productId:'B-1',titleKo:'LOSS-B',titleFr:'LOSS-B',qty:1,amountCents:100,kind:'lost',reason:'Fixture'}]};
 for(const fr of [false,true]){
  const nodes={'#inventory-refresh':{}};
  const container={innerHTML:'',querySelector:s=>nodes[s],querySelectorAll:()=>[]};
  renderInventory(container,{book,supplier:'Vendor A',orders:[],fr,request:()=>assert.fail('read only'),onRefresh:()=>{},onSaved:()=>{}});
  assert.match(container.innerHTML,fr?/Confirmation partielle/:/부분 확인/);
  assert.match(container.innerHTML,/1 \/ 2/);assert.match(container.innerHTML,/data-receipt-qty="A-1"/);
  assert.doesNotMatch(container.innerHTML,/data-receipt-qty="B-1"/);
  assert.match(container.innerHTML,/AUDIT-A/);assert.doesNotMatch(container.innerHTML,/AUDIT-B/);
  assert.match(container.innerHTML,/LOSS-A/);assert.doesNotMatch(container.innerHTML,/LOSS-B/);
  assert.match(container.innerHTML,/<strong class="stock-negative">-2<\/strong>/);
  assert.doesNotMatch(container.innerHTML,/id="inventory-save"/);
 }
});
test('admin inventory route is independent from pickup, existing endpoints are reused',async()=>{
 const app=await readFile(new URL('../src/lib/bazaar/admin/app.js',import.meta.url),'utf8');
 const routes=await readFile(new URL('../src/pages/[lang]/bazaar/admin/[screen].astro',import.meta.url),'utf8');
 const pickup=await readFile(new URL('../src/lib/bazaar/admin/pickup.js',import.meta.url),'utf8');
 assert.match(routes,/'settlement','inventory','pickup'/);
 assert.match(app,/link\('settlement'\)[\s\S]*link\('inventory'\)[\s\S]*link\('pickup'\)/);
 assert.match(app,/request\('replacementStock',\{eventId,inventoryDetails:true\}\)/);
 assert.doesNotMatch(pickup,/renderPickupInventory|inventory-back|action==='inventory'/);
});
test('select all unconfirmed only checks selected supplier and saves actual quantities with unchanged API',async()=>{
 const nodes=new Map();
 const make=(key,value='')=>{const el={value,checked:false,hidden:false,textContent:'',innerHTML:'',addEventListener(){}};nodes.set(key,el);return el;};
 for(const id of ['inventory-refresh','inventory-select-unconfirmed','inventory-add-item','inventory-new-items','inventory-save','inventory-error','inventory-loss-product','inventory-loss-qty','inventory-loss-save'])make('#'+id);
 for(const [id,value] of Object.entries({'inventory-kind':'receipt','inventory-date':'2026-12-01','inventory-operator':'Fixture','inventory-reason':'Counted at delivery'}))make('#'+id,value);
 for(const item of stock){
  make('[data-receipt-qty="'+item.id+'"]',String(item.receivedQty??''));
  make('[data-receipt-check="'+item.id+'"]');
  make('[data-receipt-difference="'+item.id+'"]');
 }
 const container={innerHTML:'',querySelector:key=>nodes.get(key),querySelectorAll:()=>[]};
 let saved,payload,dialog;
 const old=globalThis.confirm;
 globalThis.confirm=value=>{dialog=value;return true;};
 try{
  renderInventory(container,{book:{stock,revision:7,history:[],losses:[]},orders:[],fr:false,eventId:'fixture',supplier:'Vendor A',
   request:async(op,data)=>{assert.equal(op,'savePickupReceipt');payload=data;},onSaved:async value=>{saved=value;},onRefresh:()=>{}});
  nodes.get('#inventory-select-unconfirmed').onclick();
  assert.equal(nodes.get('[data-receipt-check="A-1"]').checked,false);
  assert.equal(nodes.get('[data-receipt-check="A-2"]').checked,true);
  assert.equal(nodes.get('[data-receipt-check="B-1"]').checked,false);
  // Even if a stale DOM control from another supplier exists, it isn't submitted.
  nodes.get('[data-receipt-check="B-1"]').checked=true;
  nodes.get('[data-receipt-qty="A-2"]').value='12';
  await nodes.get('#inventory-save').onclick({currentTarget:nodes.get('#inventory-save')});
  assert.equal(saved,'Vendor A');
  assert.equal(payload.revision,7);
  assert.deepEqual(payload.items,[{id:'A-2',qty:12}]);
  assert.match(payload.requestId,/^[a-f0-9]{32}$/);
  assert.match(dialog,/A-2 : 10 → 12/);
  assert.doesNotMatch(dialog,/B-1/);
 }finally{if(old===undefined)delete globalThis.confirm;else globalThis.confirm=old;}
});

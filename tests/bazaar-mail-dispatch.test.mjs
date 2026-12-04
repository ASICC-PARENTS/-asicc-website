import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createMail, mailFields } from '../worker/bazaar/mail.mjs';
import { createMailAdmin } from '../worker/bazaar/mail-admin.mjs';

// An isolated, serial-transaction fixture. Provider HTTP is always stubbed;
// no Firebase, real addresses, external mail, or production credentials are used.
function memoryDb(initial={}) {
  const values=new Map(Object.entries(structuredClone(initial)));
  let tail=Promise.resolve();
  const snapshot=ref=>({id:ref.id,ref,exists:values.has(ref.path),data:()=>structuredClone(values.get(ref.path))});
  const doc=path=>({path,id:path.split('/').at(-1),collection:name=>({doc:id=>doc(path+'/'+name+'/'+id)}),get:async()=>snapshot(doc(path)),set:async(v,{merge=false}={})=>write(path,v,merge)});
  const write=(path,value,merge)=>values.set(path,structuredClone(merge?{...values.get(path),...value}:value));
  return {doc,collection:path=>({doc:id=>doc(`${path}/${id}`),where:(field,operator,value)=>({limit:count=>({get:async()=>({docs:[...values.keys()].filter(key=>key.startsWith(path+'/')&&values.get(key)[field]===value).slice(0,count).map(key=>snapshot(doc(key)))})})})}),getAll:async(...refs)=>refs.map(snapshot),values,
    runTransaction(fn){
      const result=tail.then(async()=>{
        const writes=[];
        const tx={get:async ref=>snapshot(ref),set:(ref,value,options)=>writes.push(()=>write(ref.path,value,options?.merge)),
          update:(ref,value)=>writes.push(()=>{assert(values.has(ref.path));write(ref.path,value,true);}),
          create:(ref,value)=>writes.push(()=>{assert(!values.has(ref.path));write(ref.path,value,false);}),
          delete:ref=>writes.push(()=>values.delete(ref.path))};
        const response=await fn(tx);for(const apply of writes)apply();return response;
      });tail=result.catch(()=>{});return result;
    }};
}
const eventId='bazaar-test-mail-dispatch';
const orderId='a12345678901234567890123456789012';
const anotherOrder='b12345678901234567890123456789012';
const jobId=orderId+'_receipt';
const anotherJob=anotherOrder+'_receipt';
const when=offset=>new Date(Date.now()+offset).toISOString();
const originalOrder={id:orderId,eventId,email:'person@example.test',orderRef:'BZ990001',lang:'ko',totalCents:850,items:[{id:'product',qty:1}],createdAt:when(-1000)};
const envelope=(order,type)=>({subject:`${type} ${order.orderRef}`,text:'Test only',html:'<p>Test only</p>'});
function fixture(record={},responses=[]){
  const db=memoryDb({[`bazaarOrders/${orderId}`]:originalOrder,[`bazaarOrders/${anotherOrder}`]:{...originalOrder,id:anotherOrder},
    [`bazaarOutbox/${jobId}`]:{...mailFields('receipt',when(-1000)),eventId,orderId,type:'receipt',createdAt:when(-1000),attempts:0,...record},
    [`bazaarOutbox/${anotherJob}`]:{...mailFields('receipt',when(-1000)),eventId,orderId:anotherOrder,type:'receipt'},
    [`bazaarEventProjects/${eventId}`]:{eventId,status:'published'},[`bazaarEventProjects/${eventId}/products/product`]:{soldQty:7},
    [`bazaarEventFinancials/${eventId}`]:{expenses:[]}});
  const calls=[],lookups=[];
  const mail=createMail({BAZAAR_MODE:'test',MAIL_MODE:'api',MAIL_PROVIDER:'brevo',BAZAAR_MAIL_FROM:'sender@example.test',BAZAAR_MAIL_API_KEY:'mock-only',TEST_MAIL_TO:'sink@example.test'},db,async(url,options)=>{
    if(options.method==='GET'){lookups.push(new URL(url));return responses.shift()??Response.json({events:[]});}
    assert.equal(url,'https://api.brevo.com/v3/smtp/email');
    const body=JSON.parse(options.body);assert.deepEqual(body.messageVersions[0].to,[{email:'sink@example.test'}]);calls.push(body);
    return responses.shift()??Response.json({messageId:'mock-'+calls.length},{status:201});
  });
  const manager=createMailAdmin(db,mail);
  const dispatch=(action='sendNow',extra={})=>manager.admin('mailJobAction',{eventId,id:jobId,action,confirm:true,...extra},'test-admin',envelope);
  const get=id=>db.values.get('bazaarOutbox/'+id);
  const untouched=()=>{
    assert.deepEqual(db.values.get('bazaarOrders/'+orderId),originalOrder);
    assert.deepEqual(db.values.get('bazaarOrders/'+anotherOrder),{...originalOrder,id:anotherOrder});
    assert.equal(get(anotherJob).status,'queued');
    assert.deepEqual(db.values.get(`bazaarEventProjects/${eventId}/products/product`),{soldQty:7});
    assert.deepEqual(db.values.get(`bazaarEventFinancials/${eventId}`),{expenses:[]});
  };
  const single=(kind='receipt',extra={})=>manager.admin('mailSingleSend',{eventId,orderId,kind,expectedEmail:originalOrder.email,requestId:'request-000000000001',confirm:true,...extra},'test-admin',envelope);
  const check=(extra={})=>manager.admin('mailCheckDelivery',{eventId,id:jobId,...extra},'test-admin',envelope);
  const status=()=>manager.admin('mailStatus',{id:orderId,eventId,includeManual:true},'test-admin',envelope);
  return {db,calls,lookups,mail,dispatch,single,check,status,get,untouched};
}

test('immediate dispatch sends only selected queued email, returns provider result and leaves actual order data untouched',async()=>{
  const f=fixture();const key=f.get(jobId).providerKey;
  const outcome=await f.dispatch();assert.equal(outcome.status,'sent');assert.equal(outcome.method,'Brevo');
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].headers.idempotencyKey,key);
  assert.equal(f.get(jobId).manualBy,'test-admin');assert.equal(f.get(jobId).providerId,'mock-1');
  assert.equal((await f.dispatch()).status,'sent');assert.equal(f.calls.length,1);f.untouched();
});
test('known failures retry using original key; uncertain provider outcome requires confirmation before retry',async()=>{
  const f=fixture({status:'failed',lastError:'provider-result-uncertain',deliveryUncertain:true,dueAt:null});
  const key=f.get(jobId).providerKey;
  await assert.rejects(f.dispatch(),{code:'failed-precondition'});assert.equal(f.calls.length,0);
  const outcome=await f.dispatch('sendNow',{providerConfirmedUnsent:true});assert.equal(outcome.status,'sent');
  assert.equal(f.get(jobId).retryHistory[0].reason,'provider-result-uncertain');
  assert.equal(f.calls[0].headers.idempotencyKey,key);f.untouched();
});
test('resending an accepted receipt preserves original acceptance, uses a new key and deduplicates concurrent requests',async()=>{
  const sentAt=when(-5000),f=fixture({status:'sent',sentAt,providerId:'old-accepted',dueAt:null});
  const key=f.get(jobId).providerKey;
  const outcomes=await Promise.all([f.dispatch('resend'),f.dispatch('resend')]);
  const id=outcomes[0].jobId;assert.equal(id,outcomes[1].jobId);assert.notEqual(id,jobId);assert.equal(f.calls.length,1);
  assert.equal(f.get(jobId).sentAt,sentAt);assert.equal(f.get(jobId).providerId,'old-accepted');assert.equal(f.get(jobId).resendJobId,id);
  assert.equal(f.get(id).status,'sent');assert.equal(f.get(id).resendOf,jobId);assert.notEqual(f.get(id).providerKey,key);
  await f.dispatch('resend');assert.equal(f.calls.length,1);f.untouched();
});
test('immediate dispatch does not bypass limits, off policy, future scheduling or event boundary',async()=>{
  const f=fixture({status:'delayed',dueAt:when(3600000)});
  await f.db.doc('bazaarMailUsage/brevo-rolling').set({slots:[],pauseUntil:Date.now()+3600000});
  assert.equal((await f.dispatch()).status,'delayed');assert.equal(f.calls.length,0);
  await f.db.doc('bazaarMailPolicies/'+eventId).set({modes:{receipt:'off'}});
  await assert.rejects(f.dispatch(),{code:'failed-precondition'});assert.equal(f.calls.length,0);
  await assert.rejects(f.dispatch('sendNow',{eventId:'another-bazaar-event'}),{code:'failed-precondition'});
  await assert.rejects(f.dispatch('sendNow',{confirm:false}),{code:'invalid-argument'});f.untouched();
  const future=fixture({status:'queued',dueAt:when(3600000)});await assert.rejects(future.dispatch(),{code:'failed-precondition'});assert.equal(future.calls.length,0);
});
test('provider failures are returned explicitly without claiming acceptance or retrying silently',async()=>{
  const f=fixture({},[new Response('{}',{status:403})]);
  const result=await f.dispatch();assert.equal(result.status,'failed');assert.equal(result.lastError,'provider-access-denied');assert.equal(f.calls.length,1);f.untouched();
  const g=fixture({},[new Response('{}',{status:503})]);const uncertain=await g.dispatch();
  assert.equal(uncertain.status,'failed');assert.equal(uncertain.deliveryUncertain,true);assert.equal(g.calls.length,1);
  await assert.rejects(g.dispatch(),{code:'failed-precondition'});assert.equal(g.calls.length,1);g.untouched();
});
test('admin UI offers immediate delivery and separates acceptance from inbox delivery',()=>{
  const ui=readFileSync(new URL('../src/lib/bazaar/admin/mail.js',import.meta.url),'utf8');
  assert.match(ui,/queued:\['sendNow','cancel'\]/);assert.match(ui,/failed:\['sendNow'\]/);
  assert.match(ui,/brevo-send-now/);assert.match(ui,/수신함 도착 여부는 미확인/);
  const service=readFileSync(new URL('../firebase-functions-bazaar/bazaar/service.mjs',import.meta.url),'utf8');
  assert.match(service,/await requireAdmin\(req\);/);assert.match(service,/mailAdmin\(op,data,req.auth.uid,message\)/);
});

test('canceled order is not re-mailed, and a reserved OVH message cannot be sent concurrently',async()=>{
  const canceled=fixture();
  await canceled.db.doc('bazaarOrders/'+orderId).set({...originalOrder,canceledAt:when(-1000),cancelReason:'buyer'});
  assert.equal((await canceled.dispatch()).status,'skipped');assert.equal(canceled.calls.length,0);
  const accepted=fixture({status:'sent',sentAt:when(-1000)});
  await accepted.db.doc('bazaarOrders/'+orderId).set({...originalOrder,canceledAt:when(-1000),cancelReason:'buyer'});
  await assert.rejects(accepted.dispatch('resend'),{code:'failed-precondition'});assert.equal(accepted.calls.length,0);
  const ovh=fixture({status:'manualReserved',manualBy:'other-admin'});
  await assert.rejects(ovh.dispatch(),{code:'failed-precondition'});assert.equal(ovh.calls.length,0);
});

test('selected mail type can be created before any outbox record exists, without touching order and inventory',async()=>{
  const f=fixture();
  const r=await f.single('pickup');
  assert.equal(r.status,'sent');assert.equal(r.jobId,orderId+'_pickup');assert.equal(f.calls.length,1);
  assert.match(f.calls[0].subject,/^pickup /);
  assert.equal((await f.single('pickup')).jobId,r.jobId);assert.equal(f.calls.length,1);
  const repeat=await f.single('pickup',{requestId:'request-000000000002'});
  assert.equal(repeat.status,'sent');assert.notEqual(repeat.jobId,r.jobId);assert.equal(f.calls.length,2);
  assert.equal(f.get(r.jobId).providerId,'mock-1');assert.equal(f.get(repeat.jobId).resendOf,r.jobId);f.untouched();
});
test('explicit resend preserves original and refuses duplicate concurrent request, wrong address, wrong state and off policy',async()=>{
  const f=fixture({status:'sent',sentAt:when(-2000),providerId:'original'});
  const [a,b]=await Promise.all([f.single(),f.single()]);
  assert.equal(a.jobId,b.jobId);assert.equal(f.calls.length,1);assert.equal(f.get(jobId).providerId,'original');
  await assert.rejects(f.single('pickup',{expectedEmail:'other@example.test'}),{code:'failed-precondition'});
  await assert.rejects(f.single('confirmed'),{code:'failed-precondition'});
  await assert.rejects(f.single('adminCancel'),{code:'failed-precondition'});
  await assert.rejects(f.single('refundCompleted',{jobId:jobId}),{code:'failed-precondition'});
  await f.db.doc('bazaarMailPolicies/'+eventId).set({modes:{pickup:'off'}});
  await assert.rejects(f.single('pickup'),{code:'failed-precondition'});
  assert.equal(f.calls.length,1);f.untouched();
});
test('explicit reminder may be repeated without modifying the order or its reminder timestamp',async()=>{
  const f=fixture();
  await f.db.doc('bazaarEventProjects/'+eventId).set({eventId,status:'published',transferCutoff:when(3600000)});
  const a=await f.single('reminderFinal');assert.equal(a.status,'sent');
  const b=await f.single('reminderFinal',{requestId:'request-000000000002'});assert.equal(b.status,'sent');
  assert.equal(f.calls.length,2);f.untouched();
});
test('direct queued record uses existing quota/lease and refuses an unverified prior delivery',async()=>{
  const f=fixture({status:'failed',deliveryUncertain:true});
  await assert.rejects(f.single(),{code:'failed-precondition'});assert.equal(f.calls.length,0);
  const g=fixture();await g.db.doc('bazaarMailUsage/brevo-rolling').set({slots:[],pauseUntil:Date.now()+3600000});
  assert.equal((await g.single()).status,'delayed');assert.equal(g.calls.length,0);g.untouched();
});
test('delivery lookup exact provider id and actual recipient, marks delivery separately, never sends',async()=>{
  const id='<old@provider.example>',date=when(-1000);
  const f=fixture({status:'sent',providerId:id,sentAt:when(-5000),sentSnapshot:{to:originalOrder.email}},[
    Response.json({events:[{messageId:id,email:'sink@example.test',event:'delivered',date},
      {messageId:'another',email:'sink@example.test',event:'hardBounce',date:when(0)},
      {messageId:id,email:'someone@example.test',event:'hardBounce',date:when(0)}]}),
    Response.json({events:[]}),new Response('{}',{status:403})]);
  const r=await f.check();assert.equal(r.delivery.state,'delivered');assert.equal(f.get(jobId).status,'sent');
  assert.equal(f.lookups[0].searchParams.get('messageId'),id);assert.equal(f.calls.length,0);
  assert.equal((await f.check()).delivery.state,'delivered');
  await assert.rejects(f.check(),{code:'failed-precondition'});assert.equal(f.get(jobId).delivery.state,'delivered');
  await assert.rejects(f.check({eventId:'another-bazaar-event'}),{code:'failed-precondition'});f.untouched();
});
test('delivery failure and missing event are not misrepresented as delivered or as failed send',async()=>{
  const id='<old@provider.example>';
  const f=fixture({status:'sent',providerId:id,sentAt:when(-5000)},[
    Response.json({events:[]}),Response.json({events:[{messageId:id,email:'sink@example.test',event:'hardBounce',date:when(-1000)}]})]);
  assert.equal((await f.check()).delivery.state,'unknown');
  assert.equal((await f.check()).delivery.state,'failed');assert.equal(f.get(jobId).status,'sent');assert.equal(f.calls.length,0);f.untouched();
  const g=fixture({status:'sent',providerId:'captured',sentAt:when(-5000)});
  await assert.rejects(g.check(),{code:'failed-precondition'});assert.equal(g.lookups.length,0);
});
test('individual send and delivery lookup are exposed in email-only UI',()=>{
  const ui=readFileSync(new URL('../src/lib/bazaar/admin/mail.js',import.meta.url),'utf8');
  assert.match(ui,/mailSingleSend/);assert.match(ui,/mailCheckDelivery/);assert.match(ui,/수신 서버 전달 완료/);
  assert.match(ui,/data-mail-kind/);assert.match(ui,/expectedEmail:manual.email/);
});

test('order mail selector shows only eligible ordinary kinds, including mail kinds with no prior history',async()=>{
  const f=fixture();let result=await f.status();
  assert.equal(result.manual.email,originalOrder.email);
  assert.deepEqual(result.manual.options.map(option=>option.kind).sort(),['other','pickup','receipt']);
  await f.db.doc('bazaarMailPolicies/'+eventId).set({modes:{pickup:'off'}});
  result=await f.status();assert.deepEqual(result.manual.options.map(option=>option.kind).sort(),['other','receipt']);
  await f.db.doc('bazaarOrders/'+orderId).set({...originalOrder,canceledAt:when(-1000),cancelReason:'buyer'});
  result=await f.status();assert.deepEqual(result.manual.options.map(option=>option.kind),['buyerCancel']);
  assert.equal(f.calls.length,0);
});

test('explicit manual reminder is allowed after both deadlines; automatic eligibility is unchanged',async()=>{
 const f=fixture();
 const event={eventId,status:'published',transferCutoff:when(3600000)};
 const expired={...originalOrder,paymentDeadline:when(-3600000)};
 await f.db.doc('bazaarEventProjects/'+eventId).set(event);
 await f.db.doc('bazaarOrders/'+orderId).set(expired);
 const r=await f.single('reminderFinal');assert.equal(r.status,'sent');assert.equal(f.calls.length,1);
 assert.deepEqual(f.db.values.get('bazaarOrders/'+orderId),expired);
 const {eligibleReminder}=await import('../worker/bazaar/mail.mjs');
 assert.equal(eligibleReminder(expired,event,{reminderMode:'auto'},Date.now()),false);
 const g=fixture();await g.db.doc('bazaarEventProjects/'+eventId).set({...event,transferCutoff:when(-1000),priorTransferCutoff:when(3600000)});
 assert.equal((await g.single('reminderFinal')).status,'sent');assert.equal(g.calls.length,1);
 assert.equal(eligibleReminder(originalOrder,{...event,transferCutoff:when(-1000)},{reminderMode:'auto'},Date.now()),false);
 g.untouched();
});
test('bulk manual reminder on closed, reconciled event delivers overdue unpaid order only',async()=>{
 const f=fixture();const event={eventId,status:'closed',transferCutoff:when(-3600000),endedAt:when(-1800000),reconciliationStartedAt:when(-1000),finalizedAt:when(-500)};
 const overdue={...originalOrder,paymentDeadline:when(-3600000)};
 await f.db.doc('bazaarEventProjects/'+eventId).set(event);
 await f.db.doc('bazaarOrders/'+orderId).set(overdue);
 const paid={...originalOrder,id:anotherOrder,bankConfirmedAt:when(-1000)};
 await f.db.doc('bazaarOrders/'+anotherOrder).set(paid);
 const manager=createMailAdmin(f.db,f.mail);
 const params={eventId,type:'reminderFinal',audience:'unpaid',excludeReported:true,ids:[orderId,anotherOrder]};
 const prep=await manager.admin('mailManualPrepare',params,'test-admin',envelope);
 assert.deepEqual(prep.recipients.map(x=>x.id),[orderId]);
 assert.deepEqual(prep.skipped,[{id:anotherOrder,reason:'audience-mismatch'}]);
 const queued=await manager.admin('mailManualQueue',params,'test-admin',envelope);
 assert.equal(queued.recipients.length,1);
 assert.equal(f.get(queued.recipients[0].jobId).manualLateReminder,true);
 const sent=await manager.admin('mailJobAction',{eventId,id:queued.recipients[0].jobId,action:'sendNow',confirm:true},'test-admin',envelope);
 assert.equal(sent.status,'sent');assert.equal(f.calls.length,1);
 const {reminderFinalAt,...unchanged}=f.db.values.get('bazaarOrders/'+orderId);
 assert.ok(reminderFinalAt);assert.deepEqual(unchanged,overdue);
 assert.deepEqual(f.db.values.get('bazaarEventProjects/'+eventId+'/products/product'),{soldQty:7});
 assert.deepEqual(f.db.values.get('bazaarEventFinancials/'+eventId),{expenses:[]});
 const again=await manager.admin('mailManualPrepare',params,'test-admin',envelope);
 assert.equal(again.recipients.length,1);assert.notEqual(again.recipients[0].jobId,queued.recipients[0].jobId);
 assert.equal(f.calls.length,1,'Preparing another reminder must not send it');
 await manager.admin('mailManualRelease',{...params,ids:[orderId],preparedJobIds:{[orderId]:again.recipients[0].jobId}},'test-admin',envelope);
 assert.equal(f.get(anotherJob).status,'queued');
 assert.deepEqual(f.db.values.get('bazaarOrders/'+anotherOrder),paid);
 await f.db.doc('bazaarEventProjects/'+eventId).set({...event,status:'draft'});
 await assert.rejects(manager.admin('mailManualPrepare',params,'test-admin',envelope),{code:'failed-precondition'});
});

test('legacy reminder timestamp without any actual mail record does not prevent manual prepare or delivery',async()=>{
 const f=fixture(),path='bazaarOrders/'+orderId,id=orderId+'_reminderFinal';
 const oldStamp=when(-300000);
 await f.db.doc(path).set({reminderFinalAt:oldStamp},{merge:true});
 await f.db.doc('bazaarEventProjects/'+eventId).set({eventId,status:'closed',transferCutoff:when(-1000)});
 assert.equal(f.get(id),undefined);
 const manager=createMailAdmin(f.db,f.mail);
 const params={eventId,type:'reminderFinal',audience:'unpaid',ids:[orderId]};
 const prepared=await manager.admin('mailManualPrepare',params,'test-admin',envelope);
 assert.equal(prepared.recipients[0].jobId,id);
 assert.equal(f.calls.length,0);assert.equal(f.db.values.get(path).reminderFinalAt,oldStamp);
 const exact={...params,preparedJobIds:{[orderId]:id}};
 assert.equal((await manager.admin('mailManualQueue',exact,'test-admin',envelope)).recipients[0].jobId,id);
 assert.equal(f.get(id).manualReminderSelected,true);
 // Test the queued scheduler route itself, not just immediate dispatch, with a stale marker.
 await f.mail.deliver(id,envelope);
 assert.equal(f.get(id).status,'sent');assert.equal(f.calls.length,1);
 assert.equal((await f.mail.status(orderId)).filter(row=>row.type==='reminderFinal'&&row.status==='sent').length,1);
 const {reminderFinalAt,...rest}=f.db.values.get(path);
 assert.notEqual(reminderFinalAt,oldStamp);assert.deepEqual(rest,originalOrder);
 assert.equal(f.get(anotherJob).status,'queued');
});

test('each deliberately repeated reminder has a new record; simultaneous prepares and queue retries reuse the current reservation',async()=>{
 const f=fixture(),path='bazaarOrders/'+orderId,base=orderId+'_reminderFinal';
 await f.db.doc('bazaarEventProjects/'+eventId).set({eventId,status:'closed',transferCutoff:when(-1000)});
 const prior={...mailFields('reminderFinal',null),eventId,orderId,type:'reminderFinal',status:'sent',sentAt:when(-100000),providerId:'original',sentSnapshot:{subject:'First reminder',text:'Original'}};
 await f.db.doc('bazaarOutbox/'+base).set(prior);
 await f.db.doc(path).set({reminderFinalAt:when(-100000)},{merge:true});
 const manager=createMailAdmin(f.db,f.mail);
 const params={eventId,type:'reminderFinal',audience:'unpaid',ids:[orderId]};
 const call=(op,extra={},uid='test-admin')=>manager.admin(op,{...params,...extra},uid,envelope);
 const [p,q]=await Promise.all([call('mailManualPrepare'),call('mailManualPrepare')]);
 const id=p.recipients[0].jobId;assert.notEqual(id,base);assert.equal(q.recipients[0].jobId,id);
 assert.equal((await call('mailManualPrepare',{},'other-admin')).skipped[0].reason,'reserved-by-other');
 assert.equal(f.get(id).resendOf,base);assert.equal(f.calls.length,0);
 await assert.rejects(f.single('reminderFinal'),{code:'failed-precondition'});
 const exact={preparedJobIds:{[orderId]:id}};
 const queued=await call('mailManualQueue',exact);assert.equal(queued.recipients[0].jobId,id);
 assert.equal((await call('mailManualQueue',exact)).recipients[0].jobId,id);
 assert.equal((await call('mailManualPrepare')).skipped[0].reason,'pending-existing');
 const result=await manager.admin('mailJobAction',{eventId,id,action:'sendNow',confirm:true},'test-admin',envelope);
 assert.equal(result.status,'sent');assert.equal(f.calls.length,1);
 assert.equal((await manager.admin('mailJobAction',{eventId,id,action:'sendNow',confirm:true},'test-admin',envelope)).status,'sent');assert.equal(f.calls.length,1);
 const {resendJobId,...baseRecord}=f.get(base);assert.equal(resendJobId,id);assert.deepEqual(baseRecord,prior);
 assert.notEqual(f.get(id).providerKey,f.get(base).providerKey);
 const next=(await call('mailManualPrepare')).recipients[0].jobId;
 assert.notEqual(next,id);
 assert.equal((await call('mailManualQueue',exact)).skipped[0].reason,'reservation-changed');
 assert.equal(f.get(next).status,'manualReserved');
 // A new OVH completion records a separate history entry (not a Brevo call).
 await call('mailManualComplete',{preparedJobIds:{[orderId]:next}});
 assert.equal(f.get(next).status,'manualSent');assert.equal(f.get(id).status,'sent');assert.equal(f.calls.length,1);
 assert.equal((await f.mail.status(orderId)).filter(row=>row.type==='reminderFinal'&&['sent','manualSent'].includes(row.status)).length,3);
 const reserved=(await call('mailManualPrepare')).recipients[0].jobId;
 await call('mailManualRelease',{preparedJobIds:{[orderId]:reserved}});
 assert.equal(f.get(reserved),undefined);assert.equal(f.get(base).resendJobId,next);assert.equal(f.get(base).sentAt,prior.sentAt);assert.equal(f.get(id).status,'sent');assert.equal(f.get(next).status,'manualSent');
 assert.equal(f.calls.length,1);
 const {reminderFinalAt,...rest}=f.db.values.get(path);assert.deepEqual(rest,originalOrder);
 assert.equal(f.get(anotherJob).status,'queued');
});

test('uncertain or in-progress repeat delivery remains blocked; no extra reminder is prepared or sent',async()=>{
 for(const patch of [{status:'sending'},{status:'failed',deliveryUncertain:true},{status:'delayed',mode:'manual'}]){
   const f=fixture(),base=orderId+'_reminderFinal',child=orderId+'_repeat_123456789';
   await f.db.doc('bazaarEventProjects/'+eventId).set({eventId,status:'closed',transferCutoff:when(-1000)});
   await f.db.doc('bazaarOutbox/'+base).set({eventId,orderId,type:'reminderFinal',status:'sent',sentAt:when(-1000),resendJobId:child});
   await f.db.doc('bazaarOutbox/'+child).set({eventId,orderId,type:'reminderFinal',mode:'manual',...patch});
   const manager=createMailAdmin(f.db,f.mail);
   const result=await manager.admin('mailManualPrepare',{eventId,type:'reminderFinal',audience:'unpaid',ids:[orderId]},'test-admin',envelope);
   assert.equal(result.recipients.length,0);assert.equal(f.get(base).resendJobId,child);assert.equal(f.calls.length,0);
 }
});

test('old queued reminder is not newly activated after cutoff; only a deliberate manual action can authorize one',async()=>{
 const f=fixture(),id=orderId+'_reminderFinal';
 await f.db.doc('bazaarEventProjects/'+eventId).set({eventId,status:'closed',transferCutoff:when(-1000)});
 const job={...mailFields('reminderFinal',when(-100)),eventId,orderId,type:'reminderFinal',mode:'manual',requestedAt:when(-2000)};
 await f.db.doc('bazaarOutbox/'+id).set(job);
 await f.mail.deliver(id,envelope);
 assert.equal(f.get(id).status,'skipped');assert.equal(f.calls.length,0);
 assert.equal((await f.single('reminderFinal')).status,'sent');assert.equal(f.calls.length,1);f.untouched();
});
test('late reminder rechecks current payment and cancellation before contacting the provider',async()=>{
 for(const patch of [{bankConfirmedAt:when(-100)},{transferReportedAt:when(-100)},{canceledAt:when(-100)}]){
   const f=fixture(),id=orderId+'_reminderFinal',path='bazaarOrders/'+orderId;
   await f.db.doc('bazaarEventProjects/'+eventId).set({eventId,status:'closed',transferCutoff:when(-1000)});
   const manager=createMailAdmin(f.db,f.mail);
   const params={eventId,type:'reminderFinal',audience:'unpaid',ids:[orderId]};
   assert.equal((await manager.admin('mailManualPrepare',params,'test-admin',envelope)).recipients.length,1);
   assert.equal((await manager.admin('mailManualQueue',params,'test-admin',envelope)).recipients.length,1);
   await f.db.doc(path).set(patch,{merge:true});
   await f.mail.deliver(id,envelope);
   assert.equal(f.get(id).status,'skipped');assert.equal(f.calls.length,0);
   await assert.rejects(f.single('reminderFinal'),{code:'failed-precondition'});
   assert.deepEqual(f.db.values.get(path),{...originalOrder,...patch});
 }
});
test('late manual reminder honors disabled policy, event matching, and provider limits',async()=>{
 const f=fixture(),path='bazaarEventProjects/'+eventId;
 const event={eventId,status:'closed',transferCutoff:when(-1000)};
 await f.db.doc(path).set({...event,eventId:'other-event'});
 await assert.rejects(f.single('reminderFinal'),{code:'failed-precondition'});
 await f.db.doc(path).set(event);
 await f.db.doc('bazaarMailPolicies/'+eventId).set({modes:{reminderFinal:'off'}});
 await assert.rejects(f.single('reminderFinal'),{code:'failed-precondition'});
 await f.db.doc('bazaarMailPolicies/'+eventId).set({modes:{reminderFinal:'manual'}});
 await f.db.doc('bazaarMailUsage/brevo-rolling').set({slots:[],pauseUntil:Date.now()+3600000});
 assert.equal((await f.single('reminderFinal')).status,'delayed');assert.equal(f.calls.length,0);f.untouched();
});

test('selected custom bilingual copy is persisted only on selected manual job; default ignores custom draft',async()=>{
 const {selectedMailCopy}=await import('../src/lib/bazaar/admin/mail-copy.mjs');
 const defaults={subjectKo:'기본 제목',introKo:'기본 안내',subjectFr:'Objet standard',introFr:'Texte standard'};
 const custom={subjectKo:'개별 제목',introKo:'개별 안내',subjectFr:'Objet personnalisé',introFr:'Texte personnalisé'};
 for(const mode of ['default','custom']){
  const f=fixture(),manager=createMailAdmin(f.db,f.mail);
  const policy={templates:{pickup:defaults}};
  await f.db.doc('bazaarMailPolicies/'+eventId).set(policy);
  const params={eventId,type:'pickup',audience:'valid',ids:[orderId]};
  const preview=(order,type,event,template)=>({subject:template.subjectKo,text:template.introKo,html:'<p>'+template.introFr+'</p>'});
  const prep=await manager.admin('mailManualPrepare',params,'test-admin',preview);
  assert.deepEqual(prep.recipients.map(row=>row.id),[orderId]);assert.equal(f.calls.length,0);
  const override=selectedMailCopy(mode,custom,defaults);
  assert.deepEqual(override,mode==='custom'?custom:{});
  const queued=await manager.admin('mailManualQueue',{...params,override},'test-admin',preview);
  assert.equal(f.calls.length,0);assert.equal(queued.recipients.length,1);
  const id=queued.recipients[0].jobId;
  assert.deepEqual(f.get(id).template,override);
  const result=await manager.admin('mailJobAction',{eventId,id,action:'sendNow',confirm:true},'test-admin',preview);
  assert.equal(result.status,'sent');assert.equal(f.calls.length,1);
  const expected=mode==='custom'?custom:defaults;
  assert.equal(f.calls[0].subject,expected.subjectKo);
  assert.equal(f.calls[0].textContent,expected.introKo);
  assert.equal(f.calls[0].htmlContent,'<p>'+expected.introFr+'</p>');
  assert.deepEqual(f.db.values.get('bazaarMailPolicies/'+eventId),policy);
  assert.equal(f.db.values.has('bazaarOutbox/'+anotherOrder+'_pickup'),false);
  f.untouched();
 }
});

test('refund RIB preview is read-only, stale preview rejected, selected order only captured exactly once',async()=>{
 const f=fixture();const path='bazaarOrders/'+orderId;
 const paid={...originalOrder,bankConfirmedAt:when(-5000),depositedCents:1400,refundedCents:50,reservedRefundCents:100,buyerToken:'a'.repeat(64)};
 await f.db.doc(path).set(paid);
 const call=(op,extra={})=>createMailAdmin(f.db,f.mail).admin(op,{eventId,orderId,...extra},'test-admin',envelope);
 const candidates=await call('mailRefundCandidates',{ids:[orderId,anotherOrder]});
 assert.equal(candidates.rows.length,1);assert.equal(candidates.rows[0].amountCents,400);
 const before=structuredClone([...f.db.values]);
 const preview=await call('mailRefundPreview',{override:{introKo:'custom'}});
 assert.equal(preview.amountCents,400);assert.deepEqual([...f.db.values],before);
 await assert.rejects(call('mailRefundSend',{confirm:true,expectedEmail:paid.email,fingerprint:preview.fingerprint,override:{introKo:'different'}}),{code:'failed-precondition'});
 await f.db.doc(path).set({depositedCents:1500},{merge:true});
 await assert.rejects(call('mailRefundSend',{confirm:true,expectedEmail:paid.email,fingerprint:preview.fingerprint,override:{introKo:'custom'}}),{code:'failed-precondition'});
 await f.db.doc(path).set(paid);
 const data={confirm:true,expectedEmail:paid.email,fingerprint:preview.fingerprint,override:{introKo:'custom'}};
 const sent=await call('mailRefundSend',data);assert.equal(sent.status,'sent');assert.equal(f.calls.length,1);
 const order=f.db.values.get(path),key=order.partialRefundIds[0];
 assert.equal(order.reservedRefundCents,100);assert.equal(order.refundedCents,50);
 assert.equal(f.db.values.get(path+'/partialRefundRequests/'+key).estimatedCents,400);
 assert.equal(f.db.values.get('bazaarOutbox/'+sent.jobId).template.introKo,'custom');
 assert.equal((await call('mailRefundSend',data)).status,'sent');assert.equal(f.calls.length,1);
 assert.equal(f.get(anotherJob).status,'queued');
 await f.db.doc(path+'/partialRefundRequests/'+key).set({account:{iban:'synthetic'},status:'registered'},{merge:true});
 assert.equal((await call('mailRefundCandidates',{ids:[orderId]})).rows.length,0);
});

test('overdue reminder is a separate manual type with deadline filtering, repeat history and no order mutations',async()=>{
 const f=fixture(),path='bazaarOrders/'+orderId,beforeId=orderId+'_reminderFinal',lateId=orderId+'_reminderOverdue';
 const event={eventId,status:'closed',transferCutoff:when(-1000),reconciliationStartedAt:when(-100)};
 const past={...originalOrder,paymentDeadline:when(-2000),reminderFinalAt:when(-10000)};
 const future={...originalOrder,id:anotherOrder,paymentDeadline:when(100000)};
 await f.db.doc('bazaarEventProjects/'+eventId).set(event);
 await f.db.doc(path).set(past);await f.db.doc('bazaarOrders/'+anotherOrder).set(future);
 const previous={eventId,orderId,type:'reminderFinal',status:'sent',sentAt:when(-10000),providerId:'original',sentSnapshot:{subject:'Before deadline'}};
 await f.db.doc('bazaarOutbox/'+beforeId).set(previous);
 const manager=createMailAdmin(f.db,f.mail),params={eventId,type:'reminderOverdue',audience:'unpaid',ids:[orderId,anotherOrder]};
 const call=(op,extra={})=>manager.admin(op,{...params,...extra},'test-admin',envelope);
 const options=(await f.status()).manual.options.map(o=>o.kind);
 assert(options.includes('reminderOverdue'));assert(!options.includes('reminderFinal'));
 const prep=await call('mailManualPrepare');
 assert.deepEqual(prep.recipients.map(r=>r.id),[orderId]);assert.equal(prep.recipients[0].jobId,lateId);assert.equal(f.calls.length,0);
 const exact={ids:[orderId],preparedJobIds:{[orderId]:lateId}};
 await call('mailManualQueue',exact);await f.mail.deliver(lateId,envelope);
 assert.equal(f.get(lateId).status,'sent');assert.equal(f.calls.length,1);assert.match(f.calls[0].subject,/reminderOverdue/);
 const second=await call('mailManualPrepare',{ids:[orderId]});
 const next=second.recipients[0].jobId;assert.notEqual(next,lateId);
 await call('mailManualQueue',{ids:[orderId],preparedJobIds:{[orderId]:next}});
 assert.equal((await manager.admin('mailJobAction',{eventId,id:next,action:'sendNow',confirm:true},'test-admin',envelope)).status,'sent');
 assert.equal(f.calls.length,2);
 assert.equal((await f.mail.status(orderId)).filter(r=>r.type==='reminderOverdue'&&r.status==='sent').length,2);
 assert.deepEqual(f.get(beforeId),previous);assert.deepEqual(f.db.values.get(path),past);assert.deepEqual(f.db.values.get('bazaarOrders/'+anotherOrder),future);
 assert.equal(f.get(anotherJob).status,'queued');
});
test('overdue reminder never auto-sends and excludes reported, paid, card-paid, partial, future or canceled orders at dispatch',async()=>{
 const event={eventId,status:'published',transferCutoff:when(3600000)};
 const overdue={...originalOrder,paymentDeadline:when(-10000)};
 const {mailKinds,autoMailAllowed,policyMode}=await import('../worker/bazaar/mail-policy.mjs');
 assert.equal(mailKinds.reminderOverdue,'manual');assert.equal(policyMode({},'reminderOverdue'),'manual');
 assert.equal(autoMailAllowed({modes:{reminderOverdue:'auto'}},{type:'reminderOverdue',mode:'auto'},overdue),false);
 for(const patch of [{bankConfirmedAt:when(-100)},{transferReportedAt:when(-100)},{helloAssoCardPaidAt:when(-100),helloAssoCardCents:850},{depositedCents:200},{canceledAt:when(-100)},{paymentDeadline:when(3600000)}]){
  const f=fixture(),path='bazaarOrders/'+orderId,id=orderId+'_reminderOverdue';
  await f.db.doc('bazaarEventProjects/'+eventId).set(event);await f.db.doc(path).set(overdue);
  const manager=createMailAdmin(f.db,f.mail),params={eventId,type:'reminderOverdue',audience:'unpaid',excludeReported:false,ids:[orderId]};
  assert.equal((await manager.admin('mailManualPrepare',params,'test-admin',envelope)).recipients.length,1);
  assert.equal((await manager.admin('mailManualQueue',params,'test-admin',envelope)).recipients.length,1);
  await f.db.doc(path).set(patch,{merge:true});
  await f.mail.deliver(id,envelope);
  assert.equal(f.get(id).status,'skipped');assert.equal(f.calls.length,0);
  await assert.rejects(f.single('reminderOverdue'),{code:'failed-precondition'});
  assert.deepEqual(f.db.values.get(path),{...overdue,...patch});
 }
 const f=fixture(),path='bazaarOrders/'+orderId,id=orderId+'_reminderOverdue';
 await f.db.doc('bazaarEventProjects/'+eventId).set(event);await f.db.doc(path).set(overdue);
 await f.db.doc('bazaarOutbox/'+id).set({...mailFields('reminderOverdue',when(-1000)),type:'reminderOverdue',eventId,orderId,mode:'auto'});
 await f.mail.deliver(id,envelope);assert.equal(f.get(id).status,'skipped');assert.equal(f.calls.length,0);
 await f.db.doc('bazaarMailPolicies/'+eventId).set({modes:{reminderOverdue:'off'}});
 await assert.rejects(f.single('reminderOverdue'),{code:'failed-precondition'});
});

import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
const digest=value=>createHash('sha256').update(value).digest('hex');
const passwordHash=(salt,password)=>digest(salt+':'+password);
const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&/^[a-f0-9]{64}$/.test(a)&&/^[a-f0-9]{64}$/.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const live=(x,at)=>x?.enabled===true&&Number.isFinite(x.expiresAt)&&x.expiresAt>at;
const publicSettings=x=>({enabled:x?.enabled===true&&x.expiresAt>Date.now(),expiresAt:x?.expiresAt??null,updatedAt:x?.updatedAt??null,...(live(x,Date.now())&&x.linkKey?{linkKey:x.linkKey}:{})});
export async function pickupAccessAdmin({db,eventRef,archiveRef,data,actor,fail}){
 const ref=db.doc('bazaarPickupAccess/'+data.eventId);
 if(data.op==='pickupAccessStatus')return publicSettings((await ref.get()).data());
 if(!['pickupAccessGenerate','pickupAccessRevoke'].includes(data.op))fail('invalid-argument','픽업 접근 설정을 확인해 주세요.');
 const hours=data.hours;
 if(data.op==='pickupAccessGenerate'&&(!Number.isSafeInteger(hours)||hours<1||hours>168))fail('invalid-argument','유효기간을 확인해 주세요.');
 const supplied=data.password;
 if(data.op==='pickupAccessGenerate'&&supplied!==undefined&&supplied!==''&&(typeof supplied!=='string'||!/^\d{5}$/.test(supplied)))fail('invalid-argument','비밀번호는 숫자 5자리로 입력해 주세요.');
 const password=supplied||randomBytes(8).toString('hex'), linkKey=supplied?randomBytes(32).toString('hex'):'',salt=randomBytes(16).toString('hex'),generation=randomBytes(16).toString('hex'),at=Date.now();
 return db.runTransaction(async tx=>{
  const [active,archive]=await Promise.all([tx.get(eventRef),tx.get(archiveRef)]);const event=active.data()||archive.data()?.event;
  if(!event||!['published','closed'].includes(event.status))fail('not-found','픽업 행사를 찾을 수 없습니다.');
  const enabled=data.op==='pickupAccessGenerate';
  const next={enabled,generation,expiresAt:enabled?at+hours*3600000:at,updatedAt:new Date(at).toISOString(),updatedBy:actor,...(enabled?{salt,passwordHash:passwordHash(salt,password),...(linkKey?{linkKey}:{})}:{})};
  tx.set(ref,next);return {...publicSettings(next),...(enabled?{password}:{})};
 });
}
export async function pickupGuestLogin({db,data,ip,fail}){
 const eventId=data.eventId,pass=typeof data.password==='string'?data.password.trim().toLowerCase():'';
 if(!/^(?:[a-f0-9]{16}|\d{5})$/.test(pass))fail('permission-denied','픽업 비밀번호를 확인해 주세요.');
 const access=db.doc('bazaarPickupAccess/'+eventId);
 const limit=db.doc('bazaarPickupLoginLimits/'+digest(eventId+'|'+String(ip||'unknown')));
 const token=randomBytes(32).toString('hex'),tokenHash=digest(token),session=db.doc('bazaarPickupGuestSessions/'+tokenHash);
 const result=await db.runTransaction(async tx=>{
  const at=Date.now();const [a,l]=await Promise.all([tx.get(access),tx.get(limit)]);const settings=a.data(),old=l.data();
  // A short PIN is allowed only with an unguessable event-specific invitation.
  // Invalid invitation links cannot exhaust a valid volunteer's IP limit.
  if(settings?.linkKey?!safeEqual(settings.linkKey,data.linkKey):/^\d{5}$/.test(pass))return {invalid:true};
  const rate=old&&old.until>at?old:{count:0,until:at+900000};
  if(rate.count>=8)return {blocked:true};
  if(!live(settings,at)||!safeEqual(settings.passwordHash,passwordHash(settings.salt,pass))){
   tx.set(limit,{count:rate.count+1,until:rate.until});return {invalid:true};
  }
  const expiresAt=Math.min(settings.expiresAt,at+12*3600000);
  tx.set(session,{eventId,generation:settings.generation,expiresAt,createdAt:new Date(at).toISOString()});
  tx.set(limit,{count:0,until:at+900000});
  return {token,expiresAt};
 });
 if(result.blocked)fail('resource-exhausted','잠시 후 다시 시도해 주세요.');
 if(result.invalid)fail('permission-denied','픽업 비밀번호 또는 접속 유효기간을 확인해 주세요.');
 return result;
}
export function guestPickupAuthorization({db,eventId,token,fail}){
 if(typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))fail('unauthenticated','픽업 비밀번호를 다시 입력해 주세요.');
 const tokenHash=digest(token);
 return {actor:'pickup-guest:'+tokenHash.slice(0,16),authorize:async tx=>{
  const [a,s]=await Promise.all([tx.get(db.doc('bazaarPickupAccess/'+eventId)),tx.get(db.doc('bazaarPickupGuestSessions/'+tokenHash))]);
  const settings=a.data(),session=s.data(),at=Date.now();
  if(!live(settings,at)||!session||session.eventId!==eventId||session.generation!==settings.generation||session.expiresAt<=at)fail('unauthenticated','픽업 접속이 종료되었습니다. 비밀번호를 다시 입력해 주세요.');
 }};
}

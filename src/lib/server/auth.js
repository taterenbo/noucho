import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { assert, Problem } from './errors.js';
import { transaction } from './db.js';

export const digest = (text) => createHash('sha256').update(text).digest('hex');
export function sessionHash(request) {
  const value=request.headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith('noucho_session='))?.slice(15);
  return value ? digest(value) : null;
}
const randomToken = () => randomBytes(32).toString('base64url');
const now = () => Date.now();
const validEmail = (value) => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
function config() {
  const raw = process.env.PASSKEY_ORIGIN || process.env.ORIGIN || 'http://localhost:5173';
  const url = new URL(raw);
  assert(url.origin === raw && (url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost')), 'パスキーの接続先設定を確認してください。', 500);
  return { origin: url.origin, rpID: url.hostname };
}
export function passkeyOrigin() { return config().origin; }
function session(db, userId) {
  const token = randomToken();
  db.prepare('DELETE FROM sessions WHERE expires<?').run(now());
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), userId, now()+7*86400000);
  return token;
}
export function authenticate(db, request) {
  const header=request.headers.get('authorization');let row;
  if(header!==null){if(!header.startsWith('Bearer '))return null;row=db.prepare('SELECT user_id FROM tokens WHERE hash=? AND expires>?').get(digest(header.slice(7)),now());}
  else {const hash=sessionHash(request);if(hash)row=db.prepare('SELECT user_id FROM sessions WHERE hash=? AND expires>?').get(hash,now());}
  return row ? db.prepare('SELECT id,name,email,is_admin FROM users WHERE id=?').get(row.user_id) || null : null;
}
export function createToken(db,userId,name) {
  assert(typeof name==='string' && name.trim() && name.length<=80,'接続名を入力してください。');
  const token=randomToken(),id=randomUUID(),expires=now()+90*86400000;
  db.prepare('INSERT INTO tokens VALUES (?,?,?,?,?)').run(id,digest(token),userId,name.trim(),expires);
  return {id,token,name:name.trim(),expires};
}
export function createInvite(db,{purpose='signup',targetUserId=null,isAdmin=false}={}) {
  assert(['signup','recovery'].includes(purpose),'招待の種類を確認してください。');
  if(purpose==='recovery')assert(targetUserId && db.prepare('SELECT id FROM users WHERE id=? AND email IS NOT NULL').get(targetUserId),'利用者が見つかりません。',404);
  else assert(!targetUserId,'招待の内容を確認してください。');
  const token=randomToken(),expires=now()+24*3600000;
  transaction(db,()=>{
    if(purpose==='recovery')db.prepare('UPDATE invitations SET used_at=? WHERE purpose=? AND target_user_id=? AND used_at IS NULL').run(now(),purpose,targetUserId);
    db.prepare('INSERT INTO invitations VALUES (?,?,?,?,?,NULL)').run(digest(token),purpose,targetUserId,isAdmin?1:0,expires);
  });
  return {token,expires};
}
function invite(db,token) {
  assert(typeof token==='string' && token.length>=32 && token.length<=128,'招待リンクを確認してください。');
  const hash=digest(token),row=db.prepare('SELECT * FROM invitations WHERE hash=? AND used_at IS NULL AND expires>?').get(hash,now());
  assert(row,'招待リンクが無効か、有効期限が切れています。',400);return row;
}
function storeFlow(db,{kind,challenge,userId=null,email=null,inviteHash=null}) {
  const token=randomToken();db.prepare('DELETE FROM webauthn_flows WHERE expires<=?').run(now());
  assert(db.prepare('SELECT COUNT(*) AS n FROM webauthn_flows').get().n < 1000,'認証の処理が混み合っています。しばらくしてからお試しください。',429);
  db.prepare('INSERT INTO webauthn_flows VALUES (?,?,?,?,?,?,?)').run(digest(token),kind,challenge,userId,email,inviteHash,now()+5*60000);return token;
}
function consumeFlow(db,token,kind) {
  assert(typeof token==='string' && token.length>=32 && token.length<=128,'認証の有効期限が切れました。もう一度お試しください。');
  return transaction(db,()=>{const hash=digest(token),flow=db.prepare('SELECT * FROM webauthn_flows WHERE hash=? AND kind=? AND expires>?').get(hash,kind,now());assert(flow,'認証の有効期限が切れました。もう一度お試しください。');db.prepare('DELETE FROM webauthn_flows WHERE hash=?').run(hash);return flow;});
}
export async function registrationOptions(db,{token,email,actor}) {
  let userId, userEmail, inv=null,kind;
  if(actor){userId=actor.id;userEmail=actor.email;kind='add';assert(userEmail,'利用者情報を確認してください。');}
  else {
    inv=invite(db,token);kind=inv.purpose;
    if(inv.purpose==='recovery'){const user=db.prepare('SELECT id,email FROM users WHERE id=?').get(inv.target_user_id);assert(user,'利用者が見つかりません。');userId=user.id;userEmail=user.email;assert(validEmail(email) && email.trim().toLowerCase()===userEmail.toLowerCase(),"メールアドレスを確認してください。");}
    else {assert(validEmail(email),'メールアドレスを確認してください。');userEmail=email.trim().toLowerCase();assert(!db.prepare('SELECT id FROM users WHERE email=? COLLATE NOCASE OR name=?').get(userEmail,userEmail),'このメールアドレスは登録済みです。');userId=randomUUID();}
  }
  const {rpID}=config();
  const credentials=db.prepare('SELECT id,transports FROM passkeys WHERE user_id=?').all(userId);
  const options=await generateRegistrationOptions({rpName:'農帖',rpID,userID:Buffer.from(userId,'utf8'),userName:userEmail,userDisplayName:userEmail,attestationType:'none',excludeCredentials:credentials.map(c=>({id:c.id,transports:JSON.parse(c.transports)})),authenticatorSelection:{residentKey:'required',userVerification:'required'}});
  const flow=storeFlow(db,{kind,challenge:options.challenge,userId,email:userEmail,inviteHash:inv?.hash || null});return {flow,options};
}
export async function registrationVerify(db,{flow:flowToken,response,actor}) {
  assert(typeof flowToken==='string','認証の有効期限が切れました。');
  const found=db.prepare('SELECT kind FROM webauthn_flows WHERE hash=?').get(digest(flowToken));assert(found && ['signup','recovery','add'].includes(found.kind),'認証の有効期限が切れました。');
  const flow=consumeFlow(db,flowToken,found.kind);
  assert(actor ? flow.kind==='add' : flow.kind!=='add',"登録方法を確認してください。",403);
  if(flow.kind==='add')assert(actor && actor.id===flow.user_id,'登録した利用者を確認してください。',403);
  const {origin,rpID}=config();let verification;
  try {verification=await verifyRegistrationResponse({response,expectedChallenge:flow.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true});}
  catch {throw new Problem(400,'パスキーを確認できませんでした。もう一度お試しください。');}
  assert(verification.verified && verification.registrationInfo,'パスキーを確認できませんでした。');
  const c=verification.registrationInfo.credential;
  return transaction(db,()=>{
    if(flow.kind!=='add'){
      const inv=db.prepare('SELECT * FROM invitations WHERE hash=? AND used_at IS NULL AND expires>?').get(flow.invite_hash,now());
      assert(inv && inv.purpose===flow.kind,'招待リンクが無効か、有効期限が切れています。');
      if(flow.kind==='signup'){
        if(inv.is_admin)assert(!db.prepare("SELECT id FROM users WHERE is_admin=1 AND email IS NOT NULL").get(),"管理者は登録済みです。");
        assert(!db.prepare('SELECT id FROM users WHERE email=? COLLATE NOCASE OR name=?').get(flow.email,flow.email),'このメールアドレスは登録済みです。');
        db.prepare('INSERT INTO users(id,name,email,is_admin) VALUES (?,?,?,?)').run(flow.user_id,flow.email,flow.email,inv.is_admin);
      }else{
        assert(inv.target_user_id===flow.user_id,'招待リンクを確認してください。');
        db.prepare('DELETE FROM passkeys WHERE user_id=?').run(flow.user_id);
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(flow.user_id);
        db.prepare('DELETE FROM tokens WHERE user_id=?').run(flow.user_id);
      }
      db.prepare('UPDATE invitations SET used_at=? WHERE hash=?').run(now(),flow.invite_hash);
    } else assert(db.prepare('SELECT id FROM users WHERE id=?').get(flow.user_id),'利用者が見つかりません。');
    db.prepare('INSERT INTO passkeys VALUES (?,?,?,?,?,?,NULL)').run(c.id,flow.user_id,Buffer.from(c.publicKey),c.counter,JSON.stringify(c.transports || []),new Date().toISOString());
    return {user:db.prepare('SELECT id,name,email,is_admin FROM users WHERE id=?').get(flow.user_id),token:session(db,flow.user_id)};
  });
}
export async function authenticationOptions(db) {
  db.prepare('DELETE FROM login_start_events WHERE created_at<=?').run(now()-60000);
  assert(db.prepare('SELECT COUNT(*) AS n FROM login_start_events').get().n < 60,'ログインの要求が多すぎます。しばらくしてからお試しください。',429);
  db.prepare('INSERT INTO login_start_events VALUES (?)').run(now());
  const {rpID}=config();const options=await generateAuthenticationOptions({rpID,userVerification:'required'});
  return {flow:storeFlow(db,{kind:'login',challenge:options.challenge}),options};
}
export async function authenticationVerify(db,{flow:token,response}) {
  const flow=consumeFlow(db,token,'login');assert(response && typeof response.id==='string','パスキーを確認できませんでした。');
  const key=db.prepare('SELECT * FROM passkeys WHERE id=?').get(response.id);assert(key,'パスキーを確認できませんでした。',401);
  const {origin,rpID}=config();let verified;
  try {verified=await verifyAuthenticationResponse({response,expectedChallenge:flow.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,credential:{id:key.id,publicKey:new Uint8Array(key.public_key),counter:key.counter,transports:JSON.parse(key.transports)}});}
  catch {throw new Problem(401,'パスキーを確認できませんでした。');}
  assert(verified.verified,'パスキーを確認できませんでした。',401);
  return transaction(db,()=>{
    const updated=db.prepare('UPDATE passkeys SET counter=?,last_used_at=? WHERE id=? AND counter=?').run(verified.authenticationInfo.newCounter,new Date().toISOString(),key.id,key.counter);
    assert(updated.changes===1,'パスキーが更新されました。もう一度お試しください。',409);
    return {user:db.prepare('SELECT id,name,email,is_admin FROM users WHERE id=?').get(key.user_id),token:session(db,key.user_id)};
  });
}
const confirmationPurposes = new Set(['passkey_add','passkey_remove','invitation','recovery','token_create','token_remove']);
export async function confirmationOptions(db, actor, session, purpose) {
  assert(session && confirmationPurposes.has(purpose),'本人確認の操作を確認してください。');
  const keys=db.prepare('SELECT id,transports FROM passkeys WHERE user_id=?').all(actor.id);
  assert(keys.length,'本人確認できるパスキーがありません。',403);
  const {rpID}=config();
  const options=await generateAuthenticationOptions({rpID,userVerification:'required',allowCredentials:keys.map(k=>({id:k.id,transports:JSON.parse(k.transports)}))});
  return {flow:storeFlow(db,{kind:'confirmation',challenge:options.challenge,userId:actor.id,email:session,inviteHash:purpose}),options};
}
export async function confirmationVerify(db, actor, session, {flow:token,response}) {
  const flow=consumeFlow(db,token,'confirmation');
  assert(flow.user_id===actor.id && flow.email===session && confirmationPurposes.has(flow.invite_hash),'本人確認の操作を確認してください。',403);
  assert(response && typeof response.id==='string','パスキーを確認できませんでした。');
  const key=db.prepare('SELECT * FROM passkeys WHERE id=? AND user_id=?').get(response.id,actor.id);
  assert(key,'パスキーを確認できませんでした。',403);
  const {origin,rpID}=config();let verified;
  try {verified=await verifyAuthenticationResponse({response,expectedChallenge:flow.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,credential:{id:key.id,publicKey:new Uint8Array(key.public_key),counter:key.counter,transports:JSON.parse(key.transports)}});}
  catch {throw new Problem(403,'パスキーを確認できませんでした。');}
  assert(verified.verified,'パスキーを確認できませんでした。',403);
  return transaction(db,()=>{
    const updated=db.prepare('UPDATE passkeys SET counter=?,last_used_at=? WHERE id=? AND user_id=? AND counter=?').run(verified.authenticationInfo.newCounter,new Date().toISOString(),key.id,actor.id,key.counter);
    assert(updated.changes===1,'パスキーが更新されました。もう一度お試しください。',409);
    const proof=randomToken();db.prepare('DELETE FROM security_proofs WHERE expires<=?').run(now());
    db.prepare('INSERT INTO security_proofs VALUES (?,?,?,?,?)').run(digest(proof),actor.id,session,flow.invite_hash,now()+120000);
    return {proof};
  });
}
export function consumeConfirmation(db, actor, session, purpose, proof) {
  assert(session && typeof proof==='string' && proof.length>=32 && proof.length<=128,'パスキーによる本人確認が必要です。',403);
  const result=db.prepare('DELETE FROM security_proofs WHERE hash=? AND user_id=? AND session_hash=? AND purpose=? AND expires>?').run(digest(proof),actor.id,session,purpose,now());
  assert(result.changes===1,'本人確認の有効期限が切れました。もう一度お試しください。',403);
}
export function listPasskeys(db,userId){return db.prepare('SELECT id,created_at,last_used_at FROM passkeys WHERE user_id=? ORDER BY created_at').all(userId);}
export function removePasskey(db,userId,id){return transaction(db,()=>{const row=db.prepare('SELECT id FROM passkeys WHERE user_id=? AND id=?').get(userId,id);assert(row,'パスキーが見つかりません。',404);assert(db.prepare('SELECT COUNT(*) n FROM passkeys WHERE user_id=?').get(userId).n>1,'最後のパスキーは削除できません。');db.prepare('DELETE FROM passkeys WHERE user_id=? AND id=?').run(userId,id);});}

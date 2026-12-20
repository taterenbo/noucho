import { openDatabase } from '../src/lib/server/db.js';
import { createInvite, passkeyOrigin } from '../src/lib/server/auth.js';
const db=openDatabase();
try {
  const recovery=process.argv[2]==='--recover';
  if(recovery){
    const email=process.argv[3];if(!email)throw new Error('使い方: bun run invite --recover メールアドレス');
    const user=db.prepare('SELECT id FROM users WHERE email=? COLLATE NOCASE').get(email.trim());if(!user)throw new Error('利用者が見つかりません。');
    const result=createInvite(db,{purpose:'recovery',targetUserId:user.id});console.log(`${passkeyOrigin()}/register#${result.token}`);
  } else {
    if(db.prepare('SELECT COUNT(*) n FROM users WHERE is_admin=1 AND email IS NOT NULL').get().n)throw new Error('管理者は登録済みです。利用者の招待はWebの登録情報から行ってください。');
    const result=createInvite(db,{isAdmin:true});console.log(`${passkeyOrigin()}/register#${result.token}`);
  }
  console.log('このリンクは24時間有効・1回限りです。信頼できる相手だけに渡してください。');
} catch(e){console.error(e.message);process.exitCode=1;}finally{db.close();}

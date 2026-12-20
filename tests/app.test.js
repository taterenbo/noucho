import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { randomUUID, randomBytes } from "node:crypto";
import { openDatabase } from "../src/lib/server/db.js";
import {
  digest,
  createToken,
  authenticate,
} from "../src/lib/server/auth.js";
import {
  createCatalog,
  updateCatalog,
  createEntry,
  updateEntry,
  getEntry,
  listEntries,
  multiply,
} from "../src/lib/server/service.js";
import { handleApi } from "../src/lib/server/api.js";
function setUser(db,name) {
 const id=randomUUID();db.prepare('INSERT INTO users(id,name,email,is_admin) VALUES (?,?,?,?)').run(id,name,`${name}@example.test`,name==='test'?1:0);return id;
}
function login(db,name) {
 const user=db.prepare('SELECT id,name,email,is_admin FROM users WHERE name=?').get(name),token=randomBytes(32).toString('hex');
 db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token),user.id,Date.now()+60000);return {token,user};
}
function confirmed(db, session, purpose, expires=Date.now()+60000) {
 const proof=randomBytes(32).toString('base64url');
 db.prepare('INSERT INTO security_proofs VALUES (?,?,?,?,?)').run(digest(proof),session.user.id,digest(session.token),purpose,expires);
 return proof;
}
function fixture(t) {
  const db = openDatabase(":memory:");
  t.after(() => db.close());
  const user = setUser(db, "test", "long-enough-password");
  return { db, user };
}
function req(path, method = "GET", body, headers = {}) {
  return new Request("http://localhost" + path, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}
const base = { date: "2026-10-19", work: "seedling" };
test("秒・分・時間を資材の新規単位から除き、過去の記録は読んで編集できる",async t=>{
  const {db,user}=fixture(t),auth={authorization:`Bearer ${createToken(db,user,'unit-scope').token}`};
  let r=await handleApi(db,req('/api/v1/units','GET',undefined,auth));const units=await r.json();
  assert.ok(units.some(u=>u.id==='piece' && u.available_for_material));
  for(const id of ['s','min','h']) assert.equal(units.some(u=>u.id===id),false);
  r=await handleApi(db,req('/api/v1/units?include_legacy=true','GET',undefined,auth));const all=await r.json();
  for(const id of ['s','min','h']) assert.equal(all.find(u=>u.id===id).available_for_material,false);
  const material=createCatalog(db,'materials',{name:'検証資材'});
  for(const id of ['s','min','h']){
    r=await handleApi(db,req('/api/v1/materials','POST',{name:`不正-${id}`,default_unit_id:id},auth));assert.equal(r.status,400);
    r=await handleApi(db,req('/api/v1/entries','POST',{...base,materials:[{material_id:material.id,quantity:'1',unit_id:id}]},{...auth,'idempotency-key':`invalid-${id}`}));assert.equal(r.status,400);
    r=await handleApi(db,req('/api/v1/entries','POST',{...base,materials:[{material_id:material.id,quantity:'1',unit_id:'kg',basis:{kind:'calculated',explanation:'根拠',original_quantity:'1',original_unit_id:id}}]},{...auth,'idempotency-key':`invalid-basis-${id}`}));assert.equal(r.status,400);
  }
  const initial=createEntry(db,user,{...base,materials:[{id:'old-row',material_id:material.id,quantity:'2',unit_id:'kg'}]},'old-time-unit');
  db.prepare("UPDATE entry_materials SET unit_id='min' WHERE id='old-row'").run();db.prepare("UPDATE materials SET default_unit_id='h' WHERE id=?").run(material.id);
  const old=getEntry(db,initial.id);assert.equal(old.materials[0].unit_id,'min');assert.deepEqual(old.materials[0].normalized,{quantity:'120',unit_id:'s'});
  const saved=updateEntry(db,user,initial.id,{expected_version:old.version,notes:'追記',materials:old.materials.map(({id,material_id,quantity,unit_id,basis})=>({id,material_id,quantity,unit_id,basis}))});assert.equal(saved.materials[0].unit_id,'min');
  assert.throws(()=>updateEntry(db,user,initial.id,{expected_version:saved.version,materials:[{id:'old-row',material_id:material.id,quantity:'3',unit_id:'min'}]}));
  assert.equal(updateCatalog(db,'materials',material.id,{name:'検証資材2',default_unit_id:'h'}).default_unit_id,'h');
  assert.throws(()=>updateCatalog(db,'materials',material.id,{default_unit_id:'s'}));
  assert.equal(updateCatalog(db,'materials',material.id,{default_unit_id:null}).default_unit_id,null);
});
test("資材と道具を別々に登録し、日誌の道具を保存・検索・修正できる",async t=>{
  const {db,user}=fixture(t),auth={authorization:`Bearer ${createToken(db,user,'equipment').token}`};
  const material=createCatalog(db,'materials',{name:'肥料',category:'fertilizer'});
  let r=await handleApi(db,req('/api/v1/equipment','POST',{name:'噴霧器',manufacturer:'メーカー'},auth));assert.equal(r.status,201);const tool=await r.json();
  r=await handleApi(db,req('/api/v1/entries','POST',{...base,materials:[{material_id:material.id,quantity:'2',unit_id:'kg'}],equipment:[tool.id]},{...auth,'idempotency-key':'equipment'}));assert.equal(r.status,201);const entry=await r.json();assert.deepEqual(entry.equipment,[tool.id]);assert.equal(entry.materials[0].material_id,material.id);
  r=await handleApi(db,req('/api/v1/equipment/search?q='+encodeURIComponent('噴霧'),'GET',undefined,auth));assert.equal(r.status,200);assert.deepEqual((await r.json()).items.map(x=>x.id),[tool.id]);
  r=await handleApi(db,req(`/api/v1/equipment/${tool.id}`,'PATCH',{archived:true},auth));assert.equal(r.status,200);
  r=await handleApi(db,req(`/api/v1/entries/${entry.id}`,'PATCH',{expected_version:1,notes:'追記'},auth));assert.equal(r.status,200);assert.deepEqual((await r.json()).equipment,[tool.id]);
  r=await handleApi(db,req('/api/v1/entries','POST',{...base,equipment:[tool.id]},{...auth,'idempotency-key':'archived-equipment'}));assert.equal(r.status,400);
  r=await handleApi(db,req(`/api/v1/entries/${entry.id}`,'PATCH',{expected_version:2,equipment:[]},auth));assert.equal(r.status,200);assert.deepEqual((await r.json()).equipment,[]);
  for(const equipment of [[material.id],['missing'],[tool.id,tool.id]]){r=await handleApi(db,req('/api/v1/entries','POST',{...base,equipment},{...auth,'idempotency-key':randomUUID()}));assert.equal(r.status,400);}
  r=await handleApi(db,req('/api/v1/context','GET',undefined,auth));const context=await r.json();assert.ok(context.works.some(x=>x.value==='watering' && x.label==='水やり'));assert.ok(context.weathers.some(x=>x.value==='sunny' && x.label==='晴れ'));
});
test("旧データの道具と選択肢を移行して履歴・再送結果も整合させる",t=>{
  const dir=mkdtempSync(join(tmpdir(),'noucho-equipment-migration-')),path=join(dir,'app.sqlite');let db=openDatabase(path);
  t.after(()=>{db?.close();rmSync(dir,{recursive:true,force:true});});
  const user=setUser(db,'test'),tool=createCatalog(db,'materials',{name:'旧噴霧器'}),location=createCatalog(db,'locations',{name:'旧畑',kind:'field'});
  const entry=createEntry(db,user,{...base,weather:['sunny'],location_id:location.id,materials:[{material_id:tool.id,quantity:'1',unit_id:'piece'}]},'old-tool');
  const snapshot=JSON.parse(db.prepare('SELECT snapshot FROM revisions WHERE entry_id=?').get(entry.id).snapshot);snapshot.work='育苗';snapshot.weather=['晴れ'];delete snapshot.equipment;
  db.prepare('UPDATE revisions SET snapshot=? WHERE entry_id=?').run(JSON.stringify(snapshot),entry.id);db.prepare('UPDATE requests SET response=? WHERE actor_id=? AND key=?').run(JSON.stringify(snapshot),user,'old-tool');
  db.exec("UPDATE entries SET work='育苗'; UPDATE locations SET kind='畑'; UPDATE materials SET category='道具'; DROP TABLE entry_equipment; DROP TABLE equipment; DROP TABLE entry_weather; CREATE TABLE entry_weather (entry_id TEXT NOT NULL REFERENCES entries(id), weather TEXT NOT NULL, PRIMARY KEY(entry_id,weather)); DELETE FROM schema_versions WHERE version=12;");
  db.prepare('INSERT INTO entry_weather VALUES (?,?)').run(entry.id,'晴れ');db.close();db=openDatabase(path);
  const migrated=getEntry(db,entry.id);assert.equal(migrated.work,'seedling');assert.deepEqual(migrated.weather,['sunny']);assert.deepEqual(migrated.equipment,[tool.id]);assert.deepEqual(migrated.materials,[]);
  assert.equal(db.prepare('SELECT kind FROM locations WHERE id=?').get(location.id).kind,'field');assert.equal(db.prepare('SELECT name FROM equipment WHERE id=?').get(tool.id).name,'旧噴霧器');
  for(const json of [db.prepare('SELECT snapshot AS value FROM revisions WHERE entry_id=?').get(entry.id).value,db.prepare('SELECT response AS value FROM requests WHERE actor_id=? AND key=?').get(user,'old-tool').value]){const saved=JSON.parse(json);assert.equal(saved.work,'seedling');assert.deepEqual(saved.weather,['sunny']);assert.deepEqual(saved.equipment,[tool.id]);assert.deepEqual(saved.materials,[]);}
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});
test("日誌の複数の天気と開始・終了時刻を保存・修正・消去できる", async (t) => {
  const { db, user } = fixture(t);
  const auth={authorization:`Bearer ${createToken(db,user,'weather').token}`};
  const create=await handleApi(db,req('/api/v1/entries','POST',{...base,weather:['rainy','sunny'],start_time:'09:00',end_time:'10:30'},{...auth,'idempotency-key':'weather'}));
  assert.equal(create.status,201);const entry=await create.json();
  assert.deepEqual(entry.weather,['sunny','rainy']);assert.equal(entry.start_time,'09:00');assert.equal(entry.end_time,'10:30');
  const updated=await handleApi(db,req(`/api/v1/entries/${entry.id}`,'PATCH',{expected_version:entry.version,notes:'追記',end_time:null},auth));
  assert.equal(updated.status,200);const changed=await updated.json();assert.deepEqual(changed.weather,['sunny','rainy']);assert.equal(changed.start_time,'09:00');assert.equal(changed.end_time,null);
  const cleared=await handleApi(db,req(`/api/v1/entries/${entry.id}`,'PATCH',{expected_version:changed.version,weather:[],start_time:null},auth));
  assert.equal(cleared.status,200);const empty=await cleared.json();assert.deepEqual(empty.weather,[]);assert.equal(empty.start_time,null);
  const history=await (await handleApi(db,req(`/api/v1/entries/${entry.id}/revisions`,'GET',undefined,auth))).json();
  assert.deepEqual(history.find(row=>row.version===1).snapshot.weather,['sunny','rainy']);assert.equal(history.find(row=>row.version===1).snapshot.end_time,'10:30');
  for (const [i,fields] of [{weather:['sunny','sunny']},{weather:['不明な天気']},{weather:'晴れ'},{start_time:'24:00'},{end_time:'9:00'},{start_time:123}].entries()) {
    const invalid=await handleApi(db,req('/api/v1/entries','POST',{...base,...fields},{...auth,'idempotency-key':`invalid-weather-${i}`}));assert.equal(invalid.status,400);
  }
  const partial=createEntry(db,user,{...base,end_time:'00:30'},'partial-time');assert.equal(partial.start_time,null);assert.equal(partial.end_time,'00:30');assert.deepEqual(partial.weather,[]);
});
test("既存の日誌を残したまま天気・作業時刻を追加できる", (t) => {
  const dir=mkdtempSync(join(tmpdir(),'noucho-weather-migration-'));const path=join(dir,'app.sqlite');let db=openDatabase(path);
  t.after(()=>{db?.close();rmSync(dir,{recursive:true,force:true});});
  const user=setUser(db,'test'),entry=createEntry(db,user,base,'old-weather');
  db.exec('DROP TABLE entry_equipment; DROP TABLE equipment; DROP TABLE entry_weather; ALTER TABLE entries DROP COLUMN start_time; ALTER TABLE entries DROP COLUMN end_time; DELETE FROM schema_versions WHERE version>=11');
  db.close();db=openDatabase(path);const restored=getEntry(db,entry.id);
  assert.deepEqual(restored.weather,[]);assert.equal(restored.start_time,null);assert.equal(restored.end_time,null);assert.equal(restored.work,base.work);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
});
test("バックアップは既存の共有可能なディレクトリでも所有者だけが読め、既存ファイルを上書きしない", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "noucho-backup-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "source.sqlite"), destination = join(dir, "backup.sqlite");
  const db = openDatabase(source);
  db.close();
  assert.equal(statSync(source).mode & 0o777, 0o600);
  const run = () => spawnSync(process.execPath, ["scripts/backup.js", destination], {
    cwd: process.cwd(), env: { ...process.env, DATABASE_PATH: source }, encoding: "utf8",
  });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(statSync(destination).mode & 0o777, 0o600);
  writeFileSync(destination, "既存ファイル");
  assert.equal(run().status, 1);
  assert.equal(readFileSync(destination, "utf8"), "既存ファイル");
});
test("未完了の認証フローの数を制限し、期限切れは新たな要求時に削除する", async (t) => {
  const { db } = fixture(t);
  const insert = db.prepare("INSERT INTO webauthn_flows VALUES (?,?,?,?,?,?,?)");
  for (let i = 0; i < 1000; i++) insert.run(`flow-${i}`, "login", "challenge", null, null, null, Date.now() + 60000);
  const request = () => req("/api/v1/auth/login/options", "POST", {}, { origin: "http://localhost" });
  const old = process.env.PASSKEY_ORIGIN;
  process.env.PASSKEY_ORIGIN = "http://localhost";
  t.after(() => { if (old === undefined) delete process.env.PASSKEY_ORIGIN; else process.env.PASSKEY_ORIGIN = old; });
  assert.equal((await handleApi(db, request())).status, 429);
  db.prepare("UPDATE webauthn_flows SET expires=0 WHERE hash='flow-0'").run();
  assert.equal((await handleApi(db, request())).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM webauthn_flows").get().n, 1000);
});
test("ログイン開始はフローを消費しても全体の頻度制限が効き、時間が経つと回復する", async (t) => {
  const { db } = fixture(t);
  const old = process.env.PASSKEY_ORIGIN; process.env.PASSKEY_ORIGIN = "http://localhost";
  t.after(() => { if (old === undefined) delete process.env.PASSKEY_ORIGIN; else process.env.PASSKEY_ORIGIN = old; });
  const start = () => handleApi(db, req("/api/v1/auth/login/options", "POST", {}, { origin: "http://localhost" }));
  for (let i=0; i<60; i++) { assert.equal((await start()).status, 200); db.prepare("DELETE FROM webauthn_flows").run(); }
  assert.equal((await start()).status, 429);
  db.prepare("UPDATE login_start_events SET created_at=0").run();
  assert.equal((await start()).status, 200);
});
test("日誌一覧は表示対象に含まれる資材の現在の名前を返す", (t) => {
  const { db, user } = fixture(t);
  const used = createCatalog(db, "materials", { name: "肥料A" });
  const unused = createCatalog(db, "materials", { name: "未使用資材" });
  createEntry(db, user, { ...base, materials: [{ material_id: used.id }] }, "names");
  updateCatalog(db, "materials", used.id, { name: "肥料B", archived: true });
  const result = listEntries(db, new URL("http://localhost/api/v1/entries"));
  assert.equal(result.material_names[used.id], "肥料B");
  assert.equal(result.material_names[unused.id], undefined);
  assert.equal(result.items[0].materials[0].material_id, used.id);
});
test("同じ名前・品種・開始日でも栽培は独立し、場所は未指定にできる", (t) => {
  const { db, user } = fixture(t);
  const variety = createCatalog(db, "varieties", {name:"桃太郎"});
  const fields = {name:"トマトA", variety_id:variety.id, start_date:"2026-03-01"};
  const a = createCatalog(db, "cultivations", fields),
    b = createCatalog(db, "cultivations", fields);
  assert.notEqual(a.id, b.id);
  updateCatalog(db, 'cultivations', a.id, {memo:'育苗トレーA'});
  const e = createEntry(db, user, {...base, cultivation_id:a.id}, 'a');
  const f = createEntry(db, user, {...base, cultivation_id:b.id}, 'b');
  assert.equal(e.location_id, null);
  assert.equal(e.cultivation_id, a.id);
  assert.equal(f.cultivation_id, b.id);
  assert.throws(()=>createEntry(db,user,{...base,cultivation_ids:[a.id,b.id]},'multiple'));
  assert.throws(()=>createEntry(db,user,{...base,cultivation_id:[a.id,b.id]},'array'));
  assert.throws(()=>updateCatalog(db,'cultivations',a.id,{memo:'a'.repeat(301)}));
});
test("資材名のみでは保存できず、登録済みIDが必要", (t) => {
  const { db, user } = fixture(t);
  assert.throws(() =>
    createEntry(
      db,
      user,
      {
        ...base,
        materials: [{ material_id: "missing", quantity: "2", unit_id: "bag" }],
      },
      "a",
    ),
  );
  assert.equal(db.prepare("SELECT count(*) n FROM entries").get().n, 0);
});
test("同じ要求の再送は同じID、違う内容で同じキーなら競合", (t) => {
  const { db, user } = fixture(t);
  const a = createEntry(db, user, base, "repeat"),
    b = createEntry(db, user, base, "repeat");
  assert.equal(a.id, b.id);
  assert.equal(db.prepare("SELECT count(*) n FROM entries").get().n, 1);
  assert.throws(
    () => createEntry(db, user, { ...base, notes: "違う" }, "repeat"),
    (e) => e.status === 409,
  );
});
test("更新競合で上書きせず、指定外の値を保持する", (t) => {
  const { db, user } = fixture(t);
  const a = createEntry(db, user, { ...base, notes: "初稿" }, "a");
  const b = updateEntry(db, user, a.id, { expected_version: 1, notes: "改訂" });
  assert.equal(b.work, base.work);
  assert.equal(b.version, 2);
  assert.throws(
    () => updateEntry(db, user, a.id, { expected_version: 1, notes: "古い" }),
    (e) => e.status === 409,
  );
  assert.equal(getEntry(db, a.id).notes, "改訂");
  assert.equal(db.prepare("SELECT count(*) n FROM revisions").get().n, 2);
});
test("不正な日付・単位・数量を拒否する", (t) => {
  const { db, user } = fixture(t);
  assert.throws(() =>
    createEntry(db, user, { ...base, date: "2026-02-30" }, "a"),
  );
  const m = createCatalog(db, "materials", { name: "肥料" });
  for (const quantity of ["-1", "0", "1e2", 2])
    assert.throws(() =>
      createEntry(
        db,
        user,
        {
          ...base,
          materials: [{ material_id: m.id, quantity, unit_id: "kg" }],
        },
        "a",
      ),
    );
  assert.throws(() =>
    createEntry(
      db,
      user,
      {
        ...base,
        materials: [{ material_id: m.id, quantity: "1", unit_id: "unknown" }],
      },
      "a",
    ),
  );
});
test("資材行と場所は明示的に消去できる", (t) => {
  const { db, user } = fixture(t);
  const l = createCatalog(db, "locations", { name: "南", kind: "field" });
  const e = createEntry(db, user, { ...base, location_id: l.id }, "a");
  assert.equal(
    updateEntry(db, user, e.id, {
      expected_version: 1,
      location_id: null,
      materials: [],
    }).location_id,
    null,
  );
});
test("推定根拠は保持し、不正なURLや任意の計算式は拒否", (t) => {
  const { db, user } = fixture(t);
  const m = createCatalog(db, "materials", { name: "肥料" });
  const row = {
    material_id: m.id,
    quantity: "1",
    unit_id: "kg",
    basis: {
      kind: "estimated",
      explanation: "残量から概算",
      source_url: "https://example.com",
    },
  };
  assert.equal(
    createEntry(db, user, { ...base, materials: [row] }, "a").materials[0].basis
      .kind,
    "estimated",
  );
  assert.throws(() =>
    createEntry(
      db,
      user,
      {
        ...base,
        materials: [
          {
            ...row,
            basis: { ...row.basis, source_url: "javascript:alert(1)" },
          },
        ],
      },
      "b",
    ),
  );
});
test("Cookie認証と不正Bearerへのフォールバック禁止", (t) => {
  const {db}=fixture(t);const {token,user}=login(db,'test');const cookie=`noucho_session=${token}`;
  assert.equal(authenticate(db,req('/','GET',undefined,{cookie})).id,user.id);
  assert.equal(authenticate(db,req('/','GET',undefined,{cookie,authorization:'Bearer wrong'})),null);
});
test("未認証APIはJSONの401、別OriginからCookie更新は403", async (t) => {
  const { db } = fixture(t);
  let r = await handleApi(db, req("/api/v1/entries"));
  assert.equal(r.status, 401);
  assert.equal((await r.json()).error.code, "unauthorized");
  const s = login(db, "test", "long-enough-password");
  r = await handleApi(
    db,
    req("/api/v1/entries", "POST", base, {
      origin: "https://other.test",
      cookie: `noucho_session=${s.token}`,
    }),
  );
  assert.equal(r.status, 403);
});
test("WebとエージェントのAPI経由で同じ日誌を登録・編集する", async (t) => {
  const { db, user } = fixture(t);
  const token = createToken(db, user, "agent");
  const headers = {
    authorization: `Bearer ${token.token}`,
    "idempotency-key": "api-create",
  };
  let r = await handleApi(db, req("/api/v1/entries", "POST", base, headers));
  assert.equal(r.status, 201);
  const a = await r.json();
  const cookie = `noucho_session=${login(db,"test").token}`;
  r = await handleApi(
    db,
    req(
      `/api/v1/entries/${a.id}`,
      "PATCH",
      { expected_version: 1, notes: "Webで修正" },
      { origin: "http://localhost", cookie },
    ),
  );
  assert.equal(r.status, 200);
  r = await handleApi(
    db,
    req(`/api/v1/entries/${a.id}`, "GET", undefined, headers),
  );
  assert.equal((await r.json()).notes, "Webで修正");
  r = await handleApi(
    db,
    req("/api/v1/tokens", "POST", { name: "new" }, headers),
  );
  assert.equal(r.status, 403);
});
test("トークンは所有者のWebセッションから解除できる", async (t) => {
  const { db, user } = fixture(t);
  const token = createToken(db, user, "agent"),
    session = login(db, "test", "long-enough-password");
  await handleApi(
    db,
    req(`/api/v1/tokens/${token.id}`, "DELETE", undefined, {
      origin: "http://localhost",
      cookie: `noucho_session=${session.token}`,
      'x-noucho-confirmation': confirmed(db, session, 'token_remove'),
    }),
  );
  assert.equal(
    (
      await handleApi(
        db,
        req("/api/v1/context", "GET", undefined, {
          authorization: `Bearer ${token.token}`,
        }),
      )
    ).status,
    401,
  );
});
test("永続DBを再度開いても保存され、バックアップから復元できる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "noucho-test-"));
  let db;
  try {
    const path = join(dir, "app.sqlite");
    db = openDatabase(path);
    const user = setUser(db, "test", "long-enough-password");
    const entry = createEntry(db, user, base, "a");
    const result = spawnSync(process.execPath, ["scripts/backup.js", join(dir, "backup.sqlite")], {
      env: { ...process.env, DATABASE_PATH: path }, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    db.close();
    db = openDatabase(path);
    assert.equal(getEntry(db, entry.id).work, "seedling");
    db.close();
    db = openDatabase(join(dir, "backup.sqlite"));
    assert.equal(getEntry(db, entry.id).work, "seedling");
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("APIはnullや配列の本文を400で拒否する", async (t) => {
  const { db, user } = fixture(t);
  const token = createToken(db, user, "agent");
  for (const body of [null, [], 42]) {
    const r = await handleApi(
      db,
      req("/api/v1/entries", "POST", body, {
        authorization: `Bearer ${token.token}`,
        "idempotency-key": "bad-body",
      }),
    );
    assert.equal(r.status, 400);
  }
});
test("異なる利用者のトークンは解除できない", async (t) => {
  const { db, user } = fixture(t);
  const token = createToken(db, user, "agent");
  setUser(db, "other", "another-password");
  const s = login(db, "other", "another-password");
  await handleApi(
    db,
    req(`/api/v1/tokens/${token.id}`, "DELETE", undefined, {
      origin: "http://localhost",
      cookie: `noucho_session=${s.token}`,
      'x-noucho-confirmation': confirmed(db, s, 'token_remove'),
    }),
  );
  assert.equal(
    authenticate(
      db,
      req("/", "GET", undefined, { authorization: `Bearer ${token.token}` }),
    ).id,
    user,
  );
});

test('重量や体積は標準単位に換算し、袋の数量は換算しない', (t) => {
  const { db, user } = fixture(t);
  const m = createCatalog(db, 'materials', { name: '肥料' });
  const entry = createEntry(db, user, { ...base, materials: [
    { material_id: m.id, quantity: '1500', unit_id: 'g' },
    { material_id: m.id, quantity: '2', unit_id: 'bag' },
    { material_id: m.id, quantity: '250', unit_id: 'ml' },
  ] }, 'units');
  assert.deepEqual(entry.materials.find(x => x.unit_id === 'g').normalized, {quantity:'1.5',unit_id:'kg'});
  assert.deepEqual(entry.materials.find(x => x.unit_id === 'ml').normalized, {quantity:'0.25',unit_id:'l'});
  assert.equal(entry.materials.find(x => x.unit_id === 'bag').normalized, null);
  assert.equal(multiply('0.1','0.2'),'0.02');
});

test('AIが算出した量と元の個数・根拠を保持し、包装規格を要求しない', (t) => {
  const {db,user} = fixture(t);
  const m = createCatalog(db,'materials',{name:'肥料'});
  const basis={kind:'calculated',explanation:'20kg入りを2袋',original_quantity:'2',original_unit_id:'bag',source_url:'https://example.com/size'};
  const a=createEntry(db,user,{...base,materials:[{material_id:m.id,quantity:'40',unit_id:'kg',basis}]},'basis');
  assert.deepEqual(a.materials[0].basis,basis);
  const b=updateEntry(db,user,a.id,{expected_version:1,notes:'追記'});
  assert.deepEqual(b.materials[0].basis,basis);
  assert.equal(b.materials[0].quantity,'40');
  assert.throws(()=>createEntry(db,user,{...base,materials:[{material_id:m.id,quantity:'2',unit_id:'bag',package_id:'old'}]},'invalid'));
  assert.throws(()=>createEntry(db,user,{...base,materials:[{material_id:m.id,quantity:'40',unit_id:'kg',basis:{...basis,original_unit_id:'missing'}}]},'invalid'));
});

test('旧包装規格の日誌は参照と無関係な更新で換算・根拠を保持する', (t) => {
  const {db,user}=fixture(t);
  const m=createCatalog(db,'materials',{name:'肥料'});
  db.prepare('INSERT INTO packages VALUES (?,?,?,?,?,?)').run('old-pkg',m.id,'20kg袋','bag','20','kg');
  const e=createEntry(db,user,{...base,materials:[{id:'row',material_id:m.id,quantity:'2',unit_id:'bag'}]},'old');
  const basis={kind:'calculated',formula:'package_count_times_content',inputs:{count:'2',package:{name:'20kg袋',content_value:'20',content_unit_id:'kg'},report:null},result:{value:'40',unit_id:'kg'}};
  db.prepare('UPDATE entry_materials SET package_id=?,basis_json=?,converted_quantity=?,converted_unit_id=? WHERE id=?').run('old-pkg',JSON.stringify(basis),'40','kg','row');
  const old=getEntry(db,e.id); assert.equal(old.materials[0].converted_quantity,'40');
  const saved=updateEntry(db,user,e.id,{expected_version:1,notes:'追記',materials:old.materials.map(({id,material_id,quantity,unit_id,basis})=>({id,material_id,quantity,unit_id,basis}))});
  assert.equal(saved.materials[0].converted_quantity,'40');assert.deepEqual(saved.materials[0].basis,basis);
  const changed=updateEntry(db,user,e.id,{expected_version:2,materials:[{id:'row',material_id:m.id,quantity:'3',unit_id:'bag',basis:null}]});
  assert.equal(changed.materials[0].converted_quantity,null);assert.equal(changed.materials[0].basis,null);
});

test('単位候補は取得のみ、包装規格のAPIは公開しない', async t => {
  const {db,user}=fixture(t); const token=createToken(db,user,'agent');const headers={authorization:`Bearer ${token.token}`};
  let r=await handleApi(db,req('/api/v1/units','GET',undefined,headers));assert.equal(r.status,200);const units=await r.json();assert.ok(units.some(x=>x.id==='plant'));assert.ok(units.some(x=>x.id==='ha'));
  r=await handleApi(db,req('/api/v1/units','POST',{name:'箱',kind:'count'},headers));assert.equal(r.status,405);
  r=await handleApi(db,req('/api/v1/packages','GET',undefined,headers));assert.equal(r.status,404);
});

test('既存DBのマイグレーションはデータを保持し、再実行しても安全', (t) => {
  const dir=mkdtempSync(join(tmpdir(),'noucho-migrate-'));const path=join(dir,'app.sqlite');let db;
  try {
    db=openDatabase(path);const user=setUser(db,'test','long-enough-password');const entry=createEntry(db,user,base,'before');
    db.prepare('DELETE FROM schema_versions WHERE version=2').run();db.prepare("DELETE FROM units WHERE id='plant'").run();db.close();
    db=openDatabase(path);assert.equal(getEntry(db,entry.id).work,'seedling');assert.equal(db.prepare("SELECT name FROM units WHERE id='plant'").get().name,'株');db.close();
    db=openDatabase(path);assert.equal(db.prepare('SELECT count(*) n FROM schema_versions WHERE version=2').get().n,1);
  } finally {db?.close();rmSync(dir,{recursive:true,force:true});}
});

test('資材ごとの既定単位を登録・変更・解除でき、候補以外は拒否する', async (t) => {
  const {db,user}=fixture(t); const key=createToken(db,user,'agent'); const auth={authorization:`Bearer ${key.token}`};
  let r=await handleApi(db,req('/api/v1/materials','POST',{name:'液肥',default_unit_id:'ml'},auth));assert.equal(r.status,201);const material=await r.json();assert.equal(material.default_unit_id,'ml');
  r=await handleApi(db,req(`/api/v1/materials/${material.id}`,'PATCH',{default_unit_id:'l'},auth));assert.equal(r.status,200);assert.equal((await r.json()).default_unit_id,'l');
  r=await handleApi(db,req(`/api/v1/materials/${material.id}`,'PATCH',{default_unit_id:'unknown'},auth));assert.equal(r.status,400);
  r=await handleApi(db,req(`/api/v1/materials/${material.id}`,'PATCH',{default_unit_id:null},auth));assert.equal(r.status,200);assert.equal((await r.json()).default_unit_id,null);
  r=await handleApi(db,req('/api/v1/materials','GET',undefined,auth));assert.equal((await r.json())[0].default_unit_id,null);
  r=await handleApi(db,req('/api/v1/materials/not-found','PATCH',{default_unit_id:'kg'},auth));assert.equal(r.status,404);
});

test('使用量未入力でも資材を記録でき、後から数量と単位を付けて戻せる', (t) => {
  const {db,user}=fixture(t);const m=createCatalog(db,'materials',{name:'肥料',default_unit_id:'kg'});
  let entry=createEntry(db,user,{...base,materials:[{material_id:m.id}]},'empty');
  assert.equal(entry.materials[0].quantity,null);assert.equal(entry.materials[0].unit_id,null);assert.equal(entry.materials[0].normalized,null);
  const id=entry.materials[0].id;
  entry=updateEntry(db,user,entry.id,{expected_version:1,materials:[{id,material_id:m.id,quantity:'1500',unit_id:'g'}]});
  assert.deepEqual(entry.materials[0].normalized,{quantity:'1.5',unit_id:'kg'});
  entry=updateEntry(db,user,entry.id,{expected_version:2,materials:[{id,material_id:m.id,quantity:null,unit_id:null}]});
  assert.equal(entry.materials[0].quantity,null);assert.equal(entry.materials[0].unit_id,null);
  assert.throws(()=>createEntry(db,user,{...base,materials:[{material_id:m.id,quantity:'1'}]},'bad-a'));
  assert.throws(()=>createEntry(db,user,{...base,materials:[{material_id:m.id,unit_id:'kg'}]},'bad-b'));
  assert.throws(()=>createEntry(db,user,{...base,materials:[{material_id:m.id,basis:{kind:'estimated',explanation:'不明'}}]},'bad-c'));
});

test('既定単位の変更は既存日誌の実際の単位を書き換えない', async (t) => {
  const {db,user}=fixture(t);const key=createToken(db,user,'agent');const auth={authorization:`Bearer ${key.token}`};
  const m=createCatalog(db,'materials',{name:'肥料',default_unit_id:'kg'});
  const entry=createEntry(db,user,{...base,materials:[{material_id:m.id,quantity:'2',unit_id:'bag'}]},'unit-preservation');
  const r=await handleApi(db,req(`/api/v1/materials/${m.id}`,'PATCH',{default_unit_id:'g'},auth));assert.equal(r.status,200);
  assert.equal(getEntry(db,entry.id).materials[0].unit_id,'bag');
});

test('旧DBの移行で日誌・使用量・計算根拠を保持し使用量を任意にする', () => {
  const dir=mkdtempSync(join(tmpdir(),'noucho-v2-'));const path=join(dir,'app.sqlite');let db;
  try {
    db=openDatabase(path);const user=setUser(db,'test','long-enough-password');const m=createCatalog(db,'materials',{name:'肥料'});
    const basis={kind:'calculated',explanation:'20kgを2袋',original_quantity:'2',original_unit_id:'bag'};
    const entry=createEntry(db,user,{...base,materials:[{material_id:m.id,quantity:'40',unit_id:'kg',basis}]},'v2');
    db.exec(`BEGIN; CREATE TABLE old_entry_materials (id TEXT PRIMARY KEY,entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,material_id TEXT NOT NULL REFERENCES materials(id),quantity TEXT NOT NULL,unit_id TEXT NOT NULL REFERENCES units(id),package_id TEXT REFERENCES packages(id),basis_json TEXT,converted_quantity TEXT,converted_unit_id TEXT REFERENCES units(id)); INSERT INTO old_entry_materials SELECT * FROM entry_materials; DROP TABLE entry_materials; ALTER TABLE old_entry_materials RENAME TO entry_materials; ALTER TABLE materials DROP COLUMN default_unit_id; DELETE FROM schema_versions WHERE version=3; COMMIT;`);
    db.close();db=openDatabase(path);const restored=getEntry(db,entry.id);
    assert.equal(restored.materials[0].quantity,'40');assert.deepEqual(restored.materials[0].basis,basis);assert.equal(db.prepare('SELECT default_unit_id FROM materials WHERE id=?').get(m.id).default_unit_id,null);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
    const added=createEntry(db,user,{...base,materials:[{material_id:m.id}]},'after');assert.equal(added.materials[0].quantity,null);
    db.close();db=openDatabase(path);assert.equal(db.prepare('SELECT count(*) n FROM schema_versions WHERE version=3').get().n,1);
  } finally {db?.close();rmSync(dir,{recursive:true,force:true});}
});

test('作物と品種を独立して登録し、任意の関連を変更できる', async t=>{
  const {db,user}=fixture(t);const key=createToken(db,user,'test');const auth={authorization:`Bearer ${key.token}`};
  let r=await handleApi(db,req('/api/v1/crops','POST',{name:'トマト'},auth));assert.equal(r.status,201);const crop=await r.json();assert.ok(crop.created_at);assert.ok(crop.updated_at);assert.equal(crop.archived_at,null);
  r=await handleApi(db,req('/api/v1/varieties','POST',{name:'桃太郎',crop_id:crop.id},auth));assert.equal(r.status,201);const variety=await r.json();assert.equal(variety.crop_id,crop.id);
  r=await handleApi(db,req(`/api/v1/varieties/${variety.id}`,'PATCH',{crop_id:null},auth));assert.equal(r.status,200);assert.equal((await r.json()).crop_id,null);
  r=await handleApi(db,req('/api/v1/varieties','POST',{name:'不正',crop_id:'missing'},auth));assert.equal(r.status,400);
});

test('任意の場所・資材・栽培情報と項目ごとの出典を登録し、編集に追従する', async t=>{
  const {db,user}=fixture(t);const key=createToken(db,user,'test');const auth={authorization:`Bearer ${key.token}`};
  let r=await handleApi(db,req('/api/v1/locations','POST',{name:'南の畑',kind:'field',area_m2:'500.5',description:'道の南',address:'架空住所',latitude:35,longitude:139,field_sources:{area_m2:{kind:'estimated',note:'地図から概算',url:'https://example.com/map'}}},auth));assert.equal(r.status,201);const location=await r.json();assert.equal(location.area_m2,'500.5');assert.equal(location.field_sources.area_m2.kind,'estimated');
  r=await handleApi(db,req(`/api/v1/locations/${location.id}`,'PATCH',{description:'道の北'},auth));assert.equal(r.status,200);assert.equal((await r.json()).field_sources.area_m2.kind,'estimated');
  r=await handleApi(db,req(`/api/v1/locations/${location.id}`,'PATCH',{area_m2:'600'},auth));assert.equal(r.status,200);assert.equal((await r.json()).field_sources.area_m2,undefined);
  r=await handleApi(db,req(`/api/v1/locations/${location.id}`,'PATCH',{latitude:100},auth));assert.equal(r.status,400);
  r=await handleApi(db,req('/api/v1/locations','POST',{name:'片側だけ',kind:'field',latitude:35},auth));assert.equal(r.status,400);
  r=await handleApi(db,req('/api/v1/materials','POST',{name:'肥料',category:'fertilizer',manufacturer:'メーカー',composition:'N-P-K 8-8-8',default_unit_id:'kg',field_sources:{manufacturer:{kind:'source',url:'https://example.com/product'}}},auth));assert.equal(r.status,201);const m=await r.json();assert.equal(m.field_sources.manufacturer.url,'https://example.com/product');
  const variety=createCatalog(db,'varieties',{name:'桃太郎'});
  r=await handleApi(db,req('/api/v1/cultivations','POST',{name:'春まき',variety_id:variety.id,start_date:'2026-03-01'},auth));assert.equal(r.status,201);assert.equal((await r.json()).start_date,'2026-03-01');
  r=await handleApi(db,req('/api/v1/cultivations','POST',{name:'不正日',variety_id:variety.id,start_date:'2026-02-30'},auth));assert.equal(r.status,400);
  r=await handleApi(db,req('/api/v1/materials','POST',{name:'不正出典',field_sources:{manufacturer:{kind:'source',url:'javascript:alert(1)'}}},auth));assert.equal(r.status,400);
});

test('使用終了は新規候補から除き、過去日誌の参照と編集を保ち、再開できる', async t=>{
  const {db,user}=fixture(t);const key=createToken(db,user,'test');const auth={authorization:`Bearer ${key.token}`};
  const variety=createCatalog(db,'varieties',{name:'桃太郎'});
  const loc=createCatalog(db,'locations',{name:'古い畑',kind:'field'}), c=createCatalog(db,'cultivations',{name:'栽培',variety_id:variety.id,start_date:'2026-03-01'}),m=createCatalog(db,'materials',{name:'肥料'});
  const entry=createEntry(db,user,{...base,location_id:loc.id,cultivation_id:c.id,materials:[{material_id:m.id,quantity:'2',unit_id:'kg'}]},'archive');
  for(const [type,id] of [['locations',loc.id],['cultivations',c.id],['materials',m.id]]){const r=await handleApi(db,req(`/api/v1/${type}/${id}`,'PATCH',{archived:true},auth));assert.equal(r.status,200);assert.ok((await r.json()).archived_at);}
  let r=await handleApi(db,req('/api/v1/materials','GET',undefined,auth));assert.equal((await r.json()).length,0);
  r=await handleApi(db,req('/api/v1/materials?include_archived=true','GET',undefined,auth));assert.equal((await r.json()).length,1);
  assert.throws(()=>createEntry(db,user,{...base,materials:[{material_id:m.id}]},'no-new'));
  const saved=updateEntry(db,user,entry.id,{expected_version:1,notes:'追記'});assert.equal(saved.materials[0].quantity,'2');assert.equal(saved.location_id,loc.id);assert.equal(saved.cultivation_id,c.id);
  r=await handleApi(db,req(`/api/v1/materials/${m.id}`,'PATCH',{archived:false},auth));assert.equal(r.status,200);assert.equal((await r.json()).archived_at,null);
  assert.ok(createEntry(db,user,{...base,materials:[{material_id:m.id}]},'after-restore'));
});

test('版3からの移行は既存ID・日誌を保持し、既存項目の日時を捏造しない',()=>{
  const dir=mkdtempSync(join(tmpdir(),'noucho-v3-'));const path=join(dir,'app.sqlite');let db;
  try{
    db=openDatabase(path);const user=setUser(db,'test','long-enough-password');const location=createCatalog(db,'locations',{name:'畑',kind:'field'});const material=createCatalog(db,'materials',{name:'肥料',default_unit_id:'kg'});
    const entry=createEntry(db,user,{...base,location_id:location.id,materials:[{material_id:material.id,quantity:'2',unit_id:'kg'}]},'v3');
    db.exec('BEGIN; DROP TRIGGER cultivation_required_insert; DROP TRIGGER cultivation_required_update; DELETE FROM schema_versions WHERE version=6;');for(const t of ['locations','varieties','cultivations','materials'])for(const col of ['created_at','updated_at','archived_at','field_sources_json'])db.exec(`ALTER TABLE ${t} DROP COLUMN ${col}`);
    for(const col of ['area_m2','description','address','latitude','longitude'])db.exec(`ALTER TABLE locations DROP COLUMN ${col}`);
    db.exec('ALTER TABLE varieties DROP COLUMN crop_id');db.exec('ALTER TABLE cultivations DROP COLUMN start_date');for(const col of ['category','manufacturer','composition'])db.exec(`ALTER TABLE materials DROP COLUMN ${col}`);
    db.exec('DROP TABLE crops; DELETE FROM schema_versions WHERE version=4; COMMIT');db.close();db=openDatabase(path);
    assert.equal(getEntry(db,entry.id).materials[0].quantity,'2');const row=db.prepare('SELECT * FROM locations WHERE id=?').get(location.id);assert.equal(row.created_at,null);assert.equal(row.updated_at,null);assert.equal(row.area_m2,null);assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  }finally{db?.close();rmSync(dir,{recursive:true,force:true});}
});


function makeV4(db, entryId, extraCultivationId) {
  db.exec(`BEGIN;
    DROP TRIGGER cultivation_required_insert; DROP TRIGGER cultivation_required_update; DELETE FROM schema_versions WHERE version=6;
    CREATE TABLE entry_targets (entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, cultivation_id TEXT NOT NULL REFERENCES cultivations(id), PRIMARY KEY(entry_id,cultivation_id));
    INSERT INTO entry_targets SELECT id,cultivation_id FROM entries WHERE cultivation_id IS NOT NULL;
    DROP INDEX entries_cultivation;
    ALTER TABLE entries DROP COLUMN cultivation_id;
    ALTER TABLE cultivations DROP COLUMN memo;
    DROP TABLE entry_migration_splits;
    DELETE FROM schema_versions WHERE version=5;
    COMMIT;`);
  db.prepare('INSERT INTO entry_targets VALUES (?,?)').run(entryId, extraCultivationId);
}
test('旧複数対象日誌は資材がなければ履歴を残して栽培ごとに移行',()=>{
  const dir=mkdtempSync(join(tmpdir(),'noucho-v4-'));const path=join(dir,'app.sqlite');let db;
  try {
    db=openDatabase(path);const user=setUser(db,'test','long-enough-password');
    const variety=createCatalog(db,'varieties',{name:'桃太郎'});const fields={name:'同名',variety_id:variety.id,start_date:'2026-03-01'};
    const a=createCatalog(db,'cultivations',fields),b=createCatalog(db,'cultivations',fields);
    const e=createEntry(db,user,{...base,cultivation_id:a.id,notes:'水やり'},'v4-split');
    makeV4(db,e.id,b.id);db.close();db=openDatabase(path);
    const rows=db.prepare('SELECT id,cultivation_id,version FROM entries ORDER BY id').all();
    assert.equal(rows.length,2);assert.deepEqual(new Set(rows.map(x=>x.cultivation_id)),new Set([a.id,b.id]));
    assert.equal(getEntry(db,e.id).version,2);
    assert.equal(db.prepare('SELECT count(*) n FROM revisions WHERE entry_id=?').get(e.id).n,2);
    assert.equal(db.prepare('SELECT count(*) n FROM entry_migration_splits WHERE original_entry_id=?').get(e.id).n,1);
    assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
  } finally {db?.close();rmSync(dir,{recursive:true,force:true});}
});
test('旧複数対象に資材がある場合、移行は全体をロールバックする',()=>{
  const dir=mkdtempSync(join(tmpdir(),'noucho-v4-block-'));const path=join(dir,'app.sqlite');let db;
  try {
    db=openDatabase(path);const user=setUser(db,'test','long-enough-password');
    const variety=createCatalog(db,'varieties',{name:'桃太郎'});const fields={name:'同名',variety_id:variety.id,start_date:'2026-03-01'};
    const a=createCatalog(db,'cultivations',fields),b=createCatalog(db,'cultivations',fields),m=createCatalog(db,'materials',{name:'肥料'});
    const e=createEntry(db,user,{...base,cultivation_id:a.id,materials:[{material_id:m.id,quantity:'10',unit_id:'kg'}]},'v4-unsafe');
    makeV4(db,e.id,b.id);db.close();db=null;
    assert.throws(()=>openDatabase(path),/自動分割できません/);
    db=new Database(path,{readonly:true});
    assert.equal(db.prepare('SELECT count(*) n FROM entry_targets WHERE entry_id=?').get(e.id).n,2);
    assert.equal(db.prepare('SELECT quantity FROM entry_materials WHERE entry_id=?').get(e.id).quantity,'10');
    assert.equal(db.prepare('SELECT count(*) n FROM schema_versions WHERE version=5').get().n,0);
    assert.equal(db.prepare('PRAGMA table_info(cultivations)').all().some(x=>x.name==='memo'),false);
  } finally {db?.close();rmSync(dir,{recursive:true,force:true});}
});


test('栽培の品種と開始日は必須で、部分更新でも削除できない', async t=>{
  const {db,user}=fixture(t);const variety=createCatalog(db,'varieties',{name:'桃太郎'});
  const token=createToken(db,user,'required');const auth={authorization:`Bearer ${token.token}`};
  for(const body of [{name:'栽培'},{name:'栽培',variety_id:variety.id},{name:'栽培',start_date:'2026-03-01'},{name:'栽培',variety_id:variety.id,start_date:'2026-02-30'}]){
    const r=await handleApi(db,req('/api/v1/cultivations','POST',body,auth));assert.equal(r.status,400);
  }
  const r=await handleApi(db,req('/api/v1/cultivations','POST',{name:'栽培',variety_id:variety.id,start_date:'2026-03-01'},auth));assert.equal(r.status,201);const c=await r.json();
  for(const body of [{variety_id:null},{start_date:null},{start_date:''}]){const response=await handleApi(db,req(`/api/v1/cultivations/${c.id}`,'PATCH',body,auth));assert.equal(response.status,400);}
  assert.equal((await handleApi(db,req(`/api/v1/cultivations/${c.id}`,'PATCH',{memo:'育苗棚'},auth))).status,200);
  assert.throws(()=>db.prepare('UPDATE cultivations SET start_date=NULL WHERE id=?').run(c.id));
});

test('旧データで品種・開始日が未入力でも移行後に補える',()=>{
 const dir=mkdtempSync(join(tmpdir(),'noucho-v5-incomplete-'));const path=join(dir,'app.sqlite');let db;
 try{db=openDatabase(path);db.exec('DROP TRIGGER cultivation_required_insert; DROP TRIGGER cultivation_required_update; DELETE FROM schema_versions WHERE version=6');
 db.prepare("INSERT INTO cultivations (id,name,variety_id,start_date) VALUES ('legacy','旧栽培',NULL,NULL)").run();db.close();db=openDatabase(path);
 assert.equal(db.prepare("SELECT start_date FROM cultivations WHERE id='legacy'").get().start_date,null);
 assert.throws(()=>updateCatalog(db,'cultivations','legacy',{memo:'変更'}));
 const v=createCatalog(db,'varieties',{name:'品種'});const fixed=updateCatalog(db,'cultivations','legacy',{variety_id:v.id,start_date:'2026-01-01'});assert.equal(fixed.variety_id,v.id);
 }finally{db?.close();rmSync(dir,{recursive:true,force:true});}
});

test('種苗の資材に品種を任意で紐づけ、日誌に記録できる', async t=>{
  const {db,user}=fixture(t);const variety=createCatalog(db,'varieties',{name:'桃太郎'});
  const token=createToken(db,user,'seed');const auth={authorization:`Bearer ${token.token}`};
  let r=await handleApi(db,req('/api/v1/materials','POST',{name:'桃太郎の種',category:'seedling',variety_id:variety.id,default_unit_id:'plant'},auth));assert.equal(r.status,201);const seed=await r.json();assert.equal(seed.variety_id,variety.id);
  r=await handleApi(db,req('/api/v1/materials','POST',{name:'苗',category:'seedling'},auth));assert.equal(r.status,201);assert.equal((await r.json()).variety_id,null);
  r=await handleApi(db,req('/api/v1/materials','POST',{name:'不正',category:'seedling',variety_id:'missing'},auth));assert.equal(r.status,400);
  r=await handleApi(db,req(`/api/v1/materials/${seed.id}`,'PATCH',{category:'fertilizer'},auth));assert.equal(r.status,400);
  r=await handleApi(db,req(`/api/v1/materials/${seed.id}`,'PATCH',{category:'fertilizer',variety_id:null},auth));assert.equal(r.status,200);assert.equal((await r.json()).variety_id,null);
  r=await handleApi(db,req(`/api/v1/materials/${seed.id}`,'PATCH',{category:'seedling',variety_id:variety.id},auth));assert.equal(r.status,200);
  const cultivation=createCatalog(db,'cultivations',{name:'春トマト',variety_id:variety.id,start_date:'2026-03-01'});
  const entry=createEntry(db,user,{...base,cultivation_id:cultivation.id,materials:[{material_id:seed.id}]},'seed-entry');assert.equal(entry.materials[0].material_id,seed.id);assert.equal(entry.cultivation_id,cultivation.id);
  updateCatalog(db,'varieties',variety.id,{archived:true});
  assert.equal(updateCatalog(db,'materials',seed.id,{name:'桃太郎の種子'}).variety_id,variety.id);
  assert.throws(()=>createCatalog(db,'materials',{name:'別の種',category:'seedling',variety_id:variety.id}));
});

test('資材検索は使用日の新しい順に20件ずつ返し、名前・メーカー・種類で絞る',async t=>{
 const {db,user}=fixture(t);const auth={authorization:`Bearer ${createToken(db,user,'search').token}`};
 const a=createCatalog(db,'materials',{name:'特別な肥料100%',category:'fertilizer',manufacturer:'架空メーカー',default_unit_id:'kg'});
 const b=createCatalog(db,'materials',{name:'古い種',category:'seedling'}),archived=createCatalog(db,'materials',{name:'終了肥料',category:'fertilizer'});
 for(let i=0;i<22;i++)createCatalog(db,'materials',{name:`資材${String(i).padStart(2,'0')}`});
 createEntry(db,user,{date:'2026-01-01',work:'fertilizing',materials:[{material_id:b.id}]},'old');
 createEntry(db,user,{date:'2026-02-01',work:'fertilizing',materials:[{material_id:a.id}]},'recent');
 updateCatalog(db,'materials',archived.id,{archived:true});
 let r=await handleApi(db,req('/api/v1/materials/search','GET',undefined,auth));assert.equal(r.status,200);let result=await r.json();assert.equal(result.items.length,20);assert.equal(result.items[0].id,a.id);assert.equal(result.items[1].id,b.id);assert.equal(result.next_offset,20);assert.ok(result.items.every(x=>x.id!==archived.id));
 r=await handleApi(db,req('/api/v1/materials/search?offset=20','GET',undefined,auth));result=await r.json();assert.equal(result.items.length,4);assert.equal(result.next_offset,null);
 r=await handleApi(db,req('/api/v1/materials/search?q=%E6%9E%B6%E7%A9%BA&category='+encodeURIComponent('fertilizer'),'GET',undefined,auth));result=await r.json();assert.deepEqual(result.items.map(x=>x.id),[a.id]);
 r=await handleApi(db,req('/api/v1/materials/search?q=%25','GET',undefined,auth));result=await r.json();assert.deepEqual(result.items.map(x=>x.id),[a.id]);
 r=await handleApi(db,req('/api/v1/materials/search?offset=-1','GET',undefined,auth));assert.equal(r.status,400);
 r=await handleApi(db,req(`/api/v1/materials/${archived.id}`,'GET',undefined,auth));assert.equal(r.status,200);assert.ok((await r.json()).archived_at);
 r=await handleApi(db,req('/api/v1/materials/search'));assert.equal(r.status,401);
});

test('パスキー登録は招待と正しいOriginを要求し、期限切れや再利用を拒否する',async t=>{
 const {db,user}=fixture(t);const old=process.env.PASSKEY_ORIGIN;process.env.PASSKEY_ORIGIN='http://localhost';t.after(()=>{if(old===undefined)delete process.env.PASSKEY_ORIGIN;else process.env.PASSKEY_ORIGIN=old;});
 const {createInvite}=await import('../src/lib/server/auth.js');const inv=createInvite(db);const headers={origin:'http://localhost'};
 let r=await handleApi(db,req('/api/v1/auth/register/options','POST',{email:'new@example.com',actor:{id:user,email:'test@example.test'}},headers));assert.equal(r.status,400);
 r=await handleApi(db,req('/api/v1/auth/register/options','POST',{token:inv.token,email:'new@example.com'},{origin:'https://evil.example'}));assert.equal(r.status,403);
 r=await handleApi(db,req('/api/v1/auth/register/options','POST',{token:inv.token,email:'new@example.com'},headers));assert.equal(r.status,200);const data=await r.json();assert.equal(data.options.rp.id,'localhost');
 r=await handleApi(db,req('/api/v1/auth/register/verify','POST',{flow:data.flow,response:{}},headers));assert.equal(r.status,400);
 r=await handleApi(db,req('/api/v1/auth/register/verify','POST',{flow:data.flow,response:{}},headers));assert.equal(r.status,400);
 assert.equal(db.prepare('SELECT used_at FROM invitations WHERE hash=?').get(digest(inv.token)).used_at,null);
 db.prepare('UPDATE invitations SET expires=0 WHERE hash=?').run(digest(inv.token));r=await handleApi(db,req('/api/v1/auth/register/options','POST',{token:inv.token,email:'new@example.com'},headers));assert.equal(r.status,400);
});
test('招待とパスキー管理は本人のWebセッションおよび管理者権限が必要',async t=>{
 const {db,user}=fixture(t),agent=createToken(db,user,'agent');setUser(db,'other');const other=login(db,'other');const cookie=`noucho_session=${other.token}`;
 let r=await handleApi(db,req('/api/v1/invitations','POST',{purpose:'signup'},{origin:'http://localhost',cookie}));assert.equal(r.status,403);
 r=await handleApi(db,req('/api/v1/invitations','POST',{purpose:'signup'},{authorization:`Bearer ${agent.token}`}));assert.equal(r.status,403);
 r=await handleApi(db,req('/api/v1/passkeys','GET',undefined,{authorization:`Bearer ${agent.token}`}));assert.equal(r.status,403);
 r=await handleApi(db,req('/api/v1/login','POST',{name:'test',password:'long-enough-password'},{origin:'http://localhost'}));assert.equal(r.status,401);
});
test('重要操作には同じ利用者・セッション・用途に限定された一度限りの本人確認が必要',async t=>{
 const {db}=fixture(t);const session=login(db,'test'),otherSession=login(db,'test');
 const headers={origin:'http://localhost',cookie:`noucho_session=${session.token}`};
 const make=(proof, h=headers)=>handleApi(db,req('/api/v1/invitations','POST',{purpose:'signup'},{...h,...(proof?{'x-noucho-confirmation':proof}:{})}));
 assert.equal((await make()).status,403);
 const proof=confirmed(db,session,'invitation');
 assert.equal((await make(proof,{origin:'http://localhost',cookie:`noucho_session=${otherSession.token}`})).status,403);
 assert.equal((await handleApi(db,req('/api/v1/tokens','POST',{name:'x'},{...headers,'x-noucho-confirmation':proof}))).status,403);
 assert.equal((await make(proof)).status,201);
 assert.equal((await make(proof)).status,403);
 assert.equal((await make(confirmed(db,session,'invitation',Date.now()-1))).status,403);
 for(const [path,method,body] of [['/api/v1/passkeys/options','POST',{}],['/api/v1/passkeys/id','DELETE',undefined],['/api/v1/tokens','POST',{name:'x'}],['/api/v1/tokens/id','DELETE',undefined],['/api/v1/invitations','POST',{purpose:'recovery',email:'test@example.test'}]]){
  assert.equal((await handleApi(db,req(path,method,body,headers))).status,403);
 }
});
test('パスキー移行は日誌の作成者を保持し、旧セッションと接続キーを失効する',()=>{
 const dir=mkdtempSync(join(tmpdir(),'noucho-v8-auth-'));const path=join(dir,'app.sqlite');let db;
 try{db=openDatabase(path);const user=setUser(db,'test');const entry=createEntry(db,user,base,'old-auth');const token=createToken(db,user,'old');const session=login(db,'test');
 db.exec(`DROP TABLE passkeys; DROP TABLE invitations; DROP TABLE webauthn_flows; DROP INDEX users_email; ALTER TABLE users DROP COLUMN email; ALTER TABLE users DROP COLUMN is_admin; ALTER TABLE users ADD COLUMN password_hash TEXT NOT NULL DEFAULT 'old'; CREATE TABLE login_attempts (name TEXT PRIMARY KEY,failures INTEGER NOT NULL,window_start INTEGER NOT NULL); DELETE FROM schema_versions WHERE version=9;`);
 db.close();db=openDatabase(path);assert.equal(getEntry(db,entry.id).created_by,user);assert.equal(authenticate(db,req('/','GET',undefined,{authorization:`Bearer ${token.token}`})),null);assert.equal(authenticate(db,req('/','GET',undefined,{cookie:`noucho_session=${session.token}`})),null);assert.equal(db.prepare('PRAGMA table_info(users)').all().some(x=>x.name==='password_hash'),false);assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{db?.close();rmSync(dir,{recursive:true,force:true});}
});

test("バックアップ元がない場合や空の場合はファイルを生成しない", t => {
  const dir = mkdtempSync(join(tmpdir(), "noucho-missing-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "source.sqlite"), dest = join(dir, "backup.sqlite");
  for (const empty of [false, true]) {
    if (empty) writeFileSync(source, "");
    const result = spawnSync(process.execPath, ["scripts/backup.js", dest], {
      env: { ...process.env, DATABASE_PATH: source },
    });
    assert.equal(result.status, 1);
    assert.throws(() => statSync(dest), {code:"ENOENT"});
    if (!empty) assert.throws(() => statSync(source), {code:"ENOENT"});
  }
});

test("登録情報の更新時に古い更新日時を拒否する", t => {
  const { db } = fixture(t);
  const item = createCatalog(db, "materials", {name:"肥料"});
  const patch = {expected_updated_at:item.updated_at, name:"肥料A"};
  const updated = updateCatalog(db, "materials", item.id, patch);
  assert.ok(updated.updated_at > item.updated_at);
  assert.throws(() => updateCatalog(db, "materials", item.id, {...patch,name:"肥料B"}), {status:409});
  assert.equal(db.prepare("SELECT name FROM materials WHERE id=?").get(item.id).name, "肥料A");
});

test("日誌50件の境界と同時刻の並び順、新規追加後の続き", t => {
  const {db,user} = fixture(t);
  const url = new URL("http://localhost/api/v1/entries");
  for(let i=0;i<50;i++) createEntry(db,user,base,"page-test-"+i);
  const exact = listEntries(db,url);
  assert.equal(exact.next_offset,null);
  assert.equal(exact.next_cursor,null);
  createEntry(db,user,base,"page-test-50");
  db.exec("UPDATE entries SET updated_at='2026-10-19T10:00:00.000Z'");
  const first = listEntries(db,url);
  assert.equal(first.next_offset,50);
  const expected = db.prepare("SELECT id FROM entries ORDER BY id DESC").all().map(row=>row.id);
  createEntry(db,user,{...base,date:"2026-10-20"},"page-test-new");
  url.searchParams.set("cursor",first.next_cursor);
  const end = listEntries(db,url);
  assert.deepEqual([...first.items,...end.items].map(row=>row.id),expected);
  assert.equal(end.next_cursor,null);
  url.searchParams.set("cursor","invalid");
  assert.throws(()=>listEntries(db,url),{status:400});
});

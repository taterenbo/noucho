import { Database } from "bun:sqlite";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { workOptions, locationKindOptions, weatherOptions, materialCategoryOptions } from "../options.js";

export function openDatabase(
  path = process.env.DATABASE_PATH || "./data/noucho.sqlite",
) {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    try {
      closeSync(openSync(path, "wx", 0o600));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  const db = new Database(path, { strict: true, create: true });
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS schema_versions (version INTEGER PRIMARY KEY);
  `);
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=1").get()) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);
      CREATE TABLE sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
      CREATE TABLE tokens (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE login_attempts (name TEXT PRIMARY KEY, failures INTEGER NOT NULL, window_start INTEGER NOT NULL);
      CREATE TABLE locations (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, kind TEXT NOT NULL);
      CREATE TABLE varieties (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      CREATE TABLE cultivations (id TEXT PRIMARY KEY, name TEXT NOT NULL, variety_id TEXT REFERENCES varieties(id));
      CREATE TABLE materials (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE);
      CREATE TABLE units (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, kind TEXT NOT NULL);
      CREATE TABLE packages (id TEXT PRIMARY KEY, material_id TEXT NOT NULL REFERENCES materials(id), name TEXT NOT NULL, unit_id TEXT NOT NULL REFERENCES units(id), content_value TEXT NOT NULL, content_unit_id TEXT NOT NULL REFERENCES units(id));
      CREATE TABLE entries (id TEXT PRIMARY KEY, date TEXT NOT NULL, work TEXT NOT NULL, location_id TEXT REFERENCES locations(id), notes TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL);
      CREATE TABLE entry_targets (entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, cultivation_id TEXT NOT NULL REFERENCES cultivations(id), PRIMARY KEY(entry_id,cultivation_id));
      CREATE TABLE entry_materials (id TEXT PRIMARY KEY, entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, material_id TEXT NOT NULL REFERENCES materials(id), quantity TEXT NOT NULL, unit_id TEXT NOT NULL REFERENCES units(id), package_id TEXT REFERENCES packages(id), basis_json TEXT, converted_quantity TEXT, converted_unit_id TEXT REFERENCES units(id));
      CREATE TABLE revisions (entry_id TEXT NOT NULL REFERENCES entries(id), version INTEGER NOT NULL, actor_id TEXT NOT NULL REFERENCES users(id), snapshot TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(entry_id,version));
      CREATE TABLE requests (actor_id TEXT NOT NULL REFERENCES users(id), key TEXT NOT NULL, hash TEXT NOT NULL, response TEXT NOT NULL, PRIMARY KEY(actor_id,key));
      CREATE INDEX entries_date ON entries(date DESC);
      INSERT INTO units VALUES ('kg','kg','physical'),('g','g','physical'),('l','L','physical'),('ml','mL','physical'),('bag','袋','count'),('piece','個','count');
      INSERT INTO schema_versions VALUES (1);
      COMMIT;`);
  }
  // Keep existing unit IDs and old package records for historical entries.
  // Common units are added without replacing any user-created definitions.
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=2").get()) {
    db.exec(`BEGIN IMMEDIATE;
      INSERT OR IGNORE INTO units VALUES
        ('t','t','physical'),('m','m','physical'),('cm','cm','physical'),
        ('m2','m²','physical'),('a','a','physical'),('ha','ha','physical'),
        ('s','秒','physical'),('min','分','physical'),('h','時間','physical'),
        ('box','箱','count'),('plant','株','count'),('stem','本','count');
      INSERT INTO schema_versions VALUES (2);
      COMMIT;`);
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=3").get()) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE materials ADD COLUMN default_unit_id TEXT REFERENCES units(id);
      CREATE TABLE entry_materials_v3 (
        id TEXT PRIMARY KEY,
        entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        material_id TEXT NOT NULL REFERENCES materials(id),
        quantity TEXT,
        unit_id TEXT REFERENCES units(id),
        package_id TEXT REFERENCES packages(id),
        basis_json TEXT,
        converted_quantity TEXT,
        converted_unit_id TEXT REFERENCES units(id),
        CHECK ((quantity IS NULL AND unit_id IS NULL AND basis_json IS NULL)
          OR (quantity IS NOT NULL AND unit_id IS NOT NULL))
      );
      INSERT INTO entry_materials_v3 SELECT * FROM entry_materials;
      DROP TABLE entry_materials;
      ALTER TABLE entry_materials_v3 RENAME TO entry_materials;
      INSERT INTO schema_versions VALUES (3);
      COMMIT;`);
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=4").get()) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE crops (
        id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE,
        created_at TEXT, updated_at TEXT, archived_at TEXT,
        field_sources_json TEXT NOT NULL DEFAULT '{}'
      );
      ALTER TABLE varieties ADD COLUMN crop_id TEXT REFERENCES crops(id);
      ALTER TABLE locations ADD COLUMN area_m2 TEXT;
      ALTER TABLE locations ADD COLUMN description TEXT;
      ALTER TABLE locations ADD COLUMN address TEXT;
      ALTER TABLE locations ADD COLUMN latitude REAL;
      ALTER TABLE locations ADD COLUMN longitude REAL;
      ALTER TABLE cultivations ADD COLUMN start_date TEXT;
      ALTER TABLE materials ADD COLUMN category TEXT;
      ALTER TABLE materials ADD COLUMN manufacturer TEXT;
      ALTER TABLE materials ADD COLUMN composition TEXT;
      ALTER TABLE locations ADD COLUMN created_at TEXT;
      ALTER TABLE locations ADD COLUMN updated_at TEXT;
      ALTER TABLE locations ADD COLUMN archived_at TEXT;
      ALTER TABLE locations ADD COLUMN field_sources_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE varieties ADD COLUMN created_at TEXT;
      ALTER TABLE varieties ADD COLUMN updated_at TEXT;
      ALTER TABLE varieties ADD COLUMN archived_at TEXT;
      ALTER TABLE varieties ADD COLUMN field_sources_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE cultivations ADD COLUMN created_at TEXT;
      ALTER TABLE cultivations ADD COLUMN updated_at TEXT;
      ALTER TABLE cultivations ADD COLUMN archived_at TEXT;
      ALTER TABLE cultivations ADD COLUMN field_sources_json TEXT NOT NULL DEFAULT '{}';
      ALTER TABLE materials ADD COLUMN created_at TEXT;
      ALTER TABLE materials ADD COLUMN updated_at TEXT;
      ALTER TABLE materials ADD COLUMN archived_at TEXT;
      ALTER TABLE materials ADD COLUMN field_sources_json TEXT NOT NULL DEFAULT '{}';
      INSERT INTO schema_versions VALUES (4);
      COMMIT;`);
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=5").get()) {
    try {
      db.exec("BEGIN IMMEDIATE");
      const multiple = db.prepare(`SELECT e.*, COUNT(t.cultivation_id) AS target_count,
        (SELECT COUNT(*) FROM entry_materials m WHERE m.entry_id=e.id) AS material_count
        FROM entries e JOIN entry_targets t ON t.entry_id=e.id
        GROUP BY e.id HAVING COUNT(t.cultivation_id)>1`).all();
      if (multiple.some((entry) => entry.material_count > 0))
        throw new Error("複数の栽培と資材がある日誌は、自動分割できません。内訳を確認してください。");
      db.exec(`ALTER TABLE entries ADD COLUMN cultivation_id TEXT REFERENCES cultivations(id);
        ALTER TABLE cultivations ADD COLUMN memo TEXT;
        CREATE TABLE entry_migration_splits (original_entry_id TEXT NOT NULL REFERENCES entries(id), split_entry_id TEXT NOT NULL REFERENCES entries(id), PRIMARY KEY(original_entry_id, split_entry_id));
        UPDATE entries SET cultivation_id=(SELECT cultivation_id FROM entry_targets WHERE entry_id=entries.id ORDER BY cultivation_id LIMIT 1);
        CREATE INDEX entries_cultivation ON entries(cultivation_id);`);
      const targets = db.prepare("SELECT cultivation_id FROM entry_targets WHERE entry_id=? ORDER BY cultivation_id");
      const create = db.prepare("INSERT INTO entries (id,date,work,location_id,notes,version,created_by,updated_at,cultivation_id) VALUES (?,?,?,?,?,1,?,?,?)");
      const revise = db.prepare("INSERT INTO revisions VALUES (?,?,?,?,?)");
      for (const entry of multiple) {
        const selected = targets.all(entry.id).map((row) => row.cultivation_id);
        const timestamp = new Date().toISOString();
        const version = entry.version + 1;
        db.prepare("UPDATE entries SET version=?,updated_at=? WHERE id=?").run(version, timestamp, entry.id);
        const original = db.prepare("SELECT * FROM entries WHERE id=?").get(entry.id);
        revise.run(entry.id, version, entry.created_by, JSON.stringify({ ...original, materials: [], url: `/entries/${entry.id}` }), timestamp);
        for (const cultivationId of selected.slice(1)) {
          const newId = randomUUID();
          create.run(newId, entry.date, entry.work, entry.location_id, entry.notes, entry.created_by, timestamp, cultivationId);
          db.prepare("INSERT INTO entry_migration_splits VALUES (?,?)").run(entry.id, newId);
          const split = db.prepare("SELECT * FROM entries WHERE id=?").get(newId);
          revise.run(newId, 1, entry.created_by, JSON.stringify({ ...split, materials: [], url: `/entries/${newId}` }), timestamp);
        }
      }
      // Keep idempotent retries readable using the current one-target response format.
      for (const row of db.prepare("SELECT actor_id,key,response FROM requests").all()) {
        const response = JSON.parse(row.response);
        if (Array.isArray(response.cultivation_ids)) {
          response.cultivation_id = response.cultivation_ids[0] ?? null;
          delete response.cultivation_ids;
          db.prepare("UPDATE requests SET response=? WHERE actor_id=? AND key=?").run(JSON.stringify(response), row.actor_id, row.key);
        }
      }
      db.exec("DROP TABLE entry_targets; INSERT INTO schema_versions VALUES (5); COMMIT;");
    } catch (error) {
      db.exec("ROLLBACK");
      db.close();
      throw error;
    }
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=6").get()) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TRIGGER cultivation_required_insert BEFORE INSERT ON cultivations
      WHEN NEW.variety_id IS NULL OR NEW.start_date IS NULL OR trim(NEW.start_date)=''
      BEGIN SELECT RAISE(ABORT, '栽培には品種と開始日が必要です。'); END;
      CREATE TRIGGER cultivation_required_update BEFORE UPDATE ON cultivations
      WHEN NEW.variety_id IS NULL OR NEW.start_date IS NULL OR trim(NEW.start_date)=''
      BEGIN SELECT RAISE(ABORT, '栽培には品種と開始日が必要です。'); END;
      INSERT INTO schema_versions VALUES (6);
      COMMIT;`);
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=7").get()) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE materials ADD COLUMN variety_id TEXT REFERENCES varieties(id);
      INSERT INTO schema_versions VALUES (7);
      COMMIT;`);
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=8").get()) {
    db.exec("BEGIN IMMEDIATE; CREATE INDEX entry_materials_material ON entry_materials(material_id,entry_id); INSERT INTO schema_versions VALUES (8); COMMIT;");
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=9").get()) {
    db.exec(`BEGIN IMMEDIATE;
      DELETE FROM sessions; DELETE FROM tokens; DELETE FROM login_attempts;
      ALTER TABLE users DROP COLUMN password_hash;
      ALTER TABLE users ADD COLUMN email TEXT;
      ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;
      CREATE UNIQUE INDEX users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL;
      DROP TABLE login_attempts;
      CREATE TABLE passkeys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), public_key BLOB NOT NULL, counter INTEGER NOT NULL, transports TEXT NOT NULL, created_at TEXT NOT NULL, last_used_at TEXT);
      CREATE TABLE invitations (hash TEXT PRIMARY KEY, purpose TEXT NOT NULL CHECK(purpose IN ('signup','recovery')), target_user_id TEXT REFERENCES users(id), is_admin INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL, used_at INTEGER);
      CREATE TABLE webauthn_flows (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, challenge TEXT NOT NULL, user_id TEXT, email TEXT, invite_hash TEXT, expires INTEGER NOT NULL);
      INSERT INTO schema_versions VALUES (9);
      COMMIT;`);
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=10").get()) {
    db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE security_proofs (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), session_hash TEXT NOT NULL, purpose TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE login_start_events (created_at INTEGER NOT NULL);
      INSERT INTO schema_versions VALUES (10);
      COMMIT;`);
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=11").get()) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE entries ADD COLUMN start_time TEXT;
      ALTER TABLE entries ADD COLUMN end_time TEXT;
      CREATE TABLE entry_weather (
        entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        weather TEXT NOT NULL CHECK(weather IN ('晴れ','曇り','雨','雪','霧','その他')),
        PRIMARY KEY (entry_id, weather)
      );
      INSERT INTO schema_versions VALUES (11);
      COMMIT;`);
  }
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=12").get()) {
    const convert = (options, value) => {
      const option = options.find((item) => item.label === value || item.value === value);
      if (!option) throw new Error(`未対応の選択値があります: ${value}`);
      return option.value;
    };
    try {
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE equipment (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, manufacturer TEXT, description TEXT, created_at TEXT, updated_at TEXT, archived_at TEXT, field_sources_json TEXT NOT NULL DEFAULT '{}');
        CREATE TABLE entry_equipment (entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, equipment_id TEXT NOT NULL REFERENCES equipment(id), PRIMARY KEY(entry_id,equipment_id));
        INSERT INTO equipment(id,name,manufacturer,created_at,updated_at,archived_at) SELECT id,name,manufacturer,created_at,updated_at,archived_at FROM materials WHERE category='道具';
        INSERT OR IGNORE INTO entry_equipment SELECT em.entry_id,em.material_id FROM entry_materials em JOIN materials m ON m.id=em.material_id WHERE m.category='道具';
      `);
      const toolIds = new Set(db.prepare('SELECT id FROM equipment').all().map(row=>row.id));
      const convertSnapshot = (entry) => {
        if (entry.work) entry.work=convert(workOptions,entry.work);
        if (Array.isArray(entry.weather)) entry.weather=entry.weather.map(value=>convert(weatherOptions,value));
        const rows=entry.materials || [];
        entry.equipment=[...new Set([...(entry.equipment || []),...rows.filter(row=>toolIds.has(row.material_id)).map(row=>row.material_id)])];
        entry.materials=rows.filter(row=>!toolIds.has(row.material_id));
        return entry;
      };
      for (const row of db.prepare('SELECT entry_id,version,snapshot FROM revisions').all()) {
        db.prepare('UPDATE revisions SET snapshot=? WHERE entry_id=? AND version=?').run(JSON.stringify(convertSnapshot(JSON.parse(row.snapshot))),row.entry_id,row.version);
      }
      for (const row of db.prepare('SELECT actor_id,key,response FROM requests').all()) {
        db.prepare('UPDATE requests SET response=? WHERE actor_id=? AND key=?').run(JSON.stringify(convertSnapshot(JSON.parse(row.response))),row.actor_id,row.key);
      }
      db.exec("DELETE FROM entry_materials WHERE material_id IN (SELECT id FROM equipment); DELETE FROM packages WHERE material_id IN (SELECT id FROM equipment); DELETE FROM materials WHERE id IN (SELECT id FROM equipment);");
      for (const row of db.prepare('SELECT id,work FROM entries').all()) db.prepare('UPDATE entries SET work=? WHERE id=?').run(convert(workOptions,row.work),row.id);
      for (const row of db.prepare('SELECT id,kind FROM locations').all()) db.prepare('UPDATE locations SET kind=? WHERE id=?').run(convert(locationKindOptions,row.kind),row.id);
      for (const row of db.prepare('SELECT id,category FROM materials WHERE category IS NOT NULL').all()) db.prepare('UPDATE materials SET category=? WHERE id=?').run(convert(materialCategoryOptions,row.category),row.id);
      const weather=db.prepare('SELECT entry_id,weather FROM entry_weather').all();
      db.exec("DROP TABLE entry_weather; CREATE TABLE entry_weather (entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE, weather TEXT NOT NULL CHECK(weather IN ('sunny','cloudy','rainy','snowy','foggy','other')), PRIMARY KEY(entry_id,weather));");
      for (const row of weather) db.prepare('INSERT INTO entry_weather VALUES (?,?)').run(row.entry_id,convert(weatherOptions,row.weather));
      db.exec('INSERT INTO schema_versions VALUES (12); COMMIT');
    } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  }
  return db;
}
let instance;
export const getDatabase = () => (instance ??= openDatabase());
export function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

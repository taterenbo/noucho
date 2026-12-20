import { Database } from "bun:sqlite";
import { closeSync, mkdirSync, openSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
const source = process.env.DATABASE_PATH || "./data/noucho.sqlite";
const destination = process.argv[2];
if (!destination) {
  console.error("使い方: bun run backup /別の保存先/noucho-backup.sqlite");
  process.exit(1);
}
mkdirSync(dirname(destination), { recursive: true, mode: 0o700 });
try {
  closeSync(openSync(destination, "wx", 0o600));
} catch (error) {
  if (error.code === "EEXIST") {
    console.error("保存先が存在します。別のファイル名を指定してください。");
    process.exit(1);
  }
  throw error;
}
let db;
try {
  db = new Database(source, { readonly: true });
  if (!db.prepare("SELECT 1 FROM schema_versions WHERE version=1").get()) {
    throw new Error("農帖のデータベースを確認できません。");
  }
  db.prepare("SELECT id FROM entries LIMIT 1").get();
  db.prepare("VACUUM INTO ?").run(destination);
  console.log("バックアップを保存しました。");
} catch (error) {
  try { unlinkSync(destination); } catch {}
  throw error;
} finally {
  db?.close();
}

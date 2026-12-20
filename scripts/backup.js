import { backup } from "node:sqlite";
import { closeSync, mkdirSync, openSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import { openDatabase } from "../src/lib/server/db.js";
const destination = process.argv[2];
if (!destination) {
  console.error("使い方: pnpm backup /別の保存先/noucho-backup.sqlite");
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
  db = openDatabase();
  await backup(db, destination);
  console.log("バックアップを保存しました。");
} catch (error) {
  try { unlinkSync(destination); } catch {}
  throw error;
} finally {
  db?.close();
}

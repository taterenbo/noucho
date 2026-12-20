import { openDatabase, transaction } from "../src/lib/server/db.js";
import { createCatalog } from "../src/lib/server/service.js";
const db = openDatabase();
try {
  transaction(db, () => {
    if (
      db.prepare("SELECT count(*) AS n FROM locations").get().n ||
      db.prepare("SELECT count(*) AS n FROM cultivations").get().n ||
      db.prepare("SELECT count(*) AS n FROM materials").get().n ||
      db.prepare("SELECT count(*) AS n FROM equipment").get().n
    )
      throw new Error("すでに登録情報があります。デモ追加を中止しました。");
    createCatalog(db, "locations", { name: "南の畑", kind: "field" });
    createCatalog(db, "locations", { name: "自宅の育苗棚", kind: "home" });
    const variety = createCatalog(db, "varieties", { name: "桃太郎" });
    createCatalog(db, "cultivations", {
      name: "春まきトマトA",
      variety_id: variety.id,
      start_date: "2026-03-01",
    });
    createCatalog(db, "cultivations", {
      name: "追加まきトマトB",
      variety_id: variety.id,
      start_date: "2026-03-01",
    });
    createCatalog(db, "materials", {
      name: "サンプル肥料（デモ）",
    });
    createCatalog(db, "equipment", { name: "サンプル噴霧器（デモ）" });
  });
  console.log("デモ用の登録情報を追加しました。");
} finally {
  db.close();
}

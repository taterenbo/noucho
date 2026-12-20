import { randomUUID } from "node:crypto";
import { assert, Problem } from "./errors.js";
import { digest } from "./auth.js";
import { transaction } from "./db.js";
import { workOptions, locationKindOptions, weatherOptions, materialCategoryOptions } from "../options.js";
export const works = workOptions.map(x=>x.value);
export const kinds = locationKindOptions.map(x=>x.value);
export const weathers = weatherOptions.map(x=>x.value);
export const catalogs = [
  "locations",
  "varieties",
  "crops",
  "cultivations",
  "materials",
  "equipment",
  "units",
];
export const text = (value, name, max = 120) => {
  assert(
    typeof value === "string" && value.trim().length > 0 && value.length <= max,
    `${name}を入力してください（${max}文字以内）。`,
  );
  return value.trim();
};
export function decimal(value) {
  assert(
    typeof value === "string" &&
      /^\d{1,12}(\.\d{1,6})?$/.test(value) &&
      Number(value) > 0,
    "数量は正の小数文字列で指定してください（整数12桁・小数6桁まで）。",
  );
  return value;
}
export function multiply(a, b) {
  const places =
    (a.split(".")[1]?.length || 0) + (b.split(".")[1]?.length || 0);
  let result = (BigInt(a.replace(".", "")) * BigInt(b.replace(".", "")))
    .toString()
    .padStart(places + 1, "0");
  if (places)
    result = `${result.slice(0, -places)}.${result.slice(-places)}`
      .replace(/0+$/, "")
      .replace(/\.$/, "");
  return result;
}
function reference(db, table, id, optional = false) {
  if (optional && (id === null || id === undefined || id === "")) return null;
  assert(
    typeof id === "string" &&
      db.prepare(`SELECT id FROM ${table} WHERE id=?`).get(id),
    `${table}の選択内容を確認してください。`,
  );
  return id;
}
const retiredMaterialUnits = new Set(["s", "min", "h"]);
function materialUnitReference(db, id, previousId = null, optional = false) {
  const value = reference(db, "units", id, optional);
  assert(value === null || !retiredMaterialUnits.has(value) || value === previousId,
    "秒・分・時間は資材の単位として新しく指定できません。");
  return value;
}
function activeReference(db, table, id, previousId = null, optional = false) {
  const value = reference(db, table, id, optional);
  if (value && value !== previousId) {
    assert(!db.prepare(`SELECT archived_at FROM ${table} WHERE id=?`).get(value).archived_at,
      "使用終了した項目は新しく選べません。");
  }
  return value;
}
function only(body, keys) {
  assert(
    body && typeof body === "object" && !Array.isArray(body),
    "JSONオブジェクトを送信してください。",
  );
  for (const key of Object.keys(body))
    assert(keys.includes(key), `未対応の項目: ${key}`);
}
const catalogFields = {
  crops: ["name"],
  locations: ["name", "kind", "area_m2", "description", "address", "latitude", "longitude"],
  varieties: ["name", "crop_id"],
  cultivations: ["name", "variety_id", "start_date", "memo"],
  materials: ["name", "default_unit_id", "category", "manufacturer", "composition", "variety_id"],
  equipment: ["name", "manufacturer", "description"],
};
export const materialCategories = materialCategoryOptions.map(x=>x.value);
function catalogRow(row) {
  if (!row) return row;
  const { field_sources_json, ...rest } = row;
  return { ...rest, field_sources: JSON.parse(field_sources_json || "{}") };
}
function optionalText(value, name, max=2000) {
  if (value === null || value === undefined || value === "") return null;
  return text(value, name, max);
}
function dateValue(value) {
  if (value === null || value === undefined || value === "") return null;
  assert(typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value, "有効な開始日を入力してください。");
  return value;
}
function coordinate(value, min, max, label) {
  if (value === null || value === undefined || value === "") return null;
  assert(typeof value === "number" && Number.isFinite(value) && value >= min && value <= max, label + "の値を確認してください。");
  return value;
}
function normalizeCatalog(db, table, body, current = null) {
  const fields = catalogFields[table];
  assert(fields, "この種類は編集できません。", 405);
  only(body, [...fields, "field_sources", ...(current ? ["archived", "expected_updated_at"] : [])]);
  const result = {};
  for (const key of fields) {
    if (!Object.hasOwn(body, key)) continue;
    const value = body[key];
    if (key === "name") result[key] = text(value, "名前");
    else if (key === "kind") { assert(kinds.includes(value), "場所の種類を選んでください。"); result[key] = value; }
    else if (key === "category") { assert(value === null || value === "" || materialCategories.includes(value), "資材の種類を確認してください。"); result[key] = value || null; }
    else if (key === "crop_id") result[key] = activeReference(db, "crops", value, current?.crop_id, true);
    else if (key === "variety_id") result[key] = activeReference(db, "varieties", value, current?.variety_id, true);
    else if (key === "default_unit_id") result[key] = materialUnitReference(db, value, current?.default_unit_id, true);
    else if (key === "area_m2") result[key] = value === null || value === "" ? null : decimal(value);
    else if (key === "latitude") result[key] = coordinate(value, -90, 90, "緯度");
    else if (key === "longitude") result[key] = coordinate(value, -180, 180, "経度");
    else if (key === "start_date") result[key] = dateValue(value);
    else if (key === "memo") result[key] = optionalText(value, "区別用メモ", 300);
    else result[key] = optionalText(value, key);
  }
  if (!current) {
    assert(Object.hasOwn(result, "name"), "名前を入力してください。");
    if (table === "locations") assert(Object.hasOwn(result, "kind"), "場所の種類を選んでください。");
  }
  if (table === "materials") {
    const category = Object.hasOwn(result, "category") ? result.category : current?.category;
    const variety = Object.hasOwn(result, "variety_id") ? result.variety_id : current?.variety_id;
    assert(!variety || category === "seedling", "品種は種苗にのみ指定できます。");
  }
  if (table === "cultivations") {
    const variety = Object.hasOwn(result, "variety_id") ? result.variety_id : current?.variety_id;
    const start = Object.hasOwn(result, "start_date") ? result.start_date : current?.start_date;
    assert(variety, "品種を選んでください。");
    assert(start, "栽培の開始日を入力してください。");
  }
  if (table === "locations") {
    const lat = Object.hasOwn(result, "latitude") ? result.latitude : current?.latitude ?? null;
    const lon = Object.hasOwn(result, "longitude") ? result.longitude : current?.longitude ?? null;
    assert((lat === null) === (lon === null), "緯度と経度は両方入力するか、両方空にしてください。");
  }
  const sources = {...(current?.field_sources || {})};
  for (const [field, value] of Object.entries(result)) if (current && current[field] !== value) delete sources[field];
  if (body.field_sources !== undefined) {
    only(body.field_sources, fields);
    for (const [field, source] of Object.entries(body.field_sources)) {
      if (source === null) { delete sources[field]; continue; }
      only(source, ["kind", "note", "url"]);
      assert(["reported", "source", "estimated"].includes(source.kind), "出典の種類を確認してください。");
      const target = Object.hasOwn(result, field) ? result[field] : current?.[field];
      assert(target !== null && target !== undefined, "値のない項目に出典を設定できません。");
      const cleaned = {kind: source.kind};
      if (source.note) cleaned.note = text(source.note, "出典の説明", 2000);
      if (source.url) { const url = new URL(source.url); assert(["http:", "https:"].includes(url.protocol), "出典はHTTPのURLにしてください。"); cleaned.url = url.href; }
      assert(cleaned.note || cleaned.url, "出典の説明またはURLを入力してください。");
      sources[field] = cleaned;
    }
  }
  result.field_sources_json = JSON.stringify(sources);
  if (current && Object.hasOwn(body, "archived")) {
    assert(typeof body.archived === "boolean", "使用状態を確認してください。");
    result.archived_at = body.archived ? current.archived_at || new Date().toISOString() : null;
  }
  return result;
}
export function listCatalog(db, table, {includeArchived = false, includeLegacy = false} = {}) {
  assert(catalogs.includes(table), "一覧がありません。", 404);
  if (table === "units") return db.prepare("SELECT * FROM units ORDER BY name").all()
    .map(row=>({...row, available_for_material:!retiredMaterialUnits.has(row.id)}))
    .filter(row=>includeLegacy || row.available_for_material);
  return db.prepare(`SELECT * FROM ${table} ${includeArchived ? "" : "WHERE archived_at IS NULL"} ORDER BY name`).all().map(catalogRow);
}
export function getCatalogItem(db, table, id) {
  assert(catalogFields[table], "一覧がありません。", 404);
  const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
  if (!row) throw new Problem(404, "登録情報が見つかりません。", "not_found");
  return catalogRow(row);
}
export function searchMaterials(db, url) {
  const q = (url.searchParams.get("q") || "").trim();
  const category = url.searchParams.get("category") || "";
  const rawOffset = url.searchParams.get("offset") || "0";
  assert(/^\d+$/.test(rawOffset) && Number.isSafeInteger(Number(rawOffset)), "offsetが不正です。");
  assert(q.length <= 120, "検索語は120文字以内です。");
  assert(!category || materialCategories.includes(category), "資材の種類を確認してください。");
  const clauses = ["m.archived_at IS NULL"], args = [];
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    clauses.push("(m.name LIKE ? ESCAPE '\\' OR m.manufacturer LIKE ? ESCAPE '\\')");
    args.push(pattern, pattern);
  }
  if (category) { clauses.push("m.category=?"); args.push(category); }
  const offset = Number(rawOffset), limit = 20;
  const rows = db.prepare(`SELECT m.*, (SELECT MAX(e.date) FROM entry_materials em JOIN entries e ON e.id=em.entry_id WHERE em.material_id=m.id) AS last_used_date
    FROM materials m WHERE ${clauses.join(" AND ")}
    ORDER BY last_used_date IS NULL, last_used_date DESC, m.name COLLATE NOCASE, m.id LIMIT ? OFFSET ?`).all(...args,limit+1,offset);
  return {items: rows.slice(0,limit).map(catalogRow), next_offset: rows.length>limit ? offset+limit : null};
}
export function searchEquipment(db, url) {
  const q=(url.searchParams.get("q") || "").trim(), rawOffset=url.searchParams.get("offset") || "0";
  assert(q.length<=120, "検索語は120文字以内です。");
  assert(/^\d+$/.test(rawOffset) && Number.isSafeInteger(Number(rawOffset)), "offsetが不正です。");
  const pattern=`%${q.replace(/[\\%_]/g,"\\$&")}%`, offset=Number(rawOffset), limit=20;
  const rows=db.prepare(`SELECT e.*, (SELECT MAX(j.date) FROM entry_equipment ee JOIN entries j ON j.id=ee.entry_id WHERE ee.equipment_id=e.id) AS last_used_date FROM equipment e WHERE e.archived_at IS NULL AND (e.name LIKE ? ESCAPE '\\' OR e.manufacturer LIKE ? ESCAPE '\\') ORDER BY last_used_date IS NULL,last_used_date DESC,e.name COLLATE NOCASE,e.id LIMIT ? OFFSET ?`).all(pattern,pattern,limit+1,offset);
  return {items:rows.slice(0,limit).map(catalogRow),next_offset:rows.length>limit?offset+limit:null};
}
export function createCatalog(db, table, body) {
  assert(catalogs.includes(table), "一覧がありません。", 404);
  const data = normalizeCatalog(db, table, body);
  const now = new Date().toISOString();
  const record = { id: randomUUID(), ...data, created_at: now, updated_at: now };
  try {
    db.prepare(`INSERT INTO ${table} (${Object.keys(record).join(",")}) VALUES (${Object.keys(record).map(()=>"?").join(",")})`).run(...Object.values(record));
  } catch(e) { if (String(e.message).includes("UNIQUE")) throw new Problem(409,"同じ名前が登録されています。候補から選んでください。","duplicate"); throw e; }
  return catalogRow(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(record.id));
}
export function updateCatalog(db, table, id, body) {
  assert(catalogFields[table], "この種類は編集できません。", 405);
  const current = catalogRow(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id));
  if (!current) throw new Problem(404, "登録情報が見つかりません。", "not_found");
  const changes = normalizeCatalog(db, table, body, current);
  const conflict = () => new Problem(409, "登録情報が更新されています。再読み込みして変更内容を確認してください。", "conflict");
  if (Object.hasOwn(body, "expected_updated_at") && body.expected_updated_at !== current.updated_at) throw conflict();
  const last = Date.parse(current.updated_at);
  changes.updated_at = new Date(Math.max(Date.now(), Number.isFinite(last) ? last + 1 : 0)).toISOString();
  try {
    const result = db.prepare(`UPDATE ${table} SET ${Object.keys(changes).map(k=>k+"=?").join(",")} WHERE id=? AND updated_at IS ?`)
      .run(...Object.values(changes), id, current.updated_at);
    if (!result.changes) throw conflict();
  } catch(e) { if (String(e.message).includes("UNIQUE")) throw new Problem(409,"同じ名前が登録されています。候補から選んでください。","duplicate"); throw e; }
  return catalogRow(db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id));
}
export function getEntry(db, id) {
  const e = db.prepare("SELECT * FROM entries WHERE id=?").get(id);
  if (!e) throw new Problem(404, "日誌が見つかりません。", "not_found");
  return {
    ...e,
    weather: db.prepare("SELECT weather FROM entry_weather WHERE entry_id=?").all(id).map((row) => row.weather).sort((a,b)=>weathers.indexOf(a)-weathers.indexOf(b)),
    equipment: db.prepare("SELECT equipment_id FROM entry_equipment WHERE entry_id=? ORDER BY equipment_id").all(id).map(row=>row.equipment_id),
    materials: db
      .prepare("SELECT * FROM entry_materials WHERE entry_id=? ORDER BY id")
      .all(id)
      .map(({ basis_json, entry_id, package_id, ...m }) => ({
        ...m,
        basis: basis_json ? JSON.parse(basis_json) : null,
        normalized: normalizeQuantity(m.quantity, m.unit_id),
      })),
    url: `/entries/${id}`,
  };
}
const unitConversions = {
  kg: ["kg", "1"], g: ["kg", "0.001"], t: ["kg", "1000"],
  l: ["l", "1"], ml: ["l", "0.001"],
  m: ["m", "1"], cm: ["m", "0.01"],
  m2: ["m2", "1"], a: ["m2", "100"], ha: ["m2", "10000"],
  s: ["s", "1"], min: ["s", "60"], h: ["s", "3600"],
};
export function normalizeQuantity(quantity, unitId) {
  if (quantity == null || unitId == null) return null;
  const conversion = unitConversions[unitId];
  return conversion ? { quantity: multiply(quantity, conversion[1]), unit_id: conversion[0] } : null;
}
function validateBasis(db, basis, previous = null) {
  if (basis === undefined || basis === null) return null;
  only(basis, ["kind", "explanation", "source_url", "original_quantity", "original_unit_id"]);
  assert(
    ["reported", "calculated", "estimated"].includes(basis.kind),
    "根拠の種類を確認してください。",
  );
  const result = {
    kind: basis.kind,
    explanation: text(basis.explanation, "根拠", 2000),
  };
  if (basis.original_quantity != null || basis.original_unit_id != null) {
    assert(basis.kind !== "reported", "元の数量は計算または推定の根拠に指定してください。");
    result.original_quantity = decimal(basis.original_quantity);
    const previousUnit = previous && JSON.stringify(previous) === JSON.stringify(basis) ? previous.original_unit_id : null;
    result.original_unit_id = materialUnitReference(db, basis.original_unit_id, previousUnit);
  }
  if (basis.source_url) {
    const url = new URL(basis.source_url);
    assert(
      ["https:", "http:"].includes(url.protocol),
      "出典はHTTPのURLにしてください。",
    );
    result.source_url = url.href;
  }
  return result;
}
function normalize(db, body, previous = null) {
  const date = text(body.date, "日付", 10);
  assert(
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0, 10) === date,
    "有効な日付を入力してください。",
  );
  assert(works.includes(body.work), "作業を選んでください。");
  const weather = body.weather ?? [];
  assert(Array.isArray(weather) && weather.every(value => weathers.includes(value)) && new Set(weather).size === weather.length, "天気の選択内容を確認してください。");
  const start_time = body.start_time ?? null;
  const end_time = body.end_time ?? null;
  for (const value of [start_time, end_time]) assert(value === null || (typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)), "時刻は00:00〜23:59の形式で入力してください。");
  const location_id = activeReference(db, "locations", body.location_id, previous?.location_id, true);
  assert(
    typeof body.notes === "string" && body.notes.length <= 10000,
    "メモは10000文字以内です。",
  );
  const cultivation_id = activeReference(db, "cultivations", body.cultivation_id, previous?.cultivation_id, true);
  const equipment=body.equipment ?? [];
  assert(Array.isArray(equipment) && equipment.length<=100 && new Set(equipment).size===equipment.length,"道具・機械の選択内容を確認してください。");
  for(const id of equipment) activeReference(db,"equipment",id,(previous?.equipment || []).includes(id)?id:null);
  assert(
    Array.isArray(body.materials) && body.materials.length <= 100,
    "資材を配列で指定してください。",
  );
  const seen = new Set();
  const materials = body.materials.map((m) => {
    only(m, [
      "id",
      "material_id",
      "quantity",
      "unit_id",
      "basis",
    ]);
    const id = m.id || randomUUID();
    assert(
      typeof id === "string" && id.length <= 80 && !seen.has(id),
      "資材行IDが不正または重複しています。",
    );
    seen.add(id);
    const oldMaterials = previous?.materials || [];
    const old = oldMaterials.find((row) => row.id === id);
    const material_id = activeReference(db, "materials", m.material_id, old?.material_id);
    const hasQuantity = m.quantity !== undefined && m.quantity !== null;
    const hasUnit = m.unit_id !== undefined && m.unit_id !== null;
    assert(hasQuantity === hasUnit, "使用量と単位は両方指定するか、両方省略してください。");
    const quantity = hasQuantity ? decimal(m.quantity) : null;
    const previousUnit = old && old.material_id === material_id && old.quantity === quantity ? old.unit_id : null;
    const unit_id = hasUnit ? materialUnitReference(db, m.unit_id, previousUnit) : null;
    assert(hasQuantity || m.basis == null, "使用量がない場合は数量の根拠を指定できません。");
    const unchanged = old && old.material_id === material_id && old.quantity === quantity && old.unit_id === unit_id && JSON.stringify(old.basis) === JSON.stringify(m.basis ?? null);
    // Preserve old package calculations only while their inputs and basis remain unchanged.
    const legacy = unchanged && old.basis?.formula === "package_count_times_content";
    const basis = legacy ? old.basis : validateBasis(db, m.basis, old?.basis);
    return {
      id,
      material_id,
      quantity,
      unit_id,
      package_id: null,
      basis,
      converted_quantity: legacy ? old.converted_quantity : null,
      converted_unit_id: legacy ? old.converted_unit_id : null,
    };
  });
  return {
    date,
    work: body.work,
    weather,
    start_time,
    end_time,
    location_id,
    notes: body.notes,
    cultivation_id,
    equipment,
    materials,
  };
}
function saveChildren(db, id, data) {
  db.prepare("DELETE FROM entry_equipment WHERE entry_id=?").run(id);
  for(const equipmentId of data.equipment) db.prepare("INSERT INTO entry_equipment VALUES (?,?)").run(id,equipmentId);
  db.prepare("DELETE FROM entry_weather WHERE entry_id=?").run(id);
  for (const value of data.weather) db.prepare("INSERT INTO entry_weather (entry_id,weather) VALUES (?,?)").run(id,value);
  db.prepare("DELETE FROM entry_materials WHERE entry_id=?").run(id);
  for (const m of data.materials)
    db.prepare("INSERT INTO entry_materials VALUES (?,?,?,?,?,?,?,?,?)").run(
      m.id,
      id,
      m.material_id,
      m.quantity,
      m.unit_id,
      m.package_id,
      m.basis ? JSON.stringify(m.basis) : null,
      m.converted_quantity,
      m.converted_unit_id,
    );
}
function record(db, id, actor) {
  const entry = getEntry(db, id);
  db.prepare("INSERT INTO revisions VALUES (?,?,?,?,?)").run(
    id,
    entry.version,
    actor,
    JSON.stringify(entry),
    entry.updated_at,
  );
  return entry;
}
export function createEntry(db, actor, body, key) {
  only(body, [
    "date",
    "work",
    "weather",
    "start_time",
    "end_time",
    "location_id",
    "notes",
    "cultivation_id",
    "materials",
    "equipment",
  ]);
  text(key, "Idempotency-Key", 120);
  const hash = digest(JSON.stringify(body));
  return transaction(db, () => {
    const previous = db
      .prepare("SELECT * FROM requests WHERE actor_id=? AND key=?")
      .get(actor, key);
    if (previous) {
      assert(
        previous.hash === hash,
        "同じ再送キーに異なる内容が指定されています。",
        409,
      );
      return JSON.parse(previous.response);
    }
    const data = normalize(db, {
      location_id: null,
      weather: [],
      start_time: null,
      end_time: null,
      notes: "",
      cultivation_id: null,
      materials: [],
      equipment: [],
      ...body,
    });
    const id = randomUUID();
    db.prepare("INSERT INTO entries (id,date,work,location_id,notes,version,created_by,updated_at,cultivation_id,start_time,end_time) VALUES (?,?,?,?,?,1,?,?,?,?,?)").run(
      id,
      data.date,
      data.work,
      data.location_id,
      data.notes,
      actor,
      new Date().toISOString(),
      data.cultivation_id,
      data.start_time,
      data.end_time,
    );
    saveChildren(db, id, data);
    const entry = record(db, id, actor);
    db.prepare("INSERT INTO requests VALUES (?,?,?,?)").run(
      actor,
      key,
      hash,
      JSON.stringify(entry),
    );
    return entry;
  });
}
export function updateEntry(db, actor, id, body) {
  only(body, [
    "expected_version",
    "date",
    "work",
    "weather",
    "start_time",
    "end_time",
    "location_id",
    "notes",
    "cultivation_id",
    "materials",
    "equipment",
  ]);
  assert(
    Number.isInteger(body.expected_version),
    "expected_versionが必要です。",
  );
  return transaction(db, () => {
    const old = getEntry(db, id);
    assert(
      old.version === body.expected_version,
      "別の画面で更新されています。最新の日誌を開き直してください。",
      409,
    );
    const originalMaterials = old.materials.map(
      ({ id, material_id, quantity, unit_id, basis }) => ({
        id,
        material_id,
        quantity,
        unit_id,
        basis,
      }),
    );
    const data = normalize(db, {
      ...old,
      materials: originalMaterials,
      ...body,
    }, old);
    db.prepare(
      "UPDATE entries SET date=?,work=?,location_id=?,notes=?,cultivation_id=?,start_time=?,end_time=?,version=version+1,updated_at=? WHERE id=?",
    ).run(
      data.date,
      data.work,
      data.location_id,
      data.notes,
      data.cultivation_id,
      data.start_time,
      data.end_time,
      new Date().toISOString(),
      id,
    );
    saveChildren(db, id, data);
    return record(db, id, actor);
  });
}
export function listEntries(db, url) {
  const clauses = [],
    args = [];
  for (const [param, sql] of [
    ["from", "date>=?"],
    ["to", "date<=?"],
    ["location_id", "location_id=?"],
    ["work", "work=?"],
  ]) {
    const v = url.searchParams.get(param);
    if (v) {
      clauses.push(sql);
      args.push(v);
    }
  }
  const target = url.searchParams.get("cultivation_id");
  if (target) {
    clauses.push(
      "cultivation_id=?",
    );
    args.push(target);
  }
  const offset = Number(url.searchParams.get("offset") || 0);
  assert(Number.isSafeInteger(offset) && offset >= 0, "offsetが不正です。");
  const cursor = url.searchParams.get("cursor");
  if (cursor !== null) {
    assert(!url.searchParams.has("offset"), "cursorとoffsetは併用できません。");
    let values;
    try { values = JSON.parse(cursor); } catch {}
    assert(Array.isArray(values) && values.length === 3 && values.every(v => typeof v === "string"), "cursorが不正です。");
    clauses.push("(date, updated_at, id) < (?, ?, ?)");
    args.push(...values);
  }
  const rows = db
    .prepare(
      `SELECT id,date,updated_at FROM entries ${clauses.length ? "WHERE " + clauses.join(" AND ") : ""} ORDER BY date DESC, updated_at DESC, id DESC LIMIT 51 OFFSET ?`,
    )
    .all(...args, offset);
  const hasMore = rows.length > 50;
  if (hasMore) rows.pop();
  const last = rows.at(-1);
  const material_names = {};
  const equipment_names = {};
  if (rows.length) {
    const placeholders = rows.map(() => "?").join(",");
    const materials = db.prepare(`SELECT DISTINCT m.id, m.name FROM entry_materials em JOIN materials m ON m.id = em.material_id WHERE em.entry_id IN (${placeholders})`).all(...rows.map((row) => row.id));
    for (const material of materials) material_names[material.id] = material.name;
    const equipment=db.prepare(`SELECT DISTINCT e.id,e.name FROM entry_equipment ee JOIN equipment e ON e.id=ee.equipment_id WHERE ee.entry_id IN (${placeholders})`).all(...rows.map(row=>row.id));
    for (const item of equipment) equipment_names[item.id]=item.name;
  }
  return {
    items: rows.map((x) => getEntry(db, x.id)),
    next_offset: hasMore && cursor === null ? offset + 50 : null,
    next_cursor: hasMore ? JSON.stringify([last.date, last.updated_at, last.id]) : null,
    material_names,
    equipment_names,
  };
}

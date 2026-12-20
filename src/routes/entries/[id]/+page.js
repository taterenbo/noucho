import { error } from "@sveltejs/kit";
import { loadCatalogs } from "$lib/load.js";
export async function load({ fetch, params }) {
  const response = await fetch(`/api/v1/entries/${params.id}`);
  if (!response.ok) error(response.status, "日誌を読み込めませんでした。");
  const [catalogs, entry, history] = await Promise.all([
    loadCatalogs(fetch, { includeMaterials: false, includeEquipment: false }),
    response.json(),
    fetch(`/api/v1/entries/${params.id}/revisions`).then((r) => r.json()),
  ]);
  const ids = [...new Set(entry.materials.map((row) => row.material_id))];
  const materials = await Promise.all(ids.map(async (id) => {
    const r = await fetch(`/api/v1/materials/${encodeURIComponent(id)}`);
    if (!r.ok) error(r.status, "資材情報を読み込めませんでした。");
    return r.json();
  }));
  const equipment = await Promise.all(entry.equipment.map(async (id) => {
    const r = await fetch(`/api/v1/equipment/${encodeURIComponent(id)}`);
    if (!r.ok) error(r.status, "道具・機械の情報を読み込めませんでした。");
    return r.json();
  }));
  return { ...catalogs, materials, equipment, entry, history };
}

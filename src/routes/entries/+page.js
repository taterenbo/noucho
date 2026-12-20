import { loadCatalogs } from "$lib/load.js";
export async function load({ fetch, url }) {
  const filter = url.searchParams.get("cultivation_id") || "";
  const query = new URLSearchParams();
  if (filter) query.set("cultivation_id", filter);
  const [catalogs, response] = await Promise.all([
    loadCatalogs(fetch, { includeMaterials: false, includeEquipment: false }),
    fetch(`/api/v1/entries${query.size ? `?${query}` : ""}`),
  ]);
  if (!response.ok) throw new Error("日誌を読み込めませんでした。");
  const entries = await response.json();
  return { ...catalogs, filter, entries: entries.items, next_cursor: entries.next_cursor, material_names: entries.material_names, equipment_names: entries.equipment_names };
}

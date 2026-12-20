import { loadCatalogs } from "$lib/load.js";
export async function load({ fetch }) {
  return loadCatalogs(fetch, { includeMaterials: false, includeEquipment: false });
}

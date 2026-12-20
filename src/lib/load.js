export async function loadCatalogs(fetch, { includeMaterials = true, includeEquipment = true } = {}) {
  const names = [
    "context",
    "locations",
    "crops",
    "varieties",
    "cultivations",
    ...(includeMaterials ? ["materials"] : []),
    ...(includeEquipment ? ["equipment"] : []),
    "units",
  ];
  const values = await Promise.all(
    names.map(async (name) => {
      const query = name === 'units' ? '?include_legacy=true' : name === 'context' ? '' : '?include_archived=true';
      const r = await fetch(`/api/v1/${name}${query}`);
      if (!r.ok) throw new Error("情報を読み込めませんでした。");
      return r.json();
    }),
  );
  return Object.fromEntries(names.map((name, i) => [name, values[i]]));
}

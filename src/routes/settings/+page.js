import { loadCatalogs } from "$lib/load.js";
export async function load({ fetch }) {
  return {
    ...(await loadCatalogs(fetch)),
    tokens: await fetch("/api/v1/tokens").then((r) => r.json()),
    passkeys: await fetch("/api/v1/passkeys").then((r) => r.json()),
  };
}

export async function api(path: string, options: RequestInit = {}) {
  const res = await fetch(`/api/v1/${path}`, options);
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401) window.location.assign("/login");
    throw new Error(data.error?.message || "操作できませんでした。");
  }
  return data;
}
export const send = (
  path: string,
  method: string,
  body: unknown,
  headers: Record<string, string> = {},
) =>
  api(path, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

import { redirect } from "@sveltejs/kit";
import { authenticate } from "$lib/server/auth.js";
import { getDatabase } from "$lib/server/db.js";
export async function handle({ event, resolve }) {
  if (
    !event.url.pathname.startsWith("/api/") &&
    event.url.pathname !== "/login" &&
    event.url.pathname !== "/register"
  ) {
    const user = authenticate(getDatabase(), event.request);
    if (!user) redirect(303, "/login");
  }
  const response = await resolve(event);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "same-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Cache-Control", "no-store");
  return response;
}

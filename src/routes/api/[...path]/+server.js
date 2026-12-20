import { getDatabase } from "#lib/server/db.js";
import { handleApi } from "#lib/server/api.js";
const handle = ({ request }) => handleApi(getDatabase(), request);
export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const DELETE = handle;

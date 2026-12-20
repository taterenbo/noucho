import { authenticate, digest, sessionHash, createToken, createInvite, registrationOptions, registrationVerify, authenticationOptions, authenticationVerify, confirmationOptions, confirmationVerify, consumeConfirmation, listPasskeys, removePasskey, passkeyOrigin } from "./auth.js";
import { assert, Problem } from "./errors.js";
import {
  catalogs,
  listCatalog,
  getCatalogItem,
  searchMaterials,
  searchEquipment,
  createCatalog,
  createEntry,
  getEntry,
  updateEntry,
  updateCatalog,
  listEntries,
} from "./service.js";
import { workOptions, locationKindOptions, weatherOptions, materialCategoryOptions } from "../options.js";
import { openapi } from "./openapi.js";
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
async function readBody(request) {
  assert(
    request.headers.get("content-type")?.split(";")[0].trim() ===
      "application/json",
    "Content-Type: application/jsonが必要です。",
    415,
  );
  const reader = request.body?.getReader();
  assert(reader, "本文が必要です。");
  let length = 0;
  const chunks = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 65536) {
      await reader.cancel();
      throw new Problem(413, "入力が大きすぎます。");
    }
    chunks.push(value);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Problem(400, "JSONを確認してください。");
  }
  assert(
    parsed && typeof parsed === "object" && !Array.isArray(parsed),
    "JSONオブジェクトを送信してください。",
  );
  return parsed;
}
export async function handleApi(db, request) {
  try {
    const url = new URL(request.url),
      path = url.pathname.replace(/\/$/, ""),
      method = request.method;
    if (
      !["GET", "HEAD"].includes(method) &&
      (!request.headers.has("authorization") || path.startsWith("/api/v1/auth/"))
    )
      assert(
        request.headers.get("origin") === url.origin,
        "この画面からの操作を確認できません。再読み込みしてください。",
        403,
      );
    if (path === "/api/openapi.json" && method === "GET") return json(openapi);
    const authPaths = ["/api/v1/auth/register/options", "/api/v1/auth/register/verify", "/api/v1/auth/login/options", "/api/v1/auth/login/verify"];
    if (authPaths.includes(path) && method === "POST") {
      assert(url.origin === passkeyOrigin(), "パスキー用の接続先から開いてください。", 403);
      const body = await readBody(request);
      if (path.endsWith("/register/options")) return json(await registrationOptions(db, {token:body.token,email:body.email}));
      if (path.endsWith("/login/options")) return json(await authenticationOptions(db));
      const result = path.endsWith("/register/verify") ? await registrationVerify(db, {flow:body.flow,response:body.response}) : await authenticationVerify(db, body);
      return json(result.user, 200, {"set-cookie": `noucho_session=${result.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${url.protocol === "https:" ? "; Secure" : ""}`});
    }
    const actor = authenticate(db, request);
    if (!actor)
      throw new Problem(401, "ログインしてください。", "unauthorized");
    const webSession = request.headers.has("authorization") ? null : sessionHash(request);
    const confirm = (purpose) => consumeConfirmation(db, actor, webSession, purpose, request.headers.get("x-noucho-confirmation"));
    if ((path === "/api/v1/confirmation/options" || path === "/api/v1/confirmation/verify") && method === "POST") {
      assert(webSession && url.origin === passkeyOrigin(), "Webログインが必要です。", 403);
      const body = await readBody(request);
      return json(path.endsWith("/options") ? await confirmationOptions(db,actor,webSession,body.purpose) : await confirmationVerify(db,actor,webSession,body));
    }
    if (path === "/api/v1/logout" && method === "POST") {
      const cookie = request.headers
        .get("cookie")
        ?.split(";")
        .map((x) => x.trim())
        .find((x) => x.startsWith("noucho_session="))
        ?.slice(15);
      if (cookie)
        db.prepare("DELETE FROM sessions WHERE hash=?").run(digest(cookie));
      return json({ ok: true }, 200, {
        "set-cookie":
          "noucho_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
      });
    }
    if (path === "/api/v1/invitations" && method === "POST") {
      assert(!request.headers.has("authorization") && actor.is_admin, "招待の作成には管理者でのログインが必要です。", 403);
      const body=await readBody(request);assert(body.purpose === "signup" || body.purpose === "recovery", "招待の種類を確認してください。");
      let targetUserId=null;
      if(body.purpose === "recovery") {assert(typeof body.email === "string", "メールアドレスを確認してください。"); const target=db.prepare("SELECT id FROM users WHERE email=? COLLATE NOCASE").get(body.email.trim());assert(target, "利用者が見つかりません。", 404);targetUserId=target.id;}
      confirm(body.purpose === "recovery" ? "recovery" : "invitation");
      const result=createInvite(db,{purpose:body.purpose,targetUserId});return json({url:`${passkeyOrigin()}/register#${result.token}`,expires:result.expires},201);
    }
    if (path === "/api/v1/passkeys" && method === "GET") {assert(!request.headers.has("authorization"),"Webログインが必要です。",403);return json(listPasskeys(db,actor.id));}
    if (path === "/api/v1/passkeys/options" && method === "POST") {assert(!request.headers.has("authorization") && url.origin===passkeyOrigin(),"Webログインが必要です。",403);await readBody(request);confirm("passkey_add");return json(await registrationOptions(db,{actor}));}
    if (path === "/api/v1/passkeys/verify" && method === "POST") {assert(!request.headers.has("authorization") && url.origin===passkeyOrigin(),"Webログインが必要です。",403);const result=await registrationVerify(db,{...(await readBody(request)),actor});return json(result.user,200,{"set-cookie":`noucho_session=${result.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${url.protocol === "https:" ? "; Secure" : ""}`});}
    const passkey=path.match(/^\/api\/v1\/passkeys\/([^/]+)$/);
    if(passkey && method === "DELETE") {assert(!request.headers.has("authorization"),"Webログインが必要です。",403);confirm("passkey_remove");removePasskey(db,actor.id,passkey[1]);return json({ok:true});}
    if (path === "/api/v1/context" && method === "GET")
      return json({
        user: actor,
        timezone: "Asia/Tokyo",
        now: new Date().toISOString(),
        works: workOptions,
        kinds: locationKindOptions,
        weathers: weatherOptions,
        material_categories: materialCategoryOptions,
      });
    if (path === "/api/v1/tokens") {
      assert(
        !request.headers.has("authorization"),
        "接続の管理にはWebログインが必要です。",
        403,
      );
      if (method === "GET")
        return json(
          db
            .prepare(
              "SELECT id,name,expires FROM tokens WHERE user_id=? AND expires>?",
            )
            .all(actor.id, Date.now()),
        );
      if (method === "POST") {
        const body = await readBody(request);
        confirm("token_create");
        return json(
          createToken(db, actor.id, body.name),
          201,
        );
      }
    }
    const token = path.match(/^\/api\/v1\/tokens\/([^/]+)$/);
    if (token && method === "DELETE") {
      assert(
        !request.headers.has("authorization"),
        "Webログインが必要です。",
        403,
      );
      confirm("token_remove");
      db.prepare("DELETE FROM tokens WHERE id=? AND user_id=?").run(
        token[1],
        actor.id,
      );
      return json({ ok: true });
    }
    if (path === "/api/v1/materials/search" && method === "GET") return json(searchMaterials(db, url));
    if (path === "/api/v1/equipment/search" && method === "GET") return json(searchEquipment(db, url));
    const catalog = path.match(/^\/api\/v1\/([^/]+)$/)?.[1];
    if (catalogs.includes(catalog)) {
      if (method === "GET") {
        const q = url.searchParams.get("q")?.toLowerCase();
        return json(
          listCatalog(db, catalog, { includeArchived: url.searchParams.get("include_archived") === "true", includeLegacy: url.searchParams.get("include_legacy") === "true" }).filter(
            (x) => !q || x.name.toLowerCase().includes(q),
          ),
        );
      }
      if (method === "POST")
        return json(createCatalog(db, catalog, await readBody(request)), 201);
    }
    const catalogItem = path.match(/^\/api\/v1\/(locations|crops|varieties|cultivations|materials|equipment)\/([^/]+)$/);
    if (catalogItem && method === "GET") return json(getCatalogItem(db, catalogItem[1], catalogItem[2]));
    if (catalogItem && method === "PATCH")
      return json(updateCatalog(db, catalogItem[1], catalogItem[2], await readBody(request)));
    if (path === "/api/v1/entries") {
      if (method === "GET") return json(listEntries(db, url));
      if (method === "POST")
        return json(
          createEntry(
            db,
            actor.id,
            await readBody(request),
            request.headers.get("idempotency-key"),
          ),
          201,
        );
    }
    const match = path.match(/^\/api\/v1\/entries\/([^/]+)(\/revisions)?$/);
    if (match) {
      if (match[2] && method === "GET") {
        getEntry(db, match[1]);
        return json(
          db
            .prepare(
              "SELECT version,actor_id,created_at,snapshot FROM revisions WHERE entry_id=? ORDER BY version DESC",
            )
            .all(match[1])
            .map((x) => ({ ...x, snapshot: JSON.parse(x.snapshot) })),
        );
      }
      if (!match[2] && method === "GET") return json(getEntry(db, match[1]));
      if (!match[2] && method === "PATCH")
        return json(
          updateEntry(db, actor.id, match[1], await readBody(request)),
        );
    }
    throw new Problem(404, "APIが見つかりません。", "not_found");
  } catch (e) {
    if (e instanceof Problem)
      return json({ error: { code: e.code, message: e.message } }, e.status);
    if (e instanceof TypeError && e.code === "ERR_INVALID_URL")
      return json(
        {
          error: {
            code: "invalid_request",
            message: "URLの形式を確認してください。",
          },
        },
        400,
      );
    console.error("API error", e);
    return json(
      {
        error: {
          code: "internal_error",
          message: "保存できませんでした。時間をおいてお試しください。",
        },
      },
      500,
    );
  }
}

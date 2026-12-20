import { workOptions, locationKindOptions, weatherOptions, materialCategoryOptions } from "../options.js";
const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const str = { type: "string" };
const nullableId = { type: ["string", "null"] };
const basis = {
  type: ["object", "null"],
  additionalProperties: false,
  required: ["kind", "explanation"],
  properties: {
    kind: { enum: ["reported", "calculated", "estimated"] },
    explanation: { type: "string", maxLength: 2000 },
    source_url: { type: "string", format: "uri" },
    original_quantity: { type: "string", pattern: "^\\d{1,12}(\\.\\d{1,6})?$" },
    original_unit_id: str,
  },
};
const material = {
  type: "object",
  additionalProperties: false,
  required: ["material_id"],
  properties: {
    id: str,
    material_id: str,
    quantity: { type: ["string", "null"], pattern: "^\\d{1,12}(\\.\\d{1,6})?$" },
    unit_id: nullableId,
    basis,
  },
  allOf: [{
    if: { required: ["quantity"], properties: { quantity: { type: "string" } } },
    then: { required: ["unit_id"], properties: { unit_id: { type: "string" } } },
    else: { properties: { unit_id: { type: "null" }, basis: { type: "null" } } },
  }],
};
const fields = {
  date: { type: "string", format: "date" },
  work: {
    enum: workOptions.map(x=>x.value),
  },
  location_id: nullableId,
  weather: { type: ["array", "null"], uniqueItems: true, items: { enum: weatherOptions.map(x=>x.value) }, description: "作業時に見られた天気。順序や変化した時刻は含まない。不明・消去は空配列またはnull。応答では空配列。" },
  start_time: { type: ["string", "null"], pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$", description: "作業の開始時刻（24時間制、HH:mm）。不明な場合はnull。" },
  end_time: { type: ["string", "null"], pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$", description: "作業の終了時刻（24時間制、HH:mm）。不明な場合はnull。" },
  notes: { type: "string", maxLength: 10000 },
  cultivation_id: nullableId,
  materials: { type: "array", items: material, maxItems: 100 },
  equipment: { type: ["array", "null"], items: str, uniqueItems: true, maxItems: 100, description:"使用した道具・機械のID。変更時は全体を置換。nullは解除し、応答では空配列。" },
};
const response = {
  description: "JSON response; errors use {error:{code,message}}",
  content: { "application/json": { schema: { type: "object" } } },
};
function op(summary, schema, status = "200") {
  return {
    summary,
    ...(schema
      ? {
          requestBody: {
            required: true,
            content: { "application/json": { schema } },
          },
        }
      : {}),
    responses: {
      [status]: response,
      400: response,
      401: response,
      409: response,
    },
  };
}
export const openapi = {
  openapi: "3.1.0",
  info: {
    title: "農帖 API",
    version: "0.1.0",
    description: "単一の共有農園向けプロトタイプ。Webとエージェント共通API。",
  },
  servers: [{ url: "/" }],
  security: [{ bearer: [] }, { session: [] }],
  paths: {
    "/api/v1/context": { get: op("利用者・タイムゾーン・作業候補") },
    "/api/v1/entries": {
      get: {
        ...op("日誌一覧（最大50件）"),
        parameters: [
          "from",
          "to",
          "location_id",
          "cultivation_id",
          "work",
          "offset",
          "cursor",
        ].map((name) => ({ name, in: "query", schema: str })),
      },
      post: {
        ...op("日誌登録", ref("EntryCreate"), "201"),
        parameters: [
          {
            name: "Idempotency-Key",
            in: "header",
            required: true,
            schema: str,
          },
        ],
      },
    },
    "/api/v1/entries/{id}": {
      parameters: [{ name: "id", in: "path", required: true, schema: str }],
      get: op("日誌詳細。urlはサーバーを基準とした相対URL"),
      patch: op(
        "指定項目の修正。materialsを指定した場合は版番号を確認して全行を置換",
        ref("EntryPatch"),
      ),
    },
    "/api/v1/entries/{id}/revisions": {
      parameters: [{ name: "id", in: "path", required: true, schema: str }],
      get: op("変更履歴"),
    },
  },
  components: {
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer" },
      session: { type: "apiKey", in: "cookie", name: "noucho_session" },
    },
    schemas: {
      EntryCreate: {
        type: "object",
        additionalProperties: false,
        required: ["date", "work"],
        properties: fields,
      },
      EntryPatch: {
        type: "object",
        additionalProperties: false,
        required: ["expected_version"],
        properties: {
          ...fields,
          expected_version: { type: "integer", minimum: 1 },
        },
      },
    },
  },
};
const sourceSchema = {
  type: ["object", "null"], additionalProperties: false, required: ["kind"],
  properties: {kind: {enum:["reported","source","estimated"]}, note: {type:"string",maxLength:2000}, url: {type:"string",format:"uri"}},
  anyOf: [{required:["note"]},{required:["url"]}],
};
const fieldSources = {type:"object", additionalProperties:sourceSchema, description:"項目ごとの申告・調査・推定の根拠。キーは対象項目名。nullで出典を消去。"};
const maybeText = {type:["string","null"],maxLength:2000};
const catalogSchemas = {
  locations: { name:str,kind:{enum:locationKindOptions.map(x=>x.value)},area_m2:{type:["string","null"],pattern:"^\\d{1,12}(\\.\\d{1,6})?$"},description:maybeText,address:maybeText,latitude:{type:["number","null"],minimum:-90,maximum:90},longitude:{type:["number","null"],minimum:-180,maximum:180} },
  crops: {name:str},
  varieties: {name:str,crop_id:nullableId},
  cultivations: {name:str,variety_id:str,start_date:{type:"string",format:"date",description:"播種日、または苗を迎えた日"},memo:{type:["string","null"],maxLength:300}},
  materials: {name:str,default_unit_id:nullableId,category:{enum:[...materialCategoryOptions.map(x=>x.value),null]},variety_id:nullableId,manufacturer:maybeText,composition:maybeText},
  equipment: {name:str,manufacturer:maybeText,description:maybeText},
};
for (const [name, properties] of Object.entries(catalogSchemas)) {
  const bodyProperties = {...properties,field_sources:fieldSources};
  const required = name === "locations" ? ["name","kind"] : name === "cultivations" ? ["name","variety_id","start_date"] : ["name"];
  openapi.paths[`/api/v1/${name}`] = {
    get: {...op("候補一覧（既定では使用中のみ）"),parameters:[{name:"q",in:"query",schema:str},{name:"include_archived",in:"query",schema:{type:"boolean"}}]},
    post: op("登録",{type:"object",additionalProperties:false,required,properties:bodyProperties},"201"),
  };
  openapi.paths[`/api/v1/${name}/{id}`] = {
    parameters:[{name:"id",in:"path",required:true,schema:str}],
    get:op("登録情報の詳細（使用終了も含む）"),
    patch:op("登録情報の変更・使用終了・再開",{type:"object",additionalProperties:false,properties:{...bodyProperties,expected_updated_at:nullableId,archived:{type:"boolean"}}}),
  };
}
const passkeyBody = (properties,required=[]) => ({type:"object",properties,required});
openapi.paths["/api/v1/auth/register/options"]={post:{...op("招待リンクとメールアドレスからパスキー登録を開始",passkeyBody({token:str,email:str},["token","email"])),security:[]}};
openapi.paths["/api/v1/auth/register/verify"]={post:{...op("パスキー登録を検証",passkeyBody({flow:str,response:{type:"object"}},["flow","response"])),security:[]}};
openapi.paths["/api/v1/auth/login/options"]={post:{...op("パスキーログインを開始",passkeyBody({})),security:[]}};
openapi.paths["/api/v1/auth/login/verify"]={post:{...op("パスキーログインを検証",passkeyBody({flow:str,response:{type:"object"}},["flow","response"])),security:[]}};
openapi.paths["/api/v1/passkeys"]={get:op("自分のパスキー一覧（Webログインが必要）")};
openapi.paths["/api/v1/passkeys/options"]={post:op("予備パスキー登録を開始（Webログインが必要）",passkeyBody({}))};
openapi.paths["/api/v1/passkeys/verify"]={post:op("予備パスキー登録を検証（Webログインが必要）",passkeyBody({flow:str,response:{type:"object"}},["flow","response"]))};
openapi.paths["/api/v1/passkeys/{id}"]={parameters:[{name:"id",in:"path",required:true,schema:str}],delete:op("パスキー削除（最後の一つは削除不可）")};
openapi.paths["/api/v1/invitations"]={post:op("管理者が招待・復旧リンクを作成",passkeyBody({purpose:{enum:["signup","recovery"]},email:str},["purpose"]),"201")};
openapi.paths["/api/v1/confirmation/options"]={post:op("重要操作のパスキー本人確認を開始（Webログインが必要）",passkeyBody({purpose:{enum:["passkey_add","passkey_remove","invitation","recovery","token_create","token_remove"]}},["purpose"]))};
openapi.paths["/api/v1/confirmation/verify"]={post:op("本人確認を検証し一度限りの確認証を取得",passkeyBody({flow:str,response:{type:"object"}},["flow","response"]))};
openapi.paths["/api/v1/tokens"]={get:op("自分のAI接続キー一覧（Webログインが必要）"),post:op("AI接続キーを発行（Webログインが必要）",passkeyBody({name:str},["name"]),"201")};
openapi.paths["/api/v1/tokens/{id}"]={parameters:[{name:"id",in:"path",required:true,schema:str}],delete:op("AI接続キーを失効（Webログインが必要）")};
const confirmationHeader={name:"X-Noucho-Confirmation",in:"header",required:true,description:"同じWebセッションと操作に結び付く一度限りの本人確認証",schema:str};
for(const [path,method] of [["/api/v1/passkeys/options","post"],["/api/v1/passkeys/{id}","delete"],["/api/v1/invitations","post"],["/api/v1/tokens","post"],["/api/v1/tokens/{id}","delete"]]) {
  (openapi.paths[path][method].parameters ??= []).push(confirmationHeader);
}
openapi.paths["/api/v1/materials/search"] = {
  get: {...op("使用中の資材を検索（使用日が新しい順、最大20件）"),parameters:[{name:"q",in:"query",schema:{type:"string",maxLength:120}},{name:"category",in:"query",schema:{enum:materialCategoryOptions.map(x=>x.value)}},{name:"offset",in:"query",schema:{type:"integer",minimum:0}}]},
};
openapi.paths["/api/v1/equipment/search"] = {get:{...op("使用中の道具・機械を検索（使用日が新しい順、最大20件）"),parameters:[{name:"q",in:"query",schema:{type:"string",maxLength:120}},{name:"offset",in:"query",schema:{type:"integer",minimum:0}}]}};
openapi.paths["/api/v1/units"] = {
  get: { ...op("資材に使用可能な単位・数え方"), parameters: [{ name: "q", in: "query", schema: str }, {name:"include_legacy",in:"query",schema:{type:"boolean"},description:"trueで過去の記録用の単位も含める"}] },
};
// Legacy evidence remains readable alongside user- or agent-supplied evidence.
openapi.components.schemas.Entry = {
  type: "object",
  required: [
    "id",
    "date",
    "work",
    "version",
    "url",
    "cultivation_id",
    "materials",
  ],
  properties: {
    id: str,
    date: fields.date,
    work: fields.work,
    location_id: nullableId,
    weather: fields.weather,
    start_time: fields.start_time,
    end_time: fields.end_time,
    notes: str,
    version: { type: "integer" },
    created_by: str,
    updated_at: { type: "string", format: "date-time" },
    url: str,
    cultivation_id: fields.cultivation_id,
    equipment: fields.equipment,
    materials: {
      type: "array",
      items: {
        type: "object",
        properties: {
          ...material.properties,
          basis: { type: ["object", "null"] },
          converted_quantity: { type: ["string", "null"] },
          converted_unit_id: nullableId,
          normalized: { type: ["object", "null"], properties: { quantity: str, unit_id: str } },
        },
      },
    },
  },
};
openapi.components.schemas.Error = {
  type: "object",
  required: ["error"],
  properties: {
    error: {
      type: "object",
      required: ["code", "message"],
      properties: { code: str, message: str },
    },
  },
};
function success(operation, schema, status = "200") {
  operation.responses[status] = {
    description: "成功",
    content: { "application/json": { schema } },
  };
}
const optionSchema={type:"object",required:["value","label"],properties:{value:str,label:str}};
success(openapi.paths["/api/v1/context"].get,{type:"object",required:["user","timezone","now","works","kinds","weathers","material_categories"],properties:{user:{type:"object"},timezone:str,now:{type:"string",format:"date-time"},works:{type:"array",items:optionSchema},kinds:{type:"array",items:optionSchema},weathers:{type:"array",items:optionSchema},material_categories:{type:"array",items:optionSchema}}});
success(openapi.paths["/api/v1/entries"].get, {
  type: "object",
  required: ["items", "next_offset"],
  properties: {
    items: { type: "array", items: ref("Entry") },
    next_offset: { type: ["integer", "null"] },
    next_cursor: nullableId,
    material_names: { type: "object", description: "一覧に含まれる資材のIDと現在の名前", additionalProperties: str },
    equipment_names: { type: "object", description: "一覧に含まれる道具・機械のIDと現在の名前", additionalProperties: str },
  },
});
success(openapi.paths["/api/v1/entries"].post, ref("Entry"), "201");
success(openapi.paths["/api/v1/entries/{id}"].get, ref("Entry"));
success(openapi.paths["/api/v1/entries/{id}"].patch, ref("Entry"));
success(openapi.paths["/api/v1/entries/{id}/revisions"].get, {
  type: "array",
  items: {
    type: "object",
    properties: {
      version: { type: "integer" },
      actor_id: str,
      created_at: str,
      snapshot: ref("Entry"),
    },
  },
});
for (const [name, properties] of Object.entries(catalogSchemas)) {
  const row = {type:"object",required:["id","name","created_at","updated_at","archived_at","field_sources"],properties:{id:str,...properties,created_at:nullableId,updated_at:nullableId,archived_at:nullableId,field_sources:fieldSources}};
  success(openapi.paths[`/api/v1/${name}`].get,{type:"array",items:row});
  success(openapi.paths[`/api/v1/${name}`].post,row,"201");
  success(openapi.paths[`/api/v1/${name}/{id}`].get,row);
  success(openapi.paths[`/api/v1/${name}/{id}`].patch,row);
}
success(openapi.paths["/api/v1/materials/search"].get,{type:"object",required:["items","next_offset"],properties:{items:{type:"array",items:{type:"object",properties:{id:str,name:str,category:nullableId,manufacturer:nullableId,default_unit_id:nullableId,variety_id:nullableId,last_used_date:nullableId}}},next_offset:{type:["integer","null"]}}});
success(openapi.paths["/api/v1/equipment/search"].get,{type:"object",required:["items","next_offset"],properties:{items:{type:"array",items:{type:"object",properties:{id:str,name:str,manufacturer:nullableId,description:nullableId,last_used_date:nullableId}}},next_offset:{type:["integer","null"]}}});
success(openapi.paths["/api/v1/units"].get,{type:"array",items:{type:"object",required:["id","name","kind","available_for_material"],properties:{id:str,name:str,kind:{enum:["physical","count"]},available_for_material:{type:"boolean"}}}});
for (const item of Object.values(openapi.paths)) for (const method of ["get", "post", "patch", "delete"]) if (item[method]) for (const code of ["400","401","403","404","409","413","415","429","500"]) item[method].responses[code] = {description:"失敗",content:{"application/json":{schema:ref("Error")}}};

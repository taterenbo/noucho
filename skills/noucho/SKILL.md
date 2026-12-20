---
name: noucho
description: 農帖のHTTP APIを使って農業日誌を検索・登録・修正する。作物や資材の候補確認、数量の根拠と保存済み日誌へのリンク返却に使う。
---

# 農帖の日誌を扱う

接続先 `NOUCHO_URL` と接続キー `NOUCHO_TOKEN` が実行環境に設定されていることを確認する。接続キーを会話・ログ・ファイルへ出力しない。未設定なら設定を依頼する。接続キーはWebの「登録情報 → AIエージェントとの接続」から発行できる。接続先は、保存済み日誌のリンクを返す際に使う。

API仕様は `${NOUCHO_URL}/api/openapi.json`。認証は `Authorization: Bearer …`。HTTP通信可能な環境が必要で、専用CLIは不要。

## 記録する

1. `GET /api/v1/context` でタイムゾーン・現在日時・作業、場所の種類、天気、資材の種類の候補を確認し、「昨日」などを具体的な日付にする。各候補は `value`（APIに送る識別値）と `label`（表示名）を持つ。ユーザーには表示名を使う。
2. `/api/v1/locations`、`crops`、`cultivations`、`varieties`、`materials`、`equipment`、`units` から必要な候補を検索する。候補一覧は `?q=名前` で絞れる。使用終了の登録情報を含めるときは `?include_archived=true` を使う。単位一覧は新たに資材に指定できるものを返す。
3. 対象の作物は栽培単位IDで特定する。同じ場所・品種でも別の栽培単位があり、場所未指定も有効。名前・品種・開始日・区別用メモを確認し、それでも特定できなければユーザーに尋ねる。栽培の登録には品種と開始日が必須。開始日は種をまいた日、購入苗なら苗を迎えた日とする。不明なときは推測で埋めずユーザーに確認する。１日誌の対象は最大１つ。複数の栽培に作業した場合は栽培ごとに日誌を作る。
4. 資材を探すときは `GET /api/v1/materials/search` を使える。`q` は名前・メーカー、`category` は種類の識別値、`offset` は続きを指定する。使用日の新しい順に最大20件返り、続きは `next_offset` を使う。種や苗も資材として記録できる。種類は `seedling` とし、品種が分かれば資材の `variety_id` に紐づける。資材の品種と日誌の栽培は別々の情報であり、同一品種でも栽培単位を確認する。新しい資材は検索後に登録し、必ずそのIDを使う。商品を特定できないまま既存商品へ紐づけない。単位・数え方は `GET /api/v1/units` の既存候補を使う。`default_unit_id` はその資材で普段使う単位の希望で、任意に設定・変更できる。今回使用した量や単位を推測する根拠にはしない。
5. 道具・機械は資材と別に扱う。`GET /api/v1/equipment/search` で検索し、必要なら `/api/v1/equipment` に登録する。日誌の `equipment` には使用した道具・機械のIDを配列で指定する。台数を消費量として記録しない。
6. 日誌は `POST /api/v1/entries` に送る。数量は小数文字列、日付は `YYYY-MM-DD`。`Idempotency-Key` を生成し、応答不明時の同じ要求の再送には同じキーを使う。
7. 成功応答の内容を要約し、`url` を接続先に対して解決したリンクを返す。成功応答を得るまでは保存完了と伝えない。

## 過去の記録と数量

- 日誌一覧は `from`、`to`、`location_id`、`cultivation_id`、`work` で絞れる。1回最大50件。`next_cursor` があれば同じ絞り込み条件の `cursor` に渡す。従来の `offset` との併用は不可。
- 登録情報の変更時は対象を取得し、直前の `updated_at`（nullを含む）を `expected_updated_at` に指定する。409の場合は再取得して変更内容を確認する。
- 「昨日と同じ」は参照する日誌を確認する。日付を今回に変え、過去の天気・時刻・メモ・推定根拠・作業場所を無条件にはコピーしない。
- 「20kg使った」は数量 `"20"`、単位 `"kg"` で記録する。「2袋」しか分からなければ数量 `"2"`、単位 `"bag"` のまま記録し、重量を捏造しない。
- 使用量が不明で、十分な根拠も得られない場合は数量と単位を両方省略し、資材を使ったことだけ保存する。可能な場合は調査や確認で補うが、保存のために推測値を作らない。
- 商品の包装内容量は必要に応じてエージェントのメモリ・過去の日誌・Webを参照する。同じ商品でも包装サイズが異なる場合があるので、今回の袋に当てはまるか確かめる。
- 2袋を20kg/袋として40kgと計算した場合、数量 `"40"`、単位 `"kg"`、根拠 `{"kind":"calculated","explanation":"20kg入りを2袋","original_quantity":"2","original_unit_id":"bag","source_url":"https://example.com/product"}` のように記録する。出典URLがなければ省略する。元の数量と単位は両方指定する。
- 根拠 `kind` はユーザー申告なら `reported`、既知の値からの計算なら `calculated`、仮定を含む推定なら `estimated`。計算結果の正しさやWebの内容をAPIが検証するわけではない。推定は仮定を説明に書く。
- 場所・作物・品種・栽培・資材の調査結果は、各項目の `field_sources` に根拠を残せる。例: `{"area_m2":{"kind":"estimated","note":"地図から概算","url":"https://example.com/map"}}`。`kind` は `reported`・`source`・`estimated`。項目の値を変更すると古い根拠は消えるため、必要なら新しい根拠を同時に指定する。未確認の成分や面積を確定値として扱わない。
- 候補には登録・更新日時と使用終了状態がある。古い既存データの日時は不明の場合がある。使用終了の項目は新規の記録に使わず、過去の日誌にある参照は保持する。
- kg/g、L/mLなど用意された同種単位の標準単位換算はレスポンスの `normalized` に表示される。袋・株・本は物理量に変換しない。
- 秒・分・時間は資材の単位として新たに指定できない。過去の記録で使われていた場合、変更しない値は保持できる。`GET /api/v1/units?include_legacy=true` なら過去用の単位も返り、`available_for_material: false` で区別できる。
- 天気は `weather` 配列で複数指定できる。候補は `/api/v1/context` の `weathers` を参照し、不明なら空配列とする。天気の順序・変化時刻や推定根拠は必要ならメモに残し、未確認の観測や予報を作業時の確定した天気として記録しない。開始・終了時刻は `start_time`・`end_time` に24時間制の `HH:mm` で記録し、不明な側は省略または null とする。日をまたぐかどうかや休憩時間を推測しない。
- 複数の栽培への使用量が合計しかない場合は内訳を確認するか、各日誌の数量を省略する。合計を各日誌に重複させたり、根拠なく配分したりしない。

## 修正する

- 対象IDの `GET /api/v1/entries/:id` で最新版を取得する。
- `PATCH` に `expected_version` と変更する項目を送る。省略項目は維持。場所を消すには `location_id: null`、メモは空文字列、対象の栽培は `cultivation_id: null`、資材は空配列にする。天気は `weather: []` または `null`、時刻は各々 `start_time: null`・`end_time: null` で消せる。天気を変更する場合は残したい天気を含めて配列全体を送る。
- `materials` を送ると資材行全体を置換する。最新版から無関係な行を保持し、各行は `id, material_id, quantity, unit_id, basis` の入力項目だけにする。`normalized` や旧版の `converted_quantity` は送り返さない。`equipment` を送ると道具・機械のID配列全体を置換し、空配列または null で解除できる。
- 数量や単位を変えた場合、元の値に対する根拠をそのまま流用せず、根拠を更新または消去する。旧形式の包装規格の計算根拠は、行の値も根拠も変更しない場合のみ、そのまま送って保持できる。
- 409は再取得し、ユーザーの指定を最新の値に適用し直す。無条件に上書きしない。401は接続を確認し、同じキーで再試行し続けない。
- 消去の依頼は消去として扱い、同じ操作で再補完しない。

## curlの例

以下の `entry.json` はAPI仕様に沿って作成済みの入力。`NOUCHO_REQUEST_ID` はその登録要求専用の一意な値を設定し、同じ要求を再送するときは変更しない。シェルのトレースやverbose出力を有効にしない。

```sh
curl --silent --show-error --fail-with-body \
  -H "Authorization: Bearer $NOUCHO_TOKEN" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $NOUCHO_REQUEST_ID" \
  --data-binary @entry.json \
  "$NOUCHO_URL/api/v1/entries"
```

入力例:

```json
{"date":"2026-10-19","work":"seedling","weather":["sunny","cloudy"],"start_time":"09:00","end_time":"10:30","location_id":null,"cultivation_id":null,"materials":[],"equipment":[],"notes":"発芽を確認"}
```

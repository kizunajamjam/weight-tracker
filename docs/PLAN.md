# ハーフマラソン総合コンディション管理 — 調査結果と実装計画

大会: 2027/1/31 ハーフマラソン / 目標 1:30 切り（4:16/km） / 体重 約70kg → 65kg

---

## 1. 既存アプリの構成と実装済み機能（調査結果）

| 項目 | 内容 |
|---|---|
| 構成 | `index.html` 1ファイル（約2,150行）＋ PWA（`manifest.json` / `service-worker.js`）。ビルドなし |
| 公開 | GitHub Pages |
| ライブラリ | Chart.js 4.4.0、Firebase 10.12.5 compat（Auth / Firestore）、Google Fonts |
| 画面 | 入力（Googleログイン・体重記録・目標設定・記録一覧・テーマ）／グラフ（達成率・統計・7日/30日/3ヶ月/全期間・ストーリーズ用表示）／使い方 |
| データ | localStorage `weight_records`（`[{date, weight}]`）、`weight_goal`、`weight_start_date`、`weight_goal_date`、`weight_height`、`theme` |
| 同期 | Googleログイン時、Firestore `users/{uid}` に `{ records, goalWeight, startDate, goalDate, heightCm }` を保存し、`onSnapshot` で他端末の変更をリアルタイム反映 |
| テーマ | ライト／ダーク／サンド／セージ（CSS 変数） |
| テスト | なし |

## 2. 追加した機能と画面構成

既存の画面・機能（入力・グラフ・ストーリーズ・テーマ・Googleログイン）はそのまま残し、タブを追加した。

| タブ | 内容 |
|---|---|
| **ホーム**（新・起動時） | 大会までの日数と期分け / 今日のトレーニング（ペース帯・完了記録・中止・体調に応じた調整案）/ 体重（現在・7日平均・目標・残り・28日グラフ・減量ペース・その場で入力）/ 今週のラン（回数・距離・目標達成率・直近の実績）/ 今日の栄養目標 / 疲労・回復状態 |
| 入力（既存） | 変更なし（Googleログイン・体重記録・目標設定・一覧・テーマ） |
| グラフ（既存＋追加） | 既存のグラフ・達成率・ストーリーズの下に「減量の分析」: 7日平均と計画の比較グラフ、予測、減量ペース評価、減量計画の評価と安全な計画の提案、週別・月別実績 |
| **ラン**（新） | 記録（距離・時間・ペース自動計算・心拍・RPE・疲労度・痛み/部位・メモ）、週間/月間距離、ペース推移（距離帯別・種類別）、練習内容の割合、距離帯別ベスト、ハーフ予測（参考） |
| **計画**（新） | 大会から逆算した週間計画（週表示 / カレンダー）、予定と実績の比較、完了・中止理由、予定の編集・追加、再生成。下部に設定（大会日・目標タイム・カロリー赤字・減量計画・バックアップ） |
| 使い方（既存＋追加） | 新機能の説明を追加 |

## 3. データの変更

**既存データは形式を変えずにそのまま使う**（移行で書き換えない）。

- 体重・身長・目標体重: 既存の `records` / `heightCm` / `goalWeight` が唯一の保存先。新機能は `window.WT`（index.html 内の橋渡し）経由で読み書きするため、既存の同期にそのまま乗る
- ラン・練習計画・設定（新規）: localStorage `wt-condition` に保存
  - 同じ GitHub Pages ドメインの別アプリと localStorage を共有するため、固有のキー名にした
- Firestore `users/{uid}` に次のフィールドを追加
  - `condition`: 上記の新データ（JSON 文字列。入れ子配列やインデックス数の制限を避けるため）
  - `conditionUpdatedAt`: 最終更新時刻
- 既存の体重同期の書き込みを `set(..., { merge: true })` に変更し、`condition` を上書きで消さないようにした

```js
// wt-condition / users/{uid}.condition の中身
{
  schemaVersion: 1,
  settings: { race, body, weightPlan: { milestones, source }, training, nutrition },
  runs: [{ id, date, type, distanceKm, durationSec, avgHr, maxHr, rpe, fatigue,
           painLevel, painLocation, note, planSessionId,
           source: 'manual', externalId,   // ← Garmin 等の取り込み用
           createdAt, updatedAt }],
  planSessions: [{ id, date, type, distanceKm, title, detail, paceRange, optional,
                   generated, edited, status, skipReason, skipNote, adjustment }],
  meals: [], mealPresets: [], strength: [], recovery: {},   // 第2段階用（枠のみ）
  meta: { createdAt, updatedAt, planGeneratedAt },
}
```

- スキーマ変更は `js/data/storage.js` の `MIGRATIONS` に追加する。移行前の状態は `wt-condition-backup-vN` に退避する
- JSON が壊れていても上書きせず、`wt-condition-corrupt-<時刻>` に退避する
- アプリより新しいスキーマのデータは読み込まない

### 同期のルール

- 端末ごとに最後に変更した時刻（`meta.updatedAt`）を持ち、クラウドと比べて**新しいほうを採用**する
  - ラン・計画・設定の単位で比較する。体重は既存の同期のまま
- 初回に自動生成した練習計画は「変更」として扱わない。新しい端末でログインすると、クラウドのデータが優先される
- 制限: 2台がオフラインで別々に変更した場合は、後から同期したほうが残る。必要になれば、記録ごとのマージに拡張する

### Firestore セキュリティルールの確認（要対応）

ルールはリポジトリ外（Firebase コンソール）にあります。本人のドキュメントだけを読み書きできることを確認してください。

```
match /users/{userId} {
  allow read, write: if request.auth != null && request.auth.uid == userId;
}
```

## 4. 実装の優先順位

1. データの橋渡しと同期（既存データを守るため最優先）
2. ダッシュボード
3. 体重・減量管理（既存グラフに追加）
4. ランニング記録
5. 週間トレーニング計画
6. 疲労判定（ラン記録から。第2段階で毎日の記録を追加）
7. 第2段階: 食事・栄養 → 毎日のコンディション → 筋トレ
8. 第3段階: Garmin 等の取り込み、大会後の計画

## 5. 実装内容

```
index.html            既存アプリ（ナビ追加・橋渡し window.WT・merge 書き込み）
css/condition.css     新機能のスタイル（.ct 配下に限定、テーマ変数に追従）
service-worker.js     同じサイトのファイルをネットワーク優先に（更新がすぐ反映されるように）
js/main.js            新機能の起動・ページ連動・同期の受け渡し
js/core/              計算ロジック（純粋関数・テスト対象）
  date.js config.js validation.js weight.js running.js plan.js readiness.js nutrition.js summary.js
js/data/              保存・移行・データ操作
  storage.js repo.js
js/ui/                描画のみ
  dashboard.js weight.js running.js plan.js settings.js forms.js charts.js dom.js
tests/*.test.js       単体テスト（node --test）
tests/e2e/            ブラウザ動作確認（Playwright、Firebase は fake-firebase.js に差し替え）
```

### 減量計画の扱い

- 初期設定は希望どおり「最初の1か月 -4.5kg → 次の1か月 -1.0kg」。開始体重は直近の記録
- 70kg からの -4.5kg/月は約1.05kg/週（体重の約1.5%/週）で、目安（0.5〜1.0%/週）を超えるため警告する
- 「安全な計画」も提案する
  - 体重の 0.8%/週 以内で減量し、大会前1週間は体重を維持する
  - 70kg 開始の場合、大会時の見込みは約 65.7〜65.9kg
- 切り替えはユーザーが選ぶ（希望値を強制しない）。設定から個別に編集もできる
- 減量ペースは日々の体重ではなく、直近2週間の傾向（回帰）で評価する

### トレーニング計画

- 週の構成: 主練習4回（ポイント練習1・ジョグ2・ロング走1）＋余裕がある週は任意ラン1回
- 曜日の割り当て:
  - 月: 休養
  - 火: ポイント練習
  - 水: ジョグ
  - 木: 休養（筋トレ）
  - 金: ジョグ
  - 土: ロング
  - 日: 任意のリカバリーラン
- 期分け: 基礎期 → 強化期 → 回復週 → 強化期 → 特異期（大会ペースを含むロング） → 調整期 → 大会週
- ペース帯は目標タイムから自動計算する。ハードな練習が連日にならないことをテストで確認している

### 疲労・怪我リスク判定

結果は「良好 / 注意 / 休養推奨」の3段階。

- 痛み（3日以内）、疲労度、3日以内のハードな練習の回数、連続ラン日数、急な練習負荷の増加から判定する
- 注意以上なら、今日の予定の調整案（ポイント練習 → ジョグ、または休養）をワンタップで適用・取り消しできる
- 減量ペースが速すぎる場合は注意喚起のみ。これだけでは練習を軽くしない

### 栄養目標（表示のみ。記録は第2段階）

- タンパク質: 体重×2.0g
- 脂質: 体重×0.8g
- 糖質: 練習内容ごとの下限を優先して確保し、残りでカロリー赤字（初期 500kcal）を作る

| 日の種類 | 糖質の下限（g/kg） |
|---|---|
| 休養 | 3 |
| ジョグ | 4 |
| ポイント練習 | 5 |
| ロング走 | 6 |
| 大会直前（2日前から） | 8 |

- 大会2日前からはカロリー赤字なし

## 6. 第2段階（実装済み）: 食事・栄養 / 毎日のコンディション / 筋トレ

### 画面

ナビは ホーム / 入力 / グラフ / 練習 / 計画 / 食事 / 使い方 の7つ。「ラン」タブは「練習」になり、ラン・筋トレ・回復の3つに分かれる。

| 画面 | 内容 |
|---|---|
| ホーム | **朝のチェックイン**（体重・睡眠時間・睡眠の質・起床時の疲労感・筋肉痛・痛みと部位・体調。分かる項目だけ入力すればよい）<br>**今日の食事・栄養**（目標と実績のバー、ソイプロテインの朝・夜ワンタップ記録、食事の追加）<br>休養日は筋トレの提案（週2回を目安） |
| 食事 | 日付ごとの朝食・昼食・夕食・間食<br>よく食べるメニューからタップで記録（量は×0.5〜×2）、「前日と同じ」、手入力<br>5栄養素（カロリー・タンパク質・脂質・炭水化物・食塩相当量）の目標と実績、不足・過剰のアドバイス<br>直近7日の一覧、よく食べるメニューの登録・編集 |
| 練習 > 筋トレ | テンプレート（ランナー基本・お尻・股関節・サッカー強化・体幹・上半身）と「前回と同じ」<br>種目・セット・回数（秒）を記録、5部位ごとの最終実施日、週2回の目安 |
| 練習 > 回復 | 毎日のコンディション一覧・編集、睡眠時間と疲労感のグラフ（14日）、直近7日の平均睡眠 |
| 計画 | 筋トレをした日を表示（週表示・カレンダー） |

### 計算ロジック

- `js/core/meals.js`
  - 合計・倍率の計算
  - 目標との比較: タンパク質と炭水化物は「下限」、脂質と食塩は「上限」、カロリーは±10〜15%を適正とする
  - その日が終わるか夕食を記録するまでは、不足を「あと◯g」と表示する
- 栄養目標（`nutritionDay`）は、その日の練習予定（調整後）と、その時点の7日平均体重から計算する。ラン日・休養日・ロング走の日・大会直前で目標が変わる
- `js/core/strength.js`: 種目の一覧（5部位・20種目）、テンプレート、週の集計、部位ごとの最終実施日、提案
- `js/core/readiness.js`: 毎日のコンディションも判定に使う
  - 痛み（痛み以上 → 休養推奨、違和感 → 注意）
  - 体調（1 → 休養推奨、2 → 注意）
  - 起床時の疲労感（5 → 休養推奨、4 → 注意）
  - 強い筋肉痛（注意）
  - 睡眠 5.5時間未満または睡眠の質1（注意）
  - 直近3日の平均睡眠 6時間未満（注意）
  - 今日の記録がなければ昨日の記録を使う

### データ（schemaVersion 2）

```js
meals:       [{ id, date, slot, name, amount, kcal, protein, fat, carbs, salt, presetId, createdAt, updatedAt }]
mealPresets: [{ id, key, name, amount, kcal, protein, fat, carbs, salt, uses, builtin }]
strength:    [{ id, date, items: [{ exerciseId, name, category, unit, sets, reps }], note, createdAt, updatedAt }]
recovery:    { 'YYYY-MM-DD': { sleepHours, sleepQuality, fatigue, soreness, painLevel, painLocation, condition, note, updatedAt } }
```

- v1 → v2 の移行で、よく食べるメニューの初期登録（ソイプロテイン20g・ごはん・鶏むね肉・卵・納豆・バナナ・オートミール・牛乳）を追加する。移行前のデータは `wt-condition-backup-v1` に退避する
  - 初期登録の値は日本食品標準成分表をもとにした目安で、編集できる
- これらのデータも Firestore の `condition` に含めて同期する
- 体重はチェックインから入力しても、既存の `records` に保存される
- Firestore の1ドキュメントの上限は1MB。食事1件はおよそ200バイトなので、1日5件×1年でも約0.4MB。上限に近づいたら、食事を年ごとの別ドキュメントに分ける（その際はセキュリティルールの変更が必要）

## 7. Garmin 連携（実装済み）

- 方式: Garmin Connect の **Personal API**（自分のデータを読める個人向けの API。無料）を、**GitHub Actions**（公開リポジトリのため無料）から定期的に呼び出す
  - 取得したデータは Firestore `users/{uid}` の `garminData`（JSON 文字列）、`garminSyncedAt`、`garminError` に保存する
  - アプリはそれを読み込んで反映する
- ブラウザから Garmin を直接呼ばない理由
  - Garmin の API はブラウザからのアクセス（CORS）を許可していない
  - キーはパスワード相当なので、ブラウザに置くべきではない
- 構成:
  - `scripts/garmin-sync.mjs`: 外部パッケージなし。Firestore へは REST で、更新するフィールドを指定して書き込む
  - `.github/workflows/garmin-sync.yml`
  - `js/core/garmin.js`: 変換・統合・体調判定。スクリプトとアプリの両方で使う
- 公開ログには件数・HTTP ステータス・項目名だけを出す（テストで確認済み）
- 設定手順: [GARMIN_SETUP.md](GARMIN_SETUP.md)
- 未確認: Garmin の応答の項目名は公式に公開されていない。Garmin Connect で一般的な項目名を候補にして実装しているので、初回は `debug_schema` で実際の項目名を確認する

## 7b. iPhone ヘルスケアの歩数（実装済み）

- 流れ: iPhone の「ショートカット」が1日2回、直近3日分の歩数を GitHub API で送る → `.github/workflows/health-steps.yml` が受け取る → `scripts/health-sync.mjs` が Firestore `users/{uid}.healthData` / `healthSyncedAt` に保存する → アプリが読み込む
- GitHub API の呼び出しには、このリポジトリの Actions 実行だけの権限（Actions: Read and write）を持つトークンを使う
- 歩数の値はログに出さない
  - ステップの env に書くとログに表示されるため、スクリプトがイベントファイルから直接読む
  - ログに値が出ないことはテストで確認済み
- アプリはヘルスケアの歩数を Garmin より優先する（iPhone とウォッチを重複なく合算した値のため）。ホームの体重カードと回復タブに表示する
- 設定手順: [HEALTH_STEPS_SETUP.md](HEALTH_STEPS_SETUP.md)

## 8. 次の段階（候補）

- 大会後の維持期の計画
- 同期を記録単位のマージにする（2台でオフライン編集した場合の取りこぼし防止）

## テスト

```
npm test                          # 単体テスト
CHART_JS=... npm run test:e2e     # ブラウザ動作確認（Playwright）
```

e2e で確認していること（あわせて、コンソールエラーがないことも確認）:

- 既存データのまま起動したとき、既存の体重記録を変更しないこと
- ホームでの体重入力が、既存の一覧に反映されること
- 既存フォームでの記録が、ホームに反映されること
- 予定からラン記録ができること
- 既存グラフ・ストーリーズと減量分析が表示されること
- ラン・計画（週・カレンダー・中止理由・設定）が動くこと
- Googleログインで体重と新データが同じドキュメントに merge 保存されること
- 他端末の変更が反映されること
- 体重を保存しても新データが消えないこと
- ダークテーマで表示できること
- 朝のチェックイン（バリデーション・体重と体調の保存）
- ソイプロテインのワンタップ記録、メニューから倍率つきで追加、手入力のバリデーション
- 筋トレのテンプレート記録、回復グラフ
- 痛みのチェックインで休養推奨
- 食事・筋トレの同期

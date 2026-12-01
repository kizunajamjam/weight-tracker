# Garmin 連携の設定手順

Garmin Connect のデータ（ラン・睡眠・HRV・安静時心拍・Body Battery など）を、アプリに自動で取り込みます。

- **費用は無料です。** GitHub Actions（このリポジトリは公開なので無料）が定期的に Garmin からデータを取得し、Firebase に保存します。アプリはそれを読み込みます。
- **同期のタイミング:** 日本時間 5:00〜8:30 は30分おき、9:00〜23:00 は2時間おき。GitHub 側の混雑で数十分遅れることがあります。
- 設定はパソコンのブラウザで行うのがおすすめです。スマホの GitHub アプリでは設定画面を開けません。

## 登録する Secrets（3つ）

登録先: https://github.com/kizunajamjam/weight-tracker/settings/secrets/actions

| Name | 内容 |
|---|---|
| `GARMIN_API_KEY` | Garmin の Personal API Key |
| `FIREBASE_SERVICE_ACCOUNT` | データを書き込むサービスアカウントの JSON キー（ファイルの中身すべて） |
| `FIREBASE_UID` | アプリでログインしている自分のユーザーID |

登録した値は誰にも見えません（実行中だけ使われます）。チャットやメール、コードには絶対に書かないでください。

### 1. GARMIN_API_KEY

1. https://connect.garmin.com/app/settings/personalApiToken を開く
2. 「Create Key」→ 規約に同意 → 有効期限（最長1年）→「Create」
3. 表示されたキーをコピーする（一度しか表示されません）
4. GitHub の「New repository secret」で、Name `GARMIN_API_KEY`、Secret にキーを貼り付けて保存する

期限が切れると、アプリの右上の⚙（設定）の「Garmin 連携」に「キーが無効か期限切れ」と表示されます。キーを作り直し、同じ名前の Secret を「Update」で更新してください。

### 2. FIREBASE_SERVICE_ACCOUNT（Firestore への書き込み専用アカウント）

権限を最小限にするため、Firestore の読み書きだけができる専用のアカウントを作ります。

1. Google Cloud コンソールでサービスアカウントの作成画面を開く:
   https://console.cloud.google.com/iam-admin/serviceaccounts/create?project=weight-tracker-c6f23
   （アプリと同じ Google アカウントでログインしてください）
2. 「サービス アカウント名」に `garmin-sync` と入力 →「作成して続行」
3. 「ロールを選択」で **Cloud Datastore ユーザー**（Cloud Datastore User）を選ぶ →「続行」→「完了」
4. 一覧の `garmin-sync@...` をクリック →「鍵」タブ →「鍵を追加」→「新しい鍵を作成」→「JSON」→「作成」
5. ダウンロードされた JSON ファイルをテキストエディタで開き、**中身をすべて**コピーする
6. GitHub の「New repository secret」で、Name `FIREBASE_SERVICE_ACCOUNT`、Secret に貼り付けて保存する
7. ダウンロードした JSON ファイルは削除する（GitHub に登録すれば不要です）

### 3. FIREBASE_UID

1. アプリの右上の⚙（設定）で Google ログインする
2. 同じ画面の「Garmin 連携」にある「あなたのユーザーID」の「コピー」を押す
3. GitHub の「New repository secret」で、Name `FIREBASE_UID`、Secret に貼り付けて保存する

## 初回の実行（過去30日分の取り込み）

1. https://github.com/kizunajamjam/weight-tracker/actions/workflows/garmin-sync.yml を開く
2. 「Run workflow」→ `sync_days` を `30`、`daily_days` を `14` にする →「Run workflow」
3. 1〜2分後、アプリを開き直すと「Garmin からランを ◯ 件取り込みました」と表示されます

うまくいかないときは、実行結果のログを確認してください。ログには件数と状態だけが出て、個人のデータは出ません。

| ログの表示 | 意味 |
|---|---|
| `activities: ok (5)` | 成功（取得件数） |
| `sleep: HTTP 404` など | その項目は取得できなかった（他の項目は続行） |
| `GARMIN_API_KEY が未設定` | Secret の名前を確認してください |
| `キーが無効か期限切れ` | Garmin のキーを作り直してください |

`debug_schema` にチェックを入れて実行すると、Garmin の応答の「項目名」だけがログに出ます（値は出ません）。取り込めない項目があるときの調査に使います。

## 取り込みのルール

- **ラン:** 種類は、その日の練習計画（閾値走など）に合わせます。計画がない日は、15km 以上ならロング、それ以外はジョグとします。種類はあとから編集できます。
  - 同じ日に手入力したランがあれば、二重にせず心拍などを補います
  - アプリで削除した Garmin のランは、再取り込みしません
- **睡眠時間:** 朝のチェックインに自動で入ります（手入力が優先されます）。
- **HRV・安静時心拍・Body Battery:** 疲労判定に使います。HRV がふだんより低い、安静時心拍が7拍以上高い、Body Battery が30未満、のときに「注意」になります。
- RPE（きつさ）は Garmin にないため、必要なら手入力してください。

## 注意

- 公開リポジトリの定期実行は、リポジトリに60日間更新がないと GitHub により自動で停止されます。停止した場合は Actions の画面で「Enable workflow」を押してください。
- Garmin の Personal API は個人利用向けです（自分のデータのみ）。


## 取り込みのタイミングと、すぐに取り込む方法

- 自動の取り込み（GitHub Actions の定期実行）: 日本時間 5:00〜8:30 は30分おき、9:00〜23:00 は2時間おき。
  ただし GitHub の定期実行は**混んでいると数十分遅れたり、飛ばされたりする**ことがあります（無料の仕組みのため）。
- iPhone の歩数のショートカットが動いたときも、ついでに Garmin を取り込みます。
- **すぐに取り込みたいとき（おすすめ）**: iPhone の「ショートカット」で、Garmin Connect アプリを閉じたときに取り込みを動かします。
  時計 → Garmin Connect アプリ（同期）→ アプリを閉じる → 1〜2分でこのアプリに反映、という流れになります。
  1. ショートカット →「オートメーション」→「＋」→「App」→ Garmin Connect を選び、「閉じている」にチェック、「すぐに実行」
  2. アクション「URL の内容を取得」を追加し、歩数のショートカットと同じように設定する
     - URL: `https://api.github.com/repos/kizunajamjam/weight-tracker/actions/workflows/garmin-sync.yml/dispatches`
     - 方法: POST、ヘッダ: `Authorization: Bearer （歩数のショートカットと同じトークン）`、`Accept: application/vnd.github+json`
     - 本文（JSON）: `ref` = `master`
  トークンは歩数のショートカットと同じもの（このリポジトリの Actions の実行だけの権限）を使えます。

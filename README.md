# server-eleventy

[tamagosushi.jp](https://tamagosushi.jp) のソースコードです。静的サイトジェネレーターのEleventyで、ブログ、ポートフォリオ、ブラウザ上で動くデモを生成します。

## 必要な環境

- Node.js 24以上
- npm

依存関係は `package-lock.json` に固定されています。リポジトリを取得・更新した後は、まず次を実行してください。

```shell
npm ci
```

## 開発

```shell
npm run dev
```

開発サーバーでは画像をブラウザから要求された時点で変換するため、初回起動を短縮しています。

## ビルドと検査

```shell
npm run build:check
```

このコマンドは次をまとめて行います。

1. 以前の `_site` を削除
2. 本番用サイトを `_site` に生成
3. アプリの必須ファイルと不要な生成物を確認
4. 生成HTML内のローカルリンクと画像参照を確認

## 主なディレクトリ

- `src/_data`: サイト情報、ナビゲーションなどの共通データ
- `src/_includes`: 共通レイアウト、テンプレート、CSS部分ファイル
- `src/blogs`: ブログ記事（1記事につき1ディレクトリ）
- `src/portfolio`: ポートフォリオ
- `src/apps`: ブラウザ上で動くデモ
- `src/styles`: CSSのエントリーポイント
- `scripts`: ビルド補助・生成物検査・記事ひな形生成

### CSS

`src/styles/main.css.njk` が `src/_includes/styles` の部分ファイルを順番に結合し、単一の `/styles/main.css` を生成します。スタイルを追加するときは、対象の責務に対応する部分ファイルを編集してください。

### ブログ記事

記事は次のように本文と画像を同じディレクトリへまとめます。`image.url` には `thumbnail.png` のような記事ディレクトリからの相対パスを指定できます。

```text
src/blogs/<slug>/
├── index.md
├── thumbnail.png
└── 本文で使用する画像
```

全記事に共通するレイアウトなどは `src/blogs/blogs.json`、サイト全体で共有する値は `src/_data` に置きます。

新しい記事のひな形は、次のコマンドで作成できます。

```shell
npm run new:post -- <slug>
```

タイトルや概要、タグ、公開日を指定して作成することもできます（`--help` で詳細を確認できます）。

```shell
npm run new:post -- my-new-post --title "記事タイトル" --description "記事の概要" --tags "C++,OpenSiv3D"
```

記事執筆予定の GitHub Issue からひな形を作成することもできます。  
Issue 側で未入力の項目は引数で補完できます。

```shell
npm run new:post -- --issue 10
npm run new:post -- my-new-post --issue 10 --tags "C++"
```

サムネイル画像を使う場合は、生成された記事ディレクトリに画像ファイル（例：`thumbnail.png`）を配置したうえで、Frontmatter 内の `image` 項目のコメントアウトを外してください。

## 公開時の注意

`src/apps/procon34-visualizer-web` には大きなWebAssembly関連ファイルがあります。公開サーバーでは `.js`、`.wasm`、`.data` に長期キャッシュを設定し、Brotliまたはgzip圧縮を有効にしてください。ビジュアライザー本体の約48MBのデータは、利用者が開始操作を行うまで読み込まれません。

## 自動デプロイ

`main`branchへのpushをトリガーに、`.github/workflows/deploy.yml`が自動で以下を実行します。

1. 依存関係のインストール
2. ビルドとチェック
3. サーバへの rsync over SSH による反映

### GitHub Secrets

- `VPS_HOST` : サーバのホスト名またはIPアドレス
- `VPS_USER` : デプロイに使用するSSHユーザー名
- `VPS_SSH_KEY` : デプロイ専用SSH秘密鍵
- `VPS_SSH_KNOWN_HOSTS` : VPSのホスト公開鍵（`known_hosts` 形式）
- `VPS_DEPLOY_PATH` : Nginx 公開ディレクトリの絶対パス

## ライセンス

[MIT License](LICENSE)

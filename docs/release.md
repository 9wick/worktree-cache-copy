# npm リリース

[release-flow](https://github.com/9wick/release-flow) が Git タグと PR から公開バージョンを決めます。リポジトリの `package.json` の版を更新する必要はありません。

| 契機 | 実行内容 |
| --- | --- |
| PR | `pnpm test` で型チェック、ビルド、CLI テストを実行 |
| `main` への push | テスト後に npm の `beta` へ公開し、並行して `main` → `release` のドラフト PR を作成・更新 |
| `release` 宛てのドラフト解除・PR 更新 | `Release version and notes` でタイトルの版と本文のリリースノートを検証 |
| `release` 宛ての PR をマージ | マージ結果を再テストし、npm の `latest` へ公開後、Git タグと GitHub Release を作成 |

## 初回設定

1. GitHub で `release` を `main` から作成し、Actions による PR 作成・承認とマージコミットを許可します。
2. npm にパッケージが存在しない場合は、公開権限を持つアカウントでログインし、Node.js 22.14 以上・npm 11.15.0 以上で `pnpm install --frozen-lockfile`、`pnpm test`、`npm stage publish` を実行します。[Staged publishing](https://docs.npmjs.com/staged-publishing/) により、名前確保用の `0.0.0-stage` が公開されます。実際の配布は Actions から行うため、ステージした版は承認せずに Reject します。
3. `.github/workflows/publish.yml` を GitHub に反映したら、[npm のパッケージ設定](https://www.npmjs.com/package/worktree-cache-copy/access) で [Trusted Publisher](https://docs.npmjs.com/trusted-publishers/) に GitHub Actions を追加します。ユーザーは `9wick`、リポジトリは `worktree-cache-copy`、Workflow filename は `publish.yml`、Environment は空欄にし、`npm publish` を許可します。npm トークンの登録は不要です。
4. 設定前に失敗した場合は GitHub Actions で同じ Publish を再実行します。登録から2日以内に初回公開を成功させ、`npm view worktree-cache-copy dist-tags` で `beta` を確認します。
5. 初回チェック後、`release` への変更を PR 経由に制限し、`test` と `Release version and notes` を必須チェックに設定します。

## 本番公開

ドラフト PR のタイトルを公開する版（例 `0.1.0`）にし、本文の `<!-- release-flow:notes -->` と `<!-- /release-flow:notes -->` の間に変更内容を書きます。本番タグがない場合の初期提案は `0.0.1` です。

ドラフトを解除し、チェックが通ったら **Create a merge commit** でマージします。直接 push では本番公開されません。公開後は `npm view worktree-cache-copy dist-tags` の `latest` と GitHub Release の版を照合します。

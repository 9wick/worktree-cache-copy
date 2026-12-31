# worktree-cache-copy

新しい Git worktree に、同じリポジトリの別の worktree からキャッシュをコピーする CLI です。指定したディレクトリごとにコピー元を選びます。コピー後はそれぞれの worktree で独立して更新できます。

## インストール

Node.js 22.14 以上と Git が必要です。プロジェクトのルートで、利用中のパッケージマネージャーに合わせて開発依存に追加します。

| パッケージマネージャー | コマンド |
| --- | --- |
| npm | `npm install -D worktree-cache-copy` |
| pnpm | `pnpm add -D worktree-cache-copy` |
| Yarn | `yarn add -D worktree-cache-copy` |
| Bun | `bun add -d worktree-cache-copy` |

pnpm ワークスペースのルートに追加する場合は `pnpm add -Dw worktree-cache-copy` を使います。

## 新しい worktree で自動復元する

ルートの `package.json` に `postinstall` を追加します。コピーしたいディレクトリをスペースで区切って指定します。次は Vite+ と Vitest の例です。

```json
{
  "scripts": {
    "postinstall": "worktree-cache-copy node_modules/.vite/task-cache node_modules/.vitest-cache"
  }
}
```

`package.json` とロックファイルをコミットしておくと、新しい worktree で `npm install`、`pnpm install`、`yarn install`、`bun install` のいずれかを実行したときにキャッシュを復元できます。

既存の `postinstall` がある場合は、キャッシュを使う処理の前にこのコマンドを追加します。開発依存を省く環境でも `postinstall` が実行される場合は、以下のコマンドを開発用のセットアップ手順に組み込んでください。

## 手動で復元する

インストール時のスクリプトを無効にしている場合や、必要なときだけコピーしたい場合は、開発依存のインストール後に直接実行できます。

| パッケージマネージャー | Vitest のキャッシュを復元する例 |
| --- | --- |
| npm | `npx worktree-cache-copy node_modules/.vitest-cache` |
| pnpm | `pnpm exec worktree-cache-copy node_modules/.vitest-cache` |
| Yarn | `yarn run worktree-cache-copy node_modules/.vitest-cache` |
| Bun | `bunx worktree-cache-copy node_modules/.vitest-cache` |

パスは Git worktree のルートを基準に、区切り文字に `/` を使って指定します。絶対パス、`.`、`..`、`.git`、親子関係にあるパスの同時指定は受け付けません。

## コピー元の選び方

- コピー先にファイルやディレクトリがあれば、空でもそのパスをスキップします。
- 各パスについて、空でないディレクトリを持つ他の worktree を探します。片方のキャッシュしかない場合も利用できます。
- `git rev-list --count HEAD...<候補のHEAD>` が小さい順に選び、同じ値なら対象ディレクトリの更新日時が新しい方を優先します。
- シンボリックリンクや特殊ファイルを含む候補、コピー中に変更を検出した候補は破棄し、次の候補を試します。

復元したパスとコピー元を標準出力に表示します。候補がない場合や Git・コピー処理に失敗した場合も終了コードは `0` です。処理エラーは標準エラーに出力します。引数が不正な場合は `2` で終了します。

## 利用上の注意

信頼できる worktree の再生成可能なキャッシュだけを対象にしてください。コピー中の変更はファイル情報で検出しますが、書き込み中のデータベースや複数ディレクトリ間の整合性は保証できません。コピー元の更新が終わってから実行してください。キャッシュを再利用できるかは各ツールが判定します。

# worktree-cache-copy

新しい Git worktree に、同じリポジトリの別の worktree からキャッシュをコピーする CLI です。1回の実行で復元するキャッシュはすべて同じ worktree からコピーします。コピー後はそれぞれの worktree で独立して更新できます。

## インストール

Node.js 22.14 以上と `git log --since-as-filter` に対応した Git が必要です。プロジェクトのルートで、利用中のパッケージマネージャーに合わせて開発依存に追加します。

| パッケージマネージャー | コマンド |
| --- | --- |
| npm | `npm install -D worktree-cache-copy` |
| pnpm | `pnpm add -D worktree-cache-copy` |
| Yarn | `yarn add -D worktree-cache-copy` |
| Bun | `bun add -d worktree-cache-copy` |

pnpm ワークスペースのルートに追加する場合は `pnpm add -Dw worktree-cache-copy` を使います。

## コピー対象を設定する

Git worktree のルートに設定ファイルを1つ作成します。引数なしで実行すると、`worktree-cache-copy.config` に続く拡張子を `.json` → `.jsonc` → `.js` → `.mjs` → `.cjs` の順に探し、最初に見つかったファイルだけを読み込みます。形式を切り替えるときは既存のファイルをリネームしてください。

`worktree-cache-copy.config.json` の次の例では、ルートの Vite+ と Vitest のキャッシュに加え、pnpm ワークスペースの各パッケージにある `node_modules/.vite` を復元します。

```json
{
  "caches": [
    "node_modules/.vite/task-cache",
    "node_modules/.vitest-cache",
    "packages/*/node_modules/.vite"
  ]
}
```

`caches` にはファイル、ディレクトリ、glob を指定できます。glob はコピー元の worktree で展開するため、新しい worktree にまだ存在しないパスも見つかります。

| パターン | コピー対象 |
| --- | --- |
| `packages/*/node_modules/.vite` | `packages/ui`、`packages/api` など、直下の各パッケージの Vite キャッシュ |
| `packages/**/node_modules/.vite` | `packages/group/ui` など、階層の深いパッケージも含む Vite キャッシュ |
| `packages/**/*.tsbuildinfo` | `packages` 以下の TypeScript の増分ビルド情報ファイル |
| `cache/*.json` | `cache` 直下の JSON ファイル |

パスは Git worktree のルートからの相対パスで、区切り文字には `/` を使います。`*` は1階層内、`?` は1文字、`**/` は0階層以上に一致します。`**/` は `node_modules` や隠しディレクトリを探索しないため、必要な場合は上の例のように名前を明記します。ディレクトリ自体を指定すると、その中身をまとめてコピーします。

### コメントを付ける

`worktree-cache-copy.config.jsonc` では、行コメント、ブロックコメント、末尾カンマが使えます。

```jsonc
{
  "caches": [
    // ルートのタスク実行結果
    "node_modules/.vite/task-cache",
    // 各パッケージの依存関係の事前バンドル
    "packages/*/node_modules/.vite",
  ],
}
```

### JavaScript で設定を組み立てる

`worktree-cache-copy.config.js` では、用途別に配列を分けたり、別ファイルから読み込んだりできます。次は ESM の例です。

```js
const rootCaches = ['node_modules/.vite/task-cache', 'node_modules/.vitest-cache']
const packageCaches = ['apps', 'packages'].map(dir => `${dir}/*/node_modules/.vite`)

export default { caches: [...rootCaches, ...packageCaches] }
```

`.js` は Node.js がプロジェクトの `package.json` の `type` に従って読み込みます。形式を明示するには、ESM なら `.mjs`、CommonJS なら `.cjs` を使います。CommonJS では `module.exports = { caches: [...] }` と書きます。

`postinstall` での自動復元時も JavaScript のコードが実行されます。信頼できる worktree でのみ使用してください。

## 新しい worktree で自動復元する

ルートの `package.json` に次のスクリプトを追加します。

```json
{
  "scripts": {
    "postinstall": "worktree-cache-copy"
  }
}
```

設定ファイル、`package.json`、ロックファイルをコミットしておくと、新しい worktree で `npm install`、`pnpm install`、`yarn install`、`bun install` を実行したときにキャッシュを復元できます。

既存の `postinstall` がある場合は、キャッシュを使う処理の前にこのコマンドを追加します。開発依存を省く環境でも `postinstall` が実行される場合は、以下のコマンドを開発用のセットアップ手順に組み込んでください。

## 手動で復元する

| パッケージマネージャー | 設定ファイルを使って復元 |
| --- | --- |
| npm | `npx worktree-cache-copy` |
| pnpm | `pnpm exec worktree-cache-copy` |
| Yarn | `yarn run worktree-cache-copy` |
| Bun | `bunx worktree-cache-copy` |

引数を渡した場合は、設定ファイルを読み込まず、指定したパスだけを復元します。シェルが現在の worktree で glob を展開しないよう、引用符で囲みます。

```sh
pnpm exec worktree-cache-copy "packages/*/node_modules/.vite"
```

## コピー元の選び方

- コピー先にファイルやディレクトリがあれば、空でもそのパスをスキップします。
- 残った対象のうち、ファイルまたは空でないディレクトリが1つ以上ある worktree を候補にします。
- 候補ごとに、コピー対象とその配下のファイル・ディレクトリのうち、最も新しい更新日時を調べます。再コピーでもこの日時を使えるよう、コピー時に更新日時を保持します。
- 候補の HEAD からたどれる履歴で、更新日時より後にコミットされた最初の変更をキャッシュ生成時のコミットと推定します。コミッター日時を秒単位で比較し、該当するコミットがなければ候補の HEAD を使います。
- `git rev-list --count HEAD...<推定コミット>` が小さい順に試します。同距離なら Git が worktree を列挙した順に試します。
- シンボリックリンクや特殊ファイルを含むキャッシュや、コピー中に変更を検出したキャッシュはスキップします。1件も復元できなかった場合に限り、次の worktree を試します。
- 例えば、最寄りの worktree から `a/` を復元できた場合、別の worktree にしかない `b/` はコピーしません。glob で指定した場合も同じです。

例えば、コミット B の直前にキャッシュを更新し、その後 pull で HEAD が F に進んでも、B を基準に距離を計算します。別ブランチからコピーした場合や一部のキャッシュだけを更新した場合は、推定が実際の生成時点とずれることがあります。

復元したパスとコピー元を標準出力に表示します。候補がない場合や Git・コピー処理に失敗した場合も終了コードは `0` です。処理エラーは標準エラーに出力します。設定ファイルが見つからない場合や、設定・引数が不正な場合は `2` で終了します。

## 利用上の注意

信頼できる worktree の再生成可能なキャッシュだけを対象にしてください。コピー中の変更はファイル情報で検出しますが、書き込み中のデータベースや複数ディレクトリ間の整合性は保証できません。コピー元の更新が終わってから実行してください。キャッシュを再利用できるかは各ツールが判定します。

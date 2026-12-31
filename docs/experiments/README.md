# worktree-cache-copy 事前検証

Ubuntu x64、Node.js 24.14.0、pnpm 10.33.0、Vite+ 1.12.0、Vitest 5.0.5 で検証。以下は実装前の記録。コマンドはリポジトリルートから実行する。

## 共通処理の設計案

入力は worktree ルートからの相対ディレクトリの一覧。ツール名、保存形式、キャッシュキーを知らなくても探索とコピーができるようにする。

1. 指定パスのうち、コピー先にすでに存在するものを除く。残りがなければ終了する。
2. 同一リポジトリの他の worktree を列挙し、残ったパスのいずれかに読み取れる空でないディレクトリがあるものを候補にする。パスの指定順は優先度に使わない。
3. 候補をコミット距離の近い順に並べ、同距離なら対象ディレクトリの更新日時を補助に使う。
4. コピー元を変更せず、コピー先の既存データは上書きしない。候補がない場合やコピーに失敗した場合もインストールを続行する。キャッシュの有効性は利用するツールが判定する。

コピー元を1つに絞るか、パスごとに選ぶかは未決定。例えば `a/` と `b/` を指定し、最寄りの worktree に `b/` だけ、次の worktree に `a/` だけがある場合、どちらも候補になる。最寄りの1つに絞ると `b/` のみ、パスごとに選ぶと両方を取得する。

## 初版の検証対象

Vite+ から Vitest を実行するプロジェクトで、新規 worktree の初回テストを短縮できるか調べる。今回の検証では次の2パスを指定する。どちらも共通処理の必須条件には含めない。

- Vite+ の `node_modules/.vite/task-cache`
- Vitest の `node_modules/.vitest-cache`

## pnpm install で自動復元できるか

`./docs/experiments/verify-install.sh` はローカル tarball を `--allow-build` 付きで追加し、同一ストアを使う新規 Git worktree で通常の `pnpm install` を2回実行する。依存側の postinstall はパッケージ外に実行記録だけを書く。追加時には実行され、既存の onlyBuiltDependencies に許可が追記された。

| 設定 | 依存側 初回 / 再実行 | ルート側 初回 / 再実行 |
| --- | --- | --- |
| 既定 | 0回 / 0回 | 1回 / 1回 |
| sideEffectsCache 無効 | 1回 / 0回 | 1回 / 1回 |

パッケージ内に変更がなくてもストアに空の sideEffects エントリが残った。許可だけでは新規 worktree での実行を保証できない。プロジェクト全体の依存ビルドに影響する設定変更を避けるなら、ルートの postinstall から復元 CLI を呼ぶ方式が第一候補。利用側の scripts を変更できない場合は worktree 作成ツールのセットアップ処理から呼ぶ方法がある。いずれも初回の連携設定が必要。ignoreScripts や CLI を入れない本番インストールは別途考慮する。

[pnpm のビルド設定](https://pnpm.io/10.x/settings#sideeffectscache)・[依存の実行許可](https://pnpm.io/10.x/cli/add#--allow-build)

## Vite+ がコピーを利用できるか

Zelt のコミット `34836e769ce04f407549e1d6b8aad1e916bfd7d9` を一時領域に git archive で展開。既存 worktree のキャッシュをコピーした。依存導入は `pnpm install --offline --frozen-lockfile --ignore-scripts`。元環境の prepare による Git フック変更を避けた。ビルドは `pnpm run test:prepare` を実行し、2/28 ヒット、28/28 成功。テストは各段階で `pnpm exec vp run --dry-run suite` による予測のみ。

| 条件 | 既存のテスト結果を再利用できる件数 |
| --- | ---: |
| node_modules/.vite/task-cache をコピー、ビルド前 | 0/28 |
| ビルド後 | 0/28 |
| さらに node_modules/.vitest-cache をコピー | 22/28 |
| adapter-bun のテストファイルを1件変更 | 21/28 |

ビルド後の27件で最初の差分が Vitest のキャッシュだった。追加コピー後の差分は .artifacts が5件、data が1件。これらの用途や内容を確認せずにコピー対象に含めない。元の task-cache は約81 MiB、.vitest-cache は約167 MiB。22件は実行時間の短縮率を示さない。

### 小規模な実行検証

独立した Git リポジトリと linked worktree を作り、2パッケージのテストを実行する。どちらのモードでもコピー後に2件ともヒットし、片方のソースを壊すとその1件だけ再実行されて失敗することを検証する。

- `./docs/experiments/verify-cache.sh` は Vitest の生成物を自動追跡に含めたまま、上記2ディレクトリをコピーする。
- `./docs/experiments/verify-cache.sh exclude-vitest` は Vitest の生成物2種類を入力から除外し、task-cache だけをコピーする。除外設定を変えると初回は以前のキャッシュが無効になる。Zelt 全体での除外効果は未検証。

検証スクリプトはいずれも Bash、Git、Node.js、pnpm を使用し、一時領域を .tmp 以下に作って終了時に削除する。依存のダウンロードにはネットワークが必要。Vitest のブラウザー用 peer dependency にバージョン警告が出たが、今回の Node.js テストは成功した。

### 実装時の注意

- v24 の cache.db だけを移すと、ヒット後に .tar.zst が見つからずビルドが失敗した。停止中のコピー元でディレクトリ全体を移すと出力が復元された。
- 今回は書き込み中のコピーの安全性を保証していない。[SQLite のバックアップ](https://sqlite.org/backup.html)だけでは外部アーカイブとの整合性を保証できない。整合した一式を取得できない場合は復元を見送り、既存キャッシュは上書きしない。
- 信頼できる同一リポジトリの worktree に限定し、キャッシュがない場合は通常実行に戻す。入力判定は [Vite+](https://viteplus.dev/guide/cache) に任せる。

## コピー元の選択

調査時の Zelt では、登録済み28 worktree のうち task-cache があるのはメイン以外の1件だけだった。メイン固定ではこのキャッシュを拾えない。

`./docs/experiments/verify-cache.sh` で Vite+ のコピー元を固定し、Vitest のコピー元だけを変えた。小規模な2件の dry-run では、同じ worktree、別 worktree でソースの式だけ変更、別 worktree で lockfile にコメントを追加、の3条件とも2/2ヒット予測だった。別の依存バージョンや Zelt 全体での比較は未実施。別々に選ぶと必ずミスするという根拠はない。

worktree の列挙に `git worktree list --porcelain -z`、コミット距離の計算に `git rev-list --count HEAD...<候補のHEAD>` を使った。検証用リポジトリで、空白を含むパスの detached worktree も列挙でき、同じ HEAD は0、1コミット前は1になった。これは片側だけにあるコミットの合計で、ヒット率を保証しない。未コミットの変更やキャッシュ生成時の HEAD は分からないため、同距離なら更新日時を補助に使い、有効性は各ツールに判定させる。

[git worktree](https://git-scm.com/docs/git-worktree)・[git rev-list](https://git-scm.com/docs/git-rev-list)

## 参考調査（初版の対象外） Nx 24.2.1

`./docs/experiments/verify-nx.sh` は同一ユーザーの Git worktree 間で、デーモンと Nx Cloud を無効にして試す。タスクが実行された印と出力ファイルの内容を検証する。

- 既定設定ではコピーせずに別 worktree でヒットし、出力が復元された。入力を変えると再実行され、コピー元の出力は変わらなかった。
- `NX_CACHE_DIRECTORY=.nx/cache` を指定してそのディレクトリだけをコピーすると、別 worktree では再実行された。その後、同じ worktree では出力を消してもヒットした。

このバージョンと環境では Nx を既定のコピー対象にする根拠はない。旧バージョン、別ユーザー、独立した clone は未検証。Nx の管理 DB を別 worktree に移す検証は行っていない。

[Nx 環境変数](https://nx.dev/docs/reference/environment-variables)・[nx.json](https://nx.dev/docs/reference/nx-json)

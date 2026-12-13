---
name: upstream-merge
description: pooza/misskey（ダイスキー）を upstream（misskey-dev/misskey）の新しいタグへ追従させる。衝突の事前確認、merge/<版> ブランチでのマージと解決、version の <上流版>+0、乖離ファイル集合の前後比較、typecheck / autogen / shipping の検証、daisskey への PR まで。「2026.10.0 が出ました」のように上流の版が出たときに呼ぶ。
disable-model-invocation: true
---

# upstream 追従（版上げ）

⚠⚠ **正本はこのファイル。**[docs/CLAUDE.md](../../../docs/CLAUDE.md) の「upstream 追従」はここへのポインタ。
フォークがどこを改変しているか（衝突の意味を判断する材料）は docs/CLAUDE.md の「フォーク改変カタログ」にある。

🔴 **外へ書く step を含む**（push・PR 作成）ので明示呼び出し専用。

⚠ upstream 由来の [README.md](../README.md) は「`disable-model-invocation: true` は付けない」としているが、それは upstream 向けの規約。
フォークで足す skill には [ginseng-style docs/skills.md](https://github.com/pooza/ginseng-style/blob/main/docs/skills.md) の「外へ書く step があれば明示呼び出し」を当てる（#451）。

## 全体の流れ

```text
upstream のタグ ──merge──▶ merge/<版>（daisskey から切る）──PR──▶ daisskey
```

| | やること | 節 |
| --- | --- | --- |
| 1 | 衝突の事前確認 | [§1](#1-衝突の事前確認) |
| 2 | マージと衝突の解決 | [§2](#2-マージと衝突の解決) |
| 3 | 衝突しないのに壊れる箇所 | [§3](#3-衝突しないのに壊れる箇所) |
| 4 | 検証 | [§4](#4-検証) |
| 5 | PR | [§5](#5-pr) |
| 6 | デプロイ | [§6](#6-デプロイ) |

- ⚠ `develop` は upstream 追従用のミラーだが、**2026-04 から更新していない。**この流れでは使わない
- 基本は stable のタグを追う。⚠ pre-release（alpha / beta / RC）を取り込むのはユーザーが指示したときだけ（前例: `2026.7.0-beta.1`）。
  その場合も version は `<タグ>+0`（例 `2026.7.0-beta.1+0`）

## 1. 衝突の事前確認

作業ツリーに触らずに洗い出す（`git merge-tree`）:

```bash
.claude/skills/upstream-merge/scripts/precheck.sh <新タグ>
```

出るもの: 直前に取り込んだタグ（`git describe` で自動判定）、コミット数、**migration の変更**、衝突の内訳（modify/delete とそれ以外）。

- 新規 migration の有無はデプロイ時のスナップショットの要否に効くので、PR 本文に書く
- 🔴 **既存の migration の変更・削除・リネーム**が出たら、マージする前にユーザーに報告する。
  適用済みの本番 DB では再実行されず、新規インストールと食い違う（AGENTS.md #3。upstream 側の変更でも影響は同じ）

## 2. マージと衝突の解決

```bash
git switch -c merge/<版> origin/daisskey
# マージ前の frontend typecheck のエラー一覧を控える（既存のエラーがあるので、前後の差で見る。§4）
pnpm install --frozen-lockfile
pnpm --filter frontend typecheck 2>&1 | grep 'error TS' | sed -E 's/\([0-9]+,[0-9]+\)//' | sort > /tmp/frontend-tsc-before.txt
git merge <新タグ>            # → "Merge tag '<版>' into merge/<版>"
```

| 衝突 | 解決 |
| --- | --- |
| `.github/workflows/*.yml` の **modify/delete（フォークが削除済み）** | **削除を維持**（`git rm`）。フォークは不要な CI を削っている（docs/CLAUDE.md「CI とレビュー体制」） |
| 🔴 **modify/delete（upstream が削除・リネーム）** | **削除を維持しない。**フォークが残して改変しているもの（例: `check-spdx-license-id.yml` は AGENTS.md #1 の CI 検査）なので、移動先と役割を確かめてからユーザーに報告する。`precheck.sh` が 🔴 付きで分けて出す |
| フォークが残した workflow（`check-misskey-js-autogen.yml` / `check-spdx-license-id.yml` など）の中身の衝突 | **フォーク版を維持**し、upstream のアクションの版上げ（`actions/checkout@...` など）だけ取り込む |
| ルートの `package.json` の `version` | 🔴 **`<上流版>+0`**（例 `2026.10.0+0`）。素の上流版にしない（docs/CLAUDE.md「バージョン番号」）。`packages/*/package.json` は上流の版のまま |
| `AGENTS.md` / `.github/copilot-instructions.md` / `.claude/skills/*` | 上流の更新を取り込みつつ、**`⚠ フォーク:` の注記を落とさない** |
| フォーク改変のあるソース | 🔴 **`--ours` で丸ごと採らない。**上流版を土台に、フォーク改変を再適用する |

## 3. 衝突しないのに壊れる箇所

🔴 **テキスト上は自動マージされても、意味的に壊れることがある。**§4 の backend typecheck で拾う。

| 版 | 症状 | 対処 |
| --- | --- | --- |
| 2026.10.1（#463） | upstream が `misc/normalize-for-search.ts`（`normalizeForSearch`）を `misc/normalize-tag.ts`（`normalizeTag`）へリネームし、フォーク独自のデフォルトタグ処理（`default-tag.ts` / `SearchService.ts` / `ApNoteService.ts`）が旧名のまま残った。`NoteCreateService.ts` は import の衝突として見えたが、残り 3 ファイルは衝突しない | 参照を `normalizeTag` に置き換える |
| 2026.10.1（#463） | upstream が MFM 描画を `frontend-shared/js/mfm-renderer.ts` へ、URL の分解を `frontend-shared/js/url.ts` へ移した。フォークの URL 短縮表示（MkMfm / MkUrl）は衝突として出る | 上流版を土台に載せ直す（docs/CLAUDE.md の改変カタログ「その他」） |
| 2026.9.1（#449） | `CleanRemoteNotesProcessorService` の戻り値に upstream が `cursor` を足したが、フォーク独自の 57014 タイムアウト早期 return には無く、typecheck が落ちた | 早期 return でも保存済みカーソルを返す |
| 2026.9.0（#437） | upstream が `scripts/check-spdx.mjs` / `check-shipping.mjs` を持ち込んだ。`check-shipping.mjs` は `daisskey` を知らない | `--base origin/daisskey` を付ける旨を shipping-misskey-change に注記 |
| 2026.11.0 | 上流が `compile-config` を撤去し、この skill の check-migrations 手順がそのままでは動かなくなった | `MISSKEY_CONFIG_YML=test.yml` で設定を差し替える（§4） |
| 2026.11.1（#471） | upstream がリスト登録の引き継ぎを `AccountMoveService.updateLists` から `UserListService.copyMemberships` へ移し、#468 で止めたプロキシアカウントのフォロー（`createFollowJob`）が移動先で復活した。`AccountMoveService` 側は衝突として見えるが、移動先は自動マージされる | 移動先もコメントアウトし、`UserFollowingService.follow` の入口でプロキシアカウントのフォローを止める関所を置いた（どこから呼ばれても効く） |
| 2026.12.0 | upstream が #422 と同じ修正（followers 限定ノートの noteUpdated をリプライ先・メンション先へ届ける。MisskeyIO から cherry-pick）を入れ、`GlobalEventService.ts` / `Connection.ts` が衝突した | 上流版を採り、README の改変一覧から外した。上流はテストを足していないので、フォークの e2e（`streaming.ts` の subNote）は残す |
| 2026.12.0 | 依存の更新（vitest 5.1.2 ほか）で、フォークのテストの `ReturnType<typeof mockDeep<Repository>>` が TS2590 になり backend typecheck が落ちた（衝突しない） | `DeepMockProxy<Repository>` に置き換える |
| 2026.11.0 | 依存（`etiket`）が `node >=24` を要求し、Node 22 では `pnpm install` が `ERR_PNPM_UNSUPPORTED_ENGINE` で落ちた | 手元も `.node-version` の版で回す。⚠ Node 25 以降は corepack が同梱されないので `npm i -g corepack && corepack enable pnpm` |

新しく踏んだらこの表に足す。

## 4. 検証

```bash
.claude/skills/upstream-merge/scripts/divergence.sh <前タグ> <新タグ>   # 乖離ファイル集合の前後比較（既定: origin/daisskey と HEAD）
pnpm install --frozen-lockfile
pnpm --filter backend typecheck
pnpm --filter misskey-js build && pnpm build-misskey-js-with-types    # autogen に差分が出ないこと（出たら commit する）
node scripts/check-shipping.mjs --base origin/daisskey
```

- **乖離ファイル集合**: パスの集合と、両方にあるファイルの**改変行**（`-U0` の +/- 行）を前後で比べる。
  出たものはファイルごとに理由を説明できること（2026.9.1 の履歴で回すと、#449 で手当てした 3 ファイルがちょうど出る）
  - ⚠ `package.json` は `+0` を付けるので乖離側に残るのが正常
  - ⚠ フォークが削除したファイル（削除を維持した workflow）は改変行の比較から外している
  - 🔴 **何も出なくても「安全」の証明ではない。**改変箇所の外で upstream の意味が変わることはある（それを拾うのが typecheck）
- 🔴 **backend typecheck は必ず回す**（§3）
- 🔴 **frontend typecheck もマージ前と比べる。**フォーク独自のコンポーネント（`WidgetTagset.vue` など）は upstream の型が変わっても
  衝突せず、変更ファイル限定の lint にも入らない。⚠ 2026-10-11 時点で既存のエラーが 34 件ある（すべて upstream 由来のファイル。フォーク独自ファイルの分は #455 で 0 件にした）ので、0 件は期待できない。
  §2 で控えた一覧との差分で見る:
  ```bash
  pnpm --filter frontend typecheck 2>&1 | grep 'error TS' | sed -E 's/\([0-9]+,[0-9]+\)//' | sort > /tmp/frontend-tsc-after.txt
  comm -13 /tmp/frontend-tsc-before.txt /tmp/frontend-tsc-after.txt   # 増えたエラー。空であること
  ```
- ⚠ **locale safety の FAIL は、upstream の Crowdin 更新分なら正常。**フォークの locale 差分が追従前と同じ
  （`en-US` / `ja-JP` / `ja-KS` の独自キーだけ）かを `git diff --name-only <新タグ> HEAD -- locales/` で確かめる
- 🔴 **`check-migrations` は毎回回す**（手順は下の「check-migrations の回し方」）。
  ⚠ エンティティは `src/models` だけでなく chart（`src/core/chart/charts/entities/`）など `src/postgres.ts` が集める各所にあるので、差分のパスで要否を判定しない
- backend の unit test は docker（`packages/backend/test/compose.yml`）があれば手元で回せる。改変カタログに載っているサービスに近いものを選ぶ
- harness（`.claude/`）の監査（`/harness-audit`）は stable の追従で 1 回だけ

### check-migrations の回し方

TypeORM の schema builder が、**migration を当てた DB** とエンティティを比べる。手元の docker（テスト用 DB, ポート 54312）で回す:

```bash
test -f .config/test.yml || cp .github/misskey/test.yml .config/test.yml
docker compose -f packages/backend/test/compose.yml down -v && docker compose -f packages/backend/test/compose.yml up -d
cd packages/backend && pnpm build
NODE_ENV=test pnpm migrate
MISSKEY_CONFIG_YML=test.yml node scripts/check_migrations_clean.js   # ⚠ ここは NODE_ENV を付けない
```

- ⚠ **2026.11.0 で `compile-config`（`built/.config.json`）は上流が撤去した**（#17411 の revert）。
  設定は起動のたびに YAML から読み、`NODE_ENV=test` なら `.config/test.yml`、`MISSKEY_CONFIG_YML` があればそのファイルになる
- 🔴 **`.config/test.yml` が無いまま進めない。**無いと読み込みで落ちる。`MISSKEY_CONFIG_YML` を付け忘れると
  `.config/default.yml`（テスト用ではない DB）を見る
- 🔴 **`down -v` で DB を空にしてから。**unit test を回した後の DB には `synchronize` で作られた表が残っている
- 🔴 **`check_migrations_clean.js` は `NODE_ENV=test` で走らせない。**テスト用の chart エンティティまで比較対象に入り、`__chart__test_*` の差分が大量に出る
- `All migrations are clean.` が正常（既知の差だった `IDX_drive_file_user_root_id_desc` は #454 で解消した）。1 件でも出たら追従で入ったもの

## 5. PR

- base は **`pooza/misskey:daisskey`**。`-R pooza/misskey` を明示する（docs/CLAUDE.md「gh CLI 使用時の注意」）
- タイトル: `chore: upstream <版> を取り込む`
- 本文は #449 に倣う: 取り込み範囲（`<前タグ>..<新タグ>` のコミット数、migration の有無）/ 衝突の解決の表 / 意味的な衝突 / 検証のチェックリスト
- 🔴 **upstream が「可及的速やかにアップデート」としているリリース（未公開の advisory を含む）は、内容を本文に書かない。**リリースノートへのリンクだけにする
- ⚠ 「フォークの `+N` は追従後に付け直す」という #437 由来の書き方はもう使わない（`+0` で出す）
- Codex のレビューは [/ginseng:codex-review](https://github.com/pooza/ginseng-style/blob/main/docs/skills.md) と docs/CLAUDE.md「Codex のレビュー」に従う
- マージはユーザーの指示を待つ
- 上流の変更でフォークの改変が不要になった・形が変わったときは、[README.md](../../../README.md) の改変一覧も同じ PR で直す（AGENTS.md の最低チェック 7）

## 6. デプロイ

→ `/misskey-deploy`（入口は [misskey-deploy](../misskey-deploy/SKILL.md)。正本は pooza/chubo2 の同名 skill）。
dev27 → 確認 → 了承 → vulcan。新規 migration がある版は vulcan で DB のスナップショットを必ず取る。

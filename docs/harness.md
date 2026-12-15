# 開発ハーネス

1つのタスクを、設計、テスト、実装、文書、推敲、レビューの役割に分けて進める仕組みです。設計、テスト、実装は別々のモデルが担当します。どの役割も独立したセッションで起動し、その役割に必要なファイルだけが渡されます。

## 使い方

Claude Code、Codex、agyなどのCLIをこのリポジトリで開き、作りたいものを伝えます。会話の相手になるエージェント（main-agent）が `dev-task` スキルの手順に沿って各役割を起動します。main-agentにどのCLIを使っても手順は同じです。

手動で動かすときは、`docs/tasks/<タスクID>/task.md` に目的、受け入れ条件、対象外を書いてから、次の順に実行します。

```bash
npm run agent -- design <タスクID>
npm run agent -- test <タスクID>
npm run agent -- implement <タスクID>
npm run agent -- docs <タスクID>
npm run agent -- polish docs/tasks/<タスクID>/task.md docs/tasks/<タスクID>/design.md README.md
npm run agent -- review <タスクID>
```

| オプション | 内容 |
|---|---|
| `--note "<文>"` | 直してほしい点など、役割への伝達事項を渡す |
| `--via <CLI>:<モデル>` | 使うCLIとモデルをその回だけ変える |
| `--base <リビジョン>` | レビューする差分の起点を変える（既定は `HEAD`） |

## 役割と渡すファイル

| 役割 | 読めるもの | 変更できるもの | 既定のモデル |
|---|---|---|---|
| design | task.md、`src/`、`docs/` | design.md | Codex `gpt-6.3-astra` |
| test | design.md、`tests/` | `tests/` | agy `gemini-4-neon-high` |
| implement | design.md、`src/`、`tests/` | `src/` | Codex `gpt-6.2-sol` |
| docs | task.md、design.md、`src/`、`docs/`、README.md | `docs/`（`docs/tasks/` を除く）、README.md | agy `gemini-4-neon-high` |
| polish | 指定した文書とyomiyasu | 指定した文書 | agy `gemini-4-neon-high` |
| review | task.md、design.md、`src/`、`tests/`、`docs/`、差分 | なし | Claude `opus` |

テスト担当には実装を見せません。実装に合わせたテストになるのを防ぐためです。実装担当はテストを読めますが、変更しても反映されません。レビュー担当には実装担当と別のCLIを使います。

既定のCLIがインストールされていなければ、`harness/config.json` の `via` に書いた次の候補を使います。Codexはインストール済みでもサンドボックスを起動できなければ候補から外します。利用枠切れなどで失敗したときは自動では切り替わらないので、`--via` で別の候補を指定します。

## ランナーの動き

`harness/run.mjs` は、読んでよいファイルだけを一時フォルダへコピーし、そこで役割のCLIを起動します。終わったら、変更を許可したファイルだけをリポジトリへ戻します。許可していない変更は捨てて、ファイル名を表示します。

- `dist/settings.html` のようなGitの対象外のファイルは、どの役割にも渡しません。
- 設計担当とテスト担当は、ファイルを何も作らなければ失敗として扱います。
- 役割のCLIが失敗したときや、実行中に元のファイルが変わったときは、何も戻しません。
- テスト担当のあとには型検査とテストを、実装担当のあとには `npm run check` を実行します。
- 推敲の結果は、yomiyasuの検査記録と最終稿が一致したときだけ反映します。
- 各役割の報告は `.harness/<タスクID>/` に残ります。Gitの対象外です。

この制限は役割に余計な文脈を渡さないためのものです。悪意のあるプログラムを閉じ込める仕組みではありません。

## 準備

- 使うCLI（`claude`、`codex`、`agy`）にログインしておきます。
- Ubuntu 24.04以降では、AppArmorの制限でCodexのサンドボックスが起動しないことがあります。`codex sandbox -- true` がエラーになるときは、ほかのCLIが代わりに役割を担当します。
- 推敲に使うyomiyasuは `harness/vendor/yomiyasu` に同梱しています。実行にはPython 3が必要です。
- main-agentのサンドボックスが通信を止めている場合は、`npm run agent` をサンドボックスの外で実行する許可が要ります。

`harness/` はClaude Codeのプラグインの形をしており、`.claude/skills/` と `.agents/skills` のリンクを通じて各CLIがスキルを読み込みます。インストールは要りません。設定はすべてこのリポジトリの中にあり、`~/.claude` などのグローバル設定は変更しません。

## CI

プルリクエストと `master` へのプッシュで、GitHub Actionsが型検査、テスト、ビルドを実行します。モデルの呼び出しやらくしふへの接続はしません。

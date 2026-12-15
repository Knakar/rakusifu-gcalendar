# rakusifu-gcalendar

らくしふの確定シフトを取得し、Googleカレンダーへ登録するGoogle Apps Scriptです。現在はシフトの取得と変換までを実装しており、カレンダーへの登録は未実装です。

## セットアップ

Node.js 22.12以降の22系が必要です。

```bash
npm ci
npm run check
```

らくしふのログイン情報は `dist/settings.html` に次の形で書きます。`dist/` はGitの対象外です。

```json
{
  "rakushifu": {
    "employeeCode": "<従業員コード>",
    "password": "<パスワード>",
    "enterpriseCode": "<企業コード>"
  }
}
```

## コマンド

| コマンド | 内容 |
|---|---|
| `npm test` | テストを実行する |
| `npm run typecheck` | 型を検査する |
| `npm run build` | `dist/main.js` を作る |
| `npm run check` | 型検査、テスト、ビルドを順に実行する（CIと同じ内容） |

## 開発の進め方

機能の追加や変更では、設計、テスト、実装、レビューを別々のAIモデルに分担させます。使い方は[開発ハーネス](docs/harness.md)、エージェント向けの規則は[AGENTS.md](AGENTS.md)にあります。

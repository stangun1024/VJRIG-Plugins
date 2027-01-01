# VJRIG Plugins

[VJRIG](https://github.com/stangun1024/VJRIG) の公式プラグイン集です。

## 公開プラグイン

| プラグイン | バージョン | 機能 | 動作条件 |
|---|---|---|---|
| [音紋サーチ](plugins/analysis/panako-search/) | 0.1.0 | DJの音声から手持ち動画の候補を探し、一致位置に頭出し | Windows x64。Preview 6 のソース版に[本体連携とPanakoのセットアップ](plugins/analysis/panako-search/#準備)が必要 |

## オンラインカタログ

VJRIG の「アドオン管理」→「オンライン」で次の URL を入力し、「更新を確認」を押します。音紋サーチはパネルのみがカタログから導入されます。先に上記の動作条件を確認してください。

```text
https://raw.githubusercontent.com/stangun1024/VJRIG-Plugins/main/catalog.json
```

## プラグインの分類

| フォルダ | 用途 |
|---|---|
| [video](plugins/video/) | 映像エフェクト、トランジション |
| [audio](plugins/audio/) | 音声処理、音に反応する演出 |
| [analysis](plugins/analysis/) | 素材解析、音声認識、キュー候補の抽出 |
| [generators](plugins/generators/) | 映像生成、ビジュアライザー |
| [integration](plugins/integration/) | 外部機器、他のアプリとの連携 |

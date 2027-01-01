# 音紋エンジンの準備

[音紋サーチの導入手順](https://github.com/stangun1024/VJRIG-Plugins/tree/main/plugins/analysis/panako-search#準備)に従い、VJRIGのソース版に本体用差分を適用し、追加ファイルを配置します。

JDK 25、Node.js 24 系、Git、FFmpegとffprobeが必要です。VJRIGを終了し、VJRIGのルートで `node sdk/panako/setup.cjs` を実行します。ビルドしたエンジンとPanakoのライセンスは `runtime/panako/` に配置されます。起動時のJavaは `JAVA_HOME`、Android Studio同梱のJBR、PATHの順に探します。

パネルの再ビルドは `node sdk/panako/pack.cjs`、テストは `node --test tests/panako.test.cjs` です。

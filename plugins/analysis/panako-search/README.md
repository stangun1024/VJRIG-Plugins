# 音紋サーチ 0.1.0

DJミキサーの音、デッキの音、ミックス全体を手持ちの動画と照合する VJRIG 用パネルです。直近4秒で速報、8秒で再照合し、毎秒候補を更新します。映像とロード先は演奏者が選びます。

**Windows x64 向けの開発版です。** Preview 6 の配布版には音紋エンジンを呼び出す機能がありません。カタログや[パネルZIP](src/sdk/packages/panako-search.zip)を使う前に、下記の手順でソース版とローカル実行環境を用意してください。

## 準備

Git、Node.js 24 系、JDK 25 を用意し、`JAVA_HOME` を設定します。空の作業フォルダーで PowerShell を開き、[VJRIG の対象リビジョン](https://github.com/stangun1024/VJRIG/tree/34ca5a1f337b68829f4a8833f973cbfb100334b6) とプラグイン集を取得します。ここでは新しいソース版を作成し、既存の演奏用フォルダーには触れません。

```powershell
git clone https://github.com/stangun1024/VJRIG-Plugins.git
git clone https://github.com/stangun1024/VJRIG.git
Set-Location VJRIG
git checkout --detach 34ca5a1f337b68829f4a8833f973cbfb100334b6
$plugin = (Resolve-Path ..\VJRIG-Plugins\plugins\analysis\panako-search).Path
git apply --check "$plugin\preview6.patch"
```

差分チェックが成功したら続けます。エラーが出た場合は、チェックアウトしたリビジョンと作業フォルダーを確認してください。

```powershell
git apply "$plugin\preview6.patch"
Copy-Item -Path "$plugin\src\*" -Destination . -Recurse -Force
npm ci
npm run setup:media
node sdk/panako/setup.cjs
node --test tests/panako.test.cjs
npm start
```

初回セットアップはネット接続が必要です。ソース版の既定の保存先は `.runs/dev/` です。[VJRIG の開発手順](https://github.com/stangun1024/VJRIG/blob/34ca5a1f337b68829f4a8833f973cbfb100334b6/CONTRIBUTING.md)も参照してください。

## 使い方

1. 「アドオン管理」から [オンラインカタログ](../../../README.md#オンラインカタログ) または `sdk\packages\panako-search.zip` を使って「音紋サーチ」を導入し、VJRIGを再起動します。
2. ページ編集でパネルを右クリックし「既存モジュールを追加」→「音紋サーチ」を選び、編集を確定します。
3. 音声付き動画を素材として読み込み、再生と送出を停止した状態で「音紋DB」→「一括登録」を押します。
4. 入力を選んで「検索開始」。候補を選んで「A にロード」または「B にロード」を押します。「一致位置から」をオンにすると、待機側に頭出しできます。

音声解析入力はワークスペース内で共有します。ページを切り替えても処理は継続します。取り外すときは検索と自動登録を止め、ページ編集でパネルを外します。全ワークスペースで無効にする場合はアドオン管理から無効化し、再起動します。

## 実行環境と制限

- 音紋の登録と照合はローカルで行います。DBは256 MiBから開始し、使用率80%で拡張します。初期上限は16 GiBで変更できます。検索・演奏中は新たな登録と拡張を保留します。
- ミックス中の2曲や、同じ曲の異なる録音・編集では候補が出ない場合があります。スコアは一致した音紋の数です。実際のDJミキサーによる運用と数万素材での負荷は未検証です。
- [本体用差分](preview6.patch) と [ホスト処理](src/desktop/panako.cjs) がパネルとJavaプロセスを接続します。[セットアップ](src/sdk/panako/setup.cjs) は [Panako 2.1 の固定版](https://github.com/JorenSix/Panako/tree/09afa5fab0383c0cbb2c84b84411c37def0a7e58) を取得して、LMDB容量を設定できるようにしたクラスと [Worker](src/sdk/panako/Worker.java) をビルドします。Panakoは[AGPL-3.0](https://github.com/JorenSix/Panako/blob/09afa5fab0383c0cbb2c84b84411c37def0a7e58/license.txt)で提供されています。
- パネルの変更後は VJRIG のルートで `node sdk/panako/pack.cjs` を実行します。作成したZIPの SHA-256 はカタログの値と照合されます。

詳しい操作は[パネルの説明](src/sdk/packages/panako-search/README.md)を参照してください。

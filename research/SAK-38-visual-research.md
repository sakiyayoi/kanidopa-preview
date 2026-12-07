# SAK-38 見た目リサーチ（2026-12-07）

対象の残り問題6点：①カニの色差が弱くクローン感 ②脚が動かず歩いて見えない ③海と空が単純な色面 ④屋台が箱型で作り込みが薄い ⑤立て看板の文字が角度で読みにくい ⑥岩がローポリでカニ（実モデル）と質感が合わない。

現行カニ：Mint「Red Crab」（CC0、静止、18,912三角、PBRテクスチャ埋め込み）。記録は assets/SOURCE.md。

---

## 結論（先に要点）

1. **「リアル調＋歩行アニメ＋再配布可（CC0/CC-BY）」の3条件を完全に満たす無料モデルは、今回も見つからなかった。** ただし前回調査で漏れていた有力な新候補が1つある（候補A）。3条件のうち「歩行アニメ＋ライセンス」は満たし、「リアル調」は写真級ではなく「整ったゲーム調」に留まる、というトレードオフを本人が判定できる形で下に記録した。
2. 候補A：**vinish.dev の Crab（CC BY 4.0）**。Idle／Walk（横歩き）／Snap のクリップ付き、脚は2節ノード（Leg＋Foot）×8＋ハサミの Pincer が実際に動く。クレジット表記が必須（ゲーム内表記で対応可能。現行も事務所タブに出典表記あり）。
3. 候補B（自前リグ）：現行の静止モデルのままでは脚を分けられない（mesh 1個）。脚を動かすなら、モデル自体を「パーツ分割済み」のものに替えるか、Blenderでリグを入れる工程が必要。パーツ分割＋ピボット付きで「コードで脚を振れる」中間候補もある（候補C：Polyfork Shore Crab、ライセンス要確認）。
4. ③〜⑥はモデル変更なしでも直せる。質感統一の要は「カニ以外の要素を、カニのPBR＋実テクスチャの側へ寄せる」ことで、CC0の実テクスチャ（Poly Haven／ambientCG）と安価なシェーダ（波・空）で揃える型を下にまとめた。

---

## 1. モデル候補の詳細

### 候補Avinish.dev「Crab」

- 出典：https://vinish.dev/free-3d-models/sea-life （Free Sea Life 3D Models、12体セットの1つ）
- ライセンス：**CC BY 4.0**（商用・改変・再配布可。条件はクレジット表記のみ。表記例が公式に提示されている：`"Crab" by vinish.dev (https://vinish.dev/free-3d-models/), CC BY 4.0`。GLB内の `asset.copyright` にもクレジット行が埋め込み済み）
- 取得方法：ページ上の Download ボタンからGLBを直接取得。**ログイン・アカウント不要**。GLB以外の形式（glTF/OBJ/STL）はビューアから変換可だが、アニメーションが入るのはGLB/glTFのみ
- アニメーション：**Idle／Walk（sideways、横歩き）／Snap（ハサミを鳴らす）** の3クリップ。脚は Leg_L1〜L4／Leg_R1〜R4 と Foot の2節ノード構成で、ノードアニメーション（スキニングなし）。ハサミは Claw＋Pincer が開閉する。歩行速度の目安は公式FAQで約0.15 m/s（X軸方向の横歩き）
- 造形の正直な評価：コード生成モデルで、パーツは滑らかな面＋マテリアル色が基本。**写真級のテクスチャではない**（現行MintモデルのようなPBR写真テクスチャとは質が違う）。「リアル調」の物差しでは現行より下がる可能性がある一方、脚・ハサミが本当に動く。①色差については公式FAQで「平らなパーツは material.color で着色変更可」と明記されており、個体ごとの色替えは仕様として想定されている
- サイズ：セット全体で158KB〜745KB／3,060〜32,448三角（モデルごと。カニ単体の正確な値はDL後の実測が必要）
- 判定材料：3条件のうち「歩行アニメ」「再配布可ライセンス」はクリア。「リアル調」は要・実物判定（ページ上の3Dビューアで回して見られる）

### 候補BRed-Clawed Crab（Superhive／Fab）

- 出典：https://superhivemarket.com/products/red-clawed-crab ／ https://www.fab.com/listings/ac853cff-2abe-4198-91df-d5c203a7a211
- 内容：アカテガニの実スキャンを元にしたフォトリアルモデル。136ボーンのリグ、**16クリップ**（横歩き左右・前後・斜め・Idle・摂食・攻撃ほか）、ゲーム用30.7k頂点版と高解像度版の2種、PBRテクスチャ
- 価格：Fabで **$44.99**（検索時点）。ライセンスは各ストアの商用ライセンス（CCではない。再配布はアセット自体の再配布不可が通常）
- 落ちる理由：無料・CC条件の外（お金の判断が要る）。3条件の「再配布可（CC0/CC-BY）」には当たらない。ただし「本物志向を最優先するなら有料で実在する」ことの証拠として記録する

### 候補CPolyfork「Shore Crab」

- 出典：https://polyfork.dev/asset/shore-crab-6889f5
- 内容：GLB／ESモジュールを無料配布。脚・ハサミ・目が**名前付きパーツに分割され、各関節にピボットがある**（LeftLeg1Hip/Knee 等）ため、ベイク済みクリップは無くてもコード側で脚の振り・ハサミ開閉を駆動できる。2,998三角、頂点カラーのフラットシェード（テクスチャなし）
- 落ちる理由：造形はローポリ・フラットで「リアル調」ではない。ライセンスの正確な条件はページでの確認が必要（無料・商用可の案内はあるが、CC表記ではない）

### 候補DQuaternius「Crab」（Cute Animated Monsters）

- 出典：https://OpenGameart.org/content/textured-cute-monster-pack （CC0、FBX/OBJ/Blend。glTF版は作者サイト／All-in-Oneアーカイブ側）
- アニメーション：Idle／Walk／Bite／HitRecieve／Death（GitHub上の利用記録で確認：https://github.com/passer-systems/greywrought/blob/HEAD/assets/external/quaternius/frostwood/SOURCE.md ）
- 落ちる理由：前回と同じ。キュートなモンスター調で「リアル調」の指定と合わない

### 候補E Kenney「Cube Pets」Crab

- 出典：https://kenney.nl/assets/cube-pets （CC0、676三角、アニメ付き）
- 落ちる理由：立方体のデフォルメ動物。リアル調とは真逆

### 候補F ffish.asia のCC0実スキャン群（静止・写真級）

- 出典：https://sketchfab.com/3d-models/cc0-red-clawed-crab-c-haematocheir-dc97aac4052e42bbbec3b08aa0bdfdf5 （アカテガニ♂、CC0、約110万三角）ほか、ガザミ／サワガニ／ヘイケガニ等の同シリーズ
- 使える場面：歩行は無いが**写真級の質感**。種が複数あるので「ボス個体／レア個体は別種にする」形なら①（クローン感）と質感の両方に効く
- 落ちる理由（通常個体として）：アニメなし＋ポリゴンが重すぎる（479k〜1.1M三角）。使うならBlenderでの減面（デシメート）が前提

### 候補G その他、確認して落としたもの

- Bohdan Lvov「Dancing Crab - Uca Mjoebergi」（Sketchfab、CC BY、GLB 4.2MB）：https://www.lowpoly3d.com/en/library/dancing-crab-uca-mjoebergi-280863 ― アニメは求愛ダンスで歩行ではない。シオマネキの造形も本作の赤いカニと違う
- MuteAssets「Low Poly Sea Life」無料サンプル（カニ＋イルカ、Scuttle等のクリップ付き、$4.99パックの試供品）：https://muteassets.itch.io/low-poly-sea-life ― ローポリの塊状造形でリアル調に合わない。ライセンスも「アセット自体の再共有禁止」で、公開Webゲームへの同梱は解釈が割れる
- Max Damage「Cosmic Crab」（itch.io、CC-BY、歩行アニメ付き）：https://maximumdamage.itch.io/cosmic-crab ― 宇宙ガニのローポリ（岩テクスチャ）。世界観が違う
- Poly by Google「Crab」（Poly Pizza）：https://poly.pizza/m/2DgM36qZW2u ― 静止・スタイライズド
- CGTrader「Realistic Crab Animated」（$75、歩行/食事等の3クリップ、4Kテクスチャ）― 有料かつCGTraderライセンス（再配布不可）。候補Bと同じく「有料なら存在する」の記録のみ

### 探した範囲の明記

Poly Pizza、Sketchfab（無料DL・CC系）、Quaternius、Kenney、OpenGameArt、itch.io（無料/サンプル）、GitHub上のCC0利用記録、vinish.dev、Polyfork、3DAssets.dev、Fab／Superhive／CGTrader（有料の存在確認）。この範囲で「無料＋CC0/CC-BY＋歩行アニメ＋写真級リアル」を同時に満たすものは**無かった**。最も近いのは候補A（リアル調だけ一段落ちる）と候補B（有料）。

---

## 2. 質感改善の借りる型（③〜⑥＋①）

### ③ 海と空

- **海：平面＋2枚のスクロール法線マップで「波」を作る型**。ジオメトリは平らなまま、異なる速度で流す2枚の法線マップの合成で波の凹凸が動いて見える。モバイル向けに設計された実装例（Three.js Ocean Scene、120fps級を謳う）：https://github.com/anety5/three.js-ocean-scene ― カニドパでは全面の海でなく「汀の帯」に絞ればさらに安い。現行の「波筋テクスチャのスクロール＋泡の帯の往復」と同じ発想の格上げ版で、移行が小さい
- **海の格上げ（余力があれば）：Gerstner波3本の頂点シェーダ＋波頭の泡**。波の高さで色を混ぜ、頂点に泡を出す型の解説：https://www.masterallarts.com/learn/threejs-from-zero/s0-10-raging-sea/ ― モバイルでは分割数を落とす前提。浜辺の浅い帯だけに使うのが現実的
- **Three.js公式系：Water／Skyアドオン**。水面は `three/addons/objects/Water.js`＋水法線テクスチャ、空は `Sky` で太陽位置と連動させる型：https://www.shanebrumback.com/tutorials/water-shader-effects.html ― 反射までやるのでスマホでは重さに注意。空だけSky、または下のグラデーション方式が安全
- **空：2×256pxのCanvasグラデーション＋雲スプライトの型**。空は小さなCanvasに縦グラデーションを描いて背景にする（ほぼ無料）。雲は半透明の煙テクスチャを持った平面（ビルボード）を数十枚重ねてゆっくり流す：https://www.shanebrumback.com/tutorials/animated-white-cloud-particle-system.html ― 現行の「雲4群」からの自然な格上げで、雲に厚みが出る

### ③ 砂浜

- **CC0の実砂テクスチャ（PBR 1K）に差し替える**。Poly Haven の砂カテゴリ（Coast Sand 等、CC0、色・法線・粗さ・変位つき）：https://polyhaven.com/textures ／ ambientCG の Ground054（砂、CC0、1K）：出典一覧 https://github.com/danielsobrado/drusniel-voxels-bevy/blob/HEAD/docs/reference/free-texture-sources.md ― 現行のCanvas描画テクスチャ（砂粒・貝殻を描く方式）より実物の粒立ちが出る。タイリングの継ぎ目は、大きな2枚目テクスチャの重ね（マクロ変化）か、貝殻・小石の実モデル散布（現行あり）で隠すのが定石

### ④ 屋台

- **箱から「構造＋小物」へ**。CC0の屋台モデル実例：縞模様の日よけ＋カウンター＋果物まで入った港町の屋台（1.7k三角、CC0）：https://3dassets.dev/assets/hero-shooter-harbour-payload-market-stall-awning-358921d2 ／ 骨組みだけのフレーム版（自前の暖簾・看板を付けられる）：https://3dassets.dev/assets/street-food-market-and-food-trucks-market-stall-frame--b7c13845
- **小物の密度で作り込む型**：Kenney Food Kit（CC0、食べ物200点）：https://neonroof.com/software/game-assets/kenney-food-kit ― 屋台の形は今のままでも、カウンターの上に汁椀・串・缶などの小物が並ぶと「箱」から「店」に見える。現行（商品5点）の密度を上げる方向と一致する
- 判断材料：屋台モデルごと差し替えると看板テクスチャ（カニ汁300円等）の貼り直しが要る。小物追加の方が既存資産を活かせる

### ⑤ 立て看板の文字

- **看板の「文字面だけ」をカメラ向きにする型**：板そのものは浜辺に立てたまま、文字を描いた面をSprite（常時カメラ正面）にするか、板をカメラのヨー軸だけに追随させる（円筒ビルボード）。Sprite＋CanvasTextureで文字を出す定石：https://tutorials.dodatech.com/frontend/libraries/threejs/threejs-sprites/ ／ 座標系の注意点まとめ：https://www.unityconsulting.nl/blog/2d-elements-in-3d-space
- 併用する小技：Canvasテクスチャの解像度を上げる（現行の再描画式はそのまま使える）、文字に縁取り＋下地プレートのコントラストを上げる、看板の傾き自体を立てる（寝かせない）。「世界の物らしさ」と「読めること」の両立は、板は立てる＋文字面だけ微追随が落とし所

### ⑥ 岩

- **岩も実テクスチャ側へ**。Poly Haven／ambientCG の岩テクスチャ（CC0、Rock030等）を、現行の多面体ジオメトリに貼るだけでも質感の段差は縮む。ジオメトリも替えるなら、実スキャン系の岩モデル（Poly Haven のモデル、CC0）か、候補Aと同系列の vinish.dev「Rock and Terrain」パック（岩山・海食柱など）のように**カニと同系統の出自**で揃えると統一が取りやすい：https://vinish.dev/free-3d-models/sea-life （同サイトの他パック一覧から Rock and Terrain へ）
- 統一の一般論として効く型：①全要素で同じ照明（キー光1本＋半球光の柔らかいフィル）と影の柔らかさを揃える ②色はパレットの錨を2〜3色に固定し、全素材で同じ色調補正を通す ③スムーズ／フラットの混在をやめ、面の扱いをどちらかに寄せる。低ポリ文脈の実践まとめ：https://www.tyrbo.ai/free-low-poly-models ／ https://www.matts.cv/blog/low-poly-threejs-that-looks-expensive （後者は「頂点色の±数%のばらつきで均一色の安っぽさを消す」「手焼きAOで接地感を作る」など、カニ以外の要素にも転用できる小技が多い）

### ① 色差・クローン感（モデルを替えない場合の併用策）

- 候補A採用なら material.color の個体別着色が公式に想定済み（FAQ）。現行Mintモデルのままでも、色乗算の幅を広げる＋甲羅テクスチャ自体の色相違いを2〜3種用意する（テクスチャを色違いで焼いた分だけバリエーションとして読める）
- 候補F（別種のCC0スキャン）をボス／金カニ枠に使うと、「違う種がいる」こと自体が一番強い個体差になる（減面の手間と引き換え）

---

## 3. 推奨ルート（設計への申し送り）

1. まず候補A（vinish Crab）をビューアで実物判定する。許容できるなら、②（脚）は本物のクリップで解決し、①も公式の着色仕様で幅が出る。クレジット表記を事務所タブに追加する
2. 候補Aの造形が「リアル調」として許容できない場合は、現行Mintモデルを維持し、②は「断続移動＋ロッキング」の改良継続（現行方式）か、候補C（パーツ分割モデルでコード駆動）への切替を検討する。写真級＋歩行の両立は候補B（$44.99）の購入判断になる
3. ③〜⑥はモデル判定と独立に進められる：砂と岩はCC0実テクスチャへ、海は法線2枚スクロール、空はグラデーション＋雲スプライト厚み増し、屋台は小物密度アップ、看板は文字面の微追随＋解像度上げ

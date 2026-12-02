/* 評価ガイドラインの画面(リファクタリング回4の2。2026-12-02 に js/main.js からそのまま移した)。main.js から読み込まれる(main.js の名前は使っていない)。
   変えたら、読み込んでいる所("guideline.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { isPrivilegedUser } from "../access.js?v=20261202f";

/* ============================== 評価ガイドライン ============================== */
function glCard(title, innerHTML){
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:10px;color:var(--ember-dark);">${title}</div>${innerHTML}`;
  return card;
}
export function renderGuideline(){
  const wrap = document.createElement("div");
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "評価ガイドライン";
  wrap.appendChild(h);

  const listStyle = "margin:0;padding-left:18px;font-size:13.5px;line-height:1.9;color:var(--ink);";

  // 評価の目的・評価月時給反映・評価フローは運用側の情報なので、一般スタッフには見せない
  if(isPrivilegedUser()){
    wrap.appendChild(glCard("評価の目的", `
      <ul style="${listStyle}">
        <li>公平で納得感のある評価を通じて、スタッフの育成とモチベーション向上を図る</li>
        <li>スキル到達度・協力姿勢・統率力など、実務+行動を可視化する</li>
        <li>昇格・指導対象・配置判断の基準資料として活用する</li>
      </ul>
    `));

    wrap.appendChild(glCard("評価月・時給反映", `
      <div style="font-size:13.5px;line-height:1.9;">
        評価は <strong>5月・8月・11月・2月</strong>(年4回。それぞれ直前3ヶ月分:2〜4月分・5〜7月分・8〜10月分・11〜1月分)。時給への反映は <strong>5月・11月</strong> に実施。
      </div>
    `));

    wrap.appendChild(glCard("評価フロー", `
      <ol style="${listStyle}">
        <li><strong>一次評価</strong>:幹部 → 一般スタッフ(評価月の第1週目まで)</li>
        <li><strong>二次評価</strong>:社員・リーダー → 幹部(評価月の第2週目まで)</li>
        <li><strong>最終評価</strong>:店長 → 幹部・社員評価をもとに判断(評価月の第3週目まで)</li>
      </ol>
    `));
  }

  wrap.appendChild(glCard("評価時のチェックポイント(主要5カテゴリ)", `
    <ul style="${listStyle}">
      <li><strong>オペレーション</strong>:1人で任せられるレベルか/ピーク時対応可/他者のフォローができるか</li>
      <li><strong>従業員統率</strong>:状況を見て的確に指示できているか/ポジション調整・シフト誘導ができているか</li>
      <li><strong>予約管理</strong>:繁忙時間の配席対応・来客調整ができているか/土日も自立して案内できるか</li>
      <li><strong>肉カット</strong>:部位の理解・見た目・歩留まり/内臓・霜降りの仕上がりが一定水準以上か</li>
      <li><strong>シフト作成</strong>:稼働効率と公平性/欠勤時の柔軟対応/人件費・スキル配置バランスが考慮されているか</li>
    </ul>
  `));

  wrap.appendChild(glCard("評価の判断基準(0〜5点の目安)", `
    <div class="table-wrap"><table style="font-size:13px;table-layout:fixed;">
      <tbody>
        <tr><td style="width:50px;font-weight:800;text-align:center;">0点</td><td style="text-align:left;padding-left:10px;white-space:normal;">未経験・理解不足・まったく対応できない</td></tr>
        <tr><td style="font-weight:800;text-align:center;">1点</td><td style="text-align:left;padding-left:10px;white-space:normal;">一部できるが、常に指示・フォローが必要</td></tr>
        <tr><td style="font-weight:800;text-align:center;">2点</td><td style="text-align:left;padding-left:10px;white-space:normal;">一通りはこなせるが、ミス・スピード・対応力に課題がある</td></tr>
        <tr style="background:var(--amber-bg);"><td style="font-weight:800;text-align:center;">3点</td><td style="text-align:left;padding-left:10px;white-space:normal;">安定して任せられる。1人で対応可能 <strong>(この点数で★一つ)</strong></td></tr>
        <tr><td colspan="2" style="text-align:left;padding:8px 10px;font-weight:800;color:var(--ember-dark);white-space:normal;">幹部以上になってからの加点部分</td></tr>
        <tr><td style="font-weight:800;text-align:center;">4点</td><td style="text-align:left;padding-left:10px;white-space:normal;">忙しい時間でも主力。周囲のフォローや他者指導もできる</td></tr>
        <tr><td style="font-weight:800;text-align:center;">5点</td><td style="text-align:left;padding-left:10px;white-space:normal;">指導者レベル。他者への教育・改善提案ができ、中心人物となっている</td></tr>
      </tbody>
    </table></div>
  `));

  wrap.appendChild(glCard("項目別の補足基準", `
    <ul style="${listStyle}">
      <li><strong>行事参加</strong>(基本参加している=○):氏神様掃除・経営理念勉強会・大掃除・経営計画</li>
      <li><strong>遅刻・欠勤</strong>:遅刻は月1回以内、欠勤は月1回以内が基準(代理を立てれば0扱い)</li>
      <li><strong>肉カット</strong>:内臓系・ジューシー(ハラミ)・霜降り(Gランチ材)</li>
      <li><strong>不足への協力</strong>:オープン準備・ラスト作業・不足時の応援移動</li>
      <li><strong>服務規律・シフト提出</strong>:どちらも注意1回まではセーフ</li>
      <li><strong>姿勢のルール</strong>:明るい挨拶・靴を揃える・出退勤の徹底</li>
      <li><strong>教育・評価</strong>:幹部入り/技術指導できる(トレーナー教本を使用)/フォローできる/評価できる、の段階で判断。ホール・キッチンいずれも3項目以上で④点評価を待っている状態か確認する</li>
    </ul>
  `));

  wrap.appendChild(glCard("加点・特記事項", `
    <ul style="${listStyle}">
      <li>①〜③(3点)まで到達すると★が一つつく</li>
      <li>発注(特殊加点):1点</li>
      <li>主要品目の発注対象:タレ・野菜・UCC・三和・服部・米</li>
    </ul>
  `));

  return wrap;
}

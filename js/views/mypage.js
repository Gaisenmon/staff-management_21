/* マイページの画面(一般スタッフ)(リファクタリング回4の5。2026-12-02 に js/main.js からそのまま移した。回4の24(2026-12-03)で、長い renderMyPage を画面の区切りごとの関数に分けた)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("mypage.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { CATEGORIES, PERIODS, periodName, scoreClass, emptyPeriods } from "../model.js?v=20261202f";
import { saveState } from "../store.js?v=20261202f";
import { currentStaffObj } from "../access.js?v=20261202f";
import { esc, markDirty, clearDirty } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { guardedNavigate, renderPeriodButtons, advancePeriod, previousPeriodRef, periodLabel, render, CAT_CLASS, serverPeriod, freshResults, seenKey, resultPrint, resultNews, markSeen } from "../main.js?v=20261202g";

/* ============================== マイページ(一般スタッフ専用) ============================== */
let myGoalSnapshot = "";
/* 画面全体の組み立て(回4の24(2026-12-03)で、長かったこの関数を、画面の区切りごとの関数に分けた。動きは変えていない) */
export function renderMyPage(){
  const wrap = document.createElement("div");
  const me = currentStaffObj();
  if(!me){
    wrap.innerHTML = `<div class="card"><div class="empty">ログイン中のスタッフ情報が見つかりませんでした。</div></div>`;
    return wrap;
  }
  if(!me.yearData[appState.selectedYear]) me.yearData[appState.selectedYear] = emptyPeriods();
  const pd = me.yearData[appState.selectedYear][appState.myPagePeriod];

  const titleRow = document.createElement("div");
  titleRow.className = "title-row";
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = `${me.name}さんのマイページ(${appState.selectedYear}年度)`;
  titleRow.appendChild(h);
  wrap.appendChild(titleRow);
  const news = resultNews(me, appState.selectedYear);
  const curKey = seenKey(appState.selectedYear, appState.myPagePeriod);
  if(news[appState.myPagePeriod]){ // 開いた時点で既読にする。表示中はNEWを残す
    freshResults.set(curKey, news[appState.myPagePeriod]);
    markSeen("results", curKey, resultPrint(pd));
  }
  const marks = {...news};
  PERIODS.forEach(p=>{ const f = freshResults.get(seenKey(appState.selectedYear, p)); if(f) marks[p] = f; });
  wrap.appendChild(renderPeriodButtons(appState.myPagePeriod, (p)=> guardedNavigate(()=>{ appState.myPagePeriod = p; render(); }), marks));

  // 自己評価を出し、かつ評価者が確定するまでは中身を見せない(順序を守ってバイアスを避けつつ、
  // 未確定の書きかけスコアが見えて後で食い違う事態も避ける)
  const unlocked = pd.selfSubmitted && pd.confirmed;
  if(!unlocked){
    wrap.appendChild(buildLockedCard(pd));
    return wrap;
  }

  const fresh = freshResults.get(curKey);
  if(fresh) wrap.appendChild(buildNewsBanner(fresh));
  wrap.appendChild(buildCommentCard(pd));      // 1) 評価者からのコメント
  wrap.appendChild(buildDiffCard(pd));         // 2) 自己評価とズレた項目
  wrap.appendChild(buildScoreTableCard(pd));   // 3) 全項目の点数(普段は折りたたむ)
  const goalCard = buildPrevGoalCard(me);      // 4) 前回立てた目標の振り返り(どちらも未設定なら出さない)
  if(goalCard) wrap.appendChild(goalCard);
  wrap.appendChild(buildGoalSetCard(me, pd));  // 5) 次回までの目標を設定する

  return wrap;
}

/* まだ見られないとき(自己評価の未提出・評価者の確定待ち)のカード */
function buildLockedCard(pd){
  const lockedCard = document.createElement("div");
  lockedCard.className = "card";
  lockedCard.style.cssText = "text-align:center;padding:40px 20px;";
  const reason = !pd.selfSubmitted
    ? "自己評価を提出すると、評価者の確定後に見られるようになります。"
    : "評価者による確定を待っています。確定されると自動的に見られるようになります。";
  lockedCard.innerHTML = `
      <div style="font-size:16px;font-weight:800;color:var(--ember-dark);margin-bottom:10px;">${periodName(appState.myPagePeriod)}はまだ見られません</div>
      <div style="font-size:13.5px;color:var(--muted);margin-bottom:20px;">${reason}</div>
    `;
  if(!pd.selfSubmitted){
    const gotoBtn = document.createElement("button");
    gotoBtn.className = "primary";
    gotoBtn.textContent = "自己評価を入力する";
    gotoBtn.onclick = ()=>{ appState.mySelfPeriod = appState.myPagePeriod; appState.mySelfStep = 0; appState.activeTab = "mySelfEval"; render(); };
    lockedCard.appendChild(gotoBtn);
  }
  return lockedCard;
}

/* 結果が出た・確定後に更新された、の知らせ */
function buildNewsBanner(fresh){
  const nb = document.createElement("div");
  nb.className = "news-banner" + (fresh==="updated" ? " upd" : "");
  nb.innerHTML = fresh==="updated"
    ? `<span class="new-tag upd">更新</span>${periodName(appState.myPagePeriod)}の評価が確定後に更新されました。内容を確認してください。`
    : `<span class="new-tag">NEW</span>${periodName(appState.myPagePeriod)}の結果が出ました。`;
  return nb;
}

function buildCommentCard(pd){
  const commentCard = document.createElement("div");
  commentCard.className = "card";
  commentCard.innerHTML = `
    <div class="home-card-title" style="margin-bottom:6px;">評価者からのコメント</div>
    <div style="font-size:14px;white-space:pre-wrap;line-height:1.7;">${pd.comment ? esc(pd.comment) : '<span style="color:var(--muted);">(コメントはありません)</span>'}</div>
  `;
  return commentCard;
}

/* 自己評価とズレた項目だけを抜き出す */
function buildDiffCard(pd){
  const diffs = [];
  CATEGORIES.forEach(cat=> cat.items.forEach(it=>{
    const v = pd.scores[it.name] ?? 0;
    const sv = pd.selfScores?.[it.name] ?? 0;
    if(v !== sv) diffs.push({it, v, sv});
  }));
  const diffCard = document.createElement("div");
  diffCard.className = "card";
  diffCard.innerHTML = `<div class="home-card-title">自己評価とのズレ${diffs.length ? `(${diffs.length}項目)` : ""}</div>
    <div class="home-card-sub">${diffs.length ? "自分がつけた点数と、評価者がつけた点数が違った項目です。" : "自己評価と評価者の点数は、すべての項目で一致しました。"}</div>`;
  diffs.forEach(d=>{
    const up = d.v > d.sv;
    const row = document.createElement("div");
    row.className = "diff-row";
    row.innerHTML = `<span class="nm">${d.it.name}</span>
      <span class="val">自分 ${d.sv}/${d.it.max}</span><span class="arrow">→</span>
      <span class="val strong ${up ? "up" : "down"}">評価者 ${d.v}/${d.it.max}</span>`;
    diffCard.appendChild(row);
  });
  return diffCard;
}

/* 全項目の点数(評価者と自己評価を並べる。普段は折りたたむ) */
function buildScoreTableCard(pd){
  const tableCard = document.createElement("details");
  tableCard.className = "card fold-card";
  tableCard.innerHTML = `<summary class="home-card-title">${periodName(appState.myPagePeriod)}の全項目の点数を見る</summary>`;
  const tableWrap = document.createElement("div");
  tableWrap.className = "table-wrap";
  tableWrap.style.marginTop = "12px";
  const table = document.createElement("table");
  table.className = "pcard-table pcard-table-compare";
  table.innerHTML = `<thead><tr><th colspan="2" class="item-col-head">評価項目</th><th>評価者</th><th>自己評価</th></tr></thead>`;
  const tbody = document.createElement("tbody");
  CATEGORIES.forEach(cat=>{
    cat.items.forEach((it, idx)=>{
      const tr = document.createElement("tr");
      if(idx===0){
        const catTd = document.createElement("td");
        catTd.className = "cat-col " + CAT_CLASS[cat.id];
        catTd.rowSpan = cat.items.length;
        catTd.textContent = cat.label;
        tr.appendChild(catTd);
      }
      const nameTd = document.createElement("td");
      nameTd.className = "item-col";
      nameTd.textContent = it.name;
      tr.appendChild(nameTd);
      const v = pd.scores[it.name] ?? 0;
      const sv = pd.selfScores?.[it.name] ?? 0;
      const scoreTd = document.createElement("td");
      scoreTd.innerHTML = `<span class="pcard-score ${scoreClass(v, it.max)}">${v}/${it.max}</span>`;
      const selfTd = document.createElement("td");
      selfTd.innerHTML = `<span class="pcard-score ${scoreClass(sv, it.max)}">${sv}/${it.max}</span>`;
      tr.appendChild(scoreTd);
      tr.appendChild(selfTd);
      tbody.appendChild(tr);
    });
  });
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  tableCard.appendChild(tableWrap);
  return tableCard;
}

/* 前回立てた目標の振り返り。どちらも未設定なら null(カードを出さない)。
   目標は「設定した期間の"次"の期間に対する目標」なので、1つ前の期間で設定された目標を表示する。 */
function buildPrevGoalCard(me){
  const prevRef = previousPeriodRef(appState.selectedYear, appState.myPagePeriod);
  const prevPd = prevRef ? me.yearData[prevRef.fiscalYear]?.[prevRef.period] : null;
  const prevSelfGoal = prevPd?.selfGoal || "";
  const prevEvaluatorGoal = prevPd?.evaluatorGoal || "";
  if(!prevSelfGoal && !prevEvaluatorGoal) return null;
  const goalCard = document.createElement("div");
  goalCard.className = "card";
  goalCard.innerHTML = `
      <div class="home-card-title" style="margin-bottom:10px;">前回立てた、今回までの目標</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;">
        ${prevSelfGoal ? `<div><div style="font-size:12px;color:var(--muted);font-weight:700;margin-bottom:4px;">自分の目標</div><div style="font-size:14px;font-weight:700;white-space:pre-wrap;">${esc(prevSelfGoal)}</div></div>` : ""}
        ${prevEvaluatorGoal ? `<div><div style="font-size:12px;color:var(--muted);font-weight:700;margin-bottom:4px;">評価者からの目標</div><div style="font-size:14px;font-weight:700;white-space:pre-wrap;">${esc(prevEvaluatorGoal)}</div></div>` : ""}
      </div>
    `;
  return goalCard;
}

/* 次回までの目標を設定する(この期間のselfGoalとして保存し、次の期間で振り返り表示される)。
   未保存のまま移動するときの確かめ(leaveGuard)も、ここで設定する */
function buildGoalSetCard(me, pd){
  const nextRefForGoal = advancePeriod(appState.selectedYear, appState.myPagePeriod);
  const canAdvance = !(nextRefForGoal.period===appState.myPagePeriod && nextRefForGoal.fiscalYear===appState.selectedYear);
  const nextLabelForGoal = canAdvance ? periodLabel(nextRefForGoal, appState.selectedYear) : "次回";
  if(!appState.unsaved) myGoalSnapshot = pd.selfGoal || "";
  appState.leaveGuard = {
    save: ()=> saveState(),
    discard: ()=>{ const sp = serverPeriod(me.id, appState.selectedYear, appState.myPagePeriod); pd.selfGoal = sp ? (sp.selfGoal||"") : myGoalSnapshot; },
  };
  const goalSetCard = document.createElement("div");
  goalSetCard.className = "card";
  const goalSetHead = document.createElement("label");
  goalSetHead.textContent = `${nextLabelForGoal}までの目標を設定する`;
  goalSetCard.appendChild(goalSetHead);
  const goalSetInput = document.createElement("textarea");
  goalSetInput.placeholder = "例:レジとドリンカーを一人で回せるようになる";
  goalSetInput.value = pd.selfGoal || "";
  goalSetInput.oninput = ()=>{ markDirty(); pd.selfGoal = goalSetInput.value; };
  goalSetCard.appendChild(goalSetInput);
  const goalSetRow = document.createElement("div");
  goalSetRow.style.cssText = "margin-top:10px;display:flex;justify-content:flex-end;";
  const goalSetBtn = document.createElement("button");
  goalSetBtn.className = "primary";
  goalSetBtn.textContent = "目標を保存する";
  goalSetBtn.onclick = async ()=>{ clearDirty(); await saveState(); };
  goalSetRow.appendChild(goalSetBtn);
  goalSetCard.appendChild(goalSetRow);
  return goalSetCard;
}

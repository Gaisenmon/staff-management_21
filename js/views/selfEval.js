/* 自己評価の画面(一般スタッフ専用)(リファクタリング回4の12。2026-12-02 に js/main.js からそのまま移した。回4の26(2026-12-03)で、長い renderMySelfEval を画面の区切りごとの関数に分けた)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("selfEval.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { CATEGORIES, periodName, periodFull, emptyScores, emptyPeriods } from "../model.js?v=20261202f";
import { saveState } from "../store.js?v=20261202f";
import { currentStaffObj } from "../access.js?v=20261202f";
import { esc, markDirty, clearDirty } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { guardedNavigate, renderPeriodButtons, render, serverPeriod, buildScoreChipTable } from "../main.js?v=20261202g";

/* ============================== 自己評価(一般スタッフ専用) ============================== */
let selfEvalSnapshot = null;
let mySelfStepDir = 0;    // 手順を移った直後の1回の描画だけ 1(次へ)/-1(戻る)。送り込む向きに使う
/* 画面全体の組み立て(回4の26(2026-12-03)で、長かったこの関数を、画面の区切りごとの関数に分けた。動きは変えていない) */
export function renderMySelfEval(){
  const wrap = document.createElement("div");
  const me = currentStaffObj();
  if(!me){
    wrap.innerHTML = `<div class="card"><div class="empty">ログイン中のスタッフ情報が見つかりませんでした。</div></div>`;
    return wrap;
  }
  if(!me.yearData[appState.selectedYear]) me.yearData[appState.selectedYear] = emptyPeriods();
  const pd = me.yearData[appState.selectedYear][appState.mySelfPeriod];
  if(!pd.selfScores) pd.selfScores = emptyScores();

  const titleRow = document.createElement("div");
  titleRow.className = "title-row";
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = `自己評価(${appState.selectedYear}年度)`;
  titleRow.appendChild(h);
  wrap.appendChild(titleRow);
  wrap.appendChild(renderPeriodButtons(appState.mySelfPeriod, (p)=> guardedNavigate(()=>{ appState.mySelfPeriod = p; appState.mySelfStep = 0; render(); })));
  if(!appState.unsaved) selfEvalSnapshot = JSON.parse(JSON.stringify(pd.selfScores)); // 「保存せず移動」で戻す先
  appState.leaveGuard = {
    save: ()=> saveState(), // 提出はせず、下書きとして保存
    discard: ()=>{ const sp = serverPeriod(me.id, appState.selectedYear, appState.mySelfPeriod); pd.selfScores = sp?.selfScores ? sp.selfScores : JSON.parse(JSON.stringify(selfEvalSnapshot)); },
  };

  if(pd.selfSubmitted){
    const doneBanner = document.createElement("div");
    doneBanner.style.cssText = "background:var(--green-bg);color:var(--green);border-radius:8px;padding:10px 14px;font-size:13px;font-weight:700;margin-bottom:16px;";
    doneBanner.textContent = `${periodName(appState.mySelfPeriod)}の自己評価は提出済みです。再提出すると内容が上書きされます。`;
    wrap.appendChild(doneBanner);
  }

  const card = document.createElement("div");
  card.className = "card";

  const subTitle = document.createElement("div");
  subTitle.style.cssText = "font-weight:800;font-size:15px;margin-bottom:12px;";
  subTitle.textContent = `${periodFull(appState.mySelfPeriod)}の自己チェック(自分が今どのレベルだと思うか)`;
  card.appendChild(subTitle);

  // 25項目を1枚に並べるとスマホでは縦に長く、途中でやめやすいので、区分ごとの手順に分ける。
  // 手順を移っても保存はしない(点数は手元に残り、提出で保存。別の画面へ移るときは今までどおり確認が出る)
  const stepCount = CATEGORIES.length;
  appState.mySelfStep = Math.min(Math.max(appState.mySelfStep, 0), stepCount - 1);
  card.style.overflowX = "clip"; // 手順を移るときの送り込みで、横スクロールが出ないように(hidden だと下の固定ボタン行の sticky が効かない)
  card.appendChild(buildStepper());

  const tableWrap = buildScoreChipTable(pd.selfScores, {onChange: markDirty, cats: [CATEGORIES[appState.mySelfStep]]});
  if(mySelfStepDir) tableWrap.classList.add(mySelfStepDir > 0 ? "step-in-next" : "step-in-prev");
  mySelfStepDir = 0; // 他の端末の更新などによる描き直しでは動かさない
  card.appendChild(tableWrap);

  card.appendChild(buildStepActions(pd, stepCount));
  wrap.appendChild(card);
  return wrap;
}

/* 手順 i へ移る(移っても保存はしない) */
function goStep(i){
  if(i === appState.mySelfStep) return;
  mySelfStepDir = i > appState.mySelfStep ? 1 : -1;
  appState.mySelfStep = i;
  render();
  window.scrollTo(0, 0);
}

/* 手順の表示(「手順 n/5」と区分名、押すとその手順へ移る帯) */
function buildStepper(){
  const stepCount = CATEGORIES.length;
  const stepper = document.createElement("div");
  stepper.className = "self-stepper";
  const stepLabel = document.createElement("div");
  stepLabel.className = "self-step-label";
  stepLabel.innerHTML = `<span>手順 ${appState.mySelfStep+1}/${stepCount}</span>${esc(CATEGORIES[appState.mySelfStep].label)}`;
  stepper.appendChild(stepLabel);
  const bar = document.createElement("div");
  bar.className = "self-step-bar";
  CATEGORIES.forEach((cat, i)=>{
    const seg = document.createElement("button");
    seg.type = "button";
    seg.className = "self-step-seg" + (i < appState.mySelfStep ? " done" : i === appState.mySelfStep ? " current" : "");
    seg.title = cat.label;
    seg.setAttribute("aria-label", `${cat.label}へ移る`);
    seg.onclick = ()=> goStep(i);
    bar.appendChild(seg);
  });
  stepper.appendChild(bar);
  return stepper;
}

/* 下の固定ボタン行:「戻る」と、最後の手順以外は「次へ」、最後の手順では「提出する」 */
function buildStepActions(pd, stepCount){
  const saveRow = document.createElement("div");
  saveRow.className = "sticky-actions";
  const isLast = appState.mySelfStep === stepCount - 1;
  if(appState.mySelfStep > 0){
    const backBtn = document.createElement("button");
    backBtn.className = "primary";
    backBtn.style.background = "var(--muted)";
    backBtn.style.marginLeft = "0"; // 「戻る」は左、「次へ」「提出」は右に置く
    backBtn.textContent = "戻る";
    backBtn.onclick = ()=> goStep(appState.mySelfStep - 1);
    saveRow.appendChild(backBtn);
  }
  if(!isLast){ // 手順の番号は上に出ているので、ここは1行に収まるようボタンだけにする
    const nextBtn = document.createElement("button");
    nextBtn.className = "primary";
    nextBtn.textContent = `次へ:${CATEGORIES[appState.mySelfStep+1].label}`;
    nextBtn.onclick = ()=> goStep(appState.mySelfStep + 1);
    saveRow.appendChild(nextBtn);
    return saveRow;
  }
  const note = document.createElement("span");
  note.className = "note";
  note.textContent = "提出すると、評価者の確定後にマイページで比較が見られるようになります。";
  saveRow.appendChild(note);
  const saveBtn = document.createElement("button");
  saveBtn.className = "primary";
  saveBtn.textContent = `${periodName(appState.mySelfPeriod)}の自己評価を提出する`;
  saveBtn.onclick = async ()=>{
    pd.selfSubmitted = true;
    clearDirty();
    if(!(await saveState())) return; // 保存できなかったら、この画面に残る(保存失敗の案内が出る)
    appState.myPagePeriod = appState.mySelfPeriod;
    appState.mySelfStep = 0; // 次に開いたときは最初の手順から
    appState.activeTab = "myPage";
    render();
  };
  saveRow.appendChild(saveBtn);
  return saveRow;
}

/* ATS評価入力の画面(リファクタリング回4の11。2026-12-02 に js/main.js からそのまま移した。回4の20(2026-12-03)で、長い renderEntry を画面の区切りごとの関数に分けた。動きは変えていない)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("entry.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { PERIODS, periodName, periodFull, starCount, totalScore, emptyPeriods, clonePeriod } from "../model.js?v=20261202f";
import { saveState } from "../store.js?v=20261202f";
import { currentStaffObj, assignedEvaluatorOf, assigneesOf, evalStatus, isCurrentUserAdmin } from "../access.js?v=20261202f";
import { esc, showToast, showModal, markDirty, clearDirty } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { diffAndLog, guardedNavigate, renderPeriodButtons, advancePeriod, periodLabel, render, buildStaffSearchInput, editSnapshots, serverPeriod, buildScoreChipTable, seenKey, selfPrint, markSeen } from "../main.js?v=20261202i";

/* ---------- ATS評価入力(紙の評価票と同じ表レイアウト・4期間分の履歴を保持) ---------- */
let entryAdvanced = false; // 「保存して次へ」「確定」で次の人へ移った直後の1回の描画だけ true(送り込みの動きを付ける)
function snapKey(staffId, period){ return `${staffId}:${period}`; }
const editSnapshotMeta = {}; // key -> {staffId, year, period}
/* 他の端末の保存を取り込んだ後、評価入力の「変更前」の基準をサーバーの最新値に合わせる。
   (合わせないと、他の人の変更まで自分の変更として履歴に残ったり、「保存せず移動」で他の人の変更を巻き戻してしまう) */
export function refreshEditBaselines(){
  Object.entries(editSnapshotMeta).forEach(([k, m])=>{
    const sp = serverPeriod(m.staffId, m.year, m.period);
    if(sp) editSnapshots[k] = sp;
  });
}

/* 画面全体の組み立て。各部分は下の関数で作り、画面の上から順に並べる。
   順番を入れ替えない(評価者の初期値の書き込みや既読の記録など、描画の途中でデータに触る所があるため) */
export function renderEntry(){
  const wrap = document.createElement("div");
  // 他の人の保存による描き直しなどでは動かさないよう、使ったらすぐ戻す
  if(entryAdvanced){ wrap.className = "entry-advanced"; entryAdvanced = false; }
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "ATS評価入力";
  wrap.appendChild(h);

  const card = document.createElement("div");
  card.className = "card";
  const visibleStaff = appState.state.staff.filter(s => s.isEvaluatee && (appState.entryShowInactive || s.status==="active")
    && (isCurrentUserAdmin() || s.name !== appState.currentPersonName)); // 管理者以外は自分自身の評価を入力できない
  if(!appState.entrySelectedId || !visibleStaff.some(s=>s.id===appState.entrySelectedId)) appState.entrySelectedId = visibleStaff[0]?.id;
  card.appendChild(buildStaffPicker(visibleStaff));

  const staffObj = appState.state.staff.find(s=>s.id===appState.entrySelectedId);
  if(!staffObj){ wrap.appendChild(card); return wrap; }
  if(!staffObj.yearData[appState.selectedYear]) staffObj.yearData[appState.selectedYear] = emptyPeriods();
  const periodData = staffObj.yearData[appState.selectedYear][appState.entrySelectedPeriod];
  const key = snapKey(staffObj.id, appState.selectedYear+appState.entrySelectedPeriod);
  if(!editSnapshots[key]){
    editSnapshots[key] = serverPeriod(staffObj.id, appState.selectedYear, appState.entrySelectedPeriod) || clonePeriod(periodData);
    editSnapshotMeta[key] = {staffId: staffObj.id, year: appState.selectedYear, period: appState.entrySelectedPeriod};
  }
  const locked = !!periodData.confirmed;
  appState.leaveGuard = {
    save: ()=>{
      periodData.saved = true;
      logAndRebase(staffObj, editSnapshots[key], periodData, key);
      return saveState();
    },
    discard: ()=>{
      const snap = serverPeriod(staffObj.id, appState.selectedYear, appState.entrySelectedPeriod) || clonePeriod(editSnapshots[key]);
      Object.keys(periodData).forEach(k=> delete periodData[k]);
      Object.assign(periodData, snap);
    },
  };

  card.appendChild(buildPeriodRow(staffObj, periodData, locked));
  if(locked) card.appendChild(buildLockedBanner());
  card.appendChild(buildMetaRow(staffObj, periodData));
  const meNow = currentStaffObj();
  if(meNow && periodData.selfSubmitted && assignedEvaluatorOf(staffObj)?.id === meNow.id){
    markSeen("selfs", seenKey(appState.selectedYear, appState.entrySelectedPeriod, staffObj.id), selfPrint(periodData));
  }
  card.appendChild(buildEvaluatorRow(staffObj, periodData, locked, key));
  card.appendChild(buildExemptRow(staffObj, periodData, locked));
  if(periodData.exempt) card.appendChild(buildExemptBanner());

  // 合計の表示は、点数表と加点の両方から書き換える。編集できる時は下の固定バーに、確定済みの時は加点の行に置く
  const totalDisplay = document.createElement("div");
  totalDisplay.style.cssText = "margin-left:auto;font-weight:800;font-size:15px;color:var(--ember-dark);";
  totalDisplay.textContent = totalText(periodData);
  card.appendChild(buildScoreChipTable(periodData.scores, {
    locked,
    onChange: ()=>{
      markDirty();
      totalDisplay.textContent = totalText(periodData);
    },
  }));
  card.appendChild(buildBonusRow(periodData, locked, totalDisplay));

  card.appendChild(buildTextBlock(`コメント(自由記述・${periodName(appState.entrySelectedPeriod)})`, "所感・特記事項など", periodData, "comment", locked));
  const nextRefForEntry = advancePeriod(appState.selectedYear, appState.entrySelectedPeriod);
  const nextLabelForEntry = (nextRefForEntry.period===appState.entrySelectedPeriod && nextRefForEntry.fiscalYear===appState.selectedYear)
    ? "次回" : periodLabel(nextRefForEntry, appState.selectedYear);
  card.appendChild(buildTextBlock(`${nextLabelForEntry}までの目標設定(本人のマイページに表示されます)`, "例:レジを一人で回せるようになる", periodData, "evaluatorGoal", locked));

  if(!locked) card.appendChild(buildSaveRow(staffObj, periodData, key, visibleStaff, totalDisplay));

  wrap.appendChild(card);
  return wrap;
}

/* 入力の前後の差を変更履歴に記録し、「変更前」の基準を今の内容にする(保存・確定・編集で共通) */
function logAndRebase(staffObj, before, periodData, key){
  diffAndLog(staffObj, appState.selectedYear, appState.entrySelectedPeriod, before, periodData);
  editSnapshots[key] = clonePeriod(periodData);
}

function totalText(periodData){
  return `合計 ${totalScore(periodData)}点(★${starCount(periodData.scores)}+加点${periodData.bonus ?? 0})`;
}

/* 対象スタッフの検索欄と「休職・退職者も表示」 */
function buildStaffPicker(visibleStaff){
  const picker = document.createElement("div");
  picker.className = "staff-picker";
  picker.innerHTML = `<label>対象スタッフ</label>`;
  const pickerRow = document.createElement("div");
  pickerRow.style.cssText = "display:flex;gap:10px;align-items:center;";
  pickerRow.appendChild(buildStaffSearchInput(visibleStaff, appState.entrySelectedId, (id)=> guardedNavigate(()=>{ appState.entrySelectedId = id; render(); }, ()=> render())));
  const inactiveLabel = document.createElement("label");
  inactiveLabel.style.cssText = "display:flex;align-items:center;gap:5px;font-size:12px;color:var(--muted);font-weight:700;white-space:nowrap;";
  const inactiveCheck = document.createElement("input");
  inactiveCheck.type = "checkbox";
  inactiveCheck.checked = appState.entryShowInactive;
  inactiveCheck.onchange = ()=>{ appState.entryShowInactive = inactiveCheck.checked; render(); };
  inactiveLabel.appendChild(inactiveCheck);
  inactiveLabel.appendChild(document.createTextNode("休職・退職者も表示"));
  pickerRow.appendChild(inactiveLabel);
  picker.appendChild(pickerRow);
  return picker;
}

/* 評価時期ボタン + 前回の評価を反映ボタン(同じ行の右側・年度をまたいでも1月→翌年度4月で繋がる) */
function buildPeriodRow(staffObj, periodData, locked){
  const periodIdx = PERIODS.indexOf(appState.entrySelectedPeriod);
  const yearIdx = appState.state.years.indexOf(appState.selectedYear);
  let prevRef = null;
  if(periodIdx > 0){ prevRef = { year: appState.selectedYear, period: PERIODS[periodIdx-1] }; }
  else if(yearIdx > 0){ prevRef = { year: appState.state.years[yearIdx-1], period: PERIODS[PERIODS.length-1] }; }
  const periodRow = renderPeriodButtons(appState.entrySelectedPeriod, (p)=> guardedNavigate(()=>{ appState.entrySelectedPeriod = p; render(); }));
  if(prevRef && !locked && staffObj.yearData[prevRef.year]){
    const copyBtn = document.createElement("button");
    const prevLabel = prevRef.year===appState.selectedYear ? periodName(prevRef.period) : `${prevRef.year}年度${periodName(prevRef.period)}`;
    copyBtn.textContent = `前回(${prevLabel})の点数を反映`;
    copyBtn.style.cssText = "margin-left:auto;background:#fff;border:1px solid var(--ember);color:var(--ember-dark);border-radius:20px;padding:6px 16px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;";
    copyBtn.onclick = ()=>{
      showModal(`${periodName(appState.entrySelectedPeriod)}のスコア・加点を、${prevLabel}の内容で上書きします(コメントは反映されません)。よろしいですか?`, ()=>{
        markDirty();
        const prev = staffObj.yearData[prevRef.year][prevRef.period];
        periodData.scores = JSON.parse(JSON.stringify(prev.scores));
        periodData.bonus = prev.bonus;
        render();
      }, {confirmLabel:"反映する"});
    };
    periodRow.appendChild(copyBtn);
  }
  return periodRow;
}

function buildLockedBanner(){
  const banner = document.createElement("div");
  banner.style.cssText = "background:var(--green-bg);color:var(--green);border-radius:8px;padding:10px 14px;font-size:13px;font-weight:700;margin-bottom:14px;";
  banner.textContent = `${appState.selectedYear}年度 ${periodName(appState.entrySelectedPeriod)}は確定済みです。編集するには右の「編集」ボタンを押してください。`;
  return banner;
}

/* 社員CD・雇用区分・評価時期・本人の自己評価 */
function buildMetaRow(staffObj, periodData){
  const meta = document.createElement("div");
  meta.className = "meta-row";
  meta.innerHTML = `
    <span>社員CD: <strong>${esc(staffObj.code)}</strong></span>
    <span>雇用区分: <strong>${esc(staffObj.employType)}</strong></span>
    <span>評価時期: <strong>${appState.selectedYear}年度 ${periodFull(appState.entrySelectedPeriod)}</strong></span>
    <span>本人の自己評価: <span class="self-chip${periodData.selfSubmitted?" on":""}">${periodData.selfSubmitted ? "提出済み" : "未提出"}</span></span>
  `;
  return meta;
}

/* 評価者の選択と、確定済みのときの「編集」ボタン(管理者だけ) */
function buildEvaluatorRow(staffObj, periodData, locked, key){
  const evaluatorRow = document.createElement("div");
  evaluatorRow.style.cssText = "width:100%;margin-bottom:16px;display:flex;align-items:flex-end;gap:10px;justify-content:space-between;flex-wrap:wrap;";
  const evaluatorBox = document.createElement("div");
  evaluatorBox.style.cssText = "flex:0 1 320px;min-width:220px;";
  evaluatorBox.innerHTML = `<label>評価者(${periodName(appState.entrySelectedPeriod)})</label>`;
  const evaluatorSelect = document.createElement("select");
  evaluatorSelect.disabled = locked;
  const evaluatorNames = appState.state.staff.filter(s=>(s.isEvaluator || s.isAdmin) && s.id!==staffObj.id).map(s=>s.name); // 対象者本人は自己評価防止のため除外
  evaluatorSelect.innerHTML = `<option value="">未選択</option>` + evaluatorNames.map(name=>`<option value="${esc(name)}" ${periodData.evaluator===name?"selected":""}>${esc(name)}</option>`).join("");
  // 評価者が未選択なら、評価担当の人を初期値にする(保存した時点で記録される)
  if(!locked && !periodData.evaluator){
    const assigned = assignedEvaluatorOf(staffObj);
    if(assigned && evaluatorNames.includes(assigned.name)){
      periodData.evaluator = assigned.name;
      evaluatorSelect.value = assigned.name;
    }
  }
  evaluatorSelect.onchange = ()=>{ markDirty(); periodData.evaluator = evaluatorSelect.value; };
  evaluatorBox.appendChild(evaluatorSelect);
  evaluatorRow.appendChild(evaluatorBox);
  if(locked){
    if(isCurrentUserAdmin()){
      const editBtn = document.createElement("button");
      editBtn.className = "primary";
      editBtn.textContent = "編集";
      editBtn.style.cssText = "background:var(--charcoal);margin-left:auto;";
      editBtn.onclick = ()=>{
        appState.editingForm = false;
        const before = clonePeriod(periodData);
        periodData.confirmed = false;
        logAndRebase(staffObj, before, periodData, key);
        saveState();
        render();
      };
      evaluatorRow.appendChild(editBtn);
    } else {
      const note = document.createElement("div");
      note.style.cssText = "margin-left:auto;font-size:12px;color:var(--muted);";
      note.textContent = "編集ロックの解除は管理者のみ行えます";
      evaluatorRow.appendChild(note);
    }
  }
  return evaluatorRow;
}

/* 「評価対象外にする」のチェック */
function buildExemptRow(staffObj, periodData, locked){
  const exemptRow = document.createElement("label");
  exemptRow.style.cssText = "display:flex;align-items:center;gap:8px;font-size:13px;font-weight:700;color:var(--muted);margin-bottom:16px;cursor:pointer;";
  const exemptCheck = document.createElement("input");
  exemptCheck.type = "checkbox";
  exemptCheck.checked = !!periodData.exempt;
  exemptCheck.disabled = locked || !!periodData.exemptAuto;
  exemptCheck.onchange = ()=>{
    markDirty();
    periodData.exempt = exemptCheck.checked;
    render();
  };
  exemptRow.appendChild(exemptCheck);
  exemptRow.appendChild(document.createTextNode(periodData.exemptAuto
    ? `${periodName(appState.entrySelectedPeriod)}は入社(${staffObj.hireDate})より前の期間のため、自動で評価対象外です`
    : `${periodName(appState.entrySelectedPeriod)}は評価対象外にする(入社間もない等)`));
  return exemptRow;
}

function buildExemptBanner(){
  const exemptBanner = document.createElement("div");
  exemptBanner.style.cssText = "background:var(--gray-bg);color:var(--gray-ink);border-radius:8px;padding:10px 14px;font-size:13px;font-weight:700;margin-bottom:16px;";
  exemptBanner.textContent = `この期間は「評価対象外」に設定されています。ATS評価-全体・データ分析などでは対象外として扱われます(点数入力自体は残せます)。`;
  return exemptBanner;
}

/* 加点(0〜3)のボタン。確定済みのときは、この行の右に合計を出す */
function buildBonusRow(periodData, locked, totalDisplay){
  const bonusRow = document.createElement("div");
  bonusRow.style.cssText = "margin-top:18px;display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:12px 4px;border-top:1px solid var(--line);";
  const bonusLabel = document.createElement("div");
  bonusLabel.style.cssText = "font-weight:800;font-size:13.5px;width:150px;";
  bonusLabel.textContent = "加点";
  bonusRow.appendChild(bonusLabel);
  const bonusChips = document.createElement("div");
  bonusChips.className = "chip-group";
  [0,1,2,3].forEach(v=>{
    const chip = document.createElement("button");
    chip.className = "chip-btn" + (v===(periodData.bonus ?? 0) ? " selected" : "");
    chip.textContent = v;
    chip.disabled = locked;
    chip.onclick = ()=>{
      markDirty();
      periodData.bonus = v;
      bonusChips.querySelectorAll(".chip-btn").forEach(b=> b.classList.remove("selected"));
      chip.classList.add("selected");
      totalDisplay.textContent = totalText(periodData);
    };
    bonusChips.appendChild(chip);
  });
  bonusRow.appendChild(bonusChips);
  if(locked) bonusRow.appendChild(totalDisplay); // 編集できる時は下の固定バーに表示
  return bonusRow;
}

/* コメントと目標の入力欄(見出し・入力欄。field は periodData の中の名前) */
function buildTextBlock(headText, placeholder, periodData, field, locked){
  const block = document.createElement("div");
  block.style.marginTop = "18px";
  const head = document.createElement("label");
  head.textContent = headText;
  block.appendChild(head);
  const area = document.createElement("textarea");
  area.placeholder = placeholder;
  area.value = periodData[field] || "";
  area.disabled = locked;
  area.oninput = ()=>{ markDirty(); periodData[field] = area.value; };
  block.appendChild(area);
  return block;
}

/* 下の固定バー(合計・保存して次へ・保存・確定) */
function buildSaveRow(staffObj, periodData, key, visibleStaff, totalDisplay){
  const saveRow = document.createElement("div");
  saveRow.className = "sticky-actions";
  totalDisplay.className = "total";
  totalDisplay.style.cssText = "";
  saveRow.appendChild(totalDisplay);
  const btns = document.createElement("div");
  btns.className = "btns";
  const saveBtn = document.createElement("button");
  saveBtn.className = "primary";
  saveBtn.style.background = "var(--charcoal)";
  saveBtn.textContent = "保存";
  saveBtn.onclick = ()=>{
    clearDirty();
    periodData.saved = true;
    logAndRebase(staffObj, editSnapshots[key], periodData, key);
    saveState();
  };
  const confirmBtn = document.createElement("button");
  confirmBtn.className = "primary";
  confirmBtn.textContent = "確定";
  confirmBtn.onclick = ()=> confirmEntry(staffObj, periodData, key, visibleStaff);
  const saveNextBtn = document.createElement("button");
  saveNextBtn.className = "primary";
  saveNextBtn.style.background = "var(--muted)";
  saveNextBtn.textContent = "保存して次へ";
  saveNextBtn.onclick = ()=> saveAndNext(staffObj, periodData, key, visibleStaff);
  btns.appendChild(saveNextBtn);
  btns.appendChild(saveBtn);
  // 確定は管理者だけに限定する(編集ロック解除も管理者限定にしてあるのと同じ考え方)。
  // 評価者は保存はできるが、確定は管理者に任せる。
  if(isCurrentUserAdmin()){
    btns.appendChild(confirmBtn);
  }
  saveRow.appendChild(btns);
  return saveRow;
}

/* 「確定」ボタン:確かめてから確定して保存し、次の入力中の人へ進む */
function confirmEntry(staffObj, periodData, key, visibleStaff){
  showModal(`${staffObj.name}さんの${appState.selectedYear}年度 ${periodName(appState.entrySelectedPeriod)}を確定します。確定後は「編集」ボタンを押さないと内容を変更できなくなります。`, ()=>{
    clearDirty();
    const before = clonePeriod(periodData);
    periodData.confirmed = true;
    periodData.saved = true;
    logAndRebase(staffObj, before, periodData, key);
    const saving = saveState();
    // 確定したら、一覧の次の「入力中(未確定)」の人へ進む。以前はその場に残るので、毎回一覧から次の人を探していた。
    // 未入力の人は確定すると0点のまま固まるので(一括確定と同じ考え方)、飛ばす
    const idx = visibleStaff.findIndex(s=>s.id===appState.entrySelectedId);
    const nextDoing = [...visibleStaff.slice(idx+1), ...visibleStaff.slice(0, Math.max(idx, 0))]
      .find(s=> evalStatus(s, appState.selectedYear, appState.entrySelectedPeriod) === "doing");
    if(nextDoing){ appState.entrySelectedId = nextDoing.id; entryAdvanced = true; }
    // 保存が終わると「保存しました」が出るので、そのあとに上書きして、どこへ進んだかを知らせる(保存に失敗したときは失敗の案内を優先)
    saving.then(ok=>{ if(ok) showToast(nextDoing ? `確定しました。次は${nextDoing.name}さんです` : "確定しました。入力中の人はほかにいません"); });
    render();
    window.scrollTo(0,0);
  }, {confirmLabel:"確定する"});
}

/* 「保存して次へ」ボタン:保存して、次の人へ進む */
function saveAndNext(staffObj, periodData, key, visibleStaff){
  clearDirty();
  periodData.saved = true;
  logAndRebase(staffObj, editSnapshots[key], periodData, key);
  const saving = saveState();
  const prevId = appState.entrySelectedId;
  // 自分の担当者を評価中なら、担当のうち次の未確定の人へ。それ以外は一覧の次の人へ
  const me = currentStaffObj();
  const mine = me ? assigneesOf(me.id) : [];
  const myIdx = mine.findIndex(s=>s.id===appState.entrySelectedId);
  const nextMine = myIdx===-1 ? null
    : [...mine.slice(myIdx+1), ...mine.slice(0,myIdx)].find(s=>["todo","doing"].includes(evalStatus(s, appState.selectedYear, appState.entrySelectedPeriod)));
  if(nextMine){
    appState.entrySelectedId = nextMine.id;
  } else {
    const idx = visibleStaff.findIndex(s=>s.id===appState.entrySelectedId);
    if(idx !== -1 && idx < visibleStaff.length-1) appState.entrySelectedId = visibleStaff[idx+1].id;
  }
  if(appState.entrySelectedId !== prevId){
    entryAdvanced = true;
    // 画面の下で押すと名前欄が見えないので、上に出る案内でも次の人を知らせる(確定と同じく、保存の案内のあとに上書きする)
    const nextName = appState.state.staff.find(s=>s.id===appState.entrySelectedId)?.name;
    saving.then(ok=>{ if(ok && nextName) showToast(`保存しました。次は${nextName}さんです`); });
  }
  render();
}

/* ATS評価ダッシュボードの画面とCSVの書き出し(リファクタリング回4の10。2026-12-02 に js/main.js からそのまま移した。回4の22(2026-12-03)で、長い renderDashboard を画面の区切りごとの関数に分けた)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("dashboard.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { CATEGORIES, ALL_ITEMS, periodName, periodFull, starAt, scoreClass, totalScore, formatTotal, emptyPeriods, computeTenureText, csvEscape, affiliationMatches, clonePeriod } from "../model.js?v=20261202f";
import { snapshotOrAbort, saveState } from "../store.js?v=20261202f";
import { evalStatus, EVAL_STATUS_LABEL, isCurrentUserAdmin } from "../access.js?v=20261202f";
import { esc, showToast, showModal } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { openEntryFor } from "./home.js?v=20261202d";
import { showChoiceModal, diffAndLog, guardedNavigate, renderPeriodButtons, render } from "../main.js?v=20261202f";

/* ---------- ATS評価ダッシュボード ---------- */
const sortState = { col:"code", dir:"asc" };
let dashboardShowInactive = false;
let dashboardFilter = "all";      // all | hall | kitchen
/* ---------- CSVエクスポート共通ヘルパー ---------- */
function downloadCSV(filename, rows){
  const csv = rows.map(row => row.map(csvEscape).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF" + csv], {type:"text/csv;charset=utf-8;"}); // BOM付きでExcelの文字化けを防ぐ
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(()=> URL.revokeObjectURL(url), 1000);
}

/* 画面全体の組み立て(回4の22(2026-12-03)で、長かったこの関数を、画面の区切りごとの関数に分けた。動きは変えていない) */
export function renderDashboard(){
  // 選択中の年度のデータを持たないスタッフがいた場合の保険(通常は発生しない想定だが、
  // 万一データが欠けていた場合にクラッシュせず自動補完する)
  appState.state.staff.forEach(st=>{ if(!st.yearData[appState.selectedYear]) st.yearData[appState.selectedYear] = emptyPeriods(); });

  const wrap = document.createElement("div");
  const titleRow = document.createElement("div");
  titleRow.style.cssText = "display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:14px;";
  const h = document.createElement("h2");
  h.className = "title";
  h.style.marginBottom = "0";
  h.textContent = `ATS評価-全体(${appState.selectedYear}年度)`;
  titleRow.appendChild(h);
  wrap.appendChild(titleRow);
  wrap.appendChild(buildFilterRow());
  const periodRow = renderPeriodButtons(appState.dashboardPeriod, (p)=>{ appState.dashboardPeriod = p; render(); });
  wrap.appendChild(periodRow);

  const filtered = appState.state.staff.filter(st =>
    st.isEvaluatee && affiliationMatches(st.affiliation, dashboardFilter) && (dashboardShowInactive || st.status==="active")
  );
  const sorted = sortStaff(filtered);
  titleRow.appendChild(buildExportButton(sorted));

  const card = document.createElement("div");
  card.className = "card";
  const tableWrap = document.createElement("div");
  tableWrap.className = "table-wrap scroll-y-frozen";
  const table = document.createElement("table");
  table.appendChild(buildTableHead());
  const tbody = document.createElement("tbody");
  sorted.forEach(st=> tbody.appendChild(buildStaffRow(st)));
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  card.appendChild(tableWrap);

  const legend = document.createElement("div");
  legend.className = "legend";
  legend.innerHTML = `
    <span><span class="dot" style="background:var(--green)"></span>星獲得</span>
    <span><span class="dot" style="background:var(--training)"></span>トレーニング中</span>
    <span><span class="dot" style="background:var(--gray-ink)"></span>未経験</span>
    <span><span class="dot" style="background:var(--gold)"></span>満点</span>
  `;
  card.appendChild(legend);
  card.appendChild(buildBulkRow(filtered));

  wrap.appendChild(card);
  return wrap;
}

/* 所属(全て・ホール・キッチン)と「休職・退職者を含める」 */
function buildFilterRow(){
  const filterRow = document.createElement("div");
  filterRow.className = "title-row";
  const filterBtns = document.createElement("div");
  filterBtns.className = "btn-group";
  [{id:"all",label:"全て"},{id:"hall",label:"ホール"},{id:"kitchen",label:"キッチン"}].forEach(f=>{
    const b = document.createElement("button");
    b.textContent = f.label;
    b.className = dashboardFilter===f.id ? "active" : "";
    b.onclick = ()=>{ dashboardFilter = f.id; render(); };
    filterBtns.appendChild(b);
  });
  const inactiveLabel = document.createElement("label");
  inactiveLabel.style.cssText = "display:flex;align-items:center;gap:5px;font-size:12px;color:var(--muted);font-weight:700;margin-left:6px;";
  const inactiveCheck = document.createElement("input");
  inactiveCheck.type = "checkbox";
  inactiveCheck.checked = dashboardShowInactive;
  inactiveCheck.onchange = ()=>{ dashboardShowInactive = inactiveCheck.checked; render(); };
  inactiveLabel.appendChild(inactiveCheck);
  inactiveLabel.appendChild(document.createTextNode("休職・退職者を含める"));
  filterBtns.appendChild(inactiveLabel);
  filterRow.appendChild(filterBtns);
  return filterRow;
}

/* 並べ替え:見出しを押すと、その列で並べ替える(同じ列をもう一度押すと逆順) */
const STRING_KEYS = ["name","employType","affiliation","evaluator","status","self"];
function sortArrow(col){ return sortState.col===col ? (sortState.dir==="asc" ? " ▲" : " ▼") : ""; }
function applySort(col, kind){
  const s = sortState;
  if(s.col===col){ s.dir = s.dir==="asc" ? "desc" : "asc"; }
  else { s.col = col; s.dir = kind==="number" ? "desc" : "asc"; }
  render();
}
function sortStaff(filtered){
  const s = sortState;
  return [...filtered].sort((a,b)=>{
    let va, vb;
    const aPeriod = a.yearData[appState.selectedYear][appState.dashboardPeriod];
    const bPeriod = b.yearData[appState.selectedYear][appState.dashboardPeriod];
    const aScores = aPeriod.scores;
    const bScores = bPeriod.scores;
    if(s.col==="code"){ va = Number(a.code); vb = Number(b.code); }
    else if(s.col==="name"){ va = a.name; vb = b.name; }
    else if(s.col==="employType"){ va = a.employType; vb = b.employType; }
    else if(s.col==="affiliation"){ va = a.affiliation; vb = b.affiliation; }
    else if(s.col==="evaluator"){ va = aPeriod.evaluator || ""; vb = bPeriod.evaluator || ""; }
    else if(s.col==="tenure"){ va = a.hireDate || "9999"; vb = b.hireDate || "9999"; }
    else if(s.col==="bonus"){ va = aPeriod.bonus ?? 0; vb = bPeriod.bonus ?? 0; }
    else if(s.col==="status"){ const o={todo:0,doing:1,done:2,skip:3}; va = o[evalStatus(a, appState.selectedYear, appState.dashboardPeriod)]; vb = o[evalStatus(b, appState.selectedYear, appState.dashboardPeriod)]; }
    else if(s.col==="total"){ va = totalScore(aPeriod); vb = totalScore(bPeriod); }
    else if(s.col==="self"){ va = aPeriod.selfSubmitted ? "1" : "0"; vb = bPeriod.selfSubmitted ? "1" : "0"; }
    else { va = aScores[s.col] ?? 0; vb = bScores[s.col] ?? 0; }
    let cmp;
    if(typeof va === "string"){ cmp = va.localeCompare(vb, "ja"); }
    else { cmp = va - vb; }
    return s.dir==="asc" ? cmp : -cmp;
  });
}

/* 表の見出し(カテゴリの行と、項目の行) */
function buildTableHead(){
  const thead = document.createElement("thead");
  const catRow = document.createElement("tr");
  catRow.className = "cat-row";
  const metaTh = document.createElement("th");
  metaTh.colSpan = 5; metaTh.textContent = "";
  catRow.appendChild(metaTh);
  CATEGORIES.forEach(cat=>{
    const th = document.createElement("th");
    th.colSpan = cat.items.length;
    th.textContent = cat.label;
    catRow.appendChild(th);
  });
  const tailTh = document.createElement("th");
  tailTh.colSpan = 5; tailTh.textContent = "";
  catRow.appendChild(tailTh);
  thead.appendChild(catRow);

  const headRow = document.createElement("tr");
  // よく見る情報(氏名・状態・合計)を左に寄せ、氏名は横スクロールしても固定する
  const addHeadCols = (cols)=> cols.forEach(mc=>{
    const th = document.createElement("th");
    th.className = mc.key==="name" ? "name-col" : "";
    th.style.cursor = "pointer";
    th.textContent = mc.label + sortArrow(mc.key);
    th.onclick = ()=> applySort(mc.key, STRING_KEYS.includes(mc.key) ? "string" : "number");
    headRow.appendChild(th);
  });
  addHeadCols([{key:"name", label:"氏名"}, {key:"status", label:"状態"}, {key:"self", label:"自己評価"}, {key:"total", label:"合計点数"}, {key:"bonus", label:"加点"}]);
  ALL_ITEMS.forEach(it=>{
    const th = document.createElement("th");
    th.title = `${it.name}(0〜${it.max}点)`;
    th.style.cursor = "pointer";
    th.textContent = it.name + sortArrow(it.name);
    th.onclick = ()=> applySort(it.name, "number");
    headRow.appendChild(th);
  });
  addHeadCols([
    {key:"code", label:"社員CD"}, {key:"employType", label:"雇用区分"},
    {key:"affiliation", label:"所属"}, {key:"tenure", label:"勤続"}, {key:"evaluator", label:"評価者"},
  ]);
  thead.appendChild(headRow);
  return thead;
}

/* 表の1人分の行。名前を押すと、その人のこの時期の評価入力へ移る(一覧から探し直さなくて済むように) */
const affClass = (aff)=> aff==="ホール" ? "hall" : aff==="キッチン" ? "kitchen" : "both";
function buildStaffRow(st){
  const period = st.yearData[appState.selectedYear][appState.dashboardPeriod];
  const scores = period.scores;
  const tr = document.createElement("tr");
  const stt = evalStatus(st, appState.selectedYear, appState.dashboardPeriod);
  tr.innerHTML = `
      <td class="name-col sm-sticky">${esc(st.name)}</td>
      <td><span class="st-chip ${stt}">${EVAL_STATUS_LABEL[stt]}</span></td>
      <td><span class="self-chip${period.selfSubmitted?" on":""}">${period.selfSubmitted ? "済" : "未"}</span></td>
      <td style="font-weight:800;color:${period.exempt ? "var(--gray-ink)" : "var(--ember-dark)"};">${formatTotal(period)}</td>
      <td>${period.bonus ?? 0}</td>
      ${ALL_ITEMS.map(it=>{
        const v = scores[it.name] ?? 0;
        const cls = scoreClass(v, it.max);
        return `<td><span class="score-cell ${cls}">${v}/${it.max}</span></td>`;
      }).join("")}
      <td>${esc(st.code)}</td>
      <td>${esc(st.employType)}</td>
      <td><span class="aff-chip ${affClass(st.affiliation)}">${esc(st.affiliation)}</span></td>
      <td style="color:var(--muted);font-size:11px;">${computeTenureText(st.hireDate)}</td>
      <td>${esc(period.evaluator || "-")}</td>
    `;
  const nameTd = tr.querySelector(".name-col");
  nameTd.style.cssText += "cursor:pointer;color:var(--ember-dark);text-decoration:underline;text-underline-offset:3px;";
  nameTd.title = "評価入力を開く";
  nameTd.onclick = ()=>{
    if(!isCurrentUserAdmin() && st.name === appState.currentPersonName){ showToast("自分自身の評価は入力できません"); return; }
    guardedNavigate(()=> openEntryFor(st.id, appState.dashboardPeriod));
  };
  return tr;
}

/* 「CSVエクスポート」のボタン。CSVは2つの形式から選ぶ。
   既存点数形式:点数をそのまま出す(以前からの形式)。
   本部提出形式:各項目を★が付くかどうかの1/0で出す(満点3点以上の項目は3点以上、満点1点の項目は1点で1)。
   ★の判定は画面の★・合計点数と同じ starAt を使うので、1の数+加点が合計点数と一致する */
function buildExportButton(sorted){
  const exportBtn = document.createElement("button");
  exportBtn.textContent = "CSVエクスポート";
  exportBtn.style.cssText = "background:#fff;border:1px solid var(--ember);color:var(--ember-dark);border-radius:20px;padding:6px 16px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;";
  exportBtn.onclick = ()=> showChoiceModal(
    `${appState.selectedYear}年度 ${periodName(appState.dashboardPeriod)}の一覧(今の絞り込みと並び順)を、どちらの形式で出しますか?\n\n・既存点数形式:点数をそのまま出します\n・本部提出形式:★が付く点数を1、それ以外を0で出します`,
    [
      {label:"既存点数形式でエクスポート", onClick: ()=> exportCSV(sorted, false)},
      {label:"本部提出形式でエクスポート", onClick: ()=> exportCSV(sorted, true)},
    ]
  );
  exportBtn.style.marginLeft = "auto";
  return exportBtn;
}
function exportCSV(sorted, hq){
  const header = ["氏名","状態","自己評価","合計点数","加点", ...ALL_ITEMS.map(it=>it.name), "社員CD","雇用区分","所属","勤続","評価者"];
  const rows = [header];
  sorted.forEach(st=>{
    const period = st.yearData[appState.selectedYear][appState.dashboardPeriod];
    rows.push([
      st.name, EVAL_STATUS_LABEL[evalStatus(st, appState.selectedYear, appState.dashboardPeriod)], period.selfSubmitted ? "提出済み" : "未提出", formatTotal(period), period.bonus ?? 0,
      ...ALL_ITEMS.map(it=>{
        const v = period.scores[it.name] ?? 0;
        return hq ? (v >= starAt(it.max) ? 1 : 0) : v;
      }),
      st.code, st.employType, st.affiliation, computeTenureText(st.hireDate), period.evaluator || "",
    ]);
  });
  downloadCSV(`ATS評価_${hq ? "本部提出形式" : "既存点数形式"}_${appState.selectedYear}年度_${periodName(appState.dashboardPeriod)}.csv`, rows);
}

/* 表の下の行:人数の内訳と、一括確定・確定の一括解除(管理者だけ) */
function buildBulkRow(filtered){
  const bulkRow = document.createElement("div");
  bulkRow.style.cssText = "margin-top:14px;padding-top:14px;border-top:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;";
  // 一括確定の対象は「入力済み・未確定」の人だけ。未入力の人を確定すると0点のままロックされてしまうため除外する
  const statusOf = st => evalStatus(st, appState.selectedYear, appState.dashboardPeriod);
  const readyToConfirm = filtered.filter(st => statusOf(st)==="doing");
  const notEntered = filtered.filter(st => statusOf(st)==="todo");
  const unconfirmedCount = readyToConfirm.length;
  const bulkInfo = document.createElement("span");
  bulkInfo.style.cssText = "font-size:12px;color:var(--muted);";
  bulkInfo.textContent = `表示中${filtered.length}名のうち、入力済み・未確定${readyToConfirm.length}名、未入力${notEntered.length}名`;
  bulkRow.appendChild(bulkInfo);
  if(unconfirmedCount > 0 && isCurrentUserAdmin()){
    const bulkBtn = document.createElement("button");
    bulkBtn.className = "primary";
    bulkBtn.style.background = "var(--charcoal)";
    bulkBtn.textContent = `入力済みの${unconfirmedCount}名を一括確定`;
    bulkBtn.onclick = ()=>{
      showModal(`入力済みで未確定の${unconfirmedCount}名を、${appState.selectedYear}年度 ${periodFull(appState.dashboardPeriod)}として確定します。${notEntered.length ? `\n未入力の${notEntered.length}名は確定されません。` : ""}よろしいですか?`,
        ()=> setConfirmedAll(readyToConfirm, true, "一括確定の前"), {confirmLabel:"一括確定する"});
    };
    bulkRow.appendChild(bulkBtn);
  }
  // 確定の一括解除(確定済みの人をまとめて編集できる状態に戻す)
  const confirmedList = filtered.filter(st => statusOf(st)==="done");
  if(confirmedList.length > 0 && isCurrentUserAdmin()){
    const unBtn = document.createElement("button");
    unBtn.className = "btn-ghost";
    unBtn.textContent = `確定済みの${confirmedList.length}名の確定を解除`;
    unBtn.onclick = ()=>{
      showModal(`表示中の確定済み${confirmedList.length}名の確定を解除し、編集できる状態に戻します(点数はそのまま残ります)。よろしいですか?`,
        ()=> setConfirmedAll(confirmedList, false, "確定の一括解除の前"), {confirmLabel:"確定を解除する"});
    };
    bulkRow.appendChild(unBtn);
  }
  return bulkRow;
}

/* 一括確定(confirmed が true)と確定の一括解除(false)。先にバックアップを取り、取れなければやめる。
   すでにその状態の人は飛ばす(分ける前と同じ) */
async function setConfirmedAll(list, confirmed, snapshotLabel){
  if(!(await snapshotOrAbort(`${snapshotLabel}(${appState.selectedYear}年度 ${periodName(appState.dashboardPeriod)})`))) return;
  list.forEach(st=>{
    const pd = st.yearData[appState.selectedYear][appState.dashboardPeriod];
    if(!!pd.confirmed !== confirmed){
      const before = clonePeriod(pd);
      pd.confirmed = confirmed;
      diffAndLog(st, appState.selectedYear, appState.dashboardPeriod, before, pd);
    }
  });
  saveState();
  render();
}

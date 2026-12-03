/* 目標・教育の画面(リファクタリング回4の8。2026-12-02 に js/main.js からそのまま移した)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("goal.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { periodName, emptyPeriods } from "../model.js?v=20261202f";
import { currentStaffObj } from "../access.js?v=20261202f";
import { esc } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { renderPeriodButtons, previousPeriodRef, render, buildStaffSearchInput, renderGrowthNotes, freshNoteIds, assigneeNoteNews, markSeen } from "../main.js?v=20261202f";

/* ============================== 目標・教育 ============================== */
export function renderGoalTraining(){
  const wrap = document.createElement("div");
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = `目標・教育(${appState.selectedYear}年度)`;
  wrap.appendChild(h);

  const card = document.createElement("div");
  card.className = "card no-print";
  const picker = document.createElement("div");
  picker.className = "staff-picker";
  picker.innerHTML = `<label>対象スタッフ</label>`;
  const visibleStaff = appState.state.staff.filter(s => s.isEvaluatee && (appState.entryShowInactive || s.status==="active"));
  if(!appState.entrySelectedId || !visibleStaff.some(s=>s.id===appState.entrySelectedId)) appState.entrySelectedId = visibleStaff[0]?.id;
  picker.appendChild(buildStaffSearchInput(visibleStaff, appState.entrySelectedId, (id)=>{ appState.entrySelectedId = id; render(); }));
  card.appendChild(picker);
  // 担当の人からの新しいメッセージがあれば、その人へすぐ移れるようにする
  const others = new Map();
  assigneeNoteNews(currentStaffObj()).forEach(({staff})=>{ if(staff.id !== appState.entrySelectedId) others.set(staff.id, {staff, count: (others.get(staff.id)?.count || 0) + 1}); });
  if(others.size){
    const newsRow = document.createElement("div");
    newsRow.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:10px;font-size:12px;color:var(--muted);font-weight:700;";
    newsRow.innerHTML = `<span class="new-tag">NEW</span>新しいメッセージ:`;
    others.forEach(({staff, count})=>{
      const b = document.createElement("button");
      b.className = "btn-ghost";
      b.style.cssText = "padding:3px 10px;font-size:12px;";
      b.textContent = `${staff.name}(${count})`;
      b.onclick = ()=>{ appState.entrySelectedId = staff.id; render(); };
      newsRow.appendChild(b);
    });
    card.appendChild(newsRow);
  }
  wrap.appendChild(card);

  const staffObj = appState.state.staff.find(s=>s.id===appState.entrySelectedId);
  if(!staffObj){ return wrap; }
  if(!staffObj.yearData[appState.selectedYear]) staffObj.yearData[appState.selectedYear] = emptyPeriods();

  wrap.appendChild(renderPeriodButtons(appState.goalTrainingPeriod, (p)=>{ appState.goalTrainingPeriod = p; render(); }));

  // 目標は「設定した期間の次の期間に対する目標」として扱うため、1つ前の期間の値を見る
  const prevRef = previousPeriodRef(appState.selectedYear, appState.goalTrainingPeriod);
  const prevPd = prevRef ? staffObj.yearData[prevRef.fiscalYear]?.[prevRef.period] : null;

  const goalCard = document.createElement("div");
  goalCard.className = "card";
  goalCard.innerHTML = `
    <div style="font-weight:800;font-size:14px;margin-bottom:10px;">${periodName(appState.goalTrainingPeriod)}に向けた目標</div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;">
      <div>
        <div style="font-size:12px;color:var(--muted);font-weight:700;margin-bottom:4px;">本人の目標宣言</div>
        <div style="font-size:14px;font-weight:700;white-space:pre-wrap;">${prevPd?.selfGoal ? esc(prevPd.selfGoal) : "(未設定)"}</div>
      </div>
      <div>
        <div style="font-size:12px;color:var(--muted);font-weight:700;margin-bottom:4px;">評価者の目標設定</div>
        <div style="font-size:14px;font-weight:700;white-space:pre-wrap;">${prevPd?.evaluatorGoal ? esc(prevPd.evaluatorGoal) : "(未設定)"}</div>
      </div>
    </div>
  `;
  wrap.appendChild(goalCard);

  // 担当の評価者が開いたら、この人からの新しいメッセージを既読にする(開いている間はNEWを残す)
  const me = currentStaffObj();
  assigneeNoteNews(me).filter(x=> x.staff.id === staffObj.id).forEach(({note})=>{ freshNoteIds.add(note.id); markSeen("notes", note.id, 1); });
  wrap.appendChild(renderGrowthNotes(staffObj, {fresh: freshNoteIds}));

  return wrap;
}

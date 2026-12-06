/* ホーム画面(リファクタリング回4の6。2026-12-02 に js/main.js からそのまま移した)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("home.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { periodName, periodFull, emptyPeriods } from "../model.js?v=20261202f";
import { currentStaffObj, evaluatorCandidates, assignedEvaluatorOf, activeEvaluatees, assigneesOf, evalStatus, EVAL_STATUS_LABEL, isCurrentUserAdmin } from "../access.js?v=20261202f";
import { esc } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { guardedNavigate, ADMIN_TABS, GENERAL_TABS, renderPeriodButtons, render, resultNews, unseenNotes, assigneeNoteNews, selfNews } from "../main.js?v=20261202i";

/* ============================== ホーム画面 ============================== */
function menuGrid(items){
  const grid = document.createElement("div");
  grid.className = "menu-grid";
  items.forEach(it=>{
    const b = document.createElement("button");
    b.className = "menu-tile";
    b.innerHTML = `<span class="t">${it.label}</span><span class="d">${it.desc}</span>`;
    b.onclick = ()=> guardedNavigate(()=>{ appState.editingForm = false; appState.activeTab = it.id; render(); });
    grid.appendChild(b);
  });
  return grid;
}
function openChatFor(staffId){
  appState.editingForm = false;
  appState.entrySelectedId = staffId;
  appState.activeTab = "goalTraining";
  render();
  window.scrollTo(0,0);
}
export function openEntryFor(staffId, period){
  appState.editingForm = false;
  appState.entrySelectedId = staffId;
  appState.entrySelectedPeriod = period;
  appState.activeTab = "entry";
  render();
  window.scrollTo(0,0);
}
function todoRow(staffObj, status, onClick, label, extra){
  const b = document.createElement("button");
  b.className = "todo-row";
  b.innerHTML = `<span class="nm">${esc(staffObj.name)}</span>${extra||""}<span class="st-chip ${status}">${label || EVAL_STATUS_LABEL[status]}</span><span class="arrow">›</span>`;
  b.onclick = onClick;
  return b;
}
function homeTitle(text){
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = text;
  return h;
}
const ADMIN_MENU_DESC = {
  dashboard:"全員の点数と確定状況を一覧で見る", personal:"1人の推移とグラフを見る", entry:"点数・コメント・目標をつける",
  goalTraining:"目標とチャットを見る・書く", analysis:"勤続と達成率・★保持者を分析", shifts:"日別シフトの取り込み",
  staffAdmin:"スタッフ・評価者・担当の管理", guideline:"評価の基準とルール", history:"誰がいつ何を変えたか",
};
const GENERAL_MENU_DESC = {
  myPage:"評価結果の確認と次回の目標", mySelfEval:"自分で自分を評価する", myNotes:"気づいたことを記録する", guideline:"評価の基準",
};

/* 画面全体の組み立て(回4の28(2026-12-03)で、長かったこの関数を、カードごとの関数に分けた。動きは変えていない) */
export function renderHomeAdmin(){
  const wrap = document.createElement("div");
  const me = currentStaffObj();
  wrap.appendChild(homeTitle(`ホーム(${appState.selectedYear}年度)`));
  wrap.appendChild(renderPeriodButtons(appState.homePeriod, (p)=>{ appState.homePeriod = p; render(); }));

  // 自分の担当(評価者の場合)
  const myAssignees = me ? assigneesOf(me.id) : [];
  if(me && (me.isEvaluator || myAssignees.length)){
    wrap.appendChild(buildMyAssigneesCard(me, myAssignees));
  }
  // 全体の進み具合(管理者)
  if(isCurrentUserAdmin()){
    wrap.appendChild(buildOverallProgressCard());
  }
  wrap.appendChild(buildAdminMenuCard());
  return wrap;
}

/* 「あなたの担当」のカード(評価者・担当がいる人):残りの人数、新しいメッセージ、状態ごとの一覧 */
function buildMyAssigneesCard(me, myAssignees){
  const mine = myAssignees;
  const card = document.createElement("div");
  card.className = "card";
  const byStatus = {todo:[], doing:[], done:[], skip:[]};
  mine.forEach(s=> byStatus[evalStatus(s, appState.selectedYear, appState.homePeriod)].push(s));
  const canConfirm = isCurrentUserAdmin(); // 確定できない評価者は、入力が済めば自分のやることは完了
  const remaining = byStatus.todo.length + (canConfirm ? byStatus.doing.length : 0);
  const newSelf = new Set(selfNews(me, appState.selectedYear, appState.homePeriod).map(s=>s.id));
  const submittedCount = mine.filter(s=> s.yearData?.[appState.selectedYear]?.[appState.homePeriod]?.selfSubmitted).length;
  // 自己評価の提出状況(出した・まだ)と、新しく出た人のNEW
  const selfExtra = s=>{
    const on = !!s.yearData?.[appState.selectedYear]?.[appState.homePeriod]?.selfSubmitted;
    return (newSelf.has(s.id) ? `<span class="new-tag">NEW</span>` : "") + `<span class="self-chip${on?" on":""}">${on ? "自己評価 済" : "自己評価 未"}</span>`;
  };
  card.innerHTML = `<div class="home-card-title">あなたの担当(${periodName(appState.homePeriod)})</div>
      <div class="home-card-sub">${mine.length===0 ? "担当が割り当てられていません。" : remaining===0 ? (canConfirm ? `担当${mine.length}人の評価はすべて確定しています。` : `担当${mine.length}人の入力はすべて終わっています。確定は管理者が行います。`) : `担当${mine.length}人のうち、残り${remaining}人です。`}${mine.length ? ` 自己評価の提出は${submittedCount}/${mine.length}人です。` : ""}${newSelf.size ? `<br><strong style="color:#B23A2E;">新しく自己評価を出した人が${newSelf.size}人います。</strong>` : ""}</div>`;
  // 担当の人からの新しいチャット(押すと目標・教育のチャットを開く)
  const chatNews = assigneeNoteNews(me);
  if(chatNews.length){
    const head = document.createElement("div");
    head.className = "todo-group-head";
    head.textContent = `新しいメッセージ(${chatNews.length}件)`;
    card.appendChild(head);
    const byStaff = new Map();
    chatNews.forEach(({staff})=> byStaff.set(staff.id, {staff, count: (byStaff.get(staff.id)?.count || 0) + 1}));
    byStaff.forEach(({staff, count})=> card.appendChild(todoRow(staff, "doing", ()=> guardedNavigate(()=> openChatFor(staff.id)), `${count}件`, `<span class="new-tag">NEW</span>`)));
  }
  const groups = canConfirm ? [["todo","未入力"], ["doing","入力中・確定待ち"]] : [["todo","未入力"]];
  groups.forEach(([key,label])=>{
    if(byStatus[key].length===0) return;
    const head = document.createElement("div");
    head.className = "todo-group-head";
    head.textContent = `${label}(${byStatus[key].length})`;
    card.appendChild(head);
    byStatus[key].forEach(s=> card.appendChild(todoRow(s, key, ()=>openEntryFor(s.id, appState.homePeriod), null, selfExtra(s))));
  });
  const doneList = canConfirm ? [...byStatus.done, ...byStatus.skip] : [...byStatus.doing, ...byStatus.done, ...byStatus.skip];
  if(doneList.length){
    const det = document.createElement("details");
    if(doneList.some(s=> newSelf.has(s.id))) det.open = true; // 入力済みの人が自己評価を出し直したときも見落とさない
    det.innerHTML = `<summary class="todo-group-head" style="cursor:pointer;">${canConfirm ? "確定済み・対象外" : "入力済み・確定済み"}(${doneList.length})</summary>`;
    doneList.forEach(s=>{
      const st = evalStatus(s, appState.selectedYear, appState.homePeriod);
      det.appendChild(todoRow(s, st==="doing" ? "done" : st, ()=>openEntryFor(s.id, appState.homePeriod), st==="doing" ? "入力済み" : null, selfExtra(s)));
    });
    card.appendChild(det);
  }
  return card;
}

/* 「全体の進み具合」のカード(管理者):確定の割合、評価者ごとの状況、担当が決まっていない人 */
function buildOverallProgressCard(){
  const card = document.createElement("div");
  card.className = "card";
  const all = activeEvaluatees();
  const doneCount = all.filter(s=>["done","skip"].includes(evalStatus(s, appState.selectedYear, appState.homePeriod))).length;
  const pct = all.length ? Math.round(doneCount/all.length*100) : 0;
  card.innerHTML = `<div class="home-card-title">全体の進み具合(${periodName(appState.homePeriod)})</div>
      <div style="font-size:13px;font-weight:700;">確定 ${doneCount} / ${all.length}人</div>
      <div class="progress-bar"><div style="width:${pct}%"></div></div>`;

  const evaluators = evaluatorCandidates();
  evaluators.forEach(ev=>{
    const list = assigneesOf(ev.id);
    if(list.length===0) return;
    const st = list.map(s=>evalStatus(s, appState.selectedYear, appState.homePeriod));
    const n = k => st.filter(x=>x===k).length;
    const row = document.createElement("div");
    row.className = "assign-row";
    row.innerHTML = `<div class="nm">${esc(ev.name)}</div>
        <span class="st-chip todo" style="${n("todo")?"":"visibility:hidden"}">未入力 ${n("todo")}</span>
        <span class="st-chip doing" style="${n("doing")?"":"visibility:hidden"}">入力中 ${n("doing")}</span>
        <span class="st-chip done">確定 ${n("done")+n("skip")}/${list.length}</span>`;
    card.appendChild(row);
  });

  const unassigned = all.filter(s=>!assignedEvaluatorOf(s));
  if(unassigned.length){
    const task = document.createElement("div");
    task.className = "home-task";
    task.style.marginTop = "12px";
    task.innerHTML = `<div class="msg">評価担当が決まっていない人が${unassigned.length}人います</div>`;
    const go = document.createElement("button");
    go.className = "btn-ghost";
    go.textContent = "担当を割り当てる";
    go.onclick = ()=>{ appState.activeTab = "staffAdmin"; render(); };
    task.appendChild(go);
    card.appendChild(task);
  }
  return card;
}

/* 「メニュー」のカード(ホーム以外のタブへの入り口と、その説明) */
function buildAdminMenuCard(){
  const menuCard = document.createElement("div");
  menuCard.className = "card";
  menuCard.innerHTML = `<div class="home-card-title" style="margin-bottom:12px;">メニュー</div>`;
  menuCard.appendChild(menuGrid(ADMIN_TABS.filter(t=>t.id!=="home").map(t=>({id:t.id, label:t.label, desc:ADMIN_MENU_DESC[t.id]||""}))));
  return menuCard;
}

export function renderHomeGeneral(){
  const wrap = document.createElement("div");
  const me = currentStaffObj();
  if(!me){
    wrap.innerHTML = `<div class="card"><div class="empty">ログイン中のスタッフ情報が見つかりませんでした。</div></div>`;
    return wrap;
  }
  wrap.appendChild(homeTitle(`${me.name}さん、おつかれさまです`));

  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div class="home-card-title" style="margin-bottom:12px;">やること(${appState.selectedYear}年度 ${periodName(appState.homePeriod)})</div>`;
  const addTask = (msg, btnLabel, onClick, done)=>{
    const task = document.createElement("div");
    task.className = "home-task" + (done ? " done" : "");
    task.innerHTML = `<div class="msg">${msg}</div>`;
    if(btnLabel){
      const b = document.createElement("button");
      b.className = "primary";
      b.textContent = btnLabel;
      b.onclick = onClick;
      task.appendChild(b);
    }
    card.appendChild(task);
  };
  if(!me.yearData[appState.selectedYear]) me.yearData[appState.selectedYear] = emptyPeriods();
  const pd = me.yearData[appState.selectedYear][appState.homePeriod];
  if(!me.isEvaluatee){
    addTask("評価の対象外のため、やることはありません", null, null, true);
  } else if(pd.exempt){
    addTask(`${periodName(appState.homePeriod)}は評価の対象外です`, null, null, true);
  } else if(!pd.selfSubmitted){
    addTask(`${periodFull(appState.homePeriod)}の自己評価がまだです`, "自己評価をする", ()=>{ appState.mySelfPeriod = appState.homePeriod; appState.mySelfStep = 0; appState.activeTab = "mySelfEval"; render(); });
  } else if(!pd.confirmed){
    addTask("自己評価は提出済みです。評価者の確定を待っています", null, null, true);
  } else if(resultNews(me, appState.selectedYear)[appState.homePeriod]){
    const upd = resultNews(me, appState.selectedYear)[appState.homePeriod] === "updated";
    addTask(`<span class="new-tag${upd?" upd":""}">${upd?"更新":"NEW"}</span> ${periodName(appState.homePeriod)}の${upd ? "結果が更新されました" : "結果が出ました"}`, "結果を見る", ()=>{ appState.myPagePeriod = appState.homePeriod; appState.activeTab = "myPage"; render(); });
  } else if(!(pd.selfGoal||"").trim()){
    addTask(`${periodName(appState.homePeriod)}の結果が出ました。確認して次回の目標を立てましょう`, "結果を見る", ()=>{ appState.myPagePeriod = appState.homePeriod; appState.activeTab = "myPage"; render(); });
  } else {
    addTask(`${periodName(appState.homePeriod)}はすべて完了しています`, "結果を見る", ()=>{ appState.myPagePeriod = appState.homePeriod; appState.activeTab = "myPage"; render(); }, true);
  }
  // 今見ている時期以外で出た結果・新しいメモも、ここで知らせる
  const otherNews = Object.keys(resultNews(me, appState.selectedYear)).filter(p=> p !== appState.homePeriod);
  otherNews.forEach(p=>{
    const upd = resultNews(me, appState.selectedYear)[p] === "updated";
    addTask(`<span class="new-tag${upd?" upd":""}">${upd?"更新":"NEW"}</span> ${periodName(p)}の${upd ? "結果が更新されました" : "結果が出ました"}`, "結果を見る", ()=>{ appState.myPagePeriod = p; appState.activeTab = "myPage"; render(); });
  });
  const nn = unseenNotes(me).length;
  if(nn) addTask(`<span class="new-tag">NEW</span> 新しいメッセージが${nn}件あります`, "チャットを見る", ()=>{ appState.activeTab = "myNotes"; render(); });
  wrap.appendChild(card);

  const menuCard = document.createElement("div");
  menuCard.className = "card";
  menuCard.innerHTML = `<div class="home-card-title" style="margin-bottom:12px;">メニュー</div>`;
  menuCard.appendChild(menuGrid(GENERAL_TABS.filter(t=>t.id!=="home").map(t=>({id:t.id, label:t.label, desc:GENERAL_MENU_DESC[t.id]||""}))));
  wrap.appendChild(menuCard);
  return wrap;
}

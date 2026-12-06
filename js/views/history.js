/* 変更履歴の画面(リファクタリング回4の3。2026-12-02 に js/main.js からそのまま移した)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("history.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { get } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { PERIOD_INFO, periodName } from "../model.js?v=20261202f";
import { historyArchiveRef } from "../store.js?v=20261202f";
import { appState } from "../app-state.js?v=20261202d";
import { render } from "../main.js?v=20261202i";

/* ============================== 変更履歴 ============================== */
export function renderHistory(){
  const wrap = document.createElement("div");
  const titleRow = document.createElement("div");
  titleRow.className = "title-row";
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "変更履歴";
  titleRow.appendChild(h);
  /* 変更履歴は「誰がいつ何を変えたか」の記録なので、画面からは消せないようにしている(2026-12 利用者の決定)。
     1年より前の分は archiveOldHistory が保管分へ移すので、たまり続けて重くなることはない */
  wrap.appendChild(titleRow);

  const card = document.createElement("div");
  card.className = "card";

  if(!appState.state.history || appState.state.history.length===0){
    card.innerHTML = `<div style="color:var(--muted);font-size:13.5px;padding:20px 4px;text-align:center;">まだ変更履歴はありません。評価入力タブで保存・確定・編集を行うと、ここに記録されます。</div>`;
    wrap.appendChild(card);
    return wrap;
  }

  const tableWrap = document.createElement("div");
  tableWrap.className = "table-wrap";
  const table = document.createElement("table");
  table.innerHTML = `
    <thead><tr>
      <th>日時</th><th>操作者</th><th class="name-col">スタッフ</th><th>年度</th><th>評価時期</th><th>項目</th><th>変更前</th><th></th><th>変更後</th>
    </tr></thead>
  `;
  const tbody = document.createElement("tbody");
  appState.state.history.slice(0, 300).forEach(en=>{
    const tr = document.createElement("tr");
    const dt = new Date(en.ts).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});

    const cells = [
      {text: dt, style:"color:var(--muted);font-size:11px;"},
      {text: en.user, style:""},
      {text: en.staffName, className:"name-col", style:""},
      {text: en.year || "-", style:""},
      {text: PERIOD_INFO[en.period] ? periodName(en.period) : (en.period || "-"), style:""},
      {text: en.field, style:"font-weight:700;"},
      {text: en.oldValue, style:""},
      {text: "→", style:"color:var(--muted);"},
      {text: en.newValue, style:"font-weight:800;color:var(--ember-dark);"},
    ];
    cells.forEach(c=>{
      const td = document.createElement("td");
      if(c.className) td.className = c.className;
      td.style.cssText = c.style;
      td.textContent = c.text;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  card.appendChild(tableWrap);
  if(appState.state.history.length > 300){
    const note = document.createElement("div");
    note.style.cssText = "margin-top:10px;font-size:12px;color:var(--muted);";
    note.textContent = `直近300件を表示しています(全${appState.state.history.length}件)。`;
    card.appendChild(note);
  }
  wrap.appendChild(card);
  wrap.appendChild(renderHistoryArchiveCard());
  return wrap;
}
/* 1年より前の変更履歴(保管分)。見たいときだけ年を選んで読み込む。閲覧のみ */
let historyArchiveYears = null;   // 保管されている年の一覧
let historyArchiveOpen = null;    // 表示中の年
let historyArchiveCache = {};     // {年: 履歴の配列}
function renderHistoryArchiveCard(){
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div class="home-card-title">1年より前の変更履歴</div><div class="home-card-sub">1年より前の履歴は、画面を軽くするため別に保管しています。見たい年を選ぶと読み込みます。</div>`;
  if(historyArchiveYears === null){
    const b = document.createElement("button");
    b.className = "btn-ghost"; b.textContent = "保管されている年を確認";
    b.onclick = ()=>{ get(historyArchiveRef()).then(s=>{ const v = s.val() || {}; historyArchiveYears = Object.keys(v).sort().reverse(); Object.entries(v).forEach(([y,l])=>{ historyArchiveCache[y] = Array.isArray(l) ? l : []; }); render(); }); };
    card.appendChild(b);
    return card;
  }
  if(historyArchiveYears.length===0){ card.insertAdjacentHTML("beforeend", `<div class="empty">保管されている履歴はありません</div>`); return card; }
  const row = document.createElement("div");
  row.className = "btn-group";
  historyArchiveYears.forEach(y=>{
    const b = document.createElement("button");
    b.textContent = `${y}年(${historyArchiveCache[y]?.length ?? 0}件)`;
    b.className = historyArchiveOpen===y ? "active" : "";
    b.onclick = ()=>{ historyArchiveOpen = historyArchiveOpen===y ? null : y; render(); };
    row.appendChild(b);
  });
  card.appendChild(row);
  if(historyArchiveOpen){
    const list = historyArchiveCache[historyArchiveOpen] || [];
    const tw = document.createElement("div");
    tw.className = "table-wrap"; tw.style.marginTop = "12px";
    const table = document.createElement("table");
    table.innerHTML = `<thead><tr><th>日時</th><th>操作者</th><th class="name-col">スタッフ</th><th>年度</th><th>評価時期</th><th>項目</th><th>変更前</th><th></th><th>変更後</th></tr></thead>`;
    const tb = document.createElement("tbody");
    list.forEach(en=>{
      const tr = document.createElement("tr");
      [new Date(en.ts).toLocaleString("ja-JP",{year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}), en.user, en.staffName, en.year || "-",
       PERIOD_INFO[en.period] ? periodName(en.period) : (en.period || "-"), en.field, en.oldValue, "→", en.newValue].forEach((v,i)=>{
        const td = document.createElement("td");
        if(i===2) td.className = "name-col";
        td.textContent = v ?? "";
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    table.appendChild(tb); tw.appendChild(table); card.appendChild(tw);
  }
  return card;
}

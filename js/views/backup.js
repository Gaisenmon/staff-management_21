/* バックアップの一覧と復元(管理者のみ。スタッフマスタの中に出る)(リファクタリング回4の7。2026-12-02 に js/main.js からそのまま移した)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("backup.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す)
   このファイルの中で、stores/.../ats/deletedStaff/{id}・meta/years のパスを直接組み立てている(store.js の外にあるパス)。パスを変える前に利用者の承認を得る */
import { ref, set, get } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { toRecord, staffArrayFromMap, normalizeLegacyStaff } from "../model.js?v=20261202f";
import { db, STORE_ID } from "../firebase.js?v=20261202d";
import { staffRootRef, BACKUP_KEEP_DAYS, backupRef, backupIndexRef, snapshotOrAbort, migrateCoreState, saveState } from "../store.js?v=20261202f";
import { esc, showToast, showModal, clearDirty } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { logGenericChange, render, editSnapshots } from "../main.js?v=20261202h";

/* ---------- バックアップからの復元(管理者のみ) ---------- */
let backupIndexCache = null;   // {key: meta}
let backupOpenKey = null;      // 中身を開いているバックアップ
let backupDetailCache = {};    // {key: {staff, years}}
function loadBackupIndex(){
  get(backupIndexRef()).then(s=>{ backupIndexCache = s.val() || {}; render(); })
    .catch(()=>{ backupIndexCache = {}; render(); });
}
function fmtBackupTime(iso){
  const d = new Date(iso);
  return isNaN(d) ? "-" : d.toLocaleString("ja-JP", {month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit"});
}
export function renderBackupCard(){
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div class="home-card-title">バックアップ</div>
    <div class="home-card-sub">毎日1回と、スタッフ削除・年度移行・一括確定の直前に自動で保存されます(${BACKUP_KEEP_DAYS}日分)。間違えて消した人だけを戻すことも、データ全体をその時点に戻すこともできます。</div>`;
  if(backupIndexCache === null){ loadBackupIndex(); card.insertAdjacentHTML("beforeend", `<div class="empty">読み込み中...</div>`); return card; }
  const entries = Object.entries(backupIndexCache).filter(([,v])=>v && v.ts).sort((a,b)=> b[1].ts.localeCompare(a[1].ts));
  const reload = document.createElement("button");
  reload.className = "btn-ghost"; reload.textContent = "一覧を更新"; reload.style.marginBottom = "8px";
  reload.onclick = ()=>{ backupIndexCache = null; backupDetailCache = {}; render(); };
  card.appendChild(reload);
  if(entries.length===0){ card.insertAdjacentHTML("beforeend", `<div class="empty">まだバックアップはありません</div>`); return card; }
  entries.forEach(([key, meta])=>{
    const row = document.createElement("div");
    row.className = "assign-row";
    row.innerHTML = `<div class="nm">${fmtBackupTime(meta.ts)}<div style="font-size:11.5px;color:var(--muted);font-weight:700;">${esc(meta.reason||"")}${meta.by ? ` ・ ${esc(meta.by)}` : ""} ・ ${meta.staffCount ?? "-"}人</div></div>`;
    const openBtn = document.createElement("button");
    openBtn.className = "btn-ghost";
    openBtn.textContent = backupOpenKey===key ? "閉じる" : "中身を見る";
    openBtn.onclick = ()=>{ backupOpenKey = backupOpenKey===key ? null : key; render(); };
    row.appendChild(openBtn);
    card.appendChild(row);
    if(backupOpenKey===key) card.appendChild(renderBackupDetail(key, meta));
  });
  return card;
}
function renderBackupDetail(key, meta){
  const box = document.createElement("div");
  box.style.cssText = "background:var(--cream);border:1px solid var(--line);border-radius:10px;padding:12px;margin:6px 0 10px;";
  const data = backupDetailCache[key];
  if(!data){
    box.innerHTML = `<div class="empty">読み込み中...</div>`;
    get(backupRef(key)).then(s=>{ backupDetailCache[key] = s.val() || {staff:[], years:[]}; render(); });
    return box;
  }
  const bStaff = Array.isArray(data.staff) ? data.staff : [];
  const nowIds = new Set(appState.state.staff.map(s=>String(s.id)));
  const missing = bStaff.filter(s=> s && !nowIds.has(String(s.id)));
  box.innerHTML = `<div style="font-weight:800;font-size:13px;margin-bottom:6px;">今は登録されていないスタッフ(${missing.length}人)</div>`;
  if(missing.length===0) box.insertAdjacentHTML("beforeend", `<div style="font-size:12.5px;color:var(--muted);margin-bottom:8px;">このバックアップにいて、今いない人はいません。</div>`);
  missing.forEach(s=>{
    const r = document.createElement("div");
    r.className = "assign-row";
    r.innerHTML = `<div class="nm">${esc(s.name)}<span style="font-size:11.5px;color:var(--muted);font-weight:700;"> (${esc(s.employType || "")}・${esc(s.affiliation || "")})</span></div>`;
    const b = document.createElement("button");
    b.className = "primary"; b.textContent = "この人を戻す";
    b.onclick = ()=> showModal(`${s.name}さんを、このバックアップ時点の内容(評価・チャット含む)で戻します。よろしいですか?`, async ()=>{
      const id = String(s.id);
      appState.deletedStaffIds.delete(id);
      try{ await set(ref(db, `stores/${STORE_ID}/ats/deletedStaff/${id}`), null); }catch(e){ console.error(e); }
      const restored = normalizeLegacyStaff([s], [...appState.state.staff, ...bStaff])[0];
      if(!appState.state.staff.some(x=>String(x.id)===id)) appState.state.staff.push(restored);
      logGenericChange(s.name, "スタッフ", "削除", `バックアップから復元(${fmtBackupTime(meta.ts)})`);
      await saveState();
      showToast(`${s.name}さんを戻しました`);
      render();
    }, {confirmLabel:"戻す"});
    r.appendChild(b);
    box.appendChild(r);
  });
  const whole = document.createElement("div");
  whole.style.cssText = "margin-top:12px;padding-top:12px;border-top:1px solid var(--line);display:flex;align-items:center;gap:10px;flex-wrap:wrap;";
  if(bStaff.length === 0){
    // 一覧だけが残り、中身が無いバックアップ(作成の途中で失敗したもの)。戻すと全員分が消えるので、戻せないようにする
    whole.innerHTML = `<div style="font-size:12px;color:var(--muted);">このバックアップには中身(スタッフのデータ)がありません。全体を戻すことはできません。</div>`;
    box.appendChild(whole);
    return box;
  }
  whole.innerHTML = `<div style="flex:1;min-width:200px;font-size:12px;color:var(--muted);">データ全体をこの時点に戻します。これより後に入力された評価・変更はすべて消えます(戻す直前の状態もバックアップに残ります)。</div>`;
  const wb = document.createElement("button");
  wb.className = "btn-danger"; wb.textContent = "全体をこの時点に戻す";
  wb.onclick = ()=> showModal(`データ全体を ${fmtBackupTime(meta.ts)} の状態に戻します。\nこれより後に全員が入力した評価・変更はすべて消えます。本当によろしいですか?`, async ()=>{
    if(!(await snapshotOrAbort(`全体復元の前(${fmtBackupTime(meta.ts)}の状態に戻す)`))) return;
    const ids = bStaff.map(s=>String(s.id)).filter(id=>appState.deletedStaffIds.has(id));
    for(const id of ids){ appState.deletedStaffIds.delete(id); try{ await set(ref(db, `stores/${STORE_ID}/ats/deletedStaff/${id}`), null); }catch(e){} }
    const years = Array.isArray(data.years) && data.years.length ? data.years : appState.state.years;
    try{
      // スタッフ1人ずつの形に直して、全員分をまとめて置き換える(並び順はバックアップの順)
      const records = {};
      normalizeLegacyStaff(bStaff, appState.state.staff).forEach((st, i)=>{ if(st.id !== undefined) records[String(st.id)] = toRecord({...st, order: i}); });
      await set(staffRootRef, records);
      await set(ref(db, `stores/${STORE_ID}/ats/meta/years`), years);
      const server = migrateCoreState(JSON.parse(JSON.stringify({staff: staffArrayFromMap(records), years})));
      appState.state.staff = server.staff; appState.state.years = server.years;
      appState.lastServerCore = JSON.parse(JSON.stringify({staff: server.staff, years: server.years}));
      Object.keys(editSnapshots).forEach(k=> delete editSnapshots[k]);
      clearDirty();
      logGenericChange("(全体)", "バックアップから復元", "-", fmtBackupTime(meta.ts));
      await saveState();
      showToast("バックアップの時点に戻しました");
    }catch(e){ console.error(e); showToast("復元に失敗しました"); }
    backupIndexCache = null;
    render();
  }, {confirmLabel:"全体を戻す"});
  whole.appendChild(wb);
  box.appendChild(whole);
  return box;
}

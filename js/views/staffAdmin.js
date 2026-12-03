/* スタッフマスタの画面(店舗のスタッフの取り込みを含む。バックアップの一覧と復元は backup.js)(リファクタリング回4の18。2026-12-02 に js/main.js からそのまま移した。回4の21(2026-12-03)で、長い renderStaffAdmin を画面の区切りごとの関数に分けた)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("staffAdmin.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す)
   このファイルの中で、stores/{店舗}/ats/deletedStaff/{id} のパスを直接組み立てている(store.js の外にあるパス)。パスを変える前に利用者の承認を得る。 */
import { ref, set } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { PERIODS, periodName, emptyPeriods, computeCurrentPeriodDefault, importHeaderKey, toHalfDigits, importEmployType, importAffiliation, importDate } from "../model.js?v=20261202f";
import { db, DEFAULT_STORE_ID, STORE_ID, STORE_INFO, STORE_NAME } from "../firebase.js?v=20261202d";
import { staffRef, snapshotOrAbort, saveState } from "../store.js?v=20261202f";
import { evaluatorCandidates, assignedEvaluatorOf, isCurrentUserAdmin } from "../access.js?v=20261202f";
import { esc, showToast, showModal } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { renderBackupCard } from "./backup.js?v=20261202d";
import { showInputModal, createLoginAccount, bulkLoginTargets, canBulkLogin, openBulkLoginModal, logGenericChange, render } from "../main.js?v=20261202f";

/* ============================== スタッフマスタ ============================== */
/* ---- 新しい店舗のスタッフを Excel からまとめて登録する(店舗の立ち上げ用) ----
   以前は、店舗の一覧(Excel)から取り込み用のデータを手元で作り、Firebase のコンソールで取り込んでいた。
   コンソールでの取り込みは場所を間違えると他の店舗のデータが置き換わるので、画面から登録できるようにした。
   ・運用:システム管理者が店舗の「器」(店舗名・店長とそのログイン)を作り、店長がこの画面でスタッフを登録する。
   ・出すのは、千葉NT以外の店舗の管理者に、その店舗に管理者(とシステム管理者)しかいないときだけ。
     管理者以外のスタッフがいる店舗で使うと、二重に登録されやすいため。
   ・Excel の中に、すでに登録済みの社員CD(店長など)があれば、その行は登録しない。
   ・店舗名(STORE_INFO)に載っていない店舗では登録させない。URLの店舗IDを打ち間違えたまま登録する事故を防ぐため。
   ・社員は管理者にする。ログインは作らない(管理者は個別の「ログイン設定」、ほかの人は「まとめて作成」で作る)。
   ・「最初の評価」より前の時期は評価対象外にする(途中から使い始める店舗のため)。 */
function storeHasOnlyAdmins(){ return (appState.state?.staff || []).every(s=> s.isSystemAdmin || s.isAdmin); }
function canImportStoreStaff(){
  return isCurrentUserAdmin() && STORE_ID !== DEFAULT_STORE_ID && !!STORE_INFO[STORE_ID] && storeHasOnlyAdmins();
}
const STORE_IMPORT_HEADERS = ["社員名","社員CD","雇用区分","所属","入社日"];
let storeImportRunning = false;
/* Excel を読んで、登録する人の一覧と、読めなかった行の説明を返す。1つでも読めない行があれば登録させない(一部だけ登録されると、残りを足すときに間違えやすいため) */
function parseStoreStaffWorkbook(workbook){
  const errors = [];
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if(!sheet) return {rows: [], skipped: [], errors: ["シートが見つかりませんでした。"]};
  const table = window.XLSX.utils.sheet_to_json(sheet, {header:1, raw:true, defval:"", blankrows:true});
  let headerRow = -1, cols = null;
  for(let i = 0; i < Math.min(table.length, 10); i++){
    const c = {};
    table[i].forEach((cell, j)=>{ const k = importHeaderKey(cell); if(k && c[k] === undefined) c[k] = j; });
    if(c.name !== undefined && c.code !== undefined){ headerRow = i; cols = c; break; }
  }
  if(headerRow < 0) return {rows: [], skipped: [], errors: ["1行目付近に「社員名」と「社員CD」の見出しが見つかりませんでした。"]};
  const missing = [["employType","雇用区分"],["affiliation","所属"],["hireDate","入社日"]].filter(([k])=> cols[k] === undefined).map(([,label])=> label);
  if(missing.length) return {rows: [], skipped: [], errors: [`見出しが見つかりません:${missing.join("、")}`]};
  const rows = [], skipped = [], seen = new Map();
  const existing = new Map((appState.state?.staff || []).map(s=> [String(s.code ?? ""), s]));
  for(let i = headerRow + 1; i < table.length; i++){
    const r = table[i] || [];
    if(Object.values(cols).every(j=> String(r[j] ?? "").trim() === "")) continue; // 空の行は飛ばす
    const line = `${i + 1}行目`;
    const name = String(r[cols.name] ?? "").replace(/[ 　]+/g, " ").trim(); // 全角・半角の空白を、千葉NTと同じ半角1つにそろえる
    const rawCode = r[cols.code];
    const code = typeof rawCode === "number" ? (Number.isInteger(rawCode) ? String(rawCode) : "") : toHalfDigits(String(rawCode ?? "").trim());
    const employType = importEmployType(r[cols.employType]);
    const affiliation = importAffiliation(r[cols.affiliation]);
    const hire = importDate(r[cols.hireDate]);
    const problems = [];
    if(!name) problems.push("社員名が空欄");
    if(!/^[0-9]+$/.test(code)) problems.push(`社員CDが数字ではない(${String(rawCode ?? "")})`);
    else if(seen.has(code)) problems.push(`社員CDが${seen.get(code)}と同じ`);
    if(!employType) problems.push(`雇用区分が「社員・パート・アルバイト」のどれでもない(${String(r[cols.employType] ?? "")})`);
    if(!affiliation) problems.push(`所属が「ホール・キッチン・両方(2刀流)」のどれでもない(${String(r[cols.affiliation] ?? "")})`);
    if(!hire.ok) problems.push(`入社日を日付として読めない(${String(r[cols.hireDate] ?? "")})`);
    if(problems.length){ errors.push(`${line}${name ? `(${name})` : ""}:${problems.join("、")}`); continue; }
    seen.set(code, line);
    if(existing.has(code)){ skipped.push(`${name}(${code})${existing.get(code).name !== name ? ` ※登録済みの名前は「${existing.get(code).name}」` : ""}`); continue; }
    rows.push({name, code, employType, affiliation, hireDate: hire.value});
  }
  if(!rows.length && !errors.length) errors.push(skipped.length ? "全員がすでに登録済みでした。" : "見出しの下に、スタッフの行がありませんでした。");
  return {rows, skipped, errors};
}
function buildImportedStaff(rows, startFy, startPeriod){
  const startIdx = PERIODS.indexOf(startPeriod);
  const firstOrder = Math.max(-1, ...(appState.state?.staff || []).map(s=> Number.isFinite(s.order) ? s.order : -1)) + 1; // 先に登録した店長などの後ろに並べる
  return rows.map((r, i)=>{
    const yearData = {};
    appState.state.years.forEach(fy=>{
      const p = emptyPeriods();
      PERIODS.forEach((period, pi)=>{ if(Number(fy) < Number(startFy) || (fy === startFy && pi < startIdx)) p[period].exempt = true; });
      yearData[fy] = p;
    });
    // id は社員CDから決める(2台で同時に登録しても、同じ人が2人にならないように)。
    // ただし、以前に削除した人と同じ id は、削除済みとして画面から外されるので、別の id にする
    const baseId = `st-${r.code}`;
    return {
      id: appState.deletedStaffIds.has(baseId) ? `${baseId}-${Date.now()}` : baseId, code: r.code, name: r.name, employType: r.employType, affiliation: r.affiliation, hireDate: r.hireDate,
      status: "active", isEvaluator: false, isEvaluatee: r.employType !== "社員", isAdmin: r.employType === "社員", hasLogin: false,
      growthNotes: [], assignedEvaluatorId: "", order: firstOrder + i, yearData,
    };
  });
}
function renderStoreImportCard(){
  const card = document.createElement("div");
  card.className = "card";
  if(!STORE_INFO[STORE_ID]){
    card.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:6px;">Excelからスタッフをまとめて登録</div>
      <div style="font-size:13px;line-height:1.7;background:var(--amber-bg);color:var(--ink);border-radius:8px;padding:10px 12px;">
      この店舗(${esc(STORE_ID)})の店舗名が、アプリに登録されていません。URLの店舗IDが正しいか確かめてください。正しい場合は、店舗名をアプリに登録してから使えます。</div>`;
    return card;
  }
  const { fiscalYear, period } = computeCurrentPeriodDefault();
  const options = appState.state.years.flatMap(fy=> PERIODS.map(p=>{
    const selected = fy === fiscalYear && p === period ? "selected" : "";
    return `<option value="${esc(fy)}|${esc(p)}" ${selected}>${esc(fy)}年度 ${esc(periodName(p))}</option>`;
  })).join("");
  card.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:6px;">Excelからスタッフをまとめて登録</div>
    <div style="font-size:12.5px;color:var(--muted);line-height:1.7;margin-bottom:10px;">
      ${esc(STORE_NAME)}の立ち上げ用です。1枚目のシートの1行目に「社員名」「社員CD」「雇用区分」「所属」「入社日」があるExcelを選んでください(下の「見本のExcel」で、見出しだけのファイルを保存できます)。<br>
      雇用区分は「社員・パート・アルバイト」、所属は「ホール・キッチン・両方(2刀流)」で書きます。入社日は空欄でも登録できます。<br>
      社員は管理者になります。すでに登録済みの社員CD(店長など)の行は登録しません。ログインは作りません。<br>
      管理者以外のスタッフを登録すると、この欄は表示されなくなります。</div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;">
      <div style="min-width:200px;"><label>Excelファイル</label><input id="si-file" type="file" accept=".xlsx,.xls"></div>
      <div style="min-width:180px;"><label>最初の評価(これより前は評価対象外)</label><select id="si-start">${options}</select></div>
    </div>`;
  const btn = document.createElement("button");
  btn.className = "primary";
  btn.style.marginTop = "12px";
  btn.textContent = "読み込む";
  btn.onclick = async ()=>{
    const file = card.querySelector("#si-file").files[0];
    const [startFy, startPeriod] = card.querySelector("#si-start").value.split("|");
    if(!file){ showToast("ファイルを選んでください"); return; }
    if(typeof window.XLSX === "undefined"){ showModal("Excel読み込み機能の読み込みに失敗しました。ページを再読み込みしてください。", ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"}); return; }
    let parsed;
    try{
      parsed = parseStoreStaffWorkbook(window.XLSX.read(new Uint8Array(await file.arrayBuffer()), {type:"array"}));
    }catch(e){
      console.error("Excelの読み込みに失敗", e);
      showModal("Excelファイルを読めませんでした。ファイルの形式を確かめてください。", ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
      return;
    }
    if(parsed.errors.length){
      showModal(`登録しませんでした。次の点をExcelで直してから、もう一度読み込んでください。\n\n${parsed.errors.join("\n")}`, ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
      return;
    }
    const rows = parsed.rows;
    const count = (key, val)=> rows.filter(r=> r[key] === val).length;
    const admins = rows.filter(r=> r.employType === "社員");
    const lines = [
      `${STORE_NAME}に、${rows.length}人を登録します。`,
      `・社員 ${admins.length}人(管理者になります):${admins.map(r=> `${r.name}(${r.code})`).join("、") || "なし"}`,
      `・パート ${count("employType","パート")}人、アルバイト ${count("employType","アルバイト")}人`,
      `・所属:ホール ${count("affiliation","ホール")}人、キッチン ${count("affiliation","キッチン")}人、両方 ${count("affiliation","両方")}人`,
      `・入社日が空欄:${rows.filter(r=> !r.hireDate).length}人`,
      `・最初の評価:${startFy}年度 ${periodName(startPeriod)}(それより前は評価対象外)`,
      ...(parsed.skipped.length ? [`・すでに登録済みのため、登録しない人 ${parsed.skipped.length}人:${parsed.skipped.join("、")}`] : []),
      "",
      "登録したあとで、まとめて取り消すことはできません。人数と管理者を確かめてから押してください。",
    ];
    showModal(lines.join("\n"), ()=> registerImportedStaff(rows, startFy, startPeriod), {confirmLabel:"登録する"});
  };
  const tplBtn = document.createElement("button");
  tplBtn.className = "btn-ghost";
  tplBtn.style.cssText = "margin-top:12px;margin-left:8px;";
  tplBtn.textContent = "見本のExcel";
  tplBtn.onclick = ()=>{
    if(typeof window.XLSX === "undefined"){ showToast("Excel機能の読み込みに失敗しました。ページを再読み込みしてください"); return; }
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, window.XLSX.utils.aoa_to_sheet([STORE_IMPORT_HEADERS]), "スタッフ");
    window.XLSX.writeFile(wb, "スタッフ登録の見本.xlsx"); // 見出しだけ(例の行を入れると、消し忘れて登録されるため)
  };
  card.appendChild(btn);
  card.appendChild(tplBtn);
  return card;
}
async function registerImportedStaff(rows, startFy, startPeriod){
  if(storeImportRunning) return;
  if(!canImportStoreStaff()){ // 確認の画面を出している間に、別の端末で登録された場合など
    showModal("この店舗にはすでに管理者以外のスタッフがいるため、登録しませんでした。", ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
    render(); return;
  }
  storeImportRunning = true;
  try{
    const added = buildImportedStaff(rows, startFy, startPeriod);
    appState.state.staff.push(...added);
    logGenericChange(`${added.length}人`, "スタッフ", "なし", "Excelから登録");
    render();
    const ok = await saveState();
    if(ok){
      const admins = added.filter(s=> s.isAdmin).length;
      showModal(`${added.length}人を登録しました。\n\n次に、管理者(社員${admins}人)の「ログイン設定」を1人ずつ押し、人ごとに違うパスワードを入れてください。同じパスワードだと、それを知っている人が管理者として全員分を読み書きできてしまうためです。\nそのあと「未設定の${bulkLoginTargets().length}人のログインをまとめて作成」で、ほかの人のログインを作ります。`, ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
    }
  } finally {
    storeImportRunning = false;
    render();
  }
}

let editingStaffId = null; // スタッフマスタでの編集中スタッフID(再描画をまたいで保持する必要があるためトップレベル)
const STATUS_META = {
  active:   {label:"在籍", style:"background:var(--green-bg);color:var(--green);"},
  leave:    {label:"休職", style:"background:var(--amber-bg);color:var(--amber);"},
  resigned: {label:"退職", style:"background:#FBE4E1;color:#B23A2E;"},
};
const PILL_STYLE = "background:#fff;border:1px solid var(--line);color:var(--muted);border-radius:20px;padding:5px 14px;font-size:11.5px;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;";

/* 画面全体の組み立て(回4の20(2026-12-03)で、長かったこの関数を、画面の区切りごとの関数に分けた。動きは変えていない) */
export function renderStaffAdmin(){
  const wrap = document.createElement("div");
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "スタッフマスタ";
  wrap.appendChild(h);

  if(!isCurrentUserAdmin()){
    const denied = document.createElement("div");
    denied.className = "card";
    denied.innerHTML = `<div class="empty">このタブは管理者のみ利用できます。必要な場合は管理者にご相談ください。</div>`;
    wrap.appendChild(denied);
    return wrap;
  }

  // 新しい店舗の立ち上げ:Excelからスタッフをまとめて登録(千葉NT以外で、まだ管理者しかいない店舗だけ)
  if(STORE_ID !== DEFAULT_STORE_ID && storeHasOnlyAdmins()) wrap.appendChild(renderStoreImportCard());

  wrap.appendChild(buildAddStaffCard());
  // 編集フォームは表のセルに入れると表のレイアウトが崩れるため、表とは別の独立したカードとして、一覧の上に出す
  const editingStaff = appState.state.staff.find(s=>s.id===editingStaffId);
  if(editingStaff) wrap.appendChild(buildEditStaffCard(editingStaff));
  wrap.appendChild(buildStaffListCard());
  wrap.appendChild(renderBackupCard());

  return wrap;
}

/* 新規追加フォーム */
function buildAddStaffCard(){
  const addCard = document.createElement("div");
  addCard.className = "card";
  addCard.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:12px;">新規スタッフを追加</div>`;
  const form = document.createElement("div");
  form.style.cssText = "display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;";
  form.innerHTML = `
    <div style="min-width:140px;"><label>氏名</label><input id="sa-name" type="text" placeholder="山田 太郎"></div>
    <div style="min-width:120px;"><label>社員CD</label><input id="sa-code" type="text" placeholder="220001"></div>
    <div style="min-width:120px;"><label>雇用区分</label><select id="sa-type"><option>アルバイト</option><option>パート</option><option>社員</option></select></div>
    <div style="min-width:110px;"><label>所属</label><select id="sa-aff"><option>ホール</option><option>キッチン</option><option>両方</option></select></div>
    <div style="min-width:150px;"><label>入社日</label><input id="sa-hire" type="date"></div>
  `;
  addCard.appendChild(form);
  const addBtn = document.createElement("button");
  addBtn.className = "primary";
  addBtn.textContent = "追加する";
  addBtn.style.marginTop = "14px";
  addBtn.onclick = ()=>{
    const name = document.getElementById("sa-name").value.trim();
    const code = document.getElementById("sa-code").value.trim();
    const employType = document.getElementById("sa-type").value;
    const affiliation = document.getElementById("sa-aff").value;
    const hireDate = document.getElementById("sa-hire").value || null;
    if(!name || !code){ showToast("氏名と社員CDは必須です"); return; }
    if(appState.state.staff.some(s=>String(s.code)===String(code))){ showToast(`社員CD ${code} は既に登録されています`); return; }
    const yearData = {};
    appState.state.years.forEach(y => { yearData[y] = emptyPeriods(); });
    appState.state.staff.push({
      id: "s"+Date.now(), code, name, employType, affiliation, hireDate, status:"active", yearData,
      isEvaluator:false, isEvaluatee:employType!=="社員", isAdmin:false, hasLogin:false, growthNotes:[], assignedEvaluatorId:"",
    });
    saveState();
    render();
  };
  addCard.appendChild(addBtn);
  return addCard;
}

/* 1人の編集フォーム(一覧の「編集」で開く) */
function buildEditStaffCard(editingStaff){
  const editCard = document.createElement("div");
  editCard.className = "card";
  editCard.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:12px;">${esc(editingStaff.name)}さんを編集</div>`;
  const form = document.createElement("div");
  form.className = "edit-form";
  form.innerHTML = `
      <div class="row2">
        <div style="flex:2;"><label>氏名</label><input class="se-name" type="text" value="${esc(editingStaff.name)}"></div>
        <div style="flex:1;"><label>社員CD</label><input class="se-code" type="text" value="${esc(editingStaff.code)}"></div>
      </div>
      <div class="row2">
        <div style="flex:1;"><label>雇用区分</label><select class="se-type">
          ${["アルバイト","パート","社員"].map(t=>`<option ${editingStaff.employType===t?"selected":""}>${t}</option>`).join("")}
        </select></div>
        <div style="flex:1;"><label>所属</label><select class="se-aff">
          ${["ホール","キッチン","両方"].map(a=>`<option ${editingStaff.affiliation===a?"selected":""}>${a}</option>`).join("")}
        </select></div>
      </div>
      <div class="row2">
        <div style="flex:1;"><label>入社日</label><input class="se-hire" type="date" value="${esc(editingStaff.hireDate||"")}"></div>
        <div style="flex:1;"><label>状態</label><select class="se-status">
          <option value="active" ${editingStaff.status==="active"?"selected":""}>在籍</option>
          <option value="leave" ${editingStaff.status==="leave"?"selected":""}>休職</option>
          ${editingStaff.status==="resigned" ? `<option value="resigned" selected>退職</option>` : ""}
        </select></div>
      </div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
        <button class="btn-danger se-delete">このスタッフを削除</button>
        <span style="flex:1;"></span>
        <button class="ghost small se-cancel">キャンセル</button>
        <button class="primary se-save">保存</button>
      </div>
    `;
  form.querySelector(".se-cancel").onclick = ()=>{ editingStaffId = null; render(); };
  form.querySelector(".se-delete").onclick = ()=> deleteStaff(editingStaff);
  form.querySelector(".se-save").onclick = ()=> saveStaffEdit(editingStaff, form);
  editCard.appendChild(form);
  return editCard;
}

/* 編集フォームの「このスタッフを削除」 */
function deleteStaff(editingStaff){
  if(editingStaff.name === appState.currentPersonName){ showToast("ログイン中の自分自身は削除できません"); return; }
  showModal(`${editingStaff.name}さんを削除します。過去の評価データ・チャットも一緒に消えます。よろしいですか?\n(削除の直前の状態はバックアップに残るので、間違えた場合はスタッフマスタ下の「バックアップ」から戻せます)`, async ()=>{
    const delId = String(editingStaff.id);
    if(!(await snapshotOrAbort(`スタッフ削除の前(${editingStaff.name})`))) return;
    appState.deletedStaffIds.add(delId);
    try{
      await set(ref(db, `stores/${STORE_ID}/ats/deletedStaff/${delId}`), {name: editingStaff.name, code: editingStaff.code || "", ts: new Date().toISOString(), by: appState.currentPersonName || ""});
    }catch(e){ console.error("削除記録の保存に失敗", e); }
    try{ await set(staffRef(delId), null); }catch(e){ console.error("スタッフのレコードの削除に失敗", e); } // 削除の直前の状態はバックアップに残っている
    logGenericChange(editingStaff.name, "スタッフ", "登録あり", "削除");
    appState.state.staff = appState.state.staff.filter(s=>s.id!==editingStaff.id);
    editingStaffId = null;
    saveState();
    render();
  }, {confirmLabel:"削除する"});
}

/* 編集フォームの「保存」 */
function saveStaffEdit(editingStaff, form){
  const newName = form.querySelector(".se-name").value.trim();
  const newCode = form.querySelector(".se-code").value.trim();
  if(!newName || !newCode){ showToast("氏名と社員CDは必須です"); return; }
  if(appState.state.staff.some(s=>s.id!==editingStaff.id && String(s.code)===String(newCode))){
    showToast(`社員CD ${newCode} は既に使われています`); return;
  }
  editingStaff.name = newName;
  if(String(editingStaff.code) !== String(newCode) && editingStaff.hasLogin){
    // ログインIDは社員CDそのものなので、新しい社員CDのアカウントはまだ無い。
    // 設定済みのままだと、アカウントの無い社員CDがメンバー表に載ってしまうため、未設定に戻す
    editingStaff.hasLogin = false;
    showToast("社員CDを変えたので、ログインを設定し直してください");
  }
  editingStaff.code = newCode;
  editingStaff.employType = form.querySelector(".se-type").value;
  editingStaff.affiliation = form.querySelector(".se-aff").value;
  editingStaff.hireDate = form.querySelector(".se-hire").value || null;
  editingStaff.isEvaluatee = editingStaff.employType !== "社員" && !editingStaff.isSystemAdmin;
  const newStatus = form.querySelector(".se-status").value;
  if(newStatus !== editingStaff.status){
    logGenericChange(editingStaff.name, "状態", STATUS_META[editingStaff.status]?.label || editingStaff.status, STATUS_META[newStatus]?.label || newStatus);
    editingStaff.status = newStatus;
  }
  editingStaffId = null;
  saveState();
  render();
}

/* スタッフ一覧(在籍/休職/退職・権限・評価担当・ログインの設定) */
function buildStaffListCard(){
  const listCard = document.createElement("div");
  listCard.className = "card";
  listCard.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:12px;">スタッフ一覧(${appState.state.staff.filter(s=>s.status==="active").length}名在籍)</div>`;
  const bulkTargets = canBulkLogin() ? bulkLoginTargets() : [];
  if(bulkTargets.length > 0){
    const bulkBtn = document.createElement("button");
    bulkBtn.className = "btn-ghost";
    bulkBtn.style.marginBottom = "12px";
    bulkBtn.textContent = `未設定の${bulkTargets.length}人のログインをまとめて作成`;
    bulkBtn.onclick = openBulkLoginModal;
    listCard.appendChild(bulkBtn);
  }

  const tableWrap = document.createElement("div");
  tableWrap.className = "table-wrap";
  const table = document.createElement("table");
  table.innerHTML = `<thead><tr><th class="name-col sm-sticky">氏名</th><th>権限</th><th>評価担当</th><th>状態</th><th>雇用区分</th><th>所属</th><th>社員CD</th><th>入社日</th><th>ログイン</th><th style="text-align:right;">操作</th></tr></thead>`;
  const tbody = document.createElement("tbody");
  const activeEvaluators = evaluatorCandidates();
  [...appState.state.staff].sort((a,b)=> Number(a.code)-Number(b.code)).forEach(st=>{
    tbody.appendChild(buildStaffRow(st, activeEvaluators));
  });
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  listCard.appendChild(tableWrap);
  return listCard;
}

/* 一覧の1人分の行 */
function buildStaffRow(st, activeEvaluators){
  const tr = document.createElement("tr");
  const meta = STATUS_META[st.status] || STATUS_META.active;
  tr.innerHTML = `<td class="name-col sm-sticky" style="${st.hasLogin ? "" : "color:var(--muted);"}">${esc(st.name)}</td>`;
  tr.appendChild(buildRoleCell(st));
  tr.appendChild(buildAssignCell(st, activeEvaluators));
  tr.insertAdjacentHTML("beforeend", `
      <td><span class="aff-chip" style="${meta.style}">${meta.label}</span></td>
      <td>${esc(st.employType)}</td>
      <td>${esc(st.affiliation)}</td>
      <td>${esc(st.code)}</td>
      <td style="color:var(--muted);font-size:11px;">${esc(st.hireDate ?? "-")}</td>
    `);
  const loginTd = document.createElement("td");
  loginTd.innerHTML = st.hasLogin
    ? `<span class="aff-chip" style="background:var(--green-bg);color:var(--green);">設定済み</span>`
    : `<span class="aff-chip" style="background:var(--gray-bg);color:var(--gray-ink);">未設定</span>`;
  tr.appendChild(loginTd);
  tr.appendChild(buildActionCell(st));
  return tr;
}

/* 権限:押すとON/OFFが切り替わるラベル */
function buildRoleCell(st){
  const roleTd = document.createElement("td");
  const roleWrap = document.createElement("div");
  roleWrap.style.cssText = "display:inline-flex;gap:5px;";
  [{key:"isAdmin", label:"管理者", field:"管理者権限"}, {key:"isEvaluator", label:"評価者", field:"評価者"}].forEach(r=>{
    const b = document.createElement("button");
    b.className = "role-chip" + (st[r.key] ? " on" : "");
    b.textContent = r.label;
    b.title = st[r.key] ? `${r.label}から外す` : `${r.label}にする`;
    b.onclick = ()=>{
      const cur = appState.state.staff.find(s=>s.id===st.id);
      if(!cur) return;
      if(r.key==="isAdmin" && cur[r.key] && cur.name===appState.currentPersonName){ showToast("自分自身の管理者権限は外せません"); return; }
      cur[r.key] = !cur[r.key];
      logGenericChange(cur.name, r.field, cur[r.key] ? "なし" : "あり", cur[r.key] ? "あり" : "なし");
      saveState();
      render();
    };
    roleWrap.appendChild(b);
  });
  roleTd.appendChild(roleWrap);
  return roleTd;
}

/* 評価担当:評価対象の人だけ選べる(社員は対象外) */
function buildAssignCell(st, activeEvaluators){
  const assignTd = document.createElement("td");
  if(st.isEvaluatee){
    const sel = document.createElement("select");
    sel.className = "assign-select";
    const current = assignedEvaluatorOf(st);
    sel.innerHTML = `<option value="">未割り当て</option>` + activeEvaluators.filter(ev=>ev.id!==st.id).map(ev=>`<option value="${esc(ev.id)}">${esc(ev.name)}</option>`).join("");
    sel.value = current ? current.id : "";
    if(!current) sel.classList.add("unset");
    sel.onchange = ()=>{
      const cur = appState.state.staff.find(s=>s.id===st.id);
      if(!cur) return;
      const before = assignedEvaluatorOf(cur)?.name || "(未割り当て)";
      cur.assignedEvaluatorId = sel.value;
      logGenericChange(cur.name, "評価担当", before, assignedEvaluatorOf(cur)?.name || "(未割り当て)");
      saveState();
      render();
    };
    assignTd.appendChild(sel);
  } else {
    assignTd.innerHTML = `<span style="color:var(--gray-ink);font-size:11.5px;">評価対象外</span>`;
  }
  return assignTd;
}

/* 操作:「編集」と「ログイン設定」 */
function buildActionCell(st){
  const actionTd = document.createElement("td");
  actionTd.style.cssText = "text-align:right;white-space:nowrap;";
  const actionGroup = document.createElement("div");
  actionGroup.style.cssText = "display:inline-flex;gap:6px;justify-content:flex-end;";
  const editStaffBtn = document.createElement("button");
  editStaffBtn.textContent = "編集";
  editStaffBtn.style.cssText = PILL_STYLE;
  editStaffBtn.onclick = ()=>{ editingStaffId = st.id; render(); window.scrollTo?.(0,0); };
  actionGroup.appendChild(editStaffBtn);
  const loginBtn = document.createElement("button");
  loginBtn.textContent = st.hasLogin ? "ログイン再設定" : "ログイン設定";
  loginBtn.style.cssText = PILL_STYLE;
  loginBtn.onclick = ()=> openLoginSetup(st);
  actionGroup.appendChild(loginBtn);
  actionTd.appendChild(actionGroup);
  return actionTd;
}

/* 「ログイン設定」:パスワードを聞いて、その人のログインを作る */
function openLoginSetup(st){
  showInputModal(
    `${st.name}さん(社員CD: ${st.code})のログインパスワードを設定します。\n6文字以上で入力してください。${st.hasLogin ? "\n※既に設定済みのようです。パスワードの再設定(リセット)は現在の仕組みではできません。" : ""}`,
    async (password, close)=>{
      if(!password || password.length < 6){ throw new Error("パスワードは6文字以上にしてください(Firebaseの制限です)。"); }
      let stamp = null;
      try{
        stamp = await createLoginAccount(st.code, password);
      }catch(e){
        if(e.code==="auth/email-already-in-use" && !st.hasLogin){
          // アカウントはあるのに「未設定」になっている(コンソールで作った・バックアップから戻した等)。
          // このままではメンバー表に載らずログインしてもデータを読めないため、確認のうえ設定済みに直せるようにする。
          // ただし部外者が先回りして作ったアカウントの可能性もあるので、本人のものと分かっている場合だけにする
          close();
          showModal(`社員CD ${st.code} のログインアカウントは既にあります。\n${st.name}さん本人が使っているアカウントだと分かっている場合だけ「設定済みにする」を押してください。\n心当たりがない場合は押さずに、Firebaseコンソールの Authentication でそのアカウントを確認してください。`, async ()=>{
            st.hasLogin = true;
            await saveState();
            showToast(`${st.name}さんを設定済みにしました`);
            render();
          }, {confirmLabel:"設定済みにする"});
          return;
        }
        throw new Error(e.code==="auth/email-already-in-use" ? "このスタッフのログインは既に設定済みです。" : ("作成に失敗しました:" + (e.message||"")));
      }
      st.hasLogin = true;
      const forceChange = STORE_ID !== DEFAULT_STORE_ID; // 千葉NT以外は、最初のログインで変更してもらう
      if(forceChange && stamp) st.initialPasswordAt = stamp;
      await saveState();
      close();
      showToast(`${st.name}さんのログインを設定しました`);
      if(forceChange && !stamp) showModal(`${st.name}さんのログインは作成しましたが、最初のログインでの変更を求められません。\n本人に「パスワード変更」で変えてもらってください。`, ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
      render();
    },
    {inputType:"password", placeholder:"新しいパスワード", confirmLabel:"設定する"}
  );
}

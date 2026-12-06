/* ATS の画面と起動(ログイン → 読み込み → 描画)。リファクタリング回4の1(2026-12-02)で、index.html の <script type="module"> の中身をそのまま移した。
   画面を views/ に分けるとき、画面のファイルがここから必要なものを読み込めるようにするため(index.html の中の script は、ほかのファイルから読み込めない)。
   読み込むのは index.html と、main.js の名前を使う views/ の画面("main.js?v=" で探す)。変えたら、それらの main.js?v= をすべて同じ値に新しくし、
   その画面のファイルも変わったことになるので、ここの views/○○.js?v= も新しくする。
   main.js の名前を使う views/ の画面("main.js?v=" で探す)とはお互いに読み込み合っている。main.js の中身は画面のファイルより後に動くので、
   画面のファイルのいちばん外側(関数の外)では main.js の名前を使わない */
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { ref, set, get, onValue, update, goOffline, goOnline } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut, createUserWithEmailAndPassword, updatePassword, reauthenticateWithCredential, EmailAuthProvider, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
/* 計算の部分(画面にもデータベースにも触らないもの)。中身は js/model.js。?v= は model.js を変えるたびに新しくする */
import { CATEGORIES, ALL_ITEMS, PERIODS, PERIOD_INFO, periodName, periodFull, emptyPeriods, INITIAL_YEAR, canon, sameVal, isPlainObj, merge3, mergeHistoryForSave, computeCurrentPeriodDefault, toRecord, entriesOf, staffArrayFromMap, defaultCoreState, normalizeLegacyStaff } from "./model.js?v=20261202f";
/* Firebase の初期化・店舗の設定(js/firebase.js)、データの置き場所と読み書き・保存の本体(js/store.js)、ログインと読める範囲・権限の判定・メンバー表の同期(js/access.js)。?v= は各ファイルを変えるたびに新しくする */
import { USE_EMULATOR, fbApp, db, DEFAULT_STORE_ID, STORE_ID, STORE_NAME, STORE_INFO, auth, codeToEmail } from "./firebase.js?v=20261202d";
import { stateRef, historyRef, staffRootRef, staffRef, metaRef, deletedStaffRef, seenRef, snapshotOrAbort, ensureDailyBackup, migrateCoreState, saveState } from "./store.js?v=20261202f";
import { getLoginCode, determineAccess, resolveCurrentPersonName, currentStaffObj, assigneesOf, isCurrentUserAdmin, isPrivilegedUser, scheduleMembersSync } from "./access.js?v=20261202f";
/* 画面の共通部品(エスケープ・トースト・確認の小窓・未保存の印など)。中身は js/ui.js */
import { esc, showToast, setSyncStatus, showModal, clearDirty } from "./ui.js?v=20261202e";
/* 画面・保存・権限の判定で共有する、書き換えられる値(state など)の入れ物。appState.state のように読み書きする */
import { appState } from "./app-state.js?v=20261202d";
/* 画面ごとのファイル(js/views/)。?v= はそのファイルを変えるたびに、読み込んでいる所(ほかの画面のファイルから読み込まれることもある。"○○.js?v=" で探す)をすべて新しくする。
   読み込む側の画面のファイルも変わったことになるので、ここのその画面の ?v= も上げ、main.js も変わったことになるので index.html と views/ の main.js?v= も上げる("main.js?v=" で探す) */
import { renderGuideline } from "./views/guideline.js?v=20261202b";
import { renderHistory } from "./views/history.js?v=20261202h";
import { renderMyNotes } from "./views/notes.js?v=20261202g";
import { renderMyPage } from "./views/mypage.js?v=20261202g";
import { renderHomeAdmin, renderHomeGeneral } from "./views/home.js?v=20261202g";
import { renderGoalTraining } from "./views/goal.js?v=20261202g";
import { renderDashboard } from "./views/dashboard.js?v=20261202f";
import { refreshEditBaselines, renderEntry } from "./views/entry.js?v=20261202f";
import { renderMySelfEval } from "./views/selfEval.js?v=20261202f";
import { renderPersonal } from "./views/personal.js?v=20261202e";
import { renderAnalysis } from "./views/analysis.js?v=20261202e";
import { shiftDataCache, renderShifts } from "./views/shifts.js?v=20261202e";
import { renderStaffAdmin } from "./views/staffAdmin.js?v=20261202e";

document.getElementById("login-store").textContent = `${STORE_NAME}:続けるにはログインが必要です`; // 同じページで複数の店舗を開くので、どの店舗かをログイン前に見せる

/* ============================== 評価項目マスタ ============================== */
/* 評価項目(CATEGORIES)・評価時期・点数・勤続・日付・3-wayマージ・集計・CSV のエスケープ・シフトの時刻・名簿の取り込みの変換は js/model.js にある */

/* ============================== 状態管理・共有保存(Firebase Realtime Databaseでリアルタイム共有) ============================== */
/* 共有する値(state・lastServerCore・accessInfo・unsaved など)は js/app-state.js の appState にある。
   保存の本体(saveState)・自動バックアップは js/store.js、権限の判定・メンバー表の同期は js/access.js にある */

/* ---------- ログイン中の表示・ログアウト(操作者は実際のログインアカウントから自動判定) ---------- */
async function changeOwnPassword(currentPassword, newPassword){
  try{
    const cred = EmailAuthProvider.credential(auth.currentUser.email, currentPassword);
    await reauthenticateWithCredential(auth.currentUser, cred);
    await updatePassword(auth.currentUser, newPassword);
  }catch(e){
    if(e.code === "auth/wrong-password" || e.code === "auth/invalid-credential"){
      throw new Error("現在のパスワードが正しくありません。");
    }
    if(e.code === "auth/too-many-requests"){
      throw new Error("試行回数が多すぎます。しばらく経ってからもう一度お試しください。");
    }
    throw new Error("変更に失敗しました:" + (e.message||""));
  }
}
/* ---- 最初のログインでのパスワード変更 ----
   初期パスワードで作ったアカウントは、プロフィールの initialPasswordAt に「作成時のパスワードの時刻」を持つ。
   Firebase上の時刻がこの値のままなら、まだ初期パスワードなので、変更するまで画面を出さない。
   印が無い人(千葉NT、既存のアカウント)には何も起きない。
   これは画面の制限で、ルールの制限ではない(初期パスワードを知っていれば、データの読み取り自体は止められない)。 */
const passwordGate = {checkedStamp:null, required:false, checking:false};
function myLoginRecord(){
  const code = String(getLoginCode());
  return (appState.state?.staff || []).find(s=> String(s.code) === code) || null;
}
function passwordGateBlocks(){
  const stamp = myLoginRecord()?.initialPasswordAt;
  if(!stamp) return false;
  if(passwordGate.checkedStamp === stamp) return passwordGate.required;
  if(!passwordGate.checking){
    passwordGate.checking = true;
    passwordUpdatedAtOf(auth.currentUser).then(now=>{
      passwordGate.required = now !== null && now === Number(stamp); // 時刻を読めないときは止めない(全員が締め出されないように)
    }).catch(e=>{
      console.warn("パスワードの確認に失敗", e);
      passwordGate.required = false;
    }).finally(()=>{
      passwordGate.checkedStamp = stamp;
      passwordGate.checking = false;
      render();
    });
  }
  return true; // 確認が終わるまで、中身を出さない
}
function renderPasswordGate(){
  const main = document.getElementById("main");
  if(passwordGate.checkedStamp === null){ main.innerHTML = `<div style="padding:30px;color:var(--muted);">読み込み中...</div>`; }
  else if(!document.getElementById("password-gate")) main.innerHTML = ""; // 表示中なら作り直さない(他の人の保存で再描画が来ても、入力中の文字を消さないため)
  else return;
  document.getElementById("tabs").innerHTML = "";
  const topSlot = document.getElementById("top-right-slot");
  topSlot.innerHTML = "";
  const logoutBtn = document.createElement("button");
  logoutBtn.className = "logout-btn";
  logoutBtn.textContent = "ログアウト";
  logoutBtn.onclick = ()=> signOut(auth);
  topSlot.appendChild(logoutBtn);
  if(passwordGate.checkedStamp === null) return;

  const card = document.createElement("div");
  card.className = "card";
  card.id = "password-gate";
  card.style.cssText = "max-width:420px;margin:24px auto;";
  card.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:8px;">パスワードを変更してください</div>
    <div style="font-size:13px;line-height:1.7;color:var(--muted);margin-bottom:14px;">初めてのログインです。初期パスワードのままでは使えません。自分だけが知っているパスワードに変更してください。</div>`;
  const fields = [["現在のパスワード(初期パスワード)","current-password"],["新しいパスワード(6文字以上)","new-password"],["新しいパスワード(確認)","new-password"]].map(([ph, ac])=>{
    const input = document.createElement("input");
    input.type = "password";
    input.placeholder = ph;
    input.autocomplete = ac;
    input.style.cssText = "width:100%;padding:10px;border:1px solid var(--line);border-radius:8px;font-size:16px;font-family:inherit;margin-bottom:8px;box-sizing:border-box;"; // iOSの自動ズームを防ぐため16px
    card.appendChild(input);
    return input;
  });
  const errEl = document.createElement("div");
  errEl.style.cssText = "color:#B23A2E;font-size:12.5px;margin-bottom:8px;min-height:16px;";
  card.appendChild(errEl);
  const okBtn = document.createElement("button");
  okBtn.className = "primary";
  okBtn.textContent = "変更する";
  okBtn.onclick = async ()=>{
    const [current, next, again] = fields.map(i=> i.value);
    errEl.textContent = "";
    if(!current){ errEl.textContent = "現在のパスワードを入力してください。"; return; }
    if(next.length < 6){ errEl.textContent = "新しいパスワードは6文字以上にしてください。"; return; }
    if(next !== again){ errEl.textContent = "新しいパスワードが、確認の欄と一致していません。"; return; }
    if(next === current){ errEl.textContent = "初期パスワードとは違うパスワードにしてください。"; return; }
    okBtn.disabled = true;
    try{
      await changeOwnPassword(current, next);
      passwordGate.required = false;
      showToast("パスワードを変更しました");
      render();
    }catch(e){
      errEl.textContent = e.message || "エラーが発生しました";
      okBtn.disabled = false;
    }
  };
  fields[2].addEventListener("keydown", e=>{ if(e.key==="Enter") okBtn.click(); });
  card.appendChild(okBtn);
  main.appendChild(card);
}
function openPasswordChangeModal(){
  showTwoInputModal(
    "パスワードを変更するには、現在のパスワードの確認が必要です。",
    async (currentPassword, newPassword, close)=>{
      if(!currentPassword){ throw new Error("現在のパスワードを入力してください。"); }
      if(!newPassword || newPassword.length < 6){ throw new Error("新しいパスワードは6文字以上にしてください。"); }
      await changeOwnPassword(currentPassword, newPassword);
      close();
      showToast("パスワードを変更しました");
    },
    {confirmLabel:"変更する"}
  );
}
function renderUserPicker(){
  const box = document.createElement("div");
  box.style.cssText = "display:flex;align-items:center;gap:8px;font-size:11px;color:#C8BBA8;white-space:nowrap;flex:none;";
  const lbl = document.createElement("span");
  lbl.style.whiteSpace = "nowrap";
  lbl.textContent = appState.currentPersonName ? `ログイン中: ${appState.currentPersonName}さん` : "ログイン中: (照合不可)";
  box.appendChild(lbl);
  const pwBtn = document.createElement("button");
  pwBtn.className = "logout-btn";
  pwBtn.textContent = "パスワード変更";
  pwBtn.onclick = openPasswordChangeModal;
  box.appendChild(pwBtn);
  const logoutBtn = document.createElement("button");
  logoutBtn.className = "logout-btn";
  logoutBtn.textContent = "ログアウト";
  logoutBtn.onclick = ()=> guardedNavigate(()=> signOut(auth));
  box.appendChild(logoutBtn);
  return box;
}


/* 同じ重みの選択肢を縦に並べるモーダル(CSVの形式選びなど)。
   showModal の3択は「保存せず移動」用に2つ目を赤くしているので、どれも普通の操作のときはこちらを使う */
export function showChoiceModal(message, choices){
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(36,30,25,0.55);z-index:200;display:flex;align-items:center;justify-content:center;padding:20px;";
  overlay.className = "modal-overlay sheet";
  const box = document.createElement("div");
  box.style.cssText = "background:#fff;border-radius:14px;padding:22px;max-width:380px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.28);";
  box.className = "modal-box";
  const msg = document.createElement("div");
  msg.style.cssText = "font-size:14px;line-height:1.8;color:var(--ink);margin-bottom:18px;white-space:pre-wrap;max-height:60vh;overflow-y:auto;";
  msg.textContent = message;
  box.appendChild(msg);
  const col = document.createElement("div");
  col.style.cssText = "display:flex;flex-direction:column;gap:8px;";
  choices.forEach(c=>{
    const b = document.createElement("button");
    b.className = "primary";
    b.textContent = c.label;
    b.onclick = ()=>{ overlay.remove(); c.onClick(); };
    col.appendChild(b);
  });
  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = "キャンセル";
  cancelBtn.style.cssText = "background:#fff;border:1px solid var(--line);color:var(--muted);border-radius:8px;padding:8px 18px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;";
  cancelBtn.onclick = ()=> overlay.remove();
  col.appendChild(cancelBtn);
  box.appendChild(col);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
}

/* パスワード入力付きモーダル(ログインアカウント設定用) */
export function showInputModal(message, onSubmit, opts){
  opts = opts || {};
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(36,30,25,0.55);z-index:200;display:flex;align-items:center;justify-content:center;padding:20px;";
  overlay.className = "modal-overlay";
  const box = document.createElement("div");
  box.style.cssText = "background:#fff;border-radius:14px;padding:22px;max-width:380px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.28);";
  box.className = "modal-box";
  const msg = document.createElement("div");
  msg.style.cssText = "font-size:14px;line-height:1.7;color:var(--ink);margin-bottom:14px;white-space:pre-wrap;";
  msg.textContent = message;
  box.appendChild(msg);
  const input = document.createElement("input");
  input.type = opts.inputType || "text";
  input.placeholder = opts.placeholder || "";
  input.style.cssText = "width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;font-size:14px;font-family:inherit;margin-bottom:8px;box-sizing:border-box;";
  box.appendChild(input);
  const errEl = document.createElement("div");
  errEl.style.cssText = "color:#B23A2E;font-size:12.5px;margin-bottom:8px;min-height:16px;";
  box.appendChild(errEl);
  const btnRow = document.createElement("div");
  btnRow.style.cssText = "display:flex;justify-content:flex-end;gap:10px;";
  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = opts.cancelLabel || "キャンセル";
  cancelBtn.style.cssText = "background:#fff;border:1px solid var(--line);color:var(--muted);border-radius:8px;padding:8px 18px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;";
  cancelBtn.onclick = ()=> overlay.remove();
  const okBtn = document.createElement("button");
  okBtn.className = "primary";
  okBtn.textContent = opts.confirmLabel || "OK";
  okBtn.onclick = async ()=>{
    errEl.textContent = "";
    okBtn.disabled = true;
    if(opts.lockWhileSubmitting) cancelBtn.disabled = true; // 閉じても裏で処理が続き、もう一度開くと並行して走ってしまうため
    try{
      await onSubmit(input.value, ()=> overlay.remove(), text=>{ msg.textContent = text; });
    }catch(e){
      errEl.textContent = e.message || "エラーが発生しました";
      okBtn.disabled = false;
      cancelBtn.disabled = false;
    }
  };
  input.addEventListener("keydown", (e)=>{ if(e.key==="Enter") okBtn.click(); });
  btnRow.appendChild(cancelBtn);
  btnRow.appendChild(okBtn);
  box.appendChild(btnRow);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  input.focus();
}

/* showInputModalの2項目版(現在のパスワード+新しいパスワードの入力に使用)。 */
function showTwoInputModal(message, onSubmit, opts){
  opts = opts || {};
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(36,30,25,0.55);z-index:200;display:flex;align-items:center;justify-content:center;padding:20px;";
  overlay.className = "modal-overlay";
  const box = document.createElement("div");
  box.style.cssText = "background:#fff;border-radius:14px;padding:22px;max-width:380px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.28);";
  box.className = "modal-box";
  const msg = document.createElement("div");
  msg.style.cssText = "font-size:14px;line-height:1.7;color:var(--ink);margin-bottom:14px;white-space:pre-wrap;";
  msg.textContent = message;
  box.appendChild(msg);
  const input1 = document.createElement("input");
  input1.type = "password";
  input1.placeholder = "現在のパスワード";
  input1.autocomplete = "current-password";
  input1.style.cssText = "width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;font-size:14px;font-family:inherit;margin-bottom:8px;box-sizing:border-box;";
  box.appendChild(input1);
  const input2 = document.createElement("input");
  input2.type = "password";
  input2.placeholder = "新しいパスワード(6文字以上)";
  input2.autocomplete = "new-password";
  input2.style.cssText = "width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:8px;font-size:14px;font-family:inherit;margin-bottom:8px;box-sizing:border-box;";
  box.appendChild(input2);
  const errEl = document.createElement("div");
  errEl.style.cssText = "color:#B23A2E;font-size:12.5px;margin-bottom:8px;min-height:16px;";
  box.appendChild(errEl);
  const btnRow = document.createElement("div");
  btnRow.style.cssText = "display:flex;justify-content:flex-end;gap:10px;";
  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = opts.cancelLabel || "キャンセル";
  cancelBtn.style.cssText = "background:#fff;border:1px solid var(--line);color:var(--muted);border-radius:8px;padding:8px 18px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;";
  cancelBtn.onclick = ()=> overlay.remove();
  const okBtn = document.createElement("button");
  okBtn.className = "primary";
  okBtn.textContent = opts.confirmLabel || "OK";
  okBtn.onclick = async ()=>{
    errEl.textContent = "";
    okBtn.disabled = true;
    try{
      await onSubmit(input1.value, input2.value, ()=> overlay.remove());
    }catch(e){
      errEl.textContent = e.message || "エラーが発生しました";
      okBtn.disabled = false;
    }
  };
  input2.addEventListener("keydown", (e)=>{ if(e.key==="Enter") okBtn.click(); });
  btnRow.appendChild(cancelBtn);
  btnRow.appendChild(okBtn);
  box.appendChild(btnRow);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
  input1.focus();
}

/* 管理者(今ログイン中の人)のセッションを維持したまま、新しいログインアカウントを作成する。
   同じFirebaseアプリのAuthで直接作成すると管理者自身が新アカウントに切り替わってしまうため、
   一時的な別インスタンスを作ってそこで作成し、使い終わったら破棄する。 */
export async function createLoginAccount(code, password){
  const tempApp = initializeApp(fbApp.options, "temp-"+Date.now());
  const tempAuth = getAuth(tempApp);
  if(USE_EMULATOR) connectAuthEmulator(tempAuth, "http://127.0.0.1:9099", {disableWarnings:true});
  try{
    const cred = await createUserWithEmailAndPassword(tempAuth, codeToEmail(code), password);
    let stamp = null;
    try{ stamp = await passwordUpdatedAtOf(cred.user); }catch(e){ console.warn("初期パスワードの記録を読めませんでした", code, e); }
    try{ await signOut(tempAuth); }catch(e){ console.warn("一時的なログイン情報を消せませんでした", code, e); } // deleteAppだけでは、作った人のログイン情報がこの端末のブラウザに残るため。ここの失敗で、作れた人を失敗扱いにしない
    return stamp;
  } finally {
    await deleteApp(tempApp);
  }
}
/* パスワードが最後に設定された時刻を、Firebaseのアカウント情報から読む(ミリ秒。読めなければnull)。
   変更したかどうかを本人に書き込ませなくても、ここが初期パスワードのときの値のままかで判定できる
   (一般スタッフはルール上プロフィールを書けないので、ルールを変えずに済む)。 */
async function passwordUpdatedAtOf(user){
  const host = USE_EMULATOR ? "http://127.0.0.1:9099/identitytoolkit.googleapis.com" : "https://identitytoolkit.googleapis.com";
  const idToken = await user.getIdToken();
  const timeout = new AbortController();
  const timer = setTimeout(()=> timeout.abort(), 10000); // 応答が返らないまま「読み込み中」で止まらないように
  const res = await fetch(`${host}/v1/accounts:lookup?key=${encodeURIComponent(fbApp.options.apiKey)}`, {
    method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify({idToken}), signal: timeout.signal,
  }).finally(()=> clearTimeout(timer));
  if(!res.ok) throw new Error(`アカウント情報を読めませんでした(${res.status})`);
  const v = Number((await res.json()).users?.[0]?.passwordUpdatedAt);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/* ---- ログインの一括作成(新しい店舗の立ち上げ用) ----
   在籍中でログイン未設定の人のアカウントを、システム管理者が入力した同じ初期パスワードでまとめて作る。
   パスワードはどこにも保存しない。各自が最初のログインで変える(下の「最初のログインでのパスワード変更」)。
   管理者は対象にしない。同じパスワードを知っている同僚が、変更前の管理者として全員分を読み書きできてしまうため、個別の「ログイン設定」で作る。
   既にアカウントがある社員CDは、本人のものか分からない(部外者が先に作った可能性もある)ので、設定済みにせず一覧で知らせる。 */
export function bulkLoginTargets(){
  return (appState.state?.staff || []).filter(s=> s.status === "active" && !s.hasLogin && !s.isAdmin && /^[0-9]+$/.test(String(s.code ?? "").trim()));
}
/* ボタンを出すのは、千葉NT以外の店舗の管理者(店長など)とシステム管理者。新しい店舗は、店長が自分でスタッフを登録してログインを作る運用のため。
   千葉NTには出さない(千葉NTには最初のログインでの変更の強制がなく、誤って押すと、未設定の人が全員同じパスワードのままになるため) */
export function canBulkLogin(){ return isCurrentUserAdmin() && STORE_ID !== DEFAULT_STORE_ID; }
async function runBulkLogin(password, onProgress){
  const targets = bulkLoginTargets();
  const created = [], existing = [], failed = [], noStamp = [];
  let stopped = false;
  appState.unsaved = true; // 作成の途中でページを閉じようとしたら警告する
  for(let i = 0; i < targets.length; i++){
    const st = targets[i];
    onProgress(`ログインを作成中です ${i+1}/${targets.length}\nこの画面を閉じないでください。`);
    try{
      const stamp = await createLoginAccount(st.code, password);
      st.hasLogin = true;
      if(stamp) st.initialPasswordAt = stamp; else noStamp.push(st);
      created.push(st);
    }catch(e){
      if(e.code === "auth/email-already-in-use"){ existing.push(st); }
      else {
        console.error("ログインの作成に失敗", st.code, e);
        failed.push(st);
        if(e.code === "auth/too-many-requests" || e.code === "auth/network-request-failed"){ stopped = true; break; } // 続けても失敗するので止める。もう一度押せば続きから作れる
      }
    }
    if(created.length && created.length % 10 === 0) await saveState(); // 途中で止まっても、作成済みの印を残す
    await new Promise(r=> setTimeout(r, 200));
  }
  const saved = created.length ? await saveState() : true;
  if(saved) clearDirty();
  return {created, existing, failed, noStamp, stopped, saved, total: targets.length};
}
export function openBulkLoginModal(){
  const n = bulkLoginTargets().length;
  showInputModal(
    `在籍中でログイン未設定の${n}人のアカウントを、同じ初期パスワードで作成します(管理者は対象外です。個別に「ログイン設定」を押してください)。\n初期パスワードを入力してください(6文字以上)。\nどこにも保存されないので、控えておいてください。本人は、最初のログインで変更します。`,
    async (password, close, setMessage)=>{
      if(!password || password.length < 6){ throw new Error("パスワードは6文字以上にしてください(Firebaseの制限です)。"); }
      const r = await runBulkLogin(password, setMessage);
      close();
      const names = list => list.map(s=> `${s.name}(${s.code})`).join("、");
      const lines = [`作成しました:${r.created.length}人 / 対象${r.total}人`];
      if(r.existing.length) lines.push(`\nアカウントが既にあるため、設定しませんでした(${r.existing.length}人):${names(r.existing)}\n本人のものか確認してから、個別に「ログイン設定」を押してください。`);
      if(r.failed.length) lines.push(`\n作成できませんでした(${r.failed.length}人):${names(r.failed)}`);
      if(r.noStamp.length) lines.push(`\n最初のログインでの変更を求められない人がいます(${r.noStamp.length}人):${names(r.noStamp)}\n本人に「パスワード変更」で変えてもらってください。`);
      if(r.stopped) lines.push(`\n通信エラーまたは回数の制限で途中で止めました。時間をおいて、もう一度ボタンを押すと続きから作成します。パスワードは同じものを入力してください。`);
      if(!r.saved) lines.push(`\n作成したアカウントの「設定済み」の印を保存できませんでした。この画面を閉じずに、保存できなかったときの案内から「もう一度保存」を押してください。`);
      showModal(lines.join("\n"), ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
      render();
    },
    {inputType:"text", placeholder:"初期パスワード", confirmLabel:"作成する", lockWhileSubmitting:true}
  );
}

/* ---------- 年度選択(ページ全体で共有) ---------- */
function renderYearPicker(){
  const box = document.createElement("div");
  box.style.cssText = "display:flex;align-items:center;gap:8px;white-space:nowrap;flex:none;";
  const lbl = document.createElement("span");
  lbl.style.cssText = "font-size:11px;color:#C8BBA8;white-space:nowrap;";
  lbl.textContent = "年度:";
  box.appendChild(lbl);
  const sel = document.createElement("select");
  sel.style.cssText = "font-size:11.5px;padding:2px 6px;border-radius:6px;border:1px solid rgba(255,255,255,.3);background:#fff;color:var(--ink);white-space:nowrap;";
  sel.innerHTML = appState.state.years.map(y=>`<option value="${y}" ${appState.selectedYear===y?"selected":""}>${y}年度</option>`).join("");
  sel.onchange = ()=>{ appState.selectedYear = sel.value; render(); };
  box.appendChild(sel);
  const addBtn = document.createElement("button");
  const nextYear = String(Math.max(...appState.state.years.map(Number)) + 1);
  addBtn.textContent = `+ ${nextYear}年度へ移行`;
  addBtn.style.cssText = "background:transparent;border:1px solid rgba(255,255,255,.3);color:#EFE5D6;border-radius:20px;padding:3px 12px;font-size:11px;cursor:pointer;font-family:inherit;white-space:nowrap;flex:none;";
  addBtn.onclick = ()=>{
    showModal(`${nextYear}年度を新しく追加します。全スタッフの評価データが未入力の状態で作成されます。よろしいですか?`, async ()=>{
      if(!(await snapshotOrAbort(`${nextYear}年度への移行の前`))) return;
      appState.state.staff.forEach(st=>{ st.yearData[nextYear] = emptyPeriods(); });
      appState.state.years.push(nextYear);
      appState.selectedYear = nextYear;
      saveState();
      render();
    }, {confirmLabel:"追加する"});
  };
  if(isCurrentUserAdmin()){
    box.appendChild(addBtn);
  }
  return box;
}

let topMenuOpen = false; // モバイル表示でのヘッダー「⋮」メニュー開閉状態
function renderTopRightContent(){
  if(displayMode !== "mobile"){
    const wrap = document.createElement("div");
    wrap.style.cssText = "display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex:none;";
    wrap.appendChild(renderYearPicker());
    wrap.appendChild(renderUserPicker());
    return wrap;
  }

  // スマホ表示: 年度・ログイン関連は「⋮」1つにまとめ、普段は最小限の表示にする
  const wrap = document.createElement("div");
  wrap.style.cssText = "position:relative;flex:none;";
  const moreBtn = document.createElement("button");
  moreBtn.textContent = "⋮";
  moreBtn.style.cssText = "background:transparent;border:1px solid rgba(255,255,255,.35);color:#EFE5D6;border-radius:20px;padding:4px 16px;font-size:17px;font-weight:900;cursor:pointer;font-family:inherit;line-height:1;";
  moreBtn.onclick = ()=>{ topMenuOpen = !topMenuOpen; render(); };
  wrap.appendChild(moreBtn);

  if(topMenuOpen){
    const panel = document.createElement("div");
    panel.style.cssText = "position:absolute;right:0;top:100%;margin-top:6px;background:#fff;border:1px solid var(--line);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.24);z-index:50;min-width:230px;max-width:calc(100vw - 40px);padding:14px;display:flex;flex-direction:column;gap:10px;text-align:left;";

    const yearRow = document.createElement("div");
    yearRow.style.cssText = "display:flex;align-items:center;gap:8px;";
    const yearLbl = document.createElement("span");
    yearLbl.style.cssText = "font-size:12px;color:var(--muted);font-weight:700;flex:none;";
    yearLbl.textContent = "年度:";
    yearRow.appendChild(yearLbl);
    const sel = document.createElement("select");
    sel.style.cssText = "flex:1;font-size:12.5px;padding:5px 6px;";
    sel.innerHTML = appState.state.years.map(y=>`<option value="${y}" ${appState.selectedYear===y?"selected":""}>${y}年度</option>`).join("");
    sel.onchange = ()=> guardedNavigate(()=>{ appState.selectedYear = sel.value; render(); }, ()=>{ sel.value = appState.selectedYear; });
    yearRow.appendChild(sel);
    panel.appendChild(yearRow);

    if(isCurrentUserAdmin()){
      const nextYear = String(Math.max(...appState.state.years.map(Number)) + 1);
      const addBtn2 = document.createElement("button");
      addBtn2.textContent = `+ ${nextYear}年度へ移行`;
      addBtn2.style.cssText = "background:transparent;border:1px solid var(--ember);color:var(--ember-dark);border-radius:20px;padding:7px 12px;font-size:12px;font-weight:700;cursor:pointer;font-family:inherit;";
      addBtn2.onclick = ()=>{
        topMenuOpen = false;
        showModal(`${nextYear}年度を新しく追加します。全スタッフの評価データが未入力の状態で作成されます。よろしいですか?`, async ()=>{
          if(!(await snapshotOrAbort(`${nextYear}年度への移行の前`))) return;
          appState.state.staff.forEach(st=>{ st.yearData[nextYear] = emptyPeriods(); });
          appState.state.years.push(nextYear);
          appState.selectedYear = nextYear;
          saveState();
          render();
        }, {confirmLabel:"追加する"});
      };
      panel.appendChild(addBtn2);
    }

    const hr = document.createElement("div");
    hr.style.cssText = "border-top:1px solid var(--line);margin:2px 0;";
    panel.appendChild(hr);

    const loginLbl = document.createElement("div");
    loginLbl.style.cssText = "font-size:12.5px;color:var(--muted);";
    loginLbl.textContent = appState.currentPersonName ? `ログイン中: ${appState.currentPersonName}さん` : "ログイン中: (照合不可)";
    panel.appendChild(loginLbl);

    const pwBtn = document.createElement("button");
    pwBtn.textContent = "パスワード変更";
    pwBtn.style.cssText = "background:#fff;border:1px solid var(--line);color:var(--ink);border-radius:8px;padding:8px 12px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;text-align:left;";
    pwBtn.onclick = ()=>{
      topMenuOpen = false;
      render();
      openPasswordChangeModal();
    };
    panel.appendChild(pwBtn);

    const logoutBtn = document.createElement("button");
    logoutBtn.textContent = "ログアウト";
    logoutBtn.style.cssText = "background:#fff;border:1px solid #B23A2E;color:#B23A2E;border-radius:8px;padding:8px 12px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;text-align:left;";
    logoutBtn.onclick = ()=> guardedNavigate(()=> signOut(auth));
    panel.appendChild(logoutBtn);

    wrap.appendChild(panel);
  }
  return wrap;
}

/* ---------- 変更履歴の記録 ---------- */
/* 評価スコア以外の重要な変更(管理者権限の付与・剥奪、シフトデータの削除など)を
   変更履歴に記録するための汎用ヘルパー。diffAndLogと同じ形式のエントリを1件追加する。 */
export function logGenericChange(staffName, field, oldValue, newValue){
  appState.state.history.unshift({
    id: "h"+Date.now()+Math.random().toString(36).slice(2,6),
    ts: new Date().toISOString(), user: appState.currentPersonName || `(不明:${getLoginCode()})`,
    staffName, year:"-", period:"-", field, oldValue, newValue,
  });
}
export function diffAndLog(staffObj, year, period, before, after){
  const entries = [];
  ALL_ITEMS.forEach(it=>{
    const ov = before.scores[it.name] ?? 0, nv = after.scores[it.name] ?? 0;
    if(ov !== nv) entries.push({field: it.name, oldValue: String(ov), newValue: String(nv)});
  });
  if((before.bonus ?? 0) !== (after.bonus ?? 0)) entries.push({field:"加点", oldValue:String(before.bonus ?? 0), newValue:String(after.bonus ?? 0)});
  if((before.evaluator || "") !== (after.evaluator || "")) entries.push({field:"評価者", oldValue: before.evaluator || "(未選択)", newValue: after.evaluator || "(未選択)"});
  if((before.comment || "") !== (after.comment || "")) entries.push({field:"コメント", oldValue:"(変更前あり)", newValue:"(変更後あり)"});
  if((before.evaluatorGoal || "") !== (after.evaluatorGoal || "")) entries.push({field:"目標設定", oldValue:"(変更前あり)", newValue:"(変更後あり)"});
  if(!!before.confirmed !== !!after.confirmed) entries.push({field:"ステータス", oldValue: before.confirmed ? "確定" : "編集中", newValue: after.confirmed ? "確定" : "編集中"});
  if(!!before.exempt !== !!after.exempt) entries.push({field:"評価対象外", oldValue: before.exempt ? "対象外" : "対象内", newValue: after.exempt ? "対象外" : "対象内"});
  if(entries.length===0 && !before.saved && after.saved) entries.push({field:"入力", oldValue:"未入力", newValue:"入力済み(点数の変更なし)"});
  if(entries.length===0) return;
  const ts = new Date().toISOString();
  entries.forEach(e=>{
    appState.state.history.unshift({
      id: "h"+Date.now()+Math.random().toString(36).slice(2,6),
      ts, user: appState.currentPersonName || `(不明:${getLoginCode()})`, staffName: staffObj.name, year, period,
      field: e.field, oldValue: e.oldValue, newValue: e.newValue,
    });
  });
}

/* ============================== 未保存ガード ==============================
   評価入力・自己評価・マイページの目標で、保存していない変更がある状態で画面を離れようとしたら確認する。
   (editingFormは入力欄にフォーカスしただけでもONになるため、未保存の判定には別のフラグを使う) */
export function guardedNavigate(go, onStay){
  if(!appState.unsaved || !appState.leaveGuard){ go(); return; }
  const g = appState.leaveGuard;
  showModal("保存していない変更があります。", async ()=>{
    const ok = await g.save();
    if(ok === false) return; // 保存できなかったら移動しない(入力を残したまま、保存失敗の案内を出す)
    clearDirty();
    go();
  }, {
    confirmLabel:"保存して移動", cancelLabel:"戻る",
    altLabel:"保存せず移動", onAlt:()=>{ g.discard(); clearDirty(); go(); },
    onCancel: onStay,
  });
}
window.addEventListener("beforeunload", (e)=>{
  if(appState.unsaved){ e.preventDefault(); e.returnValue = ""; }
});

/* ============================== タブ ============================== */
export const ADMIN_TABS = [
  {id:"home",       label:"ホーム"},
  {id:"dashboard",  label:"ATS評価-全体"},
  {id:"personal",   label:"ATS評価-個人"},
  {id:"entry",      label:"ATS評価入力"},
  {id:"goalTraining", label:"目標・教育"},
  {id:"analysis",    label:"データ分析"},
  {id:"shifts",     label:"シフトデータ"},
  {id:"staffAdmin", label:"スタッフマスタ"},
  {id:"guideline",  label:"評価ガイドライン"},
  {id:"history",    label:"変更履歴"},
];
/* 一般スタッフ(評価者でも管理者でもない被評価者)専用の、必要最小限のタブ構成。
   マイページは自分の評価を確認、自己評価・目標設定は自分で入力する画面。 */
export const GENERAL_TABS = [
  {id:"home",       label:"ホーム"},
  {id:"myPage",     label:"マイページ"},
  {id:"mySelfEval", label:"自己評価"},
  {id:"myNotes",    label:"チャット"},
  {id:"guideline",  label:"評価ガイドライン", short:"ガイド"},
];
/* 評価者でありながら自分も評価される人(社員以外の評価者)は、
   「評価者メニュー」と「自分の評価(一般スタッフと同じ画面)」を切り替えて使う。この端末だけの表示設定 */
let viewSelf = false;
function canUseSelfView(){
  const s = currentStaffObj();
  return !!(s && isPrivilegedUser() && s.isEvaluatee);
}
function usesAdminView(){ return isPrivilegedUser() && !(viewSelf && canUseSelfView()); }
function renderViewSwitch(){
  const box = document.getElementById("view-switch");
  if(!box) return;
  box.innerHTML = "";
  box.style.display = canUseSelfView() ? "" : "none";
  if(!canUseSelfView()) return;
  const me = currentStaffObj();
  const staffNews = Object.keys(resultNews(me, appState.selectedYear)).length + unseenNotes(me).length;
  const evalNews = (appState.homePeriod ? selfNews(me, appState.selectedYear, appState.homePeriod).length : 0) + assigneeNoteNews(me).length;
  [{self:false, label:"評価者メニュー"}, {self:true, label:"自分の評価"}].forEach(o=>{
    const b = document.createElement("button");
    b.textContent = o.label;
    const showDot = (usesAdminView() === o.self) && (o.self ? staffNews : evalNews) > 0; // 今いない側に新着があるときだけ
    if(showDot) b.insertAdjacentHTML("beforeend", `<span class="nb-dot"></span>`);
    b.className = (usesAdminView() !== o.self) ? "active" : "";
    b.onclick = ()=>{
      if(b.classList.contains("active")) return;
      guardedNavigate(()=>{ viewSelf = o.self; appState.activeTab = "home"; topMenuOpen = false; render(); window.scrollTo(0,0); });
    };
    box.appendChild(b);
  });
}

function renderTabs(){
  const nav = document.getElementById("tabs");
  nav.innerHTML = "";
  renderViewSwitch();
  const adminView = usesAdminView();
  const tabsToUse = adminView ? ADMIN_TABS : GENERAL_TABS;
  // 一般ユーザーはタブが少ないので、スマホでは画面下の固定ナビにする
  nav.classList.toggle("general-nav", !adminView);
  document.body.classList.toggle("has-bottom-nav", !adminView && displayMode==="mobile");
  setTimeout(refreshTabFollow, 0); // タブを描き終えてから、帯の高さを測り直す(管理者⇔自分の評価の切り替えで出す・出さないも変わる)
  if(!tabsToUse.some(t=>t.id===appState.activeTab)){
    appState.activeTab = tabsToUse[0].id;
  }
  const badges = tabBadges(adminView);
  tabsToUse.forEach(t=>{
    const b = document.createElement("button");
    const bd = badges[t.id];
    b.innerHTML = `<span class="tl">${t.label}</span><span class="ts">${t.short || t.label}</span>` + (bd===true ? `<span class="nb-dot"></span>` : bd ? `<span class="nb-count">${bd>99?"99+":bd}</span>` : "");
    b.className = (t.id===appState.activeTab ? "active" : "") + (bd ? " has-badge" : "");
    b.onclick = ()=> guardedNavigate(()=>{ appState.editingForm = false; topMenuOpen = false; appState.activeTab = t.id; render(); });
    nav.appendChild(b);
  });
}
export function renderPeriodButtons(selected, onSelect, marks){
  const row = document.createElement("div");
  row.className = "period-row";
  const lbl = document.createElement("span");
  lbl.className = "lbl";
  lbl.textContent = "評価時期:";
  row.appendChild(lbl);
  const group = document.createElement("div");
  group.className = "btn-group";
  PERIODS.forEach(p=>{
    const b = document.createElement("button");
    b.className = "period-btn" + (p===selected ? " active" : "");
    const mk = marks && marks[p];
    b.innerHTML = `${periodName(p)}<span class="range">${PERIOD_INFO[p].range}</span>` + (mk ? `<span class="new-tag${mk==="updated"?" upd":""}">${mk==="updated"?"更新":"NEW"}</span>` : "");
    b.title = periodFull(p);
    b.onclick = ()=> onSelect(p);
    group.appendChild(b);
  });
  row.appendChild(group);
  return row;
}
let defaultsApplied = false;
/* 指定した年度・時期について、対象となる全スタッフ(在籍中の被評価者)が確定済み(または評価対象外)かどうか。
   「ATS評価-全体」下部の「未確定◯名」表示と同じ母集団(在籍中のみ)で判定する。
   対象者が1人もいない場合はfalse扱い(進める根拠がないため)。 */
function isPeriodFullyConfirmed(fiscalYear, period){
  const evaluatees = appState.state.staff.filter(s=>s.isEvaluatee && s.status==="active");
  if(evaluatees.length===0) return false;
  return evaluatees.every(s=>{
    const yd = s.yearData[fiscalYear];
    const pd = yd ? yd[period] : undefined;
    if(!pd) return false;
    return !!(pd.confirmed || pd.exempt);
  });
}
/* 時期を1つ先に進める。「1月」の次は翌年度の「4月」だが、翌年度がまだ作られていない場合は
   進めようがないので、そのまま(変化なし)を返す。 */
export function advancePeriod(fiscalYear, period){
  const idx = PERIODS.indexOf(period);
  if(idx < PERIODS.length-1){
    return { period: PERIODS[idx+1], fiscalYear };
  }
  const nextYear = String(Number(fiscalYear)+1);
  if(appState.state.years.includes(nextYear)){
    return { period: PERIODS[0], fiscalYear: nextYear };
  }
  return { period, fiscalYear }; // これ以上進められない
}
/* 「1つ前の評価時期」を返す(1月の前は前年度の10月)。前年度自体が存在しない場合はnull。
   目標は「設定した期間の次の期間に対する目標」として扱うため、
   「今の期間の目標を振り返る」には1つ前の期間に設定された目標を見に行く必要がある。 */
export function previousPeriodRef(fiscalYear, period){
  const idx = PERIODS.indexOf(period);
  if(idx > 0) return { period: PERIODS[idx-1], fiscalYear };
  const prevYear = String(Number(fiscalYear)-1);
  if(appState.state.years.includes(prevYear)) return { period: PERIODS[PERIODS.length-1], fiscalYear: prevYear };
  return null;
}
export function periodLabel(ref, currentFiscalYear){
  if(!ref) return "";
  return ref.fiscalYear===currentFiscalYear ? periodName(ref.period) : `${ref.fiscalYear}年度${periodName(ref.period)}`;
}
function applyDefaultYearAndPeriod(){
  if(defaultsApplied) return;
  defaultsApplied = true;
  let { period, fiscalYear } = computeCurrentPeriodDefault();
  fiscalYear = appState.state.years.includes(fiscalYear) ? fiscalYear : appState.state.years[appState.state.years.length-1];
  if(isPrivilegedUser()){
    // 日付ベースの時期が全員確定済みなら、まだ確定しきっていない時期まで自動で進める
    for(let i=0; i<PERIODS.length*appState.state.years.length; i++){
      if(!isPeriodFullyConfirmed(fiscalYear, period)) break;
      const next = advancePeriod(fiscalYear, period);
      if(next.period===period && next.fiscalYear===fiscalYear) break; // これ以上進めない
      period = next.period;
      fiscalYear = next.fiscalYear;
    }
    // 一般スタッフの端末は本人の分しか持たず「全員確定」を判定できないので、管理者の端末が決めた結果を共有する
    if(isCurrentUserAdmin() && (appState.serverDefaultPeriod?.period !== period || appState.serverDefaultPeriod?.fiscalYear !== fiscalYear)){
      set(ref(db, `stores/${STORE_ID}/ats/meta/defaultPeriod`), {fiscalYear, period})
        .catch(e=> console.warn("初期表示の時期を共有できませんでした", e));
    }
  } else {
    // 管理者の端末が決めた時期と、日付どおりの時期のうち、新しいほうを使う
    // (管理者がしばらく開いていないと、共有された時期が古いままのことがあるため)
    const order = p=> Number(p.fiscalYear)*PERIODS.length + PERIODS.indexOf(p.period);
    const shared = appState.serverDefaultPeriod;
    if(shared && PERIODS.includes(shared.period) && appState.state.years.includes(shared.fiscalYear) && order(shared) > order({fiscalYear, period})){
      period = shared.period;
      fiscalYear = shared.fiscalYear;
    }
  }
  appState.selectedYear = fiscalYear;
  appState.dashboardPeriod = period;
  appState.entrySelectedPeriod = period;
  appState.personalChartPeriod = period;
  appState.analysisPeriod = period;
  appState.myPagePeriod = period;
  appState.mySelfPeriod = period;
  appState.goalTrainingPeriod = period;
  appState.homePeriod = period;
}

/* ---------- パソコン/スマホ表示切り替え ---------- */
/* 表示モードは画面幅から自動で決める(手動の切り替えボタンは廃止) */
const narrowQuery = (typeof window!=="undefined" && window.matchMedia) ? window.matchMedia("(max-width:760px)") : null;
let displayMode = narrowQuery && narrowQuery.matches ? "mobile" : "pc";
function applyDisplayMode(){
  document.body.classList.toggle("mobile-mode", displayMode==="mobile");
  refreshTabFollow();
}

/* スマホの管理者画面では、下に送るとタブ(画面の上の部分)がページと一緒に消える。
   長い画面から別のタブへ移るのに一番上まで戻らなくて済むよう、少し上に戻したときだけタブの行を細い帯として出し、
   また下に送ると隠す。下の固定ナビがある一般スタッフの画面とPCでは何もしない */
let tabFollowLastY = 0;
let tabFollowTicking = false;
function refreshTabFollow(){
  tabFollowTicking = false;
  const header = document.querySelector("#app header");
  const nav = document.getElementById("tabs");
  if(!header || !nav) return;
  const y = Math.max(0, window.scrollY); // iOSで一番上を越えて引っ張ったときのマイナスを除く
  const on = document.body.classList.contains("mobile-mode") && !document.body.classList.contains("has-bottom-nav") && nav.children.length > 0;
  if(!on){
    header.classList.remove("hdr-follow", "hdr-hidden");
    tabFollowLastY = y;
    return;
  }
  const border = parseFloat(getComputedStyle(header).borderBottomWidth) || 0;
  const barH = nav.offsetHeight + border;     // 帯として見せる高さ(タブの行+下のオレンジの線)
  const stickAt = header.offsetHeight - barH; // ここまで送ると上の部分が隠れ、タブの行だけが残る
  header.style.setProperty("--hdr-top", `${-stickAt}px`);
  header.style.setProperty("--hdr-bar", `${barH}px`);
  header.classList.add("hdr-follow");
  const dy = y - tabFollowLastY;
  if(y <= stickAt){ header.classList.remove("hdr-hidden"); tabFollowLastY = y; return; } // 上の部分が見えている間はいつもどおり
  // 指の小さな揺れで出たり消えたりしないよう、少し動いてから判断する
  if(dy > 6){ header.classList.add("hdr-hidden"); tabFollowLastY = y; }
  else if(dy < -6){ header.classList.remove("hdr-hidden"); tabFollowLastY = y; }
}
window.addEventListener("scroll", ()=>{
  if(tabFollowTicking) return;
  tabFollowTicking = true;
  requestAnimationFrame(refreshTabFollow);
}, {passive:true});
window.addEventListener("resize", refreshTabFollow);
if(narrowQuery){
  const onWidthChange = (e)=>{
    const next = e.matches ? "mobile" : "pc";
    if(next===displayMode) return;
    displayMode = next;
    applyDisplayMode();
    if(appState.firstLoadDone) render();
  };
  if(narrowQuery.addEventListener) narrowQuery.addEventListener("change", onWidthChange);
  else if(narrowQuery.addListener) narrowQuery.addListener(onWidthChange);
}
applyDisplayMode();

/* 再描画(他端末の更新の反映など)で画面を作り直すと、表の横・縦スクロールやページ位置、
   開いていた折りたたみが初期状態に戻ってしまう。同じ画面を描き直すときは、それらを覚えておいて戻す。 */
const SCROLL_BOX_SELECTOR = '.table-wrap, [style*="overflow"]';
let lastRenderedView = null;
function captureViewState(){
  const main = document.getElementById("main");
  const nav = document.getElementById("tabs");
  return {
    winX: window.scrollX, winY: window.scrollY,
    navLeft: nav ? nav.scrollLeft : 0,
    boxes: [...main.querySelectorAll(SCROLL_BOX_SELECTOR)].map(el=>[el.scrollLeft, el.scrollTop]),
    details: [...main.querySelectorAll("details")].map(d=>d.open),
  };
}
function restoreViewState(v){
  const main = document.getElementById("main");
  main.querySelectorAll("details").forEach((d,i)=>{ if(i < v.details.length) d.open = v.details[i]; });
  main.querySelectorAll(SCROLL_BOX_SELECTOR).forEach((el,i)=>{
    if(i >= v.boxes.length) return;
    el.scrollLeft = v.boxes[i][0];
    el.scrollTop = v.boxes[i][1];
  });
  const nav = document.getElementById("tabs");
  if(nav) nav.scrollLeft = v.navLeft;
  window.scrollTo(v.winX, v.winY);
}
/* スタッフのオブジェクトを作り替えずに中身だけ更新する。
   評価入力などの画面は表示中のオブジェクトを直接書き換えているため、作り替えると入力が宙に浮いてしまう */
function syncInto(target, src){
  Object.keys(target).forEach(k=>{ if(!(k in src)) delete target[k]; });
  Object.keys(src).forEach(k=>{
    if(isPlainObj(target[k]) && isPlainObj(src[k])) syncInto(target[k], src[k]);
    else target[k] = src[k];
  });
}
function syncStaffInPlace(newStaff){
  const byId = new Map(appState.state.staff.map(s=>[s.id, s]));
  appState.state.staff = newStaff.map(ns=>{
    const cur = byId.get(ns.id);
    if(!cur) return ns;
    syncInto(cur, ns);
    return cur;
  });
}
/* 他の端末の更新で描き直すとき、文字を入力している途中なら入力が消えないよう、入力が終わるまで待つ */
let typedSinceRender = false;
let pendingRender = false;
function isTextField(el){
  if(!el) return false;
  if(el.tagName === "TEXTAREA") return true;
  return el.tagName === "INPUT" && !["checkbox","radio","range","button","submit","file"].includes(el.type);
}
function requestRender(){
  if(typedSinceRender || isTextField(document.activeElement)){ pendingRender = true; return; }
  render();
}
export function render(){
  typedSinceRender = false;
  pendingRender = false;
  const viewKey = `${appState.activeTab}|${appState.selectedYear}`;
  const keepView = appState.firstLoadDone && lastRenderedView === viewKey ? captureViewState() : null;
  seenMarkedInRender = false;
  renderView();
  if(seenMarkedInRender) renderTabs(); // 画面を開いて既読にした分、タブの目印を付け直す
  lastRenderedView = `${appState.activeTab}|${appState.selectedYear}`;
  if(keepView && lastRenderedView === viewKey) restoreViewState(keepView);
}
function renderView(){
  if(passwordGateBlocks()){ renderPasswordGate(); return; }
  applyDefaultYearAndPeriod();
  ensureSeenSubscription();
  if(freshTab !== appState.activeTab){ freshTab = appState.activeTab; freshResults.clear(); freshNoteIds.clear(); }
  renderTabs();
  const topSlot = document.getElementById("top-right-slot");
  topSlot.innerHTML = "";
  topSlot.appendChild(renderTopRightContent());
  const main = document.getElementById("main");
  main.innerHTML = "";
  appState.leaveGuard = null;
  if(appState.activeTab==="home"){ main.appendChild(usesAdminView() ? renderHomeAdmin() : renderHomeGeneral()); return; }
  if(!usesAdminView()){
    if(appState.activeTab==="myPage")         main.appendChild(renderMyPage());
    else if(appState.activeTab==="mySelfEval") main.appendChild(renderMySelfEval());
    else if(appState.activeTab==="myNotes")    main.appendChild(renderMyNotes());
    else if(appState.activeTab==="guideline")  main.appendChild(renderGuideline());
    else main.appendChild(renderMyPage());
    return;
  }
  if(appState.activeTab==="dashboard")  main.appendChild(renderDashboard());
  if(appState.activeTab==="entry")      main.appendChild(renderEntry());
  if(appState.activeTab==="personal")   main.appendChild(renderPersonal());
  if(appState.activeTab==="goalTraining") main.appendChild(renderGoalTraining());
  if(appState.activeTab==="analysis")    main.appendChild(renderAnalysis());
  if(appState.activeTab==="shifts")     main.appendChild(renderShifts());
  if(appState.activeTab==="staffAdmin") main.appendChild(renderStaffAdmin());
  if(appState.activeTab==="guideline")  main.appendChild(renderGuideline());
  if(appState.activeTab==="history")    main.appendChild(renderHistory());
}

/* ---------- 複数の画面で使う部品(スタッフの検索欄・カテゴリの色・評価入力の変更前の写し・サーバー上の期間データ・点数表・チャット(一言メモ)) ---------- */
/* 名前で絞り込める検索欄。プルダウンだと人数が多い時に探しづらいための代替。
   input+datalistではなく自前でドロップダウンパネルを描画している(iOS Safariでdatalistの候補が
   ほぼ表示されない/不安定という問題があるため、どの端末でも同じ見た目・動きになるようにした)。 */
export function buildStaffSearchInput(visibleStaff, selectedId, onSelect){
  const STATUS_LABEL = {active:"", leave:"(休職)", resigned:"(退職)"};
  const labelFor = s => `${s.name}${STATUS_LABEL[s.status]||""}`;
  const box = document.createElement("div");
  box.style.cssText = "position:relative;flex:1;";
  const input = document.createElement("input");
  input.type = "text";
  input.placeholder = "名前で検索...";
  input.autocomplete = "off";
  const current = visibleStaff.find(s=>s.id===selectedId);
  input.value = current ? labelFor(current) : "";
  box.appendChild(input);

  const panel = document.createElement("div");
  panel.style.cssText = "position:absolute;top:100%;left:0;right:0;background:#fff;border:1px solid var(--line);border-radius:8px;margin-top:4px;max-height:260px;overflow-y:auto;z-index:30;box-shadow:0 8px 24px rgba(0,0,0,0.14);display:none;";
  box.appendChild(panel);

  function renderPanel(filterText){
    const q = (filterText||"").trim().toLowerCase();
    const matches = visibleStaff.filter(s=> !q || labelFor(s).toLowerCase().includes(q));
    panel.innerHTML = "";
    if(matches.length===0){
      const empty = document.createElement("div");
      empty.style.cssText = "padding:10px 14px;color:var(--muted);font-size:13px;";
      empty.textContent = "該当するスタッフがいません";
      panel.appendChild(empty);
    } else {
      matches.forEach(s=>{
        const item = document.createElement("div");
        item.textContent = labelFor(s);
        item.style.cssText = "padding:9px 14px;font-size:13.5px;cursor:pointer;";
        item.onmouseenter = ()=>{ item.style.background = "var(--cream)"; };
        item.onmouseleave = ()=>{ item.style.background = ""; };
        // blurより先に発火させたいのでmousedownで拾う(タッチ操作でも同様に発火する)
        item.onmousedown = (e)=>{
          e.preventDefault();
          input.value = labelFor(s);
          panel.style.display = "none";
          onSelect(s.id);
        };
        panel.appendChild(item);
      });
    }
    panel.style.display = "block";
  }

  input.oninput = ()=> renderPanel(input.value);
  input.onfocus = ()=>{ input.select(); renderPanel(""); };
  input.onblur = ()=>{ setTimeout(()=>{ panel.style.display = "none"; }, 120); };
  return box;
}
export const CAT_CLASS = {kitchen:"cat-kitchen", hall:"cat-hall", special:"cat-special", shift:"cat-shift", attitude:"cat-attitude"};
export const editSnapshots = {}; // key: `${staffId}:${period}` -> 直近保存時点のperiodDataのコピー(履歴の差分計算用)
/* サーバー上の(=最後に全員で共有された)その期間のデータ */
export function serverPeriod(staffId, year, period){
  const s = (appState.lastServerCore?.staff||[]).find(x=>x.id===staffId);
  const pd = s?.yearData?.[year]?.[period];
  return pd ? JSON.parse(JSON.stringify(pd)) : null;
}
/* 評価入力・自己評価で共通の点数表(チップ)。
   チップ押下時にrender()を呼ぶと画面全体が再構築され横スクロール位置が戻るため、
   値の更新とその行の見た目だけをその場で切り替え、追加処理はonChangeに任せる。 */
export function buildScoreChipTable(scores, {locked=false, onChange=()=>{}, cats=CATEGORIES} = {}){ // cats:一部の区分だけ出すとき(自己評価の手順)
  const list = document.createElement("div");
  list.className = "score-list";
  if(locked) list.style.opacity = "0.6";
  cats.forEach(cat=>{
    const head = document.createElement("div");
    head.className = "score-cat " + CAT_CLASS[cat.id];
    head.textContent = cat.label;
    list.appendChild(head);
    cat.items.forEach(it=>{
      const row = document.createElement("div");
      row.className = "score-item";
      const nm = document.createElement("div");
      nm.className = "nm";
      nm.textContent = it.name;
      row.appendChild(nm);
      const chipGroup = document.createElement("div");
      chipGroup.className = "chip-group";
      const current = scores[it.name] ?? 0;
      for(let v=0; v<=it.max; v++){
        const chip = document.createElement("button");
        chip.className = "chip-btn" + (v===current ? " selected" : "");
        chip.textContent = v;
        chip.disabled = locked;
        chip.onclick = ()=>{
          scores[it.name] = v;
          chipGroup.querySelectorAll(".chip-btn").forEach(b=> b.classList.remove("selected"));
          chip.classList.add("selected");
          onChange();
        };
        chipGroup.appendChild(chip);
      }
      row.appendChild(chipGroup);
      list.appendChild(row);
    });
  });
  return list;
}

/* 一言メモ(成長ログ)をチャットの形で見せる。四半期の正式な評価とは別に、評価者・本人どちらからでも
   気づいた時に書ける、期間に紐付かないやりとり。業務の悩みなども話せるよう、2026-11 にチャットの見た目にした。
   保存する形(staffObj.growthNotes の {id, ts, author, authorCode, text})と、読める人(本人・管理者・評価者)は
   一言メモのときと同じ。メモタブ(本人)と目標・教育(評価者)の両方から同じ内容を読み書きする。 */
let editingNoteId = null; // 編集中のメッセージID(再描画をまたいで保持)
const chatDrafts = {};    // 送信前の入力(スタッフidごと)。ほかの人の書き込みで画面が描き直されても消えないように
/* チャットのカード全体(回4の29(2026-12-03)で、長かったこの関数を、区切りごとの関数に分けた。動きは変えていない) */
export function renderGrowthNotes(staffObj, opts = {}){
  const card = document.createElement("div");
  card.className = "card";
  const isSelf = currentStaffObj()?.id === staffObj.id;
  card.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:4px;">チャット</div>
    <div style="font-size:12px;color:var(--muted);line-height:1.6;margin-bottom:12px;">${isSelf ? "あなた" : `${esc(staffObj.name)}さん`}と、この店舗の管理者・評価者が読めます。できるようになったこと、困っていること、相談したいことを気軽に書いてください。</div>`;

  const listWrap = buildNoteList(staffObj, opts);
  card.appendChild(listWrap);
  // 開いたときは、いちばん新しいメッセージ(下)が見えるようにする(画面に置かれてから動かす)
  if(!editingNoteId) setTimeout(()=>{ listWrap.scrollTop = listWrap.scrollHeight; }, 0);

  card.appendChild(buildNoteInputRow(staffObj));
  return card;
}

/* メッセージの一覧(古い順。新しいものが下) */
function buildNoteList(staffObj, opts){
  const listWrap = document.createElement("div");
  listWrap.style.cssText = "display:flex;flex-direction:column;gap:12px;margin-bottom:14px;max-height:420px;overflow-y:auto;padding:2px;";
  const notes = [...(staffObj.growthNotes||[])].sort((a,b)=> (a.ts||"").localeCompare(b.ts||"")); // 古い順(新しいものが下)
  if(notes.length===0){
    listWrap.innerHTML = `<div class="empty">まだメッセージはありません</div>`;
  } else {
    notes.forEach(n=> listWrap.appendChild(buildNoteRow(n, staffObj, opts)));
  }
  return listWrap;
}

/* メッセージ1件。上に日時(と書いた人・NEW)、下に本文か編集欄。自分のメッセージには「編集」「削除」を付ける */
function buildNoteRow(n, staffObj, opts){
  const isMine = n.author === appState.currentPersonName;
  const row = document.createElement("div");
  row.style.cssText = `display:flex;flex-direction:column;align-items:${isMine ? "flex-end" : "flex-start"};`;
  const dateStr = new Date(n.ts).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  const meta = document.createElement("div");
  meta.style.cssText = "font-size:11px;color:var(--muted);font-weight:700;margin-bottom:3px;";
  meta.textContent = isMine ? dateStr : `${n.author||""} ・ ${dateStr}`;
  if(opts.fresh && opts.fresh.has(n.id)) meta.insertAdjacentHTML("afterbegin", `<span class="new-tag" style="margin-right:6px;">NEW</span>`);
  row.appendChild(meta);

  if(editingNoteId === n.id){
    row.appendChild(buildNoteEditBox(n));
  } else {
    row.appendChild(buildNoteBubble(n, isMine));
    if(isMine) row.appendChild(buildNoteActions(n, staffObj));
  }
  return row;
}

/* 自分のメッセージを書き直す欄(「キャンセル」「保存」) */
function buildNoteEditBox(n){
  const box = document.createElement("div");
  box.style.cssText = "width:85%;";
  const editArea = document.createElement("textarea");
  editArea.value = n.text;
  editArea.style.cssText = "min-height:60px;margin-bottom:6px;";
  box.appendChild(editArea);
  const editRow = document.createElement("div");
  editRow.style.cssText = "display:flex;gap:6px;justify-content:flex-end;";
  const cancelBtn = document.createElement("button");
  cancelBtn.className = "ghost small";
  cancelBtn.textContent = "キャンセル";
  cancelBtn.onclick = ()=>{ editingNoteId = null; render(); };
  const saveEditBtn = document.createElement("button");
  saveEditBtn.className = "primary";
  saveEditBtn.textContent = "保存";
  saveEditBtn.onclick = async ()=>{
    const v = editArea.value.trim();
    if(!v) return;
    n.text = v;
    editingNoteId = null;
    await saveState();
    render();
  };
  editRow.appendChild(cancelBtn);
  editRow.appendChild(saveEditBtn);
  box.appendChild(editRow);
  return box;
}

/* 本文の吹き出し(自分のものは右寄せ・色違い) */
function buildNoteBubble(n, isMine){
  const bubble = document.createElement("div");
  bubble.style.cssText = `max-width:85%;padding:8px 12px;font-size:13.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;border:1px solid var(--line);`
    + (isMine ? "background:var(--amber-bg);border-radius:14px 14px 4px 14px;" : "background:var(--cream);border-radius:14px 14px 14px 4px;");
  bubble.textContent = n.text || "";
  return bubble;
}

/* 自分のメッセージの下の「編集」「削除」 */
function buildNoteActions(n, staffObj){
  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:10px;margin-top:3px;";
  const linkStyle = "background:none;border:none;color:var(--muted);font-size:11px;cursor:pointer;font-family:inherit;text-decoration:underline;padding:0;";
  const editBtn = document.createElement("button");
  editBtn.textContent = "編集";
  editBtn.style.cssText = linkStyle;
  editBtn.onclick = ()=>{ editingNoteId = n.id; render(); };
  const delBtn = document.createElement("button");
  delBtn.textContent = "削除";
  delBtn.style.cssText = linkStyle;
  delBtn.onclick = ()=>{
    showModal("このメッセージを削除しますか?", async ()=>{
      staffObj.growthNotes = (staffObj.growthNotes||[]).filter(x=>x.id!==n.id);
      await saveState();
      render();
    }, {confirmLabel:"削除する"});
  };
  actions.appendChild(editBtn);
  actions.appendChild(delBtn);
  return actions;
}

/* 入力欄と「送信」。書きかけは chatDrafts に残す */
function buildNoteInputRow(staffObj){
  const inputRow = document.createElement("div");
  inputRow.style.cssText = "display:flex;gap:8px;align-items:flex-end;";
  const input = document.createElement("textarea");
  input.placeholder = "メッセージを入力\n(例:オーダーを1人で取れた、ドリンカーで困っている、など)";
  input.style.cssText = "min-height:60px;flex:1;";
  input.value = chatDrafts[staffObj.id] || "";
  input.oninput = ()=>{ chatDrafts[staffObj.id] = input.value; };
  input.dataset.draftSafe = "1"; // 書きかけは chatDrafts で戻せるので、入力欄から離れたら新しいメッセージを描き直してよい(起動時の input の見張りを参照)
  inputRow.appendChild(input);
  const addBtn = document.createElement("button");
  addBtn.className = "primary";
  addBtn.textContent = "送信";
  addBtn.onclick = async ()=>{
    const text = input.value.trim();
    if(!text) return;
    if(!Array.isArray(staffObj.growthNotes)) staffObj.growthNotes = [];
    staffObj.growthNotes.push({
      id: "n"+Date.now()+Math.random().toString(36).slice(2,6),
      ts: new Date().toISOString(),
      author: appState.currentPersonName || "(不明)",
      authorCode: String(getLoginCode()), // 書いた人の社員CD。ルールで「自分のメモだけ書き換えられる」を判定するのに使う
      text,
    });
    delete chatDrafts[staffObj.id];
    await saveState();
    render();
  };
  inputRow.appendChild(addBtn);
  return inputRow;
}

/* ============================== 新着の目印(NEW・赤丸) ==============================
   「見た」記録は人ごとに stores/.../ats/seen/{スタッフid} に置く。端末をまたいで既読になり、
   評価データ本体(ats/staff)とは別の場所なので、本体の保存・合成(merge3)やバックアップには関わらない。
     results/{年度|時期}         … 最後に見た自分の結果の指紋(確定後に中身が変わると「更新」になる)
     notes/{メモid}              … 他の人が書いたメモを見た印
     selfs/{年度|時期|スタッフid} … (評価者)担当の人の自己評価を見た指紋(出し直すと再びNEW)
   確定前の評価は本人に見せない仕様なので、結果の通知は「確定済み かつ 自己評価提出済み」になってから。
   初めて使う人は、その時点の状態をまとめて「見た」扱いにする(過去の分が全部NEWにならないように)。 */
let seenMarkedInRender = false;
let mySeen = null;             // 自分の「見た」記録(null=まだ読み込んでいない。その間は何も光らせない)
let seenSubscribedId = null;
let freshTab = null;           // 開いている間はNEWを残すための記録(タブを移ると消える)
export const freshResults = new Map(); // 年度|時期 → "new" | "updated"
export const freshNoteIds = new Set();
function fingerprint(v){
  const str = canon(v);
  let h = 5381;
  for(let i=0;i<str.length;i++) h = ((h<<5) + h + str.charCodeAt(i)) | 0;
  return (h>>>0).toString(36);
}
export const seenKey = (...parts)=> parts.join("|");
function resultVisible(pd){ return !!(pd && pd.confirmed && pd.selfSubmitted && !pd.exempt); }
export function resultPrint(pd){ return fingerprint({scores:pd.scores||{}, bonus:pd.bonus??0, comment:pd.comment||"", evaluatorGoal:pd.evaluatorGoal||""}); }
export function selfPrint(pd){ return fingerprint(pd.selfScores||{}); }
/* 自分の結果で、まだ見ていないもの { 時期: "new" | "updated" } */
export function resultNews(me, year){
  const out = {};
  if(!mySeen || !me || !me.isEvaluatee) return out;
  PERIODS.forEach(p=>{
    const pd = me.yearData?.[year]?.[p];
    if(!resultVisible(pd)) return;
    const was = mySeen.results?.[seenKey(year, p)];
    if(was !== resultPrint(pd)) out[p] = was ? "updated" : "new";
  });
  return out;
}
function othersNotes(me){ return (me?.growthNotes||[]).filter(n=> n.author !== me.name); }
export function unseenNotes(me){ return (mySeen && me) ? othersNotes(me).filter(n=> !mySeen.notes?.[n.id]) : []; }
/* (評価者)担当の人が自分でチャットに書いた、まだ見ていないメッセージ [{staff, note}]。
   ほかの評価者・管理者の書き込みでは光らせない(担当の評価者だけに知らせる、という利用者の決定)。
   この機能を入れる前の書き込みまで新着にならないよう、ASSIGNEE_NOTE_NEWS_SINCE と既読記録の開始より前のものは数えない */
const ASSIGNEE_NOTE_NEWS_SINCE = "2026-11-21T15:00:00.000Z"; // 2026-11-22 0:00(日本時間)
export function assigneeNoteNews(me){
  if(!mySeen || !me) return [];
  const since = [ASSIGNEE_NOTE_NEWS_SINCE, mySeen.since || ""].sort().pop();
  return assigneesOf(me.id).flatMap(s=> (s.growthNotes||[])
    .filter(n=> String(n.authorCode ?? "") === String(s.code ?? "") && (n.ts || "") > since && !mySeen.notes?.[n.id])
    .map(n=> ({staff: s, note: n})));
}
/* (評価者)担当の人のうち、自己評価が新しく出た・出し直された人 */
export function selfNews(me, year, period){
  if(!mySeen || !me) return [];
  return assigneesOf(me.id).filter(s=>{
    const pd = s.yearData?.[year]?.[period];
    return pd && pd.selfSubmitted && mySeen.selfs?.[seenKey(year, period, s.id)] !== selfPrint(pd);
  });
}
export function markSeen(group, key, val){
  const me = currentStaffObj();
  if(!me || !mySeen) return;
  if(mySeen[group]?.[key] === val) return;
  (mySeen[group] = mySeen[group] || {})[key] = val;
  seenMarkedInRender = true;
  set(seenRef(me.id, `${group}/${key}`), val).catch(e=> console.error("既読の保存に失敗", e));
}
function ensureSeenSubscription(){
  const me = currentStaffObj();
  if(!me || seenSubscribedId === me.id) return;
  seenSubscribedId = me.id;
  mySeen = null;
  onValue(seenRef(me.id), (snap)=>{
    if(currentStaffObj()?.id !== me.id) return;
    const v = snap.val();
    if(v === null){ initSeenBaseline(me); return; }
    const next = {results:{}, notes:{}, selfs:{}, ...v};
    if(sameVal(next, mySeen)) return; // 自分が付けた既読が戻ってきただけ
    mySeen = next;
    if(appState.firstLoadDone) requestRender();
  });
}
function initSeenBaseline(me){
  const base = {since: new Date().toISOString(), results:{}, notes:{}, selfs:{}};
  const mine = assigneesOf(me.id);
  (appState.state.years||[]).forEach(y=> PERIODS.forEach(p=>{
    const pd = me.yearData?.[y]?.[p];
    if(resultVisible(pd)) base.results[seenKey(y, p)] = resultPrint(pd);
    mine.forEach(s=>{ const q = s.yearData?.[y]?.[p]; if(q?.selfSubmitted) base.selfs[seenKey(y, p, s.id)] = selfPrint(q); });
  }));
  othersNotes(me).forEach(n=>{ base.notes[n.id] = 1; });
  mySeen = base;
  // 別の端末と同時に初回を迎えても、中身は同じ「その時点を見た扱い」なので上書きで問題ない
  set(seenRef(me.id), base).catch(e=> console.error("既読の初期化に失敗", e));
  if(appState.firstLoadDone) requestRender();
}
/* タブに付ける目印 { タブid: true(丸) | 数 } */
function tabBadges(adminView){
  const me = currentStaffObj();
  if(!me || !mySeen) return {};
  if(adminView){
    const n = appState.homePeriod ? selfNews(me, appState.selectedYear, appState.homePeriod).length : 0;
    const cn = assigneeNoteNews(me).length;
    const out = {};
    if(n + cn) out.home = n + cn;
    if(cn) out.goalTraining = cn;
    return out;
  }
  const out = {};
  if(Object.keys(resultNews(me, appState.selectedYear)).length) out.myPage = true;
  const nn = unseenNotes(me).length;
  if(nn) out.myNotes = nn;
  return out;
}

/* ============================== 起動(ログイン後にリアルタイム購読を開始) ============================== */
let appStarted = false;
function showBlockingMessage(html){
  document.getElementById("main").innerHTML = `<div style="padding:30px;line-height:1.8;max-width:600px;">${html}<br><button id="blocking-logout" class="primary" style="margin-top:14px;">ログアウト</button></div>`;
  document.getElementById("blocking-logout").onclick = ()=> signOut(auth); // 別の人でログインし直せるように(ログアウト後はページが読み込み直される)
}
function showAccessDenied(){
  // メンバー表に載っていない(ログイン未設定・退職・別店舗など)と、DBのルールで読み取りを拒否される
  showBlockingMessage(`この店舗のデータを表示する権限がありません。<br>店舗の管理者に、ログインの設定を確認してもらってください。<br><span style="color:var(--muted);font-size:12px;">(ログインID: ${String(getLoginCode()).replace(/[<>&"]/g,"")})</span>`);
}
function showUnknownStore(){
  showBlockingMessage(`この店舗(${esc(STORE_ID)})は、アプリに登録されていません。<br>URLの店舗IDが正しいか確かめてください。新しい店舗を始める場合は、先に店舗をアプリに登録してください。`);
}
function showMaintenance(){
  showBlockingMessage(`ただいまデータの移行作業中です。<br>しばらくしてから、ページを読み込み直してください。`);
}
function showNotReady(){
  showBlockingMessage(`まだ使える状態になっていません(データの移行作業中か、ログインの設定が反映される前です)。<br>しばらくしてから、ページを読み込み直してください。続く場合は店舗の管理者に連絡してください。`);
}
/* 旧形式(ats/state に全員分)から、スタッフ1人ずつの形へ移す。移行元は消さない。管理者が1回だけ行う。
   ボタンを押した時点の最新を読み直して移す */
async function migrateToPerStaff(){
  const legacy = (await get(stateRef)).val() || {};
  const srcStaff = (Array.isArray(legacy.staff) ? legacy.staff : Object.values(legacy.staff || {})).filter(Boolean);
  let srcNotes = 0, srcPeriods = 0;
  srcStaff.forEach(st=>{ srcNotes += (Array.isArray(st.growthNotes) ? st.growthNotes : Object.values(st.growthNotes||{})).filter(Boolean).length;
    Object.values(st.yearData||{}).forEach(yd=>{ srcPeriods += Object.keys(yd||{}).length; }); });
  const staff = normalizeLegacyStaff(srcStaff).filter(st=> !appState.deletedStaffIds.has(String(st.id)));
  const years = (legacy.years && legacy.years.length) ? legacy.years : [INITIAL_YEAR];
  const records = {}, codeIndex = {};
  let notes = 0, periods = 0;
  staff.forEach((st, i)=>{
    st.order = i; // 今の並び順を保つ
    records[String(st.id)] = toRecord(st);
    notes += st.growthNotes.length;
    Object.values(st.yearData||{}).forEach(yd=>{ periods += Object.keys(yd||{}).length; });
    const c = String(st.code ?? "").trim();
    if(c && !/[.#$\[\]\/]/.test(c)) codeIndex[c] = String(st.id);
  });
  const srcHist = entriesOf((await get(historyRef)).val()).map(([, h])=>h).filter(Boolean);
  const hist = {};
  srcHist.forEach((h, i)=>{ const id = h.id || `h-mig-${i}`; hist[id] = {...h, id}; });
  const now = new Date().toISOString();
  await update(ref(db, `stores/${STORE_ID}/ats`), { staff: records, meta: {years, updatedAt: now, migratedAt: now}, history: hist, codeIndex });
  return {srcStaff: srcStaff.length, staff: staff.length, skippedDeleted: srcStaff.length - staff.length, srcNotes, notes, srcPeriods, periods, srcHistory: srcHist.length, history: Object.keys(hist).length};
}
let migrationScreenOpen = false; // 移行画面を出している間は、届いたデータで通常の画面に切り替えない(移行結果の件数を読んでもらうため)
function showMigrationScreen(legacy){
  migrationScreenOpen = true;
  const n = Array.isArray(legacy?.staff) ? legacy.staff.length : 0;
  document.getElementById("main").innerHTML = `<div style="padding:30px;line-height:1.8;max-width:600px;">
    <div style="font-weight:800;font-size:16px;margin-bottom:8px;">データの移行が必要です</div>
    保存の形を「全員分を1か所」から「スタッフ1人ずつ」に移します(一般スタッフが自分の評価だけを見られるようにするため)。<br>
    移行元のデータ(スタッフ${n}人分)は消さずに残ります。移行が終わるまで、一般スタッフには「移行作業中」と表示されます。<br>
    <button id="migrate-btn" class="primary" style="margin-top:14px;">移行する</button>
    <div id="migrate-status" style="margin-top:10px;font-size:13px;"></div></div>`;
  const btn = document.getElementById("migrate-btn");
  const status = document.getElementById("migrate-status");
  btn.onclick = async ()=>{
    btn.disabled = true;
    status.textContent = "移行しています…";
    try{
      const r = await migrateToPerStaff();
      status.innerHTML = `移行しました。<br>スタッフ:移行元 ${r.srcStaff}人 → 移行先 ${r.staff}人(削除済みとして除いた人 ${r.skippedDeleted}人)<br>評価の期間データ:移行元 ${r.srcPeriods}件 → 移行先 ${r.periods}件<br>一言メモ:移行元 ${r.srcNotes}件 → 移行先 ${r.notes}件<br>(削除済みの人を除いた場合、その人の分だけ移行先が少なくなります)<br>変更履歴:移行元 ${r.srcHistory}件 → 移行先 ${r.history}件<br>この数字を控えてから、下のボタンで画面を読み込み直してください。<br><button id="migrate-reload" class="primary" style="margin-top:10px;">読み込み直す</button>`;
      document.getElementById("migrate-reload").onclick = ()=> window.location.reload();
    }catch(e){
      console.error("移行に失敗", e);
      status.textContent = "移行に失敗しました:" + (e.message || e) + "(移行元のデータはそのままです)";
      btn.disabled = false;
    }
  };
}

/* 起動(ログインしたあと1回だけ動く)。回4の30(2026-12-03)で、長かったこの関数を、区切りごとの関数に分けた。動きは変えていない。
   始める順:入力の見張り → 接続の見張り → データ本体 → 削除したスタッフ → シフトの日付一覧。
   データ本体は読める範囲を確かめてから購読するので、実際に購読が始まるのは削除したスタッフ・シフトより後になる */
function startApp(){
  if(appStarted) return;
  appStarted = true;
  document.getElementById("main").innerHTML = `<div style="padding:30px;color:var(--muted);">読み込み中...</div>`;
  watchEditingInput(document.getElementById("main"));

  // Firebaseの接続状態そのものを監視
  onValue(ref(db, ".info/connected"), (snap)=>{
    setSyncStatus(snap.val() === true);
  });

  appState.state = { staff: [], years: [INITIAL_YEAR], history: [], updatedAt: null };
  subscribeCoreData();
  subscribeDeletedStaff();
  subscribeShiftDates();
}

/* 入力中に、ほかの人の保存による描き直しで書きかけが消えないようにする見張り */
function watchEditingInput(mainEl){
  // フォーム内の入力欄にフォーカスがある間は「編集中」とみなし、
  // 他の人の保存によるリアルタイム再描画で入力中の内容を消さないようにする。
  // 解除は行わず(true にするだけ)、実際に解除するのは保存・確定・タブ切り替えなど
  // 各操作ハンドラ側の editingForm=false に任せる。
  // 理由: 点数ボタン(button要素)を押すと画面全体を再描画するため、フォーカスが外れて
  // focusout が発火してしまい、ここで自動的にfalseへ戻すと「編集中」判定が
  // ボタンを押すたびに解除されてしまう(=同時編集ガードが機能しなくなる)バグがあった。
  mainEl.addEventListener("focusin", (e)=>{
    if(["INPUT","SELECT","TEXTAREA"].includes(e.target.tagName)) appState.editingForm = true;
  });
  // チャットの入力欄(data-draft-safe)は、書きかけを chatDrafts に残して描き直し後に戻すので、ここでは止めない
  // (止めると、入力欄から離れても次の操作まで新しいメッセージが出ない)
  mainEl.addEventListener("input", (e)=>{ if(isTextField(e.target) && !e.target.dataset.draftSafe) typedSinceRender = true; });
  // プルダウンやチェックを変えた直後に保存・描き直しをする操作は、その処理の中でrender()が呼ばれて解除される。
  // (capture段階で先に立てるので、後からrender()で正しく解除される)
  mainEl.addEventListener("change", (e)=>{ if(["SELECT","INPUT"].includes(e.target.tagName)) typedSinceRender = true; }, true);
  // 入力欄から離れたとき、待たせていた描き直しを行う(書きかけの文字が残っている場合は、次の操作まで待つ)
  mainEl.addEventListener("focusout", ()=>{
    setTimeout(()=>{ if(pendingRender && !typedSinceRender && !isTextField(document.activeElement)) render(); }, 0);
  });
}

/* データ本体と変更履歴の両方が届いたら、最初の画面を出す */
function tryFirstRender(){
  if(appState.stateLoaded && appState.historyLoaded && !appState.firstLoadDone){
    appState.firstLoadDone = true;
    appState.currentPersonName = resolveCurrentPersonName();
    render();
    setTimeout(ensureDailyBackup, 3000); // 画面表示を優先し、少し後で
    scheduleMembersSync();
  }
}

// ---- データ本体の購読(段階3:スタッフ1人ずつ)。誰かが保存すると全員の画面に自動反映される ----
// 下の値は、起動で始めた購読(とその取り直し reloadStateFromServer)の中だけで使う。startApp は1回しか動かないので、ファイルの中の値にしてある
let access = {mode:"pending"};
let staffMapCache = null, metaCache = null, nullHandled = false;
function composeAndHandle(){
  if(staffMapCache === null || metaCache === null || migrationScreenOpen) return;
  // 配列はコピーして渡す(同じ配列を共有すると、画面で年度を足したときにサーバー側の値まで変わってしまう)
  appState.serverMetaYears = Array.isArray(metaCache?.years) ? [...metaCache.years] : [];
  appState.serverDefaultPeriod = metaCache?.defaultPeriod ? {...metaCache.defaultPeriod} : null;
  const staff = staffArrayFromMap(staffMapCache);
  handleRemoteState(staff.length ? {staff, years: [...appState.serverMetaYears], updatedAt: metaCache?.updatedAt || null} : null);
}
function onLoadError(err){
  if(!auth.currentUser) return; // ログアウトで購読が打ち切られただけ(この後ページを読み込み直す)
  console.error("データを読み込めませんでした", err);
  if(!appState.firstLoadDone) showAccessDenied();
}
/* 読める範囲(全員分か自分だけか)を確かめてから、データ本体・変更履歴・年度などの設定を購読する */
function subscribeCoreData(){
  determineAccess().then(a=>{
    access = a;
    appState.accessInfo = a;
    if(a.mode === "full"){
      onValue(staffRootRef, snap=>{ staffMapCache = snap.val() || {}; composeAndHandle(); }, onLoadError);
      appState.reloadStateFromServer = async ()=>{ staffMapCache = (await get(staffRootRef)).val() || {}; composeAndHandle(); };
      subscribeHistory();
    } else if(a.mode === "self"){
      // 一般スタッフ:自分のレコードだけ。変更履歴は読めない(追加だけできる)
      const myRef = staffRef(a.staffId);
      const toMap = v=> v ? {[a.staffId]: v} : {};
      onValue(myRef, snap=>{ staffMapCache = toMap(snap.val()); composeAndHandle(); }, onLoadError);
      appState.reloadStateFromServer = async ()=>{ staffMapCache = toMap((await get(myRef)).val()); composeAndHandle(); };
      appState.state.history = []; appState.lastServerHistory = []; appState.historyLoaded = true;
    } else if(a.mode === "notReady"){
      showNotReady(); return;
    } else {
      showAccessDenied(); return;
    }
    onValue(metaRef, snap=>{ metaCache = snap.val() || {}; composeAndHandle(); }, onLoadError);
  }).catch(e=>{
    console.error("起動時の確認に失敗", e);
    showBlockingMessage(`通信エラーで読み込めませんでした。<br>通信状況を確認して、ページを読み込み直してください。`);
  });
}
/* 届いたデータ本体を、手元に入れる(最初の画面を出す前と後で分ける) */
function handleRemoteState(val){
  if(val === null){
    handleEmptyRemote();
    return;
  }
  const migrated = migrateCoreState(val);
  if(appState.firstLoadDone){
    mergeRemoteState(migrated);
    return;
  }
  appState.state.staff = migrated.staff;
  appState.state.years = migrated.years;
  appState.state.updatedAt = migrated.updatedAt;
  appState.lastServerCore = JSON.parse(JSON.stringify({staff: appState.state.staff, years: appState.state.years})); // 保存時の差分判定の基準点を更新
  appState.stateLoaded = true;
  appState.currentPersonName = resolveCurrentPersonName();
  if(appState.firstLoadDone) render(); else tryFirstRender();
}
/* 新しい保存先(スタッフ1人ずつ)がまだ空のとき:アプリに登録されていない店舗なら知らせて止める(旧形式のデータも見ない)。
   登録済みの店舗なら、旧形式のデータがあれば移行の画面、どちらも空なら新しい店舗として始める */
function handleEmptyRemote(){
  if(appState.stateLoaded || nullHandled) return;
  nullHandled = true;
  if(!access.canAdmin){ showMaintenance(); return; } // 移行・新規作成ができるのは管理者だけ
  // アプリに登録されていない店舗ID(URL の ?store= の打ち間違いなど)では、新しい店舗のデータを作らない(2026-12-06)。
  // 新しい店舗は、先に js/firebase.js の STORE_INFO に1行足して公開してから開く(outputs/new-store/README.md の手順)
  // hasOwnProperty で見る(STORE_INFO[STORE_ID] だと、?store=constructor などが通ってしまう)
  if(!Object.prototype.hasOwnProperty.call(STORE_INFO, STORE_ID)){ showUnknownStore(); return; }
  get(stateRef).catch(e=>{
    if(/permission/i.test(e.message||"")) return null; // 最終版のルールでは旧データは誰も読めない = 移行済みの環境
    throw e;
  }).then(snap=>{
    if(snap && snap.exists()){ showMigrationScreen(snap.val()); return; } // 旧形式のデータがある → 移行
    // どちらも空 = 新しい店舗。初期データ(システム管理者1人)で始める
    const seed = defaultCoreState();
    appState.state.staff = seed.staff;
    appState.state.years = seed.years;
    appState.lastServerCore = {staff: [], years: []}; // 基準点を空にして、初期データ全体を「追加」として保存させる
    appState.stateLoaded = true;
    appState.currentPersonName = resolveCurrentPersonName();
    tryFirstRender();
    saveState();
  }).catch(e=>{ console.error(e); showAccessDenied(); });
}
/* 最初の画面を出したあと:手元の未保存の変更(評価入力中の点数など)は残したまま、他の端末の変更だけを取り込む */
function mergeRemoteState(migrated){
  const latestCore = {staff: migrated.staff, years: migrated.years};
  const mergedStaff = merge3(appState.lastServerCore?.staff, appState.state.staff, latestCore.staff);
  const mergedYears = Array.from(new Set([...(latestCore.years||[]), ...(appState.state.years||[])])).sort();
  const changed = !sameVal(mergedStaff, appState.state.staff) || !sameVal(mergedYears, appState.state.years);
  syncStaffInPlace(JSON.parse(JSON.stringify(mergedStaff)));
  appState.state.years = mergedYears;
  appState.state.updatedAt = migrated.updatedAt;
  appState.lastServerCore = JSON.parse(JSON.stringify(latestCore));
  refreshEditBaselines();
  appState.currentPersonName = resolveCurrentPersonName();
  if(changed) requestRender(); // 自分の保存が戻ってきただけなら描き直さない
  scheduleMembersSync(); // スタッフの追加・権限変更・ログイン設定をメンバー表に反映(管理者の端末だけ)
}

// 削除したスタッフの記録をリアルタイム購読。他の端末で削除されたら、手元からも外す。
// 記録が取り消された(=バックアップから戻された)ときは、サーバーから取り直して表示に戻す
function subscribeDeletedStaff(){
  onValue(deletedStaffRef(), (snap)=>{
    const ids = new Set(Object.keys(snap.val() || {}));
    const added = [...ids].some(id=> !appState.deletedStaffIds.has(id));
    const removed = [...appState.deletedStaffIds].some(id=> !ids.has(id));
    appState.deletedStaffIds = ids;
    if(!appState.firstLoadDone) return;
    if(removed){ appState.reloadStateFromServer(); return; }
    if(!added) return;
    const keep = st => !appState.deletedStaffIds.has(String(st.id));
    appState.state.staff = appState.state.staff.filter(keep);
    if(appState.lastServerCore) appState.lastServerCore.staff = appState.lastServerCore.staff.filter(keep);
    requestRender();
  }, (err)=> console.warn("削除したスタッフの記録を読めませんでした(一般スタッフは読めない設定)", err));
}

// シフトの日付一覧をリアルタイム購読。他の端末で取り込み・再取り込み・削除があったら、
// 手元に持っている古いシフトデータを捨てて取り直す
let shiftDateVersions = null;
function subscribeShiftDates(){
  onValue(ref(db, `stores/${STORE_ID}/shiftDates`), (snap)=>{
    const val = snap.val() || {};
    const prev = shiftDateVersions;
    shiftDateVersions = val;
    if(prev === null) return; // 初回は一覧を読み込むだけ(画面側で必要な時に取得する)
    let changed = false;
    new Set([...Object.keys(prev), ...Object.keys(val)]).forEach(d=>{
      if(prev[d] !== val[d]){ delete shiftDataCache[d]; changed = true; }
    });
    if(!changed) return;
    appState.shiftDateListCache = Object.keys(val).sort();
    // シフトを使うのはシフトデータの画面だけ。データ分析の画面はシフトを使っていないので、描き直しの対象から外した(2026-12-03)
    if(appState.activeTab === "shifts") requestRender();
  });
}

// 変更履歴をリアルタイム購読(本体とは独立して増減する。読めるのは管理者・評価者だけ)
function subscribeHistory(){
  onValue(historyRef, (snapshot)=>{
    const latestHistory = entriesOf(snapshot.val()).map(([, h])=>h).filter(h=> h && h.id)
      .sort((x,y)=> (y.ts||"").localeCompare(x.ts||""));
    if(appState.firstLoadDone){
      const merged = mergeHistoryForSave(latestHistory, appState.state.history, appState.lastServerHistory);
      const changed = !sameVal(merged, appState.state.history);
      appState.state.history = merged;
      appState.lastServerHistory = JSON.parse(JSON.stringify(latestHistory));
      if(changed) requestRender();
      return;
    }
    appState.state.history = latestHistory;
    appState.lastServerHistory = JSON.parse(JSON.stringify(latestHistory));
    appState.historyLoaded = true;
    tryFirstRender();
  }, (err)=>{
    console.warn("変更履歴を読めませんでした", err);
    if(!appState.historyLoaded){ appState.state.history = []; appState.lastServerHistory = []; appState.historyLoaded = true; tryFirstRender(); }
  });
}

/* 開発用:エミュレーターにつないだときだけ、動作確認のために中身を外から触れるようにする(公開ページでは作られない) */
if(USE_EMULATOR) window.__atsTest = { get state(){ return appState.state; }, get unsaved(){ return appState.unsaved; }, saveState, render, currentStaffObj, isCurrentUserAdmin, isPrivilegedUser, logGenericChange, goOffline: ()=> goOffline(db), goOnline: ()=> goOnline(db) };

/* ページを再読み込みするボタン。ホーム画面に追加してアプリ化して使うと
   Safariの更新ボタンが使えなくなるため、代わりにアプリ内に用意している。 */
document.getElementById("reload-btn").onclick = ()=> window.location.reload();

/* ---- ログイン画面の制御 ---- */
document.getElementById("login-btn").onclick = async ()=>{
  const code = document.getElementById("login-code").value.trim();
  const password = document.getElementById("login-password").value;
  const errEl = document.getElementById("login-error");
  errEl.textContent = "";
  if(!code || !password){
    errEl.textContent = "社員CDとパスワードを入力してください。";
    return;
  }
  try{
    await signInWithEmailAndPassword(auth, codeToEmail(code), password);
  }catch(e){
    errEl.textContent = "ログインできませんでした。社員CDかパスワードをご確認ください。";
  }
};
document.getElementById("login-code").addEventListener("keydown", (e)=>{
  if(e.key === "Enter") document.getElementById("login-password").focus();
});
document.getElementById("login-password").addEventListener("keydown", (e)=>{
  if(e.key === "Enter") document.getElementById("login-btn").click();
});

onAuthStateChanged(auth, (user)=>{
  const loginScreen = document.getElementById("login-screen");
  const app = document.getElementById("app");
  if(user){
    loginScreen.style.display = "none";
    app.style.display = "";
    startApp();
  } else {
    loginScreen.style.display = "flex";
    app.style.display = "none";
    // 一度アプリを開始した後のログアウト(またはセッション切れ)では、ページを読み込み直す。
    // startApp()は1回しか動かず「今ログインしている人」も決め直されないため、そのまま別の人がログインすると前の人として操作できてしまう
    if(appStarted){
      appState.unsaved = false; // ログアウトボタンの未保存確認は guardedNavigate で済んでいる。セッション切れの後はどのみち保存できないので、ブラウザの離脱確認は出さない
      window.location.reload();
    }
  }
});

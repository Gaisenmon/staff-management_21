/* ATS の画面と起動(ログイン → 読み込み → 描画)。リファクタリング回4の1(2026-12-02)で、index.html の <script type="module"> の中身をそのまま移した。
   画面を views/ に分けるとき、画面のファイルがここから必要なものを読み込めるようにするため(index.html の中の script は、ほかのファイルから読み込めない)。
   読み込むのは index.html の1か所だけ。変えたら index.html の main.js?v= を新しくする */
import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getDatabase, ref, set, get, onValue, runTransaction, update, connectDatabaseEmulator, goOffline, goOnline } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { getAuth, signInWithEmailAndPassword, onAuthStateChanged, signOut, createUserWithEmailAndPassword, updatePassword, reauthenticateWithCredential, EmailAuthProvider, connectAuthEmulator } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
/* 計算の部分(画面にもデータベースにも触らないもの)。中身は js/model.js。?v= は model.js を変えるたびに新しくする */
import { CATEGORIES, ALL_ITEMS, PERIODS, PERIOD_INFO, periodName, periodFull, starAt, scoreClass, starCount, totalScore, formatTotal, emptyScores, emptyPeriods, computeTenureText, computeTenureMonths, INITIAL_YEAR, jstParts, periodEndDate, isBeforeHire, canon, sameVal, isPlainObj, isIdArray, merge3, mergeHistoryForSave, computeCurrentPeriodDefault, csvEscape, affiliationMatches, clonePeriod, categoryPct, OPERATION_ITEMS, affiliationMatchesItem, itemAppliesToStaff, personalAchievementPct, todayISO, isValidShiftDate, timeStrToMinutes, hourLabel, importHeaderKey, toHalfDigits, importEmployType, importAffiliation, importDate, profileOf, notesToMap, notesToArray, toRecord, fromRecord, staffOrder, entriesOf, staffArrayFromMap, migrateStaffObj, defaultCoreState, normalizeLegacyStaff } from "./model.js?v=20261202d";
/* Firebase の初期化・店舗の設定(js/firebase.js)、データの置き場所と読み書き・保存の本体(js/store.js)、ログインと読める範囲・権限の判定・メンバー表の同期(js/access.js)。?v= は各ファイルを変えるたびに新しくする */
import { firebaseConfig, USE_EMULATOR, fbApp, db, DEFAULT_STORE_ID, STORE_ID, STORE_INFO, STORE_NAME, STORE_SHORT, auth, LOGIN_DOMAIN, codeToEmail } from "./firebase.js?v=20261202c";
import { stateRef, historyRef, staffRootRef, staffRef, metaRef, codeIndexRef, BACKUP_KEEP_DAYS, backupRef, backupIndexRef, fetchServerCore, HISTORY_KEEP_DAYS, historyArchiveRef, archiveOldHistory, pruneBackups, deletedStaffRef, membersRef, seenRef, snapshotOrAbort, ensureDailyBackup, migrateCoreState, saveState } from "./store.js?v=20261202d";
import { getLoginCode, memberRoleOf, determineAccess, resolveCurrentPersonName, currentStaffObj, evaluatorCandidates, assignedEvaluatorOf, activeEvaluatees, assigneesOf, evalStatus, EVAL_STATUS_LABEL, isCurrentUserAdmin, isPrivilegedUser, scheduleMembersSync } from "./access.js?v=20261202d";
/* 画面の共通部品(エスケープ・トースト・確認の小窓・未保存の印など)。中身は js/ui.js */
import { esc, safeColor, showToast, setSyncStatus, showModal, markDirty, clearDirty } from "./ui.js?v=20261202c";
/* 画面・保存・権限の判定で共有する、書き換えられる値(state など)の入れ物。appState.state のように読み書きする */
import { appState } from "./app-state.js?v=20261202c";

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
function showChoiceModal(message, choices){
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
function showInputModal(message, onSubmit, opts){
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
async function createLoginAccount(code, password){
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
function bulkLoginTargets(){
  return (appState.state?.staff || []).filter(s=> s.status === "active" && !s.hasLogin && !s.isAdmin && /^[0-9]+$/.test(String(s.code ?? "").trim()));
}
/* ボタンを出すのは、千葉NT以外の店舗の管理者(店長など)とシステム管理者。新しい店舗は、店長が自分でスタッフを登録してログインを作る運用のため。
   千葉NTには出さない(千葉NTには最初のログインでの変更の強制がなく、誤って押すと、未設定の人が全員同じパスワードのままになるため) */
function canBulkLogin(){ return isCurrentUserAdmin() && STORE_ID !== DEFAULT_STORE_ID; }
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
function openBulkLoginModal(){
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
function logGenericChange(staffName, field, oldValue, newValue){
  appState.state.history.unshift({
    id: "h"+Date.now()+Math.random().toString(36).slice(2,6),
    ts: new Date().toISOString(), user: appState.currentPersonName || `(不明:${getLoginCode()})`,
    staffName, year:"-", period:"-", field, oldValue, newValue,
  });
}
function diffAndLog(staffObj, year, period, before, after){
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
function guardedNavigate(go, onStay){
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
const ADMIN_TABS = [
  {id:"home",       label:"ホーム"},
  {id:"dashboard",  label:"ATS評価-全体"},
  {id:"personal",   label:"ATS評価-個人"},
  {id:"entry",      label:"ATS評価入力"},
  {id:"goalTraining", label:"目標・教育"},
  {id:"ninebox",    label:"データ分析"},
  {id:"shifts",     label:"シフトデータ"},
  {id:"staffAdmin", label:"スタッフマスタ"},
  {id:"guideline",  label:"評価ガイドライン"},
  {id:"history",    label:"変更履歴"},
];
/* 一般スタッフ(評価者でも管理者でもない被評価者)専用の、必要最小限のタブ構成。
   マイページは自分の評価を確認、自己評価・目標設定は自分で入力する画面。 */
const GENERAL_TABS = [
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
let dashboardFilter = "all";      // all | hall | kitchen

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
function renderPeriodButtons(selected, onSelect, marks){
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
function advancePeriod(fiscalYear, period){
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
function previousPeriodRef(fiscalYear, period){
  const idx = PERIODS.indexOf(period);
  if(idx > 0) return { period: PERIODS[idx-1], fiscalYear };
  const prevYear = String(Number(fiscalYear)-1);
  if(appState.state.years.includes(prevYear)) return { period: PERIODS[PERIODS.length-1], fiscalYear: prevYear };
  return null;
}
function periodLabel(ref, currentFiscalYear){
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
  appState.nineboxPeriod = period;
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
function render(){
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
  if(appState.activeTab==="ninebox")    main.appendChild(renderNinebox());
  if(appState.activeTab==="shifts")     main.appendChild(renderShifts());
  if(appState.activeTab==="staffAdmin") main.appendChild(renderStaffAdmin());
  if(appState.activeTab==="guideline")  main.appendChild(renderGuideline());
  if(appState.activeTab==="history")    main.appendChild(renderHistory());
}

/* ---------- ATS評価ダッシュボード ---------- */
const sortState = { col:"code", dir:"asc" };
let dashboardShowInactive = false;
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

function renderDashboard(){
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
  wrap.appendChild(titleRow);
  wrap.appendChild(filterRow);
  const periodRow = renderPeriodButtons(appState.dashboardPeriod, (p)=>{ appState.dashboardPeriod = p; render(); });
  wrap.appendChild(periodRow);

  const card = document.createElement("div");
  card.className = "card";
  const tableWrap = document.createElement("div");
  tableWrap.className = "table-wrap scroll-y-frozen";
  const table = document.createElement("table");

  const s = sortState;
  const arrow = (col) => s.col===col ? (s.dir==="asc" ? " ▲" : " ▼") : "";
  function applySort(col, kind){
    if(s.col===col){ s.dir = s.dir==="asc" ? "desc" : "asc"; }
    else { s.col = col; s.dir = kind==="number" ? "desc" : "asc"; }
    render();
  }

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
  const STRING_KEYS = ["name","employType","affiliation","evaluator","status","self"];
  const addHeadCols = (cols)=> cols.forEach(mc=>{
    const th = document.createElement("th");
    th.className = mc.key==="name" ? "name-col" : "";
    th.style.cursor = "pointer";
    th.textContent = mc.label + arrow(mc.key);
    th.onclick = ()=> applySort(mc.key, STRING_KEYS.includes(mc.key) ? "string" : "number");
    headRow.appendChild(th);
  });
  addHeadCols([{key:"name", label:"氏名"}, {key:"status", label:"状態"}, {key:"self", label:"自己評価"}, {key:"total", label:"合計点数"}, {key:"bonus", label:"加点"}]);
  const metaCols = [
    {key:"code", label:"社員CD"}, {key:"employType", label:"雇用区分"},
    {key:"affiliation", label:"所属"}, {key:"tenure", label:"勤続"}, {key:"evaluator", label:"評価者"},
  ];
  ALL_ITEMS.forEach(it=>{
    const th = document.createElement("th");
    th.title = `${it.name}(0〜${it.max}点)`;
    th.style.cursor = "pointer";
    th.textContent = it.name + arrow(it.name);
    th.onclick = ()=> applySort(it.name, "number");
    headRow.appendChild(th);
  });
  addHeadCols(metaCols);
  thead.appendChild(headRow);
  table.appendChild(thead);

  const filtered = appState.state.staff.filter(st =>
    st.isEvaluatee && affiliationMatches(st.affiliation, dashboardFilter) && (dashboardShowInactive || st.status==="active")
  );
  const sorted = [...filtered].sort((a,b)=>{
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

  const exportBtn = document.createElement("button");
  exportBtn.textContent = "CSVエクスポート";
  exportBtn.style.cssText = "background:#fff;border:1px solid var(--ember);color:var(--ember-dark);border-radius:20px;padding:6px 16px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;";
  /* CSVは2つの形式から選ぶ。
     既存点数形式:点数をそのまま出す(以前からの形式)。
     本部提出形式:各項目を★が付くかどうかの1/0で出す(満点3点以上の項目は3点以上、満点1点の項目は1点で1)。
     ★の判定は画面の★・合計点数と同じ starAt を使うので、1の数+加点が合計点数と一致する */
  const exportCSV = (hq)=>{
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
  };
  exportBtn.onclick = ()=> showChoiceModal(
    `${appState.selectedYear}年度 ${periodName(appState.dashboardPeriod)}の一覧(今の絞り込みと並び順)を、どちらの形式で出しますか?\n\n・既存点数形式:点数をそのまま出します\n・本部提出形式:★が付く点数を1、それ以外を0で出します`,
    [
      {label:"既存点数形式でエクスポート", onClick: ()=> exportCSV(false)},
      {label:"本部提出形式でエクスポート", onClick: ()=> exportCSV(true)},
    ]
  );
  exportBtn.style.marginLeft = "auto";
  titleRow.appendChild(exportBtn);

  const tbody = document.createElement("tbody");
  const affClass = (aff)=> aff==="ホール" ? "hall" : aff==="キッチン" ? "kitchen" : "both";
  sorted.forEach(st=>{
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
    // 名前を押すと、その人のこの時期の評価入力へ移る(一覧から探し直さなくて済むように)
    const nameTd = tr.querySelector(".name-col");
    nameTd.style.cssText += "cursor:pointer;color:var(--ember-dark);text-decoration:underline;text-underline-offset:3px;";
    nameTd.title = "評価入力を開く";
    nameTd.onclick = ()=>{
      if(!isCurrentUserAdmin() && st.name === appState.currentPersonName){ showToast("自分自身の評価は入力できません"); return; }
      guardedNavigate(()=> openEntryFor(st.id, appState.dashboardPeriod));
    };
    tbody.appendChild(tr);
  });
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
      showModal(`入力済みで未確定の${unconfirmedCount}名を、${appState.selectedYear}年度 ${periodFull(appState.dashboardPeriod)}として確定します。${notEntered.length ? `\n未入力の${notEntered.length}名は確定されません。` : ""}よろしいですか?`, async ()=>{
        if(!(await snapshotOrAbort(`一括確定の前(${appState.selectedYear}年度 ${periodName(appState.dashboardPeriod)})`))) return;
        readyToConfirm.forEach(st=>{
          const pd = st.yearData[appState.selectedYear][appState.dashboardPeriod];
          if(!pd.confirmed){
            const before = clonePeriod(pd);
            pd.confirmed = true;
            diffAndLog(st, appState.selectedYear, appState.dashboardPeriod, before, pd);
          }
        });
        saveState();
        render();
      }, {confirmLabel:"一括確定する"});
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
      showModal(`表示中の確定済み${confirmedList.length}名の確定を解除し、編集できる状態に戻します(点数はそのまま残ります)。よろしいですか?`, async ()=>{
        if(!(await snapshotOrAbort(`確定の一括解除の前(${appState.selectedYear}年度 ${periodName(appState.dashboardPeriod)})`))) return;
        confirmedList.forEach(st=>{
          const pd = st.yearData[appState.selectedYear][appState.dashboardPeriod];
          if(pd.confirmed){
            const before = clonePeriod(pd);
            pd.confirmed = false;
            diffAndLog(st, appState.selectedYear, appState.dashboardPeriod, before, pd);
          }
        });
        saveState();
        render();
      }, {confirmLabel:"確定を解除する"});
    };
    bulkRow.appendChild(unBtn);
  }
  card.appendChild(bulkRow);

  wrap.appendChild(card);
  return wrap;
}

/* ---------- ATS評価入力(紙の評価票と同じ表レイアウト・4期間分の履歴を保持) ---------- */
let entryAdvanced = false; // 「保存して次へ」「確定」で次の人へ移った直後の1回の描画だけ true(送り込みの動きを付ける)
let editingStaffId = null; // スタッフマスタでの編集中スタッフID(再描画をまたいで保持する必要があるためトップレベル)
/* 名前で絞り込める検索欄。プルダウンだと人数が多い時に探しづらいための代替。
   input+datalistではなく自前でドロップダウンパネルを描画している(iOS Safariでdatalistの候補が
   ほぼ表示されない/不安定という問題があるため、どの端末でも同じ見た目・動きになるようにした)。 */
function buildStaffSearchInput(visibleStaff, selectedId, onSelect){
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
let mySelfStepDir = 0;    // 手順を移った直後の1回の描画だけ 1(次へ)/-1(戻る)。送り込む向きに使う
let nineboxFilter = "all"; // all | hall | kitchen
const CAT_CLASS = {kitchen:"cat-kitchen", hall:"cat-hall", special:"cat-special", shift:"cat-shift", attitude:"cat-attitude"};
const editSnapshots = {}; // key: `${staffId}:${period}` -> 直近保存時点のperiodDataのコピー(履歴の差分計算用)
function snapKey(staffId, period){ return `${staffId}:${period}`; }
const editSnapshotMeta = {}; // key -> {staffId, year, period}
/* サーバー上の(=最後に全員で共有された)その期間のデータ */
function serverPeriod(staffId, year, period){
  const s = (appState.lastServerCore?.staff||[]).find(x=>x.id===staffId);
  const pd = s?.yearData?.[year]?.[period];
  return pd ? JSON.parse(JSON.stringify(pd)) : null;
}
/* 他の端末の保存を取り込んだ後、評価入力の「変更前」の基準をサーバーの最新値に合わせる。
   (合わせないと、他の人の変更まで自分の変更として履歴に残ったり、「保存せず移動」で他の人の変更を巻き戻してしまう) */
function refreshEditBaselines(){
  Object.entries(editSnapshotMeta).forEach(([k, m])=>{
    const sp = serverPeriod(m.staffId, m.year, m.period);
    if(sp) editSnapshots[k] = sp;
  });
}

function renderEntry(){
  const wrap = document.createElement("div");
  // 他の人の保存による描き直しなどでは動かさないよう、使ったらすぐ戻す
  if(entryAdvanced){ wrap.className = "entry-advanced"; entryAdvanced = false; }
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "ATS評価入力";
  wrap.appendChild(h);

  const card = document.createElement("div");
  card.className = "card";
  const picker = document.createElement("div");
  picker.className = "staff-picker";
  picker.innerHTML = `<label>対象スタッフ</label>`;
  const pickerRow = document.createElement("div");
  pickerRow.style.cssText = "display:flex;gap:10px;align-items:center;";
  const STATUS_LABEL = {active:"", leave:"(休職)", resigned:"(退職)"};
  const visibleStaff = appState.state.staff.filter(s => s.isEvaluatee && (appState.entryShowInactive || s.status==="active")
    && (isCurrentUserAdmin() || s.name !== appState.currentPersonName)); // 管理者以外は自分自身の評価を入力できない
  if(!appState.entrySelectedId || !visibleStaff.some(s=>s.id===appState.entrySelectedId)) appState.entrySelectedId = visibleStaff[0]?.id;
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
  card.appendChild(picker);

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
      diffAndLog(staffObj, appState.selectedYear, appState.entrySelectedPeriod, editSnapshots[key], periodData);
      editSnapshots[key] = clonePeriod(periodData);
      return saveState();
    },
    discard: ()=>{
      const snap = serverPeriod(staffObj.id, appState.selectedYear, appState.entrySelectedPeriod) || clonePeriod(editSnapshots[key]);
      Object.keys(periodData).forEach(k=> delete periodData[k]);
      Object.assign(periodData, snap);
    },
  };

  // 評価時期ボタン + 前回の評価を反映ボタン(同じ行の右側・年度をまたいでも1月→翌年度4月で繋がる)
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
  card.appendChild(periodRow);

  if(locked){
    const banner = document.createElement("div");
    banner.style.cssText = "background:var(--green-bg);color:var(--green);border-radius:8px;padding:10px 14px;font-size:13px;font-weight:700;margin-bottom:14px;";
    banner.textContent = `${appState.selectedYear}年度 ${periodName(appState.entrySelectedPeriod)}は確定済みです。編集するには右の「編集」ボタンを押してください。`;
    card.appendChild(banner);
  }

  const meta = document.createElement("div");
  meta.className = "meta-row";
  meta.innerHTML = `
    <span>社員CD: <strong>${esc(staffObj.code)}</strong></span>
    <span>雇用区分: <strong>${esc(staffObj.employType)}</strong></span>
    <span>評価時期: <strong>${appState.selectedYear}年度 ${periodFull(appState.entrySelectedPeriod)}</strong></span>
    <span>本人の自己評価: <span class="self-chip${periodData.selfSubmitted?" on":""}">${periodData.selfSubmitted ? "提出済み" : "未提出"}</span></span>
  `;
  card.appendChild(meta);
  const meNow = currentStaffObj();
  if(meNow && periodData.selfSubmitted && assignedEvaluatorOf(staffObj)?.id === meNow.id){
    markSeen("selfs", seenKey(appState.selectedYear, appState.entrySelectedPeriod, staffObj.id), selfPrint(periodData));
  }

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
        diffAndLog(staffObj, appState.selectedYear, appState.entrySelectedPeriod, before, periodData);
        editSnapshots[key] = clonePeriod(periodData);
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
  card.appendChild(evaluatorRow);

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
  card.appendChild(exemptRow);
  if(periodData.exempt){
    const exemptBanner = document.createElement("div");
    exemptBanner.style.cssText = "background:var(--gray-bg);color:var(--gray-ink);border-radius:8px;padding:10px 14px;font-size:13px;font-weight:700;margin-bottom:16px;";
    exemptBanner.textContent = `この期間は「評価対象外」に設定されています。ATS評価-全体・データ分析などでは対象外として扱われます(点数入力自体は残せます)。`;
    card.appendChild(exemptBanner);
  }

  const tableWrap = buildScoreChipTable(periodData.scores, {
    locked,
    onChange: ()=>{
      markDirty();
      totalDisplay.textContent = `合計 ${totalScore(periodData)}点(★${starCount(periodData.scores)}+加点${periodData.bonus ?? 0})`;
    },
  });
  card.appendChild(tableWrap);

  const bonusRow = document.createElement("div");
  bonusRow.style.cssText = "margin-top:18px;display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:12px 4px;border-top:1px solid var(--line);";
  const bonusLabel = document.createElement("div");
  bonusLabel.style.cssText = "font-weight:800;font-size:13.5px;width:150px;";
  bonusLabel.textContent = "加点";
  bonusRow.appendChild(bonusLabel);
  const bonusChips = document.createElement("div");
  bonusChips.className = "chip-group";
  const totalDisplay = document.createElement("div");
  totalDisplay.style.cssText = "margin-left:auto;font-weight:800;font-size:15px;color:var(--ember-dark);";
  totalDisplay.textContent = `合計 ${totalScore(periodData)}点(★${starCount(periodData.scores)}+加点${periodData.bonus ?? 0})`;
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
      totalDisplay.textContent = `合計 ${totalScore(periodData)}点(★${starCount(periodData.scores)}+加点${periodData.bonus ?? 0})`;
    };
    bonusChips.appendChild(chip);
  });
  bonusRow.appendChild(bonusChips);
  if(locked) bonusRow.appendChild(totalDisplay); // 編集できる時は下の固定バーに表示
  card.appendChild(bonusRow);

  const commentBlock = document.createElement("div");
  commentBlock.style.marginTop = "18px";
  const commentHead = document.createElement("label");
  commentHead.textContent = `コメント(自由記述・${periodName(appState.entrySelectedPeriod)})`;
  commentBlock.appendChild(commentHead);
  const commentArea = document.createElement("textarea");
  commentArea.placeholder = "所感・特記事項など";
  commentArea.value = periodData.comment || "";
  commentArea.disabled = locked;
  commentArea.oninput = ()=>{ markDirty(); periodData.comment = commentArea.value; };
  commentBlock.appendChild(commentArea);
  card.appendChild(commentBlock);

  const goalBlock = document.createElement("div");
  goalBlock.style.marginTop = "18px";
  const goalHead = document.createElement("label");
  const nextRefForEntry = advancePeriod(appState.selectedYear, appState.entrySelectedPeriod);
  const nextLabelForEntry = (nextRefForEntry.period===appState.entrySelectedPeriod && nextRefForEntry.fiscalYear===appState.selectedYear)
    ? "次回" : periodLabel(nextRefForEntry, appState.selectedYear);
  goalHead.textContent = `${nextLabelForEntry}までの目標設定(本人のマイページに表示されます)`;
  goalBlock.appendChild(goalHead);
  const goalArea = document.createElement("textarea");
  goalArea.placeholder = "例:レジを一人で回せるようになる";
  goalArea.value = periodData.evaluatorGoal || "";
  goalArea.disabled = locked;
  goalArea.oninput = ()=>{ markDirty(); periodData.evaluatorGoal = goalArea.value; };
  goalBlock.appendChild(goalArea);
  card.appendChild(goalBlock);

  if(!locked){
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
      diffAndLog(staffObj, appState.selectedYear, appState.entrySelectedPeriod, editSnapshots[key], periodData);
      editSnapshots[key] = clonePeriod(periodData);
      saveState();
    };
    const confirmBtn = document.createElement("button");
    confirmBtn.className = "primary";
    confirmBtn.textContent = "確定";
    confirmBtn.onclick = ()=>{
      showModal(`${staffObj.name}さんの${appState.selectedYear}年度 ${periodName(appState.entrySelectedPeriod)}を確定します。確定後は「編集」ボタンを押さないと内容を変更できなくなります。`, ()=>{
        clearDirty();
        const before = clonePeriod(periodData);
        periodData.confirmed = true;
        periodData.saved = true;
        diffAndLog(staffObj, appState.selectedYear, appState.entrySelectedPeriod, before, periodData);
        editSnapshots[key] = clonePeriod(periodData);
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
    };
    const saveNextBtn = document.createElement("button");
    saveNextBtn.className = "primary";
    saveNextBtn.style.background = "var(--muted)";
    saveNextBtn.textContent = "保存して次へ";
    saveNextBtn.onclick = ()=>{
      clearDirty();
      periodData.saved = true;
      diffAndLog(staffObj, appState.selectedYear, appState.entrySelectedPeriod, editSnapshots[key], periodData);
      editSnapshots[key] = clonePeriod(periodData);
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
    };
    btns.appendChild(saveNextBtn);
    btns.appendChild(saveBtn);
    // 確定は管理者だけに限定する(編集ロック解除も管理者限定にしてあるのと同じ考え方)。
    // 評価者は保存はできるが、確定は管理者に任せる。
    if(isCurrentUserAdmin()){
      btns.appendChild(confirmBtn);
    }
    saveRow.appendChild(btns);
    card.appendChild(saveRow);
  }

  wrap.appendChild(card);
  return wrap;
}

/* ============================== ATS評価-個人(紙の評価票と同じ形で、4期間を横並びに表示。閲覧専用) ============================== */
/* ---------- 個人タブ用:カテゴリ別達成率・店舗平均・SVGチャート ---------- */
/* 評価入力・自己評価で共通の点数表(チップ)。
   チップ押下時にrender()を呼ぶと画面全体が再構築され横スクロール位置が戻るため、
   値の更新とその行の見た目だけをその場で切り替え、追加処理はonChangeに任せる。 */
function buildScoreChipTable(scores, {locked=false, onChange=()=>{}, cats=CATEGORIES} = {}){ // cats:一部の区分だけ出すとき(自己評価の手順)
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
function storeItemAvgPct(year, period, item){
  const relevantStaff = appState.state.staff.filter(s=>
    s.isEvaluatee && s.status==="active" && s.yearData[year] && itemAppliesToStaff(item, s)
  );
  if(relevantStaff.length===0) return 0;
  const sum = relevantStaff.reduce((acc,s)=> acc + ((s.yearData[year][period].scores[item.name] ?? 0) / item.max * 100), 0);
  return Math.round(sum / relevantStaff.length);
}
function storeAverageTotal(year, period){
  const activeStaff = appState.state.staff.filter(s=>s.isEvaluatee && s.status==="active" && s.yearData[year]);
  if(activeStaff.length===0) return 0;
  const sum = activeStaff.reduce((acc,s)=> acc + totalScore(s.yearData[year][period]), 0);
  return Math.round((sum / activeStaff.length) * 10) / 10;
}

/* ============================== データ分析(勤続 × 達成率の散布図) ============================== */
/* 勤続(横軸) × 達成率(縦軸)の散布図。バケツ分け・伸び率の判定は行わず、点をそのままプロットする。 */
function buildScatterSVG(points){
  const width=760, height=440, pad={top:16, right:80, bottom:54, left:60};
  const plotW = width-pad.left-pad.right, plotH = height-pad.top-pad.bottom;
  const maxMonths = Math.max(24, ...points.map(p=>p.months), 1);
  const xFor = m => pad.left + (m/maxMonths)*plotW;
  const yFor = pct => pad.top + plotH - (Math.max(0,Math.min(100,pct))/100)*plotH;
  const yGrid = [0,25,50,75,100].map(v=>{
    const yy = yFor(v);
    return `<line x1="${pad.left}" y1="${yy}" x2="${width-pad.right}" y2="${yy}" stroke="#E7DFD2" stroke-width="1"/><text x="${pad.left-8}" y="${yy+3}" font-size="9" fill="#8A7F72" text-anchor="end">${v}%</text>`;
  }).join("");
  const maxYears = Math.ceil(maxMonths/12);
  const xGrid = [];
  for(let yrs=0; yrs<=maxYears; yrs++){
    const xx = xFor(yrs*12);
    if(xx > width-pad.right+1) continue;
    xGrid.push(`<line x1="${xx}" y1="${pad.top}" x2="${xx}" y2="${height-pad.bottom}" stroke="#F1EBDF" stroke-width="1"/><text x="${xx}" y="${height-pad.bottom+16}" font-size="9" fill="#8A7F72" text-anchor="middle">${yrs}年</text>`);
  }
  const axisLines = `
    <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${height-pad.bottom}" stroke="#8A7F72" stroke-width="1.5"/>
    <line x1="${pad.left}" y1="${height-pad.bottom}" x2="${width-pad.right}" y2="${height-pad.bottom}" stroke="#8A7F72" stroke-width="1.5"/>
  `;
  const axisTitles = `
    <text x="${pad.left + plotW/2}" y="${height-8}" font-size="11.5" font-weight="700" fill="#2B2420" text-anchor="middle">勤続年数</text>
    <text x="16" y="${pad.top + plotH/2}" font-size="11.5" font-weight="700" fill="#2B2420" text-anchor="middle" transform="rotate(-90 16 ${pad.top + plotH/2})">オペレーション15項目達成率</text>
  `;
  const dots = points.map(p=>{
    const px = xFor(p.months), py = yFor(p.pct);
    return `<g>
      <circle cx="${px}" cy="${py}" r="5" fill="#C1531B" fill-opacity="0.78" stroke="#9C4013" stroke-width="1">
        <title>${esc(p.label)}:勤続${(p.months/12).toFixed(1)}年 ・ 達成率${p.pct}%</title>
      </circle>
      <text x="${px+7}" y="${py+3}" font-size="9" fill="#2B2420">${esc(p.label)}</text>
    </g>`;
  }).join("");
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:800px;display:block;">
    ${axisTitles}${yGrid}${xGrid.join("")}${axisLines}${dots}
  </svg>`;
}

function buildLineChartSVG(labels, seriesIndividual, seriesAvg, maxVal){
  const width=520, height=200, pad={top:16,right:16,bottom:26,left:30};
  const plotW = width-pad.left-pad.right, plotH = height-pad.top-pad.bottom;
  const n = labels.length;
  const xFor = i => pad.left + (n<=1?0:(plotW*i/(n-1)));
  const yFor = v => pad.top + plotH - (plotH * Math.max(0,Math.min(maxVal,v))/Math.max(1,maxVal));
  const grid = [0,0.5,1].map(f=>{
    const y = pad.top + plotH*(1-f);
    const val = Math.round(maxVal*f);
    return `<line x1="${pad.left}" y1="${y}" x2="${width-pad.right}" y2="${y}" stroke="#E7DFD2" stroke-width="1"/><text x="${pad.left-6}" y="${y+3}" font-size="9" fill="#8A7F72" text-anchor="end">${val}</text>`;
  }).join("");
  const xLabels = labels.map((l,i)=>`<text x="${xFor(i)}" y="${height-8}" font-size="10" fill="#2B2420" text-anchor="middle">${l}</text>`).join("");
  const pathFor = series => series.map((v,i)=> `${i===0?"M":"L"} ${xFor(i)} ${yFor(v)}`).join(" ");
  const dotsFor = (series,color) => series.map((v,i)=> `<circle cx="${xFor(i)}" cy="${yFor(v)}" r="3.5" fill="${color}"/>`).join("");
  const avgPart = seriesAvg ? `<path d="${pathFor(seriesAvg)}" fill="none" stroke="#8A7F72" stroke-width="2" stroke-dasharray="4,3"/>${dotsFor(seriesAvg,"#8A7F72")}` : "";
  const indPart = `<path d="${pathFor(seriesIndividual)}" fill="none" stroke="#C1531B" stroke-width="2.5"/>${dotsFor(seriesIndividual,"#C1531B")}`;
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:520px;display:block;">${grid}${xLabels}${avgPart}${indPart}</svg>`;
}
function buildPersonalRadarSVG(labels, individualPct, avgPct){
  const width=460, height=400, center={x:width/2, y:height/2}, radius=130;
  const n = labels.length;
  const angleStep = (2*Math.PI)/n;
  const pointFor = (val,i) => {
    const r = radius*(Math.max(0,Math.min(100,val))/100);
    const angle = -Math.PI/2 + i*angleStep;
    return [center.x + r*Math.cos(angle), center.y + r*Math.sin(angle)];
  };
  const polyStr = pts => pts.map(p=>p.join(",")).join(" ");
  const rings = [20,40,60,80,100].map(level=>{
    const pts = labels.map((_,i)=> pointFor(level,i));
    return `<polygon points="${polyStr(pts)}" fill="none" stroke="#E7DFD2" stroke-width="1"/>`;
  }).join("");
  const axisLines = labels.map((_,i)=>{
    const [x,y] = pointFor(100,i);
    return `<line x1="${center.x}" y1="${center.y}" x2="${x}" y2="${y}" stroke="#E7DFD2" stroke-width="1"/>`;
  }).join("");
  const textLabels = labels.map((lb,i)=>{
    const angle = -Math.PI/2 + i*angleStep;
    const lx = center.x + (radius+20)*Math.cos(angle);
    const ly = center.y + (radius+20)*Math.sin(angle);
    let anchor = "middle";
    if(Math.cos(angle) > 0.15) anchor = "start";
    else if(Math.cos(angle) < -0.15) anchor = "end";
    return `<text x="${lx}" y="${ly}" font-size="9.5" font-weight="700" fill="#2B2420" text-anchor="${anchor}" dominant-baseline="middle">${lb}</text>`;
  }).join("");
  const avgPts = labels.map((_,i)=> pointFor(avgPct[i],i));
  const indPts = labels.map((_,i)=> pointFor(individualPct[i],i));
  const avgPoly = `<polygon points="${polyStr(avgPts)}" fill="none" stroke="#8A7F72" stroke-width="2" stroke-dasharray="4,3"/>`;
  const indPoly = `<polygon points="${polyStr(indPts)}" fill="#C1531B" fill-opacity="0.22" stroke="#C1531B" stroke-width="2.5"/>`;
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:460px;display:block;margin:0 auto;">${rings}${axisLines}${avgPoly}${indPoly}${textLabels}</svg>`;
}

/* 一言メモ(成長ログ)をチャットの形で見せる。四半期の正式な評価とは別に、評価者・本人どちらからでも
   気づいた時に書ける、期間に紐付かないやりとり。業務の悩みなども話せるよう、2026-11 にチャットの見た目にした。
   保存する形(staffObj.growthNotes の {id, ts, author, authorCode, text})と、読める人(本人・管理者・評価者)は
   一言メモのときと同じ。メモタブ(本人)と目標・教育(評価者)の両方から同じ内容を読み書きする。 */
let editingNoteId = null; // 編集中のメッセージID(再描画をまたいで保持)
const chatDrafts = {};    // 送信前の入力(スタッフidごと)。ほかの人の書き込みで画面が描き直されても消えないように
function renderGrowthNotes(staffObj, opts = {}){
  const card = document.createElement("div");
  card.className = "card";
  const isSelf = currentStaffObj()?.id === staffObj.id;
  card.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:4px;">チャット</div>
    <div style="font-size:12px;color:var(--muted);line-height:1.6;margin-bottom:12px;">${isSelf ? "あなた" : `${esc(staffObj.name)}さん`}と、この店舗の管理者・評価者が読めます。できるようになったこと、困っていること、相談したいことを気軽に書いてください。</div>`;

  const listWrap = document.createElement("div");
  listWrap.style.cssText = "display:flex;flex-direction:column;gap:12px;margin-bottom:14px;max-height:420px;overflow-y:auto;padding:2px;";
  const notes = [...(staffObj.growthNotes||[])].sort((a,b)=> (a.ts||"").localeCompare(b.ts||"")); // 古い順(新しいものが下)
  if(notes.length===0){
    listWrap.innerHTML = `<div class="empty">まだメッセージはありません</div>`;
  } else {
    notes.forEach(n=>{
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
        row.appendChild(box);
      } else {
        const bubble = document.createElement("div");
        bubble.style.cssText = `max-width:85%;padding:8px 12px;font-size:13.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;border:1px solid var(--line);`
          + (isMine ? "background:var(--amber-bg);border-radius:14px 14px 4px 14px;" : "background:var(--cream);border-radius:14px 14px 14px 4px;");
        bubble.textContent = n.text || "";
        row.appendChild(bubble);
        if(isMine){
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
          row.appendChild(actions);
        }
      }
      listWrap.appendChild(row);
    });
  }
  card.appendChild(listWrap);
  // 開いたときは、いちばん新しいメッセージ(下)が見えるようにする(画面に置かれてから動かす)
  if(!editingNoteId) setTimeout(()=>{ listWrap.scrollTop = listWrap.scrollHeight; }, 0);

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
  card.appendChild(inputRow);

  return card;
}

function renderPersonal(){
  const wrap = document.createElement("div");
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = `ATS評価-個人(${appState.selectedYear}年度)`;
  wrap.appendChild(h);

  const card = document.createElement("div");
  card.className = "card no-print";
  const picker = document.createElement("div");
  picker.className = "staff-picker";
  picker.innerHTML = `<label>対象スタッフ</label>`;
  const pickerRow = document.createElement("div");
  pickerRow.style.cssText = "display:flex;gap:10px;align-items:center;";
  const STATUS_LABEL = {active:"", leave:"(休職)", resigned:"(退職)"};
  const visibleStaff = appState.state.staff.filter(s => s.isEvaluatee && (appState.entryShowInactive || s.status==="active"));
  if(!appState.entrySelectedId || !visibleStaff.some(s=>s.id===appState.entrySelectedId)) appState.entrySelectedId = visibleStaff[0]?.id;
  pickerRow.appendChild(buildStaffSearchInput(visibleStaff, appState.entrySelectedId, (id)=>{ appState.entrySelectedId = id; render(); }));
  const printBtn = document.createElement("button");
  printBtn.className = "ghost";
  printBtn.textContent = "印刷 / PDF保存";
  printBtn.style.flex = "none";
  printBtn.onclick = ()=> window.print();
  pickerRow.appendChild(printBtn);
  picker.appendChild(pickerRow);
  card.appendChild(picker);
  wrap.appendChild(card);

  const staffObj = appState.state.staff.find(s=>s.id===appState.entrySelectedId);
  if(!staffObj){ return wrap; }
  if(!staffObj.yearData[appState.selectedYear]) staffObj.yearData[appState.selectedYear] = emptyPeriods();

  const reportCard = document.createElement("div");
  reportCard.className = "card";

  const meta = document.createElement("div");
  meta.className = "meta-row";
  meta.innerHTML = `
    <span>社員CD: <strong>${esc(staffObj.code)}</strong></span>
    <span>雇用区分: <strong>${esc(staffObj.employType)}</strong></span>
    <span>所属: <strong>${esc(staffObj.affiliation)}</strong></span>
    <span>勤続: <strong>${computeTenureText(staffObj.hireDate)}</strong></span>
  `;
  reportCard.appendChild(meta);

  const tableWrap = document.createElement("div");
  tableWrap.className = "table-wrap";
  const table = document.createElement("table");
  table.className = "pcard-table";

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  headRow.innerHTML = `<th class="cat-col-head"></th><th class="item-col-head">評価内容</th>` + PERIODS.map(p=>`<th title="${periodFull(p)}">${periodName(p)}</th>`).join("");
  thead.appendChild(headRow);
  table.appendChild(thead);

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
      PERIODS.forEach(p=>{
        const pd = staffObj.yearData[appState.selectedYear][p];
        const v = pd.scores[it.name] ?? 0;
        const cls = scoreClass(v, it.max);
        const td = document.createElement("td");
        td.innerHTML = `<span class="pcard-score ${cls}">${v}</span>`;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  });

  const summaryRows = [
    { label:"加点", render: pd => `<strong>${pd.bonus ?? 0}</strong>` },
    { label:"合計点数", render: pd => pd.exempt ? `<span style="color:var(--gray-ink);">対象外</span>` : `<strong style="color:var(--ember-dark);">${totalScore(pd)}</strong>` },
    { label:"評価者", render: pd => pd.evaluator || `<span style="color:var(--muted);">-</span>` },
    { label:"状態", render: pd => pd.confirmed
        ? `<span class="aff-chip" style="background:var(--green-bg);color:var(--green);">確定</span>`
        : `<span class="aff-chip" style="background:var(--gray-bg);color:var(--gray-ink);">未確定</span>` },
  ];
  summaryRows.forEach(row=>{
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="2" style="background:var(--cream);font-weight:800;text-align:left;padding-left:12px;">${row.label}</td>` +
      PERIODS.map(p=>`<td>${row.render(staffObj.yearData[appState.selectedYear][p])}</td>`).join("");
    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  tableWrap.appendChild(table);
  reportCard.appendChild(tableWrap);

  const commentWrap = document.createElement("div");
  commentWrap.style.cssText = "margin-top:18px;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;";
  PERIODS.forEach(p=>{
    const pd = staffObj.yearData[appState.selectedYear][p];
    const box = document.createElement("div");
    box.style.cssText = "background:var(--cream);border:1px solid var(--line);border-radius:8px;padding:10px 12px;";
    box.innerHTML = `<div style="font-size:11.5px;font-weight:800;color:var(--muted);margin-bottom:4px;">${periodName(p)}のコメント</div><div style="font-size:13px;white-space:pre-wrap;">${pd.comment ? esc(pd.comment) : '<span style="color:var(--muted);">(なし)</span>'}</div>`;
    commentWrap.appendChild(box);
  });
  reportCard.appendChild(commentWrap);
  wrap.appendChild(reportCard);

  // 推移グラフ + 店舗平均とのレーダーチャート比較
  const chartCard = document.createElement("div");
  chartCard.className = "card";
  chartCard.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:14px;">評価の推移と${STORE_SHORT}平均との比較</div>`;

  const chartGrid = document.createElement("div");
  chartGrid.className = "chart-grid";
  chartGrid.style.cssText = "display:grid;grid-template-columns:1.3fr 1fr;gap:24px;";

  // 左:合計点数の推移(4期間・店舗平均との比較)
  const lineBox = document.createElement("div");
  const lineTitle = document.createElement("div");
  lineTitle.style.cssText = "font-size:12.5px;font-weight:700;color:var(--muted);margin-bottom:8px;";
  lineTitle.textContent = "合計点数の推移(実線:本人 ・ 点線:店舗平均)";
  lineBox.appendChild(lineTitle);
  const indTotals = PERIODS.map(p => totalScore(staffObj.yearData[appState.selectedYear][p]));
  const avgTotals = PERIODS.map(p => storeAverageTotal(appState.selectedYear, p));
  const lineMax = Math.max(5, Math.ceil(Math.max(...indTotals, ...avgTotals, 5) / 5) * 5);
  const lineSvgWrap = document.createElement("div");
  lineSvgWrap.innerHTML = buildLineChartSVG(PERIODS.map(periodName), indTotals, avgTotals, lineMax);
  lineBox.appendChild(lineSvgWrap);
  chartGrid.appendChild(lineBox);

  // 右:オペレーション15項目(①キッチン②ホール③特殊技能)のレーダーチャート
  const radarBox = document.createElement("div");
  const radarPeriodRow = renderPeriodButtons(appState.personalChartPeriod, (p)=>{ appState.personalChartPeriod = p; render(); });
  radarPeriodRow.style.marginBottom = "6px";
  radarBox.appendChild(radarPeriodRow);
  const itemLabels = OPERATION_ITEMS.map(it=>it.name);
  const periodScores = staffObj.yearData[appState.selectedYear][appState.personalChartPeriod].scores;
  const indPct = OPERATION_ITEMS.map(it=> Math.round((periodScores[it.name] ?? 0) / it.max * 100));
  const avgPct = OPERATION_ITEMS.map(it=> storeItemAvgPct(appState.selectedYear, appState.personalChartPeriod, it));
  const radarSvgWrap = document.createElement("div");
  radarSvgWrap.innerHTML = buildPersonalRadarSVG(itemLabels, indPct, avgPct);
  radarBox.appendChild(radarSvgWrap);
  const radarLegend = document.createElement("div");
  radarLegend.style.cssText = "display:flex;gap:16px;justify-content:center;margin-top:4px;font-size:11.5px;color:var(--muted);flex-wrap:wrap;";
  radarLegend.innerHTML = `
    <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:12px;height:12px;background:var(--ember);border-radius:3px;display:inline-block;"></span>${esc(staffObj.name)}</span>
    <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:16px;height:0;border-top:2px dashed var(--muted);display:inline-block;"></span>${STORE_SHORT}平均</span>
  `;
  radarBox.appendChild(radarLegend);
  chartGrid.appendChild(radarBox);

  chartCard.appendChild(chartGrid);
  wrap.appendChild(chartCard);

  return wrap;
}
/* ============================== 目標・教育 ============================== */
function renderGoalTraining(){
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

/* ============================== 9BOXマップ ============================== */
/* その項目に関係する所属の在籍・被評価者のうち、★基準を満たしている人を返す(単一障害点検出用) */
/* その項目に関係する所属・雇用区分の在籍・被評価者のうち、★基準を満たしている人を返す(単一障害点検出用)。
   対象母数(relevantCount)も一緒に返す:保持者数だけでなく「対象が何人中何人か」を見るため。 */
function itemStarHolders(item, year, period){
  const relevantStaff = appState.state.staff.filter(s=>
    s.isEvaluatee && s.status==="active" && itemAppliesToStaff(item, s)
  );
  const holders = [];
  relevantStaff.forEach(s=>{
    const yd = s.yearData[year];
    const pd = yd ? yd[period] : null;
    if(!pd || pd.exempt) return;
    const v = pd.scores[item.name] ?? 0;
    if(v >= starAt(item.max)) holders.push({staff:s, score:v, isPerfect: v>=item.max});
  });
  return { holders, relevantCount: relevantStaff.length };
}
/* ページ上部の全て/ホール/キッチンの絞り込みを、項目の表示可否として流用する */
function itemVisibleForFilter(item, filter){
  if(filter==="hall") return item.categoryId !== "kitchen";
  if(filter==="kitchen") return item.categoryId !== "hall";
  return true;
}
/* 分析モジュールの登録リスト。今後、新しい分析を増やす時はここに1つ追加するだけでよい。
   各モジュールは render() が中身のDOMノードを1つ返す、という形で自己完結させている。 */
const ANALYSIS_MODULES = [
  {
    id: "tenureScatter",
    label: "勤続 × 達成率 散布図",
    render(){
      const targets = appState.state.staff.filter(s=> s.isEvaluatee && s.status==="active" && affiliationMatches(s.affiliation, nineboxFilter));
      const plotted = [];
      const unclassified = [];
      targets.forEach(st=>{
        const yd = st.yearData[appState.selectedYear];
        const pd = yd ? yd[appState.nineboxPeriod] : null;
        if(!pd){ unclassified.push({staff:st, reason:"データなし"}); return; }
        if(pd.exempt){ unclassified.push({staff:st, reason:"評価対象外"}); return; }
        const months = computeTenureMonths(st.hireDate);
        if(months === null){ unclassified.push({staff:st, reason:"入社日未登録"}); return; }
        const pct = personalAchievementPct(st, pd.scores);
        plotted.push({staff:st, months, pct});
      });

      const container = document.createElement("div");
      if(plotted.length === 0){
        container.innerHTML = `<div class="empty">プロットできるデータがありません</div>`;
      } else {
        const svgWrap = document.createElement("div");
        svgWrap.innerHTML = buildScatterSVG(plotted.map(p=>({months:p.months, pct:p.pct, label:p.staff.name})));
        container.appendChild(svgWrap);
      }
      if(unclassified.length > 0){
        const uWrap = document.createElement("div");
        uWrap.style.cssText = "margin-top:16px;padding-top:14px;border-top:1px solid var(--line);";
        uWrap.innerHTML = `<div style="font-weight:800;font-size:12.5px;margin-bottom:8px;">プロット対象外(${unclassified.length}名)</div>`;
        const list = document.createElement("div");
        list.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;";
        unclassified.forEach(u=>{
          const chip = document.createElement("span");
          chip.style.cssText = "font-size:12px;padding:4px 10px;border-radius:20px;background:var(--gray-bg);color:var(--gray-ink);";
          chip.textContent = `${u.staff.name}(${u.reason})`;
          list.appendChild(chip);
        });
        uWrap.appendChild(list);
        container.appendChild(uWrap);
      }
      return container;
    }
  },
  {
    id: "busFactor",
    label: "★保持者数(太字:満点)",
    render(){
      const container = document.createElement("div");

      const rows = OPERATION_ITEMS
        .filter(it => itemVisibleForFilter(it, nineboxFilter))
        .map(it => {
          const { holders, relevantCount } = itemStarHolders(it, appState.selectedYear, appState.nineboxPeriod);
          return { item: it, holders, relevantCount };
        })
        .filter(r => r.relevantCount > 0)
        .sort((a,b)=> (a.holders.length/a.relevantCount) - (b.holders.length/b.relevantCount));

      if(rows.length === 0){
        container.innerHTML += `<div class="empty">対象データがありません</div>`;
        return container;
      }
      rows.forEach(r=>{
        const catLabel = CATEGORIES.find(c=>c.id===r.item.categoryId)?.label ?? "";
        const pct = Math.round((r.holders.length / r.relevantCount) * 100);
        const isZero = r.holders.length === 0;
        const row = document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:10px 4px;border-bottom:1px solid var(--line);";
        const left = document.createElement("div");
        const namesHTML = r.holders.map(h=>
          h.isPerfect
            ? `<span style="color:var(--gold);font-weight:800;">${esc(h.staff.name)}</span>`
            : `<span>${esc(h.staff.name)}</span>`
        ).join("、");
        left.innerHTML = `<div style="font-weight:800;font-size:13.5px;">${r.item.name} <span style="font-size:11px;color:var(--muted);font-weight:400;">(${catLabel})</span></div>` +
          (r.holders.length>0 ? `<div style="font-size:12px;color:var(--muted);margin-top:3px;">できる人:${namesHTML}</div>` : "");
        row.appendChild(left);
        const badge = document.createElement("span");
        badge.style.cssText = isZero
          ? "flex:none;font-size:11.5px;font-weight:800;padding:3px 10px;border-radius:20px;background:#FBE4E1;color:#B23A2E;white-space:nowrap;"
          : "flex:none;font-size:11.5px;font-weight:800;padding:3px 10px;border-radius:20px;background:var(--gray-bg);color:var(--gray-ink);white-space:nowrap;";
        badge.textContent = isZero ? `該当者なし(対象${r.relevantCount}人)` : `${r.holders.length}人 / 対象${r.relevantCount}人(${pct}%)`;
        row.appendChild(badge);
        container.appendChild(row);
      });
      return container;
    }
  },
];
const analysisOpenState = {}; // {[moduleId]: boolean} 未設定(undefined)は「開いている」扱い

/* シフト×スキル充足チェック。データ分析タブではなくシフトデータタブに表示する。
   開店準備(9-10時)・閉店後片付け(22時)は営業時間外の作業なのでチェック対象から除外する。 */
const SKILL_CHECK_EXCLUDED_HOURS = [9, 10, 22];
// 不足ポジション検知専用の年度・時期(データ分析タブのnineboxPeriodとは独立させ、
// タブをまたいで判定基準がこっそり変わらないようにする)。初回はnullでrenderShiftSkillCheck内で初期化。
let shiftSkillYear = null;
let shiftSkillPeriod = null;
function renderShiftSkillCheck(date){
  if(shiftSkillYear === null) shiftSkillYear = appState.selectedYear;
  if(shiftSkillPeriod === null) shiftSkillPeriod = appState.dashboardPeriod;

  const container = document.createElement("div");
  const title = document.createElement("div");
  title.style.cssText = "font-weight:800;font-size:15px;margin-bottom:10px;";
  title.textContent = "不足ポジション検知";
  container.appendChild(title);

  const criteriaRow = document.createElement("div");
  criteriaRow.style.cssText = "display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px;";
  const criteriaLabel = document.createElement("span");
  criteriaLabel.style.cssText = "font-size:12px;color:var(--muted);font-weight:700;";
  criteriaLabel.textContent = "評価基準:";
  criteriaRow.appendChild(criteriaLabel);
  const yearSelect = document.createElement("select");
  yearSelect.style.cssText = "width:auto;padding:5px 8px;font-size:12.5px;";
  yearSelect.innerHTML = appState.state.years.map(y=>`<option value="${y}" ${y===shiftSkillYear?"selected":""}>${y}年度</option>`).join("");
  yearSelect.onchange = ()=>{ shiftSkillYear = yearSelect.value; render(); };
  criteriaRow.appendChild(yearSelect);
  PERIODS.forEach(p=>{
    const b = document.createElement("button");
    b.textContent = periodName(p);
    b.title = periodFull(p);
    b.className = p===shiftSkillPeriod ? "active" : "";
    b.style.cssText = "font-size:12px;padding:5px 12px;";
    b.onclick = ()=>{ shiftSkillPeriod = p; render(); };
    criteriaRow.appendChild(b);
  });
  container.appendChild(criteriaRow);

  const shiftData = shiftDataCache[date];
  if(!shiftData){
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = `${date}のシフトデータがまだありません`;
    container.appendChild(empty);
    return container;
  }

  const norm = s => s.replace(/\s+/g,"");
  const staffSegments = shiftData.staff.map(s=>{
    const match = appState.state.staff.find(st=> norm(st.name) === norm(s.name));
    const segs = (s.segments||[]).map(seg=>({
      label: seg.label,
      startMin: timeStrToMinutes(seg.start),
      endMin: timeStrToMinutes(seg.end),
    })).filter(seg=> seg.startMin!==null && seg.endMin!==null);
    return { name: s.name, staffObj: match, segments: segs };
  });

  let minHour = Infinity, maxHour = -Infinity;
  staffSegments.forEach(s=> s.segments.forEach(seg=>{
    minHour = Math.min(minHour, Math.floor(seg.startMin/60));
    maxHour = Math.max(maxHour, Math.ceil(seg.endMin/60));
  }));
  if(!isFinite(minHour)){
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "この日は誰も勤務していません";
    container.appendChild(empty);
    return container;
  }

  const CATS = [
    { label:"ホール", items: CATEGORIES.find(c=>c.id==="hall").items },
    { label:"キッチン", items: CATEGORIES.find(c=>c.id==="kitchen").items },
  ];

  const findings = [];
  for(let h=minHour; h<maxHour; h++){
    if(SKILL_CHECK_EXCLUDED_HOURS.includes(h % 24)) continue; // 開店準備・閉店後片付けは対象外
    const hStart = h*60, hEnd = h*60+60;
    CATS.forEach(cat=>{
      const present = staffSegments.filter(s=> s.segments.some(seg=> seg.label===cat.label && seg.startMin < hEnd && seg.endMin > hStart));
      if(present.length === 0) return;
      cat.items.forEach(item=>{
        const holderCount = present.filter(s=>{
          if(!s.staffObj) return false;
          const yd = s.staffObj.yearData[shiftSkillYear];
          const pd = yd ? yd[shiftSkillPeriod] : null;
          if(!pd || pd.exempt) return false;
          const v = pd.scores[item.name] ?? 0;
          return v >= starAt(item.max);
        }).length;
        if(holderCount === 0){
          findings.push({ hour:h, catLabel:cat.label, itemName:item.name, presentNames: present.map(s=>s.name) });
        }
      });
    });
  }

  if(findings.length === 0){
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "検出された不足はありません";
    container.appendChild(empty);
    return container;
  }

  findings.sort((a,b)=> a.hour - b.hour);
  findings.forEach(f=>{
    const row = document.createElement("div");
    row.style.cssText = "padding:10px 4px;border-bottom:1px solid var(--line);";
    row.innerHTML = `<div style="font-weight:800;font-size:13px;">${hourLabel(f.hour)} ・ ${f.catLabel} ・ <span style="color:#B23A2E;">${f.itemName}ができる人が0人</span></div><div style="font-size:12px;color:var(--muted);margin-top:3px;">配置されている人:${f.presentNames.map(esc).join("、")}</div>`;
    container.appendChild(row);
  });

  return container;
}


function renderNinebox(){
  const wrap = document.createElement("div");
  const titleRow = document.createElement("div");
  titleRow.className = "title-row";
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = `データ分析(${appState.selectedYear}年度)`;
  titleRow.appendChild(h);

  const filterBtns = document.createElement("div");
  filterBtns.className = "btn-group";
  [{id:"all",label:"全て"},{id:"hall",label:"ホール"},{id:"kitchen",label:"キッチン"}].forEach(f=>{
    const b = document.createElement("button");
    b.textContent = f.label;
    b.className = nineboxFilter===f.id ? "active" : "";
    b.onclick = ()=>{ nineboxFilter = f.id; render(); };
    filterBtns.appendChild(b);
  });
  titleRow.appendChild(filterBtns);
  wrap.appendChild(titleRow);
  wrap.appendChild(renderPeriodButtons(appState.nineboxPeriod, (p)=>{ appState.nineboxPeriod = p; render(); }));

  ANALYSIS_MODULES.forEach(mod=>{
    const modCard = document.createElement("div");
    modCard.className = "card";
    const isOpen = analysisOpenState[mod.id] !== false;

    const modHeader = document.createElement("div");
    modHeader.style.cssText = "display:flex;align-items:flex-start;justify-content:space-between;gap:12px;cursor:pointer;";
    const modTitleBox = document.createElement("div");
    modTitleBox.innerHTML = `<div style="font-weight:800;font-size:14px;">${mod.label}</div>`;
    modHeader.appendChild(modTitleBox);
    const toggleBtn = document.createElement("button");
    toggleBtn.textContent = isOpen ? "閉じる" : "開く";
    toggleBtn.style.cssText = "background:transparent;border:1px solid var(--line);color:var(--muted);border-radius:20px;padding:5px 14px;font-size:11.5px;font-weight:700;cursor:pointer;font-family:inherit;flex:none;white-space:nowrap;";
    toggleBtn.onclick = (e)=>{ e.stopPropagation(); analysisOpenState[mod.id] = !isOpen; render(); };
    modHeader.appendChild(toggleBtn);
    modHeader.onclick = ()=>{ analysisOpenState[mod.id] = !isOpen; render(); };
    modCard.appendChild(modHeader);

    if(isOpen){
      const body = document.createElement("div");
      body.style.marginTop = "16px";
      body.appendChild(mod.render());
      modCard.appendChild(body);
    }
    wrap.appendChild(modCard);
  });

  return wrap;
}

/* ============================== シフトデータ ==============================
   「日別シフト」形式のExcel(1日分)を取り込む。このシートは文字ではなく
   セルの塗りつぶし色で「誰が・いつ・何(ホール/キッチン/休憩等)をしているか」を
   表現しているため、色を凡例(シート内のC列ラベル+B列の色)と照合して読み取る。
   凡例はシートから毎回動的に読み取るので、色の意味が変わっても追従できる。 */
let shiftSelectedDate = todayISO();
let shiftUploadStatus = null;
let shiftDataCache = {}; // {date: パース済みデータ|null(未取込確認済み)}
let shiftDateListFetching = false;
/* シフトの「日付一覧」だけを軽く取得するための専用インデックス(stores/.../shiftDates)。
   これが無いと、日付一覧を出すためだけに全日程・全スタッフの詳細データを毎回まるごと
   取得することになり、日数が増えるほど重くなってしまう。
   既存データ(このインデックスができる前に保存された日)は、初回だけ自動でインデックスに登録する。 */
let shiftDatesIndexMigrated = false;
async function migrateLegacyShiftDatesIfNeeded(){
  if(shiftDatesIndexMigrated) return;
  shiftDatesIndexMigrated = true;
  try{
    const indexSnap = await get(ref(db, `stores/${STORE_ID}/shiftDates`));
    if(indexSnap.exists()) return;
    const fullSnap = await get(ref(db, `stores/${STORE_ID}/shifts`));
    if(!fullSnap.exists()) return;
    const updates = {};
    Object.keys(fullSnap.val()).forEach(d=>{ updates[d] = true; });
    await set(ref(db, `stores/${STORE_ID}/shiftDates`), updates);
  }catch(e){ console.error("シフト日付インデックスの移行に失敗:", e); }
}
function ensureShiftDateListLoaded(){
  if(appState.shiftDateListCache !== null || shiftDateListFetching) return;
  shiftDateListFetching = true;
  migrateLegacyShiftDatesIfNeeded()
    .then(()=> get(ref(db, `stores/${STORE_ID}/shiftDates`)))
    .then(snap=>{
      appState.shiftDateListCache = snap.exists() ? Object.keys(snap.val()).sort() : [];
      shiftDateListFetching = false;
      render();
    }).catch(()=>{ appState.shiftDateListCache = []; shiftDateListFetching = false; });
}
let shiftFetchInFlight = {};
/* シフトデータを(未取得なら)Firebaseから取り込んでキャッシュする共通処理。
   シフトデータタブ・データ分析タブの両方から使う。 */
function ensureShiftDataLoaded(date){
  if(!isValidShiftDate(date)) return;
  if(!(date in shiftDataCache) && !shiftFetchInFlight[date]){
    shiftFetchInFlight[date] = true;
    get(ref(db, `stores/${STORE_ID}/shifts/${date}`)).then(snap=>{
      shiftDataCache[date] = snap.exists() ? snap.val() : null;
      delete shiftFetchInFlight[date];
      render();
    }).catch(()=>{ delete shiftFetchInFlight[date]; });
  }
}

function parseShiftWorkbook(workbook){
  const XL = window.XLSX;
  const ws = workbook.Sheets[workbook.SheetNames[0]];
  const range = XL.utils.decode_range(ws["!ref"]);

  const legend = {};
  for(let r=range.s.r; r<=range.e.r; r++){
    const labelCell = ws[XL.utils.encode_cell({r, c:2})];
    if(labelCell && typeof labelCell.v === "string" && labelCell.v.trim()){
      const bCell = ws[XL.utils.encode_cell({r, c:1})];
      if(bCell && bCell.s && bCell.s.fgColor && bCell.s.fgColor.rgb){
        legend[bCell.s.fgColor.rgb.toUpperCase()] = labelCell.v.trim();
      }
    }
  }

  let timeHeaderCol = null;
  for(let c=range.s.c; c<=range.e.c; c++){
    const cell = ws[XL.utils.encode_cell({r:0, c})];
    if(cell && cell.v === "時間"){ timeHeaderCol = c; break; }
  }
  const blockStartCol = 3; // D列(0-indexed)。5:00スタート、15分刻み
  const blockEndCol = (timeHeaderCol!==null ? timeHeaderCol-1 : blockStartCol+95);

  function colToTime(c){
    const blockIndex = c - blockStartCol;
    const hourOffset = Math.floor(blockIndex/4);
    const quarter = blockIndex % 4;
    const hour = (5 + hourOffset) % 24;
    const minute = quarter*15;
    return `${String(hour).padStart(2,"0")}:${String(minute).padStart(2,"0")}${(5+hourOffset)>=24 ? "(翌)" : ""}`;
  }

  const staffList = [];
  for(let r=1; r<=range.e.r; r++){
    const nameCell = ws[XL.utils.encode_cell({r, c:0})];
    const typeCell = ws[XL.utils.encode_cell({r, c:1})];
    if(!nameCell || typeof nameCell.v !== "string" || !nameCell.v.trim()) break; // 空行(区切り)で終了
    if(!typeCell || typeof typeCell.v !== "string" || !typeCell.v.trim()) break;
    const name = nameCell.v.replace(/\s+/g," ").trim();
    const employType = typeCell.v.trim();

    const segments = [];
    let cur = null;
    for(let c=blockStartCol; c<=blockEndCol; c++){
      const cell = ws[XL.utils.encode_cell({r, c})];
      const color = (cell && cell.s && cell.s.fgColor && cell.s.fgColor.rgb) ? cell.s.fgColor.rgb.toUpperCase() : null;
      const label = color ? (legend[color] || null) : null;
      const segStart = colToTime(c);
      const segEnd = colToTime(c+1); // このマスの「終わり」は次のマスの「開始」(15分刻み1マス=15分間)
      if(!cur || cur.label !== label){
        if(cur && cur.label) segments.push(cur);
        cur = { label, start: segStart, end: segEnd };
      } else {
        cur.end = segEnd;
      }
    }
    if(cur && cur.label) segments.push(cur);

    let totalHours = null, totalPay = null;
    for(let c=blockEndCol+1; c<=range.e.c; c++){
      const headerCell = ws[XL.utils.encode_cell({r:0, c})];
      const valCell = ws[XL.utils.encode_cell({r, c})];
      if(headerCell && headerCell.v === "時間" && totalHours===null && valCell) totalHours = valCell.v;
      if(headerCell && headerCell.v === "支給額" && totalPay===null && valCell) totalPay = valCell.v;
    }
    staffList.push({ name, employType, segments, totalHours, totalPay });
  }

  return { legend, staff: staffList };
}

/* 元のExcelに近い見た目のタイムライン表(行=スタッフ、列=時間、色は元シートの凡例と同じ配色)。
   ExcelのUIそのものではなく、パース済みの区間データから再構築した表。 */
function buildShiftGridSVG(shiftData){
  const labelToColor = {};
  Object.entries(shiftData.legend || {}).forEach(([hex, label])=>{ labelToColor[label] = "#"+hex; });

  let minStart = Infinity, maxEnd = -Infinity;
  const parsedStaff = shiftData.staff.map(s=>{
    const segs = (s.segments||[]).map(seg=>({
      label: seg.label,
      startMin: timeStrToMinutes(seg.start),
      endMin: timeStrToMinutes(seg.end),
    })).filter(seg=> seg.startMin!==null && seg.endMin!==null);
    segs.forEach(seg=>{ minStart = Math.min(minStart, seg.startMin); maxEnd = Math.max(maxEnd, seg.endMin); });
    return { name: s.name, segs };
  });
  if(!isFinite(minStart)){ minStart = 5*60; maxEnd = 6*60; }
  minStart = Math.floor(minStart/60)*60; // 目盛りが必ず正時に来るよう、30分ではなく60分単位で丸める
  maxEnd = Math.ceil(maxEnd/60)*60;
  const totalMin = Math.max(30, maxEnd - minStart);

  const rowH = 24, padTop = 24, padLeft = 92, padRight = 16, padBottom = 8;
  const chartW = 720;
  const width = padLeft + chartW + padRight;
  const height = padTop + parsedStaff.length*rowH + padBottom;
  const xFor = m => padLeft + ((m-minStart)/totalMin)*chartW;

  const gridParts = [];
  for(let m=minStart; m<=maxEnd; m+=60){
    const x = xFor(m);
    const hh = Math.floor(m/60) % 24;
    gridParts.push(`<line x1="${x}" y1="${padTop-2}" x2="${x}" y2="${height-padBottom}" stroke="#EFEAE1" stroke-width="1"/>`);
    gridParts.push(`<text x="${x}" y="${padTop-8}" font-size="9" fill="#8A7F72" text-anchor="middle">${hh}</text>`);
  }

  const rowParts = parsedStaff.map((s,i)=>{
    const y = padTop + i*rowH;
    const nameLabel = `<text x="${padLeft-8}" y="${y+rowH/2+4}" font-size="10.5" fill="#2B2420" text-anchor="end">${esc(s.name)}</text>`;
    const bars = s.segs.map(seg=>{
      const x1 = xFor(seg.startMin), x2 = xFor(seg.endMin);
      const color = labelToColor[seg.label] || "#999";
      return `<rect x="${x1}" y="${y+3}" width="${Math.max(1,x2-x1)}" height="${rowH-8}" fill="${safeColor(color)}" rx="2">
        <title>${esc(s.name)}:${esc(seg.label)} ${esc(seg.start||"")}</title>
      </rect>`;
    }).join("");
    const rowLine = `<line x1="${padLeft}" y1="${y+rowH}" x2="${width-padRight}" y2="${y+rowH}" stroke="#F5F0E6" stroke-width="1"/>`;
    return nameLabel + bars + rowLine;
  }).join("");

  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" style="display:block;">${gridParts.join("")}${rowParts}</svg>`;
}

function renderShifts(){
  const wrap = document.createElement("div");
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "シフトデータ";
  wrap.appendChild(h);

  const uploadCard = document.createElement("div");
  uploadCard.className = "card";
  uploadCard.innerHTML = `<div style="font-weight:800;margin-bottom:10px;">日別シフトを挿入・保存</div>`;

  const row = document.createElement("div");
  row.className = "row";
  const dateBox = document.createElement("div");
  dateBox.className = "grow";
  dateBox.style.maxWidth = "200px";
  dateBox.innerHTML = `<label>対象日</label>`;
  const dateInput = document.createElement("input");
  dateInput.type = "date";
  dateInput.value = shiftSelectedDate;
  dateInput.onchange = ()=>{ shiftSelectedDate = dateInput.value; shiftUploadStatus = null; render(); };
  dateBox.appendChild(dateInput);
  row.appendChild(dateBox);

  const fileBox = document.createElement("div");
  fileBox.className = "grow";
  fileBox.innerHTML = `<label>Excelファイル(.xlsx)</label>`;
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = ".xlsx,.xls";
  fileInput.onchange = ()=>{
    const file = fileInput.files[0];
    if(!file) return;
    const m = file.name.match(/(\d{4})(\d{2})(\d{2})/); // ファイル名の8桁の数字(YYYYMMDD)から日付を自動判定
    if(m){
      const iso = `${m[1]}-${m[2]}-${m[3]}`;
      shiftSelectedDate = iso;
      dateInput.value = iso;
      shiftUploadStatus = null;
    }
  };
  fileBox.appendChild(fileInput);
  row.appendChild(fileBox);
  uploadCard.appendChild(row);

  const uploadBtn = document.createElement("button");
  uploadBtn.className = "primary";
  uploadBtn.style.marginTop = "12px";
  uploadBtn.textContent = "挿入";
  uploadBtn.onclick = ()=>{
    const file = fileInput.files[0];
    if(!file){ shiftUploadStatus = {type:"error", message:"ファイルを選んでください。"}; render(); return; }
    if(!isValidShiftDate(shiftSelectedDate)){ shiftUploadStatus = {type:"error", message:"日付を選んでください。"}; render(); return; }
    if(typeof window.XLSX === "undefined"){
      shiftUploadStatus = {type:"error", message:"Excel読み込み機能の読み込みに失敗しました。ページを再読み込みしてください。"};
      render(); return;
    }
    const targetDate = shiftSelectedDate;
    const reader = new FileReader();
    reader.onload = async (e)=>{
      try{
        const data = new Uint8Array(e.target.result);
        const workbook = window.XLSX.read(data, {type:"array", cellStyles:true});
        const parsed = parseShiftWorkbook(workbook);
        if(parsed.staff.length === 0){
          shiftUploadStatus = {type:"error", message:"スタッフの行が見つかりませんでした。ファイル形式をご確認ください。"};
          render();
          return;
        }
        /* すでに取り込んである日なら、置き換える前に確かめる。ファイル名から日付が自動で入るので、
           別の日のファイルを選ぶと気づかないまま前のデータが消えていたため。
           他の端末が取り込んだ分もあるので、手元の一覧ではなくサーバーに聞く */
        const [idxSnap, prevAtSnap] = await Promise.all([
          get(ref(db, `stores/${STORE_ID}/shiftDates/${targetDate}`)),
          get(ref(db, `stores/${STORE_ID}/shifts/${targetDate}/uploadedAt`)),
        ]);
        const write = async (replacing)=>{
          try{
            const payload = { ...parsed, uploadedAt: new Date().toISOString() };
            await set(ref(db, `stores/${STORE_ID}/shifts/${targetDate}`), payload);
            await set(ref(db, `stores/${STORE_ID}/shiftDates/${targetDate}`), Date.now()); // 取り込んだ時刻(他端末が再取り込みに気づけるように)
            shiftDataCache[targetDate] = payload;
            if(appState.shiftDateListCache !== null && !appState.shiftDateListCache.includes(targetDate)){
              appState.shiftDateListCache.push(targetDate);
              appState.shiftDateListCache.sort();
            }
            if(replacing){
              // 削除と同じく、置き換えたことを変更履歴に残す
              logGenericChange("(シフトデータ)", "置き換え", targetDate, `${parsed.staff.length}名分`);
              saveState();
            }
            shiftUploadStatus = {type:"success", message:`${targetDate}のシフトを${replacing ? "置き換えました" : "取り込みました"}(${parsed.staff.length}名分)。`};
          }catch(err){
            console.error(err);
            shiftUploadStatus = {type:"error", message:"取り込みに失敗しました:" + (err.message||"")};
          }
          render();
        };
        if(!idxSnap.exists() && !prevAtSnap.exists()){ await write(false); return; }
        const prevAt = prevAtSnap.val();
        const prevLabel = prevAt ? `(前回の取り込み:${new Date(prevAt).toLocaleString("ja-JP",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})})` : "";
        showModal(`${targetDate}のシフトは取り込み済みです${prevLabel}。\n選んだファイルの内容(${parsed.staff.length}名分)で置き換えますか?前のデータは元に戻せません。`,
          ()=>{ write(true); }, {confirmLabel:"置き換える"});
      }catch(err){
        console.error(err);
        shiftUploadStatus = {type:"error", message:"取り込みに失敗しました:" + (err.message||"")};
        render();
      }
    };
    reader.readAsArrayBuffer(file);
  };
  uploadCard.appendChild(uploadBtn);

  if(shiftUploadStatus){
    const statusEl = document.createElement("div");
    statusEl.style.cssText = `margin-top:10px;font-size:13px;font-weight:700;color:${shiftUploadStatus.type==="error" ? "var(--red)" : "var(--green)"};`;
    statusEl.textContent = shiftUploadStatus.message;
    uploadCard.appendChild(statusEl);
  }
  if(isCurrentUserAdmin()){
    wrap.appendChild(uploadCard);
  }

  ensureShiftDateListLoaded();
  const listCard = document.createElement("div");
  listCard.className = "card";
  listCard.innerHTML = `<div style="font-weight:800;margin-bottom:10px;">取り込み済みの日</div>`;
  if(appState.shiftDateListCache === null){
    listCard.innerHTML += `<div class="empty">読み込み中...</div>`;
  } else if(appState.shiftDateListCache.length === 0){
    listCard.innerHTML += `<div class="empty">まだ取り込み済みの日がありません</div>`;
  } else {
    const chipWrap = document.createElement("div");
    chipWrap.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;";
    appState.shiftDateListCache.forEach(d=>{
      const group = document.createElement("span");
      group.style.cssText = "display:inline-flex;align-items:center;border-radius:20px;overflow:hidden;" +
        (d===shiftSelectedDate ? "background:var(--ember);" : "border:1px solid var(--ember);");

      const chip = document.createElement("button");
      chip.textContent = d;
      chip.style.cssText = d===shiftSelectedDate
        ? "background:transparent;color:#fff;border:none;padding:6px 10px 6px 14px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;"
        : "background:transparent;color:var(--ember-dark);border:none;padding:6px 10px 6px 14px;font-size:12.5px;font-weight:700;cursor:pointer;font-family:inherit;";
      chip.onclick = ()=>{ shiftSelectedDate = d; shiftUploadStatus = null; render(); };
      group.appendChild(chip);

      if(isCurrentUserAdmin()){
        const delBtn = document.createElement("button");
        delBtn.textContent = "✕";
        delBtn.title = "この日のシフトを削除";
        delBtn.style.cssText = d===shiftSelectedDate
          ? "background:transparent;color:#fff;border:none;padding:6px 12px 6px 4px;font-size:11px;cursor:pointer;font-family:inherit;opacity:0.85;"
          : "background:transparent;color:var(--ember-dark);border:none;padding:6px 12px 6px 4px;font-size:11px;cursor:pointer;font-family:inherit;opacity:0.7;";
        delBtn.onclick = (e)=>{
          e.stopPropagation();
          showModal(`${d}のシフトデータを削除します。元に戻せません。よろしいですか?`, async ()=>{
            try{
              // シフト本体と日付の一覧を1回でまとめて消す(片方だけ消えた半端な状態を作らない)
              await update(ref(db, `stores/${STORE_ID}`), {[`shifts/${d}`]: null, [`shiftDates/${d}`]: null});
            }catch(err){
              // 以前は失敗しても「削除しました」と表示していた
              console.error("シフトの削除に失敗", err);
              showModal(`${d}のシフトを削除できませんでした。\n通信状況を確認して、もう一度やり直してください。`, ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
              return;
            }
            delete shiftDataCache[d];
            if(appState.shiftDateListCache) appState.shiftDateListCache = appState.shiftDateListCache.filter(x=>x!==d);
            if(shiftSelectedDate === d) shiftUploadStatus = null;
            logGenericChange("(シフトデータ)", "削除", d, "-");
            saveState();
            showToast(`${d}のシフトを削除しました`);
            render();
          }, {confirmLabel:"削除する"});
        };
        group.appendChild(delBtn);
      }

      chipWrap.appendChild(group);
    });
    listCard.appendChild(chipWrap);
  }
  wrap.appendChild(listCard);

  // 選択中の日付のデータをFirebaseから(初回のみ)取得してキャッシュする
  ensureShiftDataLoaded(shiftSelectedDate);

  const statusCard = document.createElement("div");
  statusCard.className = "card";
  const currentData = shiftDataCache[shiftSelectedDate];
  statusCard.innerHTML = currentData
    ? `<div style="font-size:13px;color:var(--muted);">${shiftSelectedDate}分:取り込み済み(${currentData.staff.length}名)</div>`
    : isValidShiftDate(shiftSelectedDate)
      ? `<div class="empty">${shiftSelectedDate}のシフトはまだ取り込まれていません</div>`
      : `<div class="empty">日付を選んでください</div>`;
  wrap.appendChild(statusCard);

  if(currentData){
    const gridCard = document.createElement("div");
    gridCard.className = "card";
    gridCard.innerHTML = `<div style="font-weight:800;margin-bottom:10px;">${shiftSelectedDate} のシフト表</div>`;
    const scrollWrap = document.createElement("div");
    scrollWrap.style.cssText = "overflow-x:auto;";
    scrollWrap.innerHTML = buildShiftGridSVG(currentData);
    gridCard.appendChild(scrollWrap);
    const legendWrap = document.createElement("div");
    legendWrap.style.cssText = "display:flex;flex-wrap:wrap;gap:14px;margin-top:12px;font-size:11.5px;color:var(--muted);";
    const labelToColor = {};
    Object.entries(currentData.legend || {}).forEach(([hex, label])=>{ labelToColor[label] = "#"+hex; });
    Object.entries(labelToColor).forEach(([label, color])=>{
      const span = document.createElement("span");
      span.style.cssText = "display:inline-flex;align-items:center;gap:5px;";
      span.innerHTML = `<span style="width:10px;height:10px;background:${safeColor(color)};border-radius:3px;display:inline-block;"></span>${esc(label)}`;
      legendWrap.appendChild(span);
    });
    gridCard.appendChild(legendWrap);
    wrap.appendChild(gridCard);
  }

  if(currentData){
    const skillCheckCard = document.createElement("div");
    skillCheckCard.className = "card";
    skillCheckCard.appendChild(renderShiftSkillCheck(shiftSelectedDate));
    wrap.appendChild(skillCheckCard);
  }

  return wrap;
}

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

function renderStaffAdmin(){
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

  // 新規追加フォーム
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
  wrap.appendChild(addCard);

// 一覧・在籍/休職/退職の切り替え・編集
const STATUS_META = {
    active:   {label:"在籍", style:"background:var(--green-bg);color:var(--green);"},
    leave:    {label:"休職", style:"background:var(--amber-bg);color:var(--amber);"},
    resigned: {label:"退職", style:"background:#FBE4E1;color:#B23A2E;"},
  };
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

  // 編集フォームは表のセルに入れると表のレイアウトが崩れるため、表とは別の独立したカードとして出す
  const editingStaff = appState.state.staff.find(s=>s.id===editingStaffId);
  if(editingStaff){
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
    form.querySelector(".se-delete").onclick = ()=>{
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
    };
    form.querySelector(".se-save").onclick = ()=>{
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
    };
    editCard.appendChild(form);
    wrap.appendChild(editCard);
  }

  const tableWrap = document.createElement("div");
  tableWrap.className = "table-wrap";
  const table = document.createElement("table");
  table.innerHTML = `<thead><tr><th class="name-col sm-sticky">氏名</th><th>権限</th><th>評価担当</th><th>状態</th><th>雇用区分</th><th>所属</th><th>社員CD</th><th>入社日</th><th>ログイン</th><th style="text-align:right;">操作</th></tr></thead>`;
  const tbody = document.createElement("tbody");
  const activeEvaluators = evaluatorCandidates();
  const pillStyle = "background:#fff;border:1px solid var(--line);color:var(--muted);border-radius:20px;padding:5px 14px;font-size:11.5px;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;";
  [...appState.state.staff].sort((a,b)=> Number(a.code)-Number(b.code)).forEach(st=>{
    const tr = document.createElement("tr");
    const meta = STATUS_META[st.status] || STATUS_META.active;
    tr.innerHTML = `<td class="name-col sm-sticky" style="${st.hasLogin ? "" : "color:var(--muted);"}">${esc(st.name)}</td>`;
    // 権限:押すとON/OFFが切り替わるラベル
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
    tr.appendChild(roleTd);

    // 評価担当:評価対象の人だけ選べる(社員は対象外)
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
    tr.appendChild(assignTd);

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

    const actionTd = document.createElement("td");
    actionTd.style.cssText = "text-align:right;white-space:nowrap;";
    const actionGroup = document.createElement("div");
    actionGroup.style.cssText = "display:inline-flex;gap:6px;justify-content:flex-end;";
    const editStaffBtn = document.createElement("button");
    editStaffBtn.textContent = "編集";
    editStaffBtn.style.cssText = pillStyle;
    editStaffBtn.onclick = ()=>{ editingStaffId = st.id; render(); window.scrollTo?.(0,0); };
    actionGroup.appendChild(editStaffBtn);
    const loginBtn = document.createElement("button");
    loginBtn.textContent = st.hasLogin ? "ログイン再設定" : "ログイン設定";
    loginBtn.style.cssText = pillStyle;
    loginBtn.onclick = ()=>{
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
    };
    actionGroup.appendChild(loginBtn);
    actionTd.appendChild(actionGroup);
    tr.appendChild(actionTd);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  listCard.appendChild(tableWrap);
  wrap.appendChild(listCard);
  wrap.appendChild(renderBackupCard());

  return wrap;
}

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
function renderBackupCard(){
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
const freshResults = new Map(); // 年度|時期 → "new" | "updated"
const freshNoteIds = new Set();
function fingerprint(v){
  const str = canon(v);
  let h = 5381;
  for(let i=0;i<str.length;i++) h = ((h<<5) + h + str.charCodeAt(i)) | 0;
  return (h>>>0).toString(36);
}
const seenKey = (...parts)=> parts.join("|");
function resultVisible(pd){ return !!(pd && pd.confirmed && pd.selfSubmitted && !pd.exempt); }
function resultPrint(pd){ return fingerprint({scores:pd.scores||{}, bonus:pd.bonus??0, comment:pd.comment||"", evaluatorGoal:pd.evaluatorGoal||""}); }
function selfPrint(pd){ return fingerprint(pd.selfScores||{}); }
/* 自分の結果で、まだ見ていないもの { 時期: "new" | "updated" } */
function resultNews(me, year){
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
function unseenNotes(me){ return (mySeen && me) ? othersNotes(me).filter(n=> !mySeen.notes?.[n.id]) : []; }
/* (評価者)担当の人が自分でチャットに書いた、まだ見ていないメッセージ [{staff, note}]。
   ほかの評価者・管理者の書き込みでは光らせない(担当の評価者だけに知らせる、という利用者の決定)。
   この機能を入れる前の書き込みまで新着にならないよう、ASSIGNEE_NOTE_NEWS_SINCE と既読記録の開始より前のものは数えない */
const ASSIGNEE_NOTE_NEWS_SINCE = "2026-11-21T15:00:00.000Z"; // 2026-11-22 0:00(日本時間)
function assigneeNoteNews(me){
  if(!mySeen || !me) return [];
  const since = [ASSIGNEE_NOTE_NEWS_SINCE, mySeen.since || ""].sort().pop();
  return assigneesOf(me.id).flatMap(s=> (s.growthNotes||[])
    .filter(n=> String(n.authorCode ?? "") === String(s.code ?? "") && (n.ts || "") > since && !mySeen.notes?.[n.id])
    .map(n=> ({staff: s, note: n})));
}
/* (評価者)担当の人のうち、自己評価が新しく出た・出し直された人 */
function selfNews(me, year, period){
  if(!mySeen || !me) return [];
  return assigneesOf(me.id).filter(s=>{
    const pd = s.yearData?.[year]?.[period];
    return pd && pd.selfSubmitted && mySeen.selfs?.[seenKey(year, period, s.id)] !== selfPrint(pd);
  });
}
function markSeen(group, key, val){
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
function openEntryFor(staffId, period){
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
  goalTraining:"目標とチャットを見る・書く", ninebox:"勤続と達成率・★保持者を分析", shifts:"日別シフトの取り込み",
  staffAdmin:"スタッフ・評価者・担当の管理", guideline:"評価の基準とルール", history:"誰がいつ何を変えたか",
};
const GENERAL_MENU_DESC = {
  myPage:"評価結果の確認と次回の目標", mySelfEval:"自分で自分を評価する", myNotes:"気づいたことを記録する", guideline:"評価の基準",
};

function renderHomeAdmin(){
  const wrap = document.createElement("div");
  const me = currentStaffObj();
  wrap.appendChild(homeTitle(`ホーム(${appState.selectedYear}年度)`));
  wrap.appendChild(renderPeriodButtons(appState.homePeriod, (p)=>{ appState.homePeriod = p; render(); }));

  // 自分の担当(評価者の場合)
  const myAssignees = me ? assigneesOf(me.id) : [];
  if(me && (me.isEvaluator || myAssignees.length)){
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
    wrap.appendChild(card);
  }

  // 全体の進み具合(管理者)
  if(isCurrentUserAdmin()){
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
    wrap.appendChild(card);
  }

  const menuCard = document.createElement("div");
  menuCard.className = "card";
  menuCard.innerHTML = `<div class="home-card-title" style="margin-bottom:12px;">メニュー</div>`;
  menuCard.appendChild(menuGrid(ADMIN_TABS.filter(t=>t.id!=="home").map(t=>({id:t.id, label:t.label, desc:ADMIN_MENU_DESC[t.id]||""}))));
  wrap.appendChild(menuCard);
  return wrap;
}

function renderHomeGeneral(){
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

/* ============================== マイページ(一般スタッフ専用) ============================== */
let myGoalSnapshot = "";
function renderMyPage(){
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
    wrap.appendChild(lockedCard);
    return wrap;
  }

  const fresh = freshResults.get(curKey);
  if(fresh){
    const nb = document.createElement("div");
    nb.className = "news-banner" + (fresh==="updated" ? " upd" : "");
    nb.innerHTML = fresh==="updated"
      ? `<span class="new-tag upd">更新</span>${periodName(appState.myPagePeriod)}の評価が確定後に更新されました。内容を確認してください。`
      : `<span class="new-tag">NEW</span>${periodName(appState.myPagePeriod)}の結果が出ました。`;
    wrap.appendChild(nb);
  }

  // 1) 評価者からのコメント
  const commentCard = document.createElement("div");
  commentCard.className = "card";
  commentCard.innerHTML = `
    <div class="home-card-title" style="margin-bottom:6px;">評価者からのコメント</div>
    <div style="font-size:14px;white-space:pre-wrap;line-height:1.7;">${pd.comment ? esc(pd.comment) : '<span style="color:var(--muted);">(コメントはありません)</span>'}</div>
  `;
  wrap.appendChild(commentCard);

  // 2) 自己評価とズレた項目だけを抜き出す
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
  wrap.appendChild(diffCard);

  // 3) 全項目の点数(普段は折りたたむ)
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
  wrap.appendChild(tableCard);

  // 4) 前回立てた目標の振り返り(どちらも未設定なら出さない)
  // 目標は「設定した期間の"次"の期間に対する目標」なので、1つ前の期間で設定された目標を表示する。
  const prevRef = previousPeriodRef(appState.selectedYear, appState.myPagePeriod);
  const prevPd = prevRef ? me.yearData[prevRef.fiscalYear]?.[prevRef.period] : null;
  const prevSelfGoal = prevPd?.selfGoal || "";
  const prevEvaluatorGoal = prevPd?.evaluatorGoal || "";
  if(prevSelfGoal || prevEvaluatorGoal){
    const goalCard = document.createElement("div");
    goalCard.className = "card";
    goalCard.innerHTML = `
      <div class="home-card-title" style="margin-bottom:10px;">前回立てた、今回までの目標</div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;">
        ${prevSelfGoal ? `<div><div style="font-size:12px;color:var(--muted);font-weight:700;margin-bottom:4px;">自分の目標</div><div style="font-size:14px;font-weight:700;white-space:pre-wrap;">${esc(prevSelfGoal)}</div></div>` : ""}
        ${prevEvaluatorGoal ? `<div><div style="font-size:12px;color:var(--muted);font-weight:700;margin-bottom:4px;">評価者からの目標</div><div style="font-size:14px;font-weight:700;white-space:pre-wrap;">${esc(prevEvaluatorGoal)}</div></div>` : ""}
      </div>
    `;
    wrap.appendChild(goalCard);
  }

  // 5) 次回までの目標を設定する(この期間のselfGoalとして保存し、次の期間で振り返り表示される)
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
  wrap.appendChild(goalSetCard);

  return wrap;
}

/* ============================== 自己評価(一般スタッフ専用) ============================== */
let selfEvalSnapshot = null;
function renderMySelfEval(){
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
  const goStep = (i)=>{
    if(i === appState.mySelfStep) return;
    mySelfStepDir = i > appState.mySelfStep ? 1 : -1;
    appState.mySelfStep = i;
    render();
    window.scrollTo(0, 0);
  };
  card.style.overflowX = "clip"; // 手順を移るときの送り込みで、横スクロールが出ないように(hidden だと下の固定ボタン行の sticky が効かない)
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
  card.appendChild(stepper);

  const tableWrap = buildScoreChipTable(pd.selfScores, {onChange: markDirty, cats: [CATEGORIES[appState.mySelfStep]]});
  if(mySelfStepDir) tableWrap.classList.add(mySelfStepDir > 0 ? "step-in-next" : "step-in-prev");
  mySelfStepDir = 0; // 他の端末の更新などによる描き直しでは動かさない
  card.appendChild(tableWrap);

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
    card.appendChild(saveRow);
    wrap.appendChild(card);
    return wrap;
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
  card.appendChild(saveRow);

  wrap.appendChild(card);
  return wrap;
}

/* ============================== メモ(一般スタッフ専用) ============================== */
function renderMyNotes(){
  const wrap = document.createElement("div");
  const me = currentStaffObj();
  if(!me){
    wrap.innerHTML = `<div class="card"><div class="empty">ログイン中のスタッフ情報が見つかりませんでした。</div></div>`;
    return wrap;
  }
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "チャット";
  wrap.appendChild(h);
  unseenNotes(me).forEach(n=>{ freshNoteIds.add(n.id); markSeen("notes", n.id, 1); });
  wrap.appendChild(renderGrowthNotes(me, {fresh: freshNoteIds}));
  return wrap;
}

/* ============================== 評価ガイドライン ============================== */
function glCard(title, innerHTML){
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:10px;color:var(--ember-dark);">${title}</div>${innerHTML}`;
  return card;
}
function renderGuideline(){
  const wrap = document.createElement("div");
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "評価ガイドライン";
  wrap.appendChild(h);

  const listStyle = "margin:0;padding-left:18px;font-size:13.5px;line-height:1.9;color:var(--ink);";

  // 評価の目的・評価月時給反映・評価フローは運用側の情報なので、一般スタッフには見せない
  if(isPrivilegedUser()){
    wrap.appendChild(glCard("評価の目的", `
      <ul style="${listStyle}">
        <li>公平で納得感のある評価を通じて、スタッフの育成とモチベーション向上を図る</li>
        <li>スキル到達度・協力姿勢・統率力など、実務+行動を可視化する</li>
        <li>昇格・指導対象・配置判断の基準資料として活用する</li>
      </ul>
    `));

    wrap.appendChild(glCard("評価月・時給反映", `
      <div style="font-size:13.5px;line-height:1.9;">
        評価は <strong>5月・8月・11月・2月</strong>(年4回。それぞれ直前3ヶ月分:2〜4月分・5〜7月分・8〜10月分・11〜1月分)。時給への反映は <strong>5月・11月</strong> に実施。
      </div>
    `));

    wrap.appendChild(glCard("評価フロー", `
      <ol style="${listStyle}">
        <li><strong>一次評価</strong>:幹部 → 一般スタッフ(評価月の第1週目まで)</li>
        <li><strong>二次評価</strong>:社員・リーダー → 幹部(評価月の第2週目まで)</li>
        <li><strong>最終評価</strong>:店長 → 幹部・社員評価をもとに判断(評価月の第3週目まで)</li>
      </ol>
    `));
  }

  wrap.appendChild(glCard("評価時のチェックポイント(主要5カテゴリ)", `
    <ul style="${listStyle}">
      <li><strong>オペレーション</strong>:1人で任せられるレベルか/ピーク時対応可/他者のフォローができるか</li>
      <li><strong>従業員統率</strong>:状況を見て的確に指示できているか/ポジション調整・シフト誘導ができているか</li>
      <li><strong>予約管理</strong>:繁忙時間の配席対応・来客調整ができているか/土日も自立して案内できるか</li>
      <li><strong>肉カット</strong>:部位の理解・見た目・歩留まり/内臓・霜降りの仕上がりが一定水準以上か</li>
      <li><strong>シフト作成</strong>:稼働効率と公平性/欠勤時の柔軟対応/人件費・スキル配置バランスが考慮されているか</li>
    </ul>
  `));

  wrap.appendChild(glCard("評価の判断基準(0〜5点の目安)", `
    <div class="table-wrap"><table style="font-size:13px;table-layout:fixed;">
      <tbody>
        <tr><td style="width:50px;font-weight:800;text-align:center;">0点</td><td style="text-align:left;padding-left:10px;white-space:normal;">未経験・理解不足・まったく対応できない</td></tr>
        <tr><td style="font-weight:800;text-align:center;">1点</td><td style="text-align:left;padding-left:10px;white-space:normal;">一部できるが、常に指示・フォローが必要</td></tr>
        <tr><td style="font-weight:800;text-align:center;">2点</td><td style="text-align:left;padding-left:10px;white-space:normal;">一通りはこなせるが、ミス・スピード・対応力に課題がある</td></tr>
        <tr style="background:var(--amber-bg);"><td style="font-weight:800;text-align:center;">3点</td><td style="text-align:left;padding-left:10px;white-space:normal;">安定して任せられる。1人で対応可能 <strong>(この点数で★一つ)</strong></td></tr>
        <tr><td colspan="2" style="text-align:left;padding:8px 10px;font-weight:800;color:var(--ember-dark);white-space:normal;">幹部以上になってからの加点部分</td></tr>
        <tr><td style="font-weight:800;text-align:center;">4点</td><td style="text-align:left;padding-left:10px;white-space:normal;">忙しい時間でも主力。周囲のフォローや他者指導もできる</td></tr>
        <tr><td style="font-weight:800;text-align:center;">5点</td><td style="text-align:left;padding-left:10px;white-space:normal;">指導者レベル。他者への教育・改善提案ができ、中心人物となっている</td></tr>
      </tbody>
    </table></div>
  `));

  wrap.appendChild(glCard("項目別の補足基準", `
    <ul style="${listStyle}">
      <li><strong>行事参加</strong>(基本参加している=○):氏神様掃除・経営理念勉強会・大掃除・経営計画</li>
      <li><strong>遅刻・欠勤</strong>:遅刻は月1回以内、欠勤は月1回以内が基準(代理を立てれば0扱い)</li>
      <li><strong>肉カット</strong>:内臓系・ジューシー(ハラミ)・霜降り(Gランチ材)</li>
      <li><strong>不足への協力</strong>:オープン準備・ラスト作業・不足時の応援移動</li>
      <li><strong>服務規律・シフト提出</strong>:どちらも注意1回まではセーフ</li>
      <li><strong>姿勢のルール</strong>:明るい挨拶・靴を揃える・出退勤の徹底</li>
      <li><strong>教育・評価</strong>:幹部入り/技術指導できる(トレーナー教本を使用)/フォローできる/評価できる、の段階で判断。ホール・キッチンいずれも3項目以上で④点評価を待っている状態か確認する</li>
    </ul>
  `));

  wrap.appendChild(glCard("加点・特記事項", `
    <ul style="${listStyle}">
      <li>①〜③(3点)まで到達すると★が一つつく</li>
      <li>発注(特殊加点):1点</li>
      <li>主要品目の発注対象:タレ・野菜・UCC・三和・服部・米</li>
    </ul>
  `));

  return wrap;
}

/* ============================== 変更履歴 ============================== */
function renderHistory(){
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

function startApp(){
  if(appStarted) return;
  appStarted = true;
  document.getElementById("main").innerHTML = `<div style="padding:30px;color:var(--muted);">読み込み中...</div>`;

  // フォーム内の入力欄にフォーカスがある間は「編集中」とみなし、
  // 他の人の保存によるリアルタイム再描画で入力中の内容を消さないようにする。
  // 解除は行わず(true にするだけ)、実際に解除するのは保存・確定・タブ切り替えなど
  // 各操作ハンドラ側の editingForm=false に任せる。
  // 理由: 点数ボタン(button要素)を押すと画面全体を再描画するため、フォーカスが外れて
  // focusout が発火してしまい、ここで自動的にfalseへ戻すと「編集中」判定が
  // ボタンを押すたびに解除されてしまう(=同時編集ガードが機能しなくなる)バグがあった。
  const mainEl = document.getElementById("main");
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

  // Firebaseの接続状態そのものを監視
  onValue(ref(db, ".info/connected"), (snap)=>{
    setSyncStatus(snap.val() === true);
  });

  appState.state = { staff: [], years: [INITIAL_YEAR], history: [], updatedAt: null };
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
  const onLoadError = (err)=>{
    if(!auth.currentUser) return; // ログアウトで購読が打ち切られただけ(この後ページを読み込み直す)
    console.error("データを読み込めませんでした", err);
    if(!appState.firstLoadDone) showAccessDenied();
  };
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
  function handleRemoteState(val){
    if(val === null){
      // 新しい保存先(スタッフ1人ずつ)がまだ空
      if(appState.stateLoaded || nullHandled) return;
      nullHandled = true;
      if(!access.canAdmin){ showMaintenance(); return; } // 移行・新規作成ができるのは管理者だけ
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
      return;
    }
    const migrated = migrateCoreState(val);
    if(appState.firstLoadDone){
      // 手元の未保存の変更(評価入力中の点数など)は残したまま、他の端末の変更だけを取り込む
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

  // 削除したスタッフの記録をリアルタイム購読。他の端末で削除されたら、手元からも外す。
  // 記録が取り消された(=バックアップから戻された)ときは、サーバーから取り直して表示に戻す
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

  // シフトの日付一覧をリアルタイム購読。他の端末で取り込み・再取り込み・削除があったら、
  // 手元に持っている古いシフトデータを捨てて取り直す
  let shiftDateVersions = null;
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
    if(["shifts","ninebox"].includes(appState.activeTab)) requestRender();
  });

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

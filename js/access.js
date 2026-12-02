/* 誰としてログインしているか、どの範囲のデータを読めるか(リファクタリング回3。2026-12-02 に index.html からそのまま移した)。
   実際に読み書きできる範囲は Firebase のルール(メンバー表 members と systemAdmins)で決まる。ここはそれに合わせて画面の動きを決める側。
   画面の権限の判定(isCurrentUserAdmin・canEvaluate など)とメンバー表(members・codeIndex)の同期は、回3の後半で移した。共有する値は app-state.js の appState を読む。
   store.js とはお互いに読み込み合っている。ファイルのいちばん外側で相手の関数を呼ばず、関数の中だけで呼ぶ。
   変えたら、このファイルを読み込んでいるすべてのファイル(main.js・store.js・views/ の画面。"access.js?v=" で探す)の ?v= を同じ値に新しくし、
   読み込む側も変わったことになるので、その読み込み元の ?v= も順に上げる(store.js・views/ の画面・main.js・index.html) */
import { get, onValue, ref, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, STORE_ID, auth } from "./firebase.js?v=20261202d";
import { entriesOf } from "./model.js?v=20261202e";
import { codeIndexRef, membersRef } from "./store.js?v=20261202f";
import { appState } from "./app-state.js?v=20261202d";

export function getLoginCode(){
  const email = auth.currentUser?.email || "";
  return email.split("@")[0];
}
export function memberRoleOf(s){ return s.isAdmin ? "admin" : (s.isEvaluator ? "evaluator" : "staff"); }
/* ---- 段階3:誰として、どの範囲のデータを読むかを決める ----
   管理者・評価者・システム管理者は全員分、一般スタッフは自分の分だけ(社員CD→スタッフidの索引で探す)。
   メンバー表に載っていない人は、ルール上どのデータも読めない。 */
export async function determineAccess(){
  const code = String(getLoginCode());
  // 読めない(ルールで拒否)なら null 扱い。通信エラーなど拒否以外の失敗は、そのまま投げて「通信エラー」と表示する
  const read = async r=>{ try{ return (await get(r)).val(); }catch(e){ if(/permission/i.test(e.message||"")) return null; throw e; } };
  const role = await read(ref(db, `members/${STORE_ID}/${code}`));
  const sys = (await read(ref(db, `systemAdmins/${code}`))) === true;
  const canAdmin = sys || role === "admin";
  if(canAdmin || role === "evaluator") return {mode:"full", canAdmin, sys};
  if(role === "staff"){
    const id = await read(codeIndexRef(code));
    return id ? {mode:"self", staffId: String(id), canAdmin:false, sys:false} : {mode:"notReady"};
  }
  return {mode:"denied"};
}

/* ---- ログインコードから「今ログインしているのが誰か」を自動判定する ---- */
export function resolveCurrentPersonName(){
  if(!appState.state) return null;
  const code = String(getLoginCode());
  const match = (appState.state.staff||[]).find(s=>String(s.code)===code);
  return match ? match.name : null;
}
/* 権限まわり:今ログインしている人のスタッフレコードと、その人が管理者かどうか。
   画面の出し分けはここで行い、実際に読み書きできる範囲はFirebaseのルール(メンバー表 members と systemAdmins)で決まる。
   accessInfo は起動時に determineAccess() で決めた「読める範囲」で、画面の判定もこれを超えないようにする */
export function currentStaffObj(){
  if(!appState.state) return null;
  return (appState.state.staff||[]).find(s=>s.name===appState.currentPersonName) || null;
}
/* 評価担当:担当に指定されている人が評価者から外れた・退職した場合は「未割り当て」として扱う */
/* 評価担当になれる人:評価者、または管理者(社員)。評価者の評価は社員が担当する運用のため */
export function canEvaluate(s){ return !!(s && (s.isEvaluator || s.isAdmin) && s.status==="active"); }
export function evaluatorCandidates(){ return appState.state.staff.filter(canEvaluate); }
export function assignedEvaluatorOf(staffObj){
  if(!staffObj || !staffObj.assignedEvaluatorId) return null;
  const ev = appState.state.staff.find(s=>s.id===staffObj.assignedEvaluatorId);
  return (canEvaluate(ev) && ev.id!==staffObj.id) ? ev : null;
}
export function activeEvaluatees(){
  return appState.state.staff.filter(s=>s.isEvaluatee && s.status==="active");
}
export function assigneesOf(evaluatorId){
  return activeEvaluatees().filter(s=> assignedEvaluatorOf(s)?.id===evaluatorId);
}
/* 評価の進み具合:todo=未入力 / doing=入力あり・未確定 / done=確定済み / skip=評価対象外 */
export function evalStatus(staffObj, year, period){
  const pd = staffObj.yearData?.[year]?.[period];
  if(!pd) return "todo";
  if(pd.exempt) return "skip";
  if(pd.confirmed) return "done";
  // saved: 評価者が評価入力で「保存」した印。新人で全項目0点のままでも、保存すれば入力済みとして扱う
  const hasInput = pd.saved || Object.values(pd.scores||{}).some(v=>v>0) || (pd.bonus||0)>0 || (pd.comment||"").trim() || (pd.evaluatorGoal||"").trim();
  return hasInput ? "doing" : "todo";
}
export const EVAL_STATUS_LABEL = {todo:"未入力", doing:"入力中", done:"確定済み", skip:"対象外"};
export function isCurrentUserAdmin(){
  if(!appState.accessInfo?.canAdmin) return false; // ルール上管理者でなければ、レコードに管理者と書いてあっても管理者として動かない
  const s = currentStaffObj();
  return s ? !!(s.isAdmin || appState.accessInfo.sys) : !!appState.accessInfo.sys; // スタッフ一覧にいないシステム管理者(新しい店舗の立ち上げ時など)も管理者
}
/* ---- 店舗メンバー表(members/{店舗ID}/{社員CD}: "admin"|"evaluator"|"staff") ----
   Firebaseのルールはこの表で「この店舗のデータを読み書きしてよい人か」「管理者か」を判定する。
   ログインIDが「社員CD@gaisenmon.local」なので、ルール側はログイン中のメールから社員CDを取り出して照合する。
   表の中身はスタッフ一覧(ログイン設定済み・在籍/休職の人)から作り、管理者の端末が開いている間に自動で書き込む。
   書き込めるのは、ルール上この店舗の管理者かシステム管理者(systemAdmins)だけ。 */
export let membersCache = null;      // サーバー上の今の表(未取得ならnull)
export let codeIndexCache = null;    // 社員CD→スタッフidの索引(段階3。一般スタッフが自分のレコードを探すのに使う)
export let membersListening = false;
export let membersSyncTimer = null;
export let membersSyncStopped = false; // ルールで書き込みを拒否されたら、この画面を開いている間は同期をやめる(拒否→元に戻る→再送 の繰り返しを防ぐ)
export function desiredMembers(){
  const m = {};
  (appState.state?.staff || []).forEach(s=>{
    const code = String(s.code ?? "").trim();
    if(!s.hasLogin || !code || /[.#$\[\]\/]/.test(code)) return; // DBのキーに使えない文字を含むものは対象外
    if(s.status !== "active" && s.status !== "leave") return;      // 退職者はメンバーから外す(=ログインしてもデータを読めない)
    m[code] = memberRoleOf(s);
  });
  return m;
}
export function scheduleMembersSync(){
  if(membersSyncStopped || !appState.firstLoadDone || !isCurrentUserAdmin()) return;
  if(!membersListening){
    membersListening = true;
    onValue(membersRef, snap=>{ membersCache = snap.val() || {}; scheduleMembersSync(); },
      err=>{ membersCache = null; membersListening = false; console.warn("メンバー表を読めませんでした", err); });
    onValue(codeIndexRef(), snap=>{ codeIndexCache = Object.fromEntries(entriesOf(snap.val())); scheduleMembersSync(); },
      err=>{ codeIndexCache = null; console.warn("社員CDの索引を読めませんでした", err); });
    return; // 初回の受信後に改めて呼ばれる
  }
  clearTimeout(membersSyncTimer);
  membersSyncTimer = setTimeout(syncMembers, 1500); // 保存が続く間はまとめて1回にする
}
export function desiredCodeIndex(){
  const m = {};
  (appState.state?.staff || []).forEach(s=>{
    const code = String(s.code ?? "").trim();
    if(code && !/[.#$\[\]\/]/.test(code)) m[code] = String(s.id);
  });
  return m;
}
export function syncMembers(){
  if(membersCache === null || !isCurrentUserAdmin()) return;
  if(!(appState.state?.staff || []).length) return; // 読み込み途中の空の一覧で全員を消さないため
  if(codeIndexCache !== null){
    const wantIdx = desiredCodeIndex();
    const idxUpd = {};
    Object.entries(wantIdx).forEach(([code, id])=>{ if(String(codeIndexCache[code] ?? "") !== id) idxUpd[code] = id; });
    Object.keys(codeIndexCache).forEach(code=>{ if(!(code in wantIdx)) idxUpd[code] = null; });
    if(Object.keys(idxUpd).length){
      update(codeIndexRef(), idxUpd).catch(e=>{
        membersSyncStopped = true;
        console.warn("社員CDの索引の更新に失敗しました(この画面では同期を止めます)", e);
      });
    }
  }
  const want = desiredMembers();
  const self = String(getLoginCode());
  const updates = {};
  Object.entries(want).forEach(([code, role])=>{ if(membersCache[code] !== role) updates[code] = role; });
  Object.keys(membersCache).forEach(code=>{ if(!(code in want) && code !== self) updates[code] = null; }); // 自分自身は消さない
  if(!Object.keys(updates).length) return;
  update(membersRef, updates).catch(e=>{
    membersSyncStopped = true;
    console.warn("メンバー表の更新に失敗しました(この画面では同期を止めます)", e);
  });
}
/* 評価者・管理者は権限者用(ADMIN_TABS)、それ以外は一般用(GENERAL_TABS)。
   「評価者は管理者と同じものが見られる」という方針のため、isAdminだけでなくisEvaluatorも見る。 */
export function isPrivilegedUser(){
  if(appState.accessInfo?.mode !== "full") return false; // 全員分を読めない端末では、管理者・評価者の画面を出さない
  const s = currentStaffObj();
  return s ? !!(s.isAdmin || s.isEvaluator || appState.accessInfo.sys) : !!appState.accessInfo.sys;
}

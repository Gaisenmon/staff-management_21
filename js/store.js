/* データの置き場所(stores/{店舗}/ats/... のパス)と、画面の状態に触らない読み書き(リファクタリング回3。2026-12-02 に index.html からそのまま移した)。
   パスを変えると既存のデータや Firebase のルールと合わなくなるので、変える前に利用者の承認を得る。
   ただし、パスはここだけにあるわけではない。シフト(shifts・shiftDates)、meta/years・meta/defaultPeriod、ats/deletedStaff/{id}、移行の書き込みは
   index.html で、メンバー表(members)・システム管理者(systemAdmins)は access.js で、パスを直接組み立てている。
   保存の本体(saveState)・購読(handleRemoteState)・メンバー表の同期は、画面の状態(state など)と結び付いているので、まだ index.html にある。
   保存の形との変換(profileOf・toRecord・fromRecord など)は、データベースに触らないので model.js にある。
   このファイルを読み込むところは、すべて同じ ?v= を付ける。変えたら、読み込んでいるファイル(index.html・access.js)の ?v= も新しくする */
import { get, ref, runTransaction, set, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, STORE_ID } from "./firebase.js?v=20261202";
import { entriesOf, staffArrayFromMap } from "./model.js?v=20261202b";

export const stateRef = ref(db, `stores/${STORE_ID}/ats/state`); // 旧:全員分を1か所に置いていた場所。段階3の移行元で、移行後は管理者だけが読める控えになる
export const historyRef = ref(db, `stores/${STORE_ID}/ats/history`); // 変更履歴。段階3から {履歴id: 1件} の形(以前は配列で、追加のたびに全体を書き直していた)
/* ---- スタッフ1人ずつの保存先(段階3) ----
   stores/{店舗}/ats/staff/{スタッフid} = { profile:{氏名・社員CD・権限など}, yearData:{評価・自己評価}, growthNotes:{メモid: メモ} }
   全員分を1か所に置くと、Firebaseのルールで「本人の分だけ読める」「プロフィールは管理者だけ書ける」を作れないため分けた。
   画面側は今までどおり state.staff(全員分の配列。一般スタッフの端末では本人1人分だけ)を使い、保存先との変換はここで行う(変換の関数は model.js)。 */
export const staffRootRef = ref(db, `stores/${STORE_ID}/ats/staff`);
export const staffRef = (id, part)=> ref(db, `stores/${STORE_ID}/ats/staff/${id}${part ? "/"+part : ""}`);
export const metaRef = ref(db, `stores/${STORE_ID}/ats/meta`); // {years:[年度], updatedAt}
export const codeIndexRef = code => ref(db, `stores/${STORE_ID}/ats/codeIndex${code !== undefined ? "/"+code : ""}`); // 社員CD→スタッフid(一般スタッフが自分のレコードを探すため)
/* 自動バックアップの保管日数と置き場所。仕組みの説明は index.html の「自動バックアップ」の見出し */
export const BACKUP_KEEP_DAYS = 30;
export const backupRef = key => ref(db, `stores/${STORE_ID}/ats/backups${key ? "/"+key : ""}`);
export const backupIndexRef = key => ref(db, `stores/${STORE_ID}/ats/backupIndex${key ? "/"+key : ""}`);
/* サーバー上の最新の全員分({staff:[...], years})。バックアップ用(管理者だけが読める) */
export async function fetchServerCore(){
  const [sSnap, mSnap] = await Promise.all([get(staffRootRef), get(metaRef)]);
  const staff = staffArrayFromMap(sSnap.val());
  if(!staff.length) return null;
  return { staff, years: mSnap.val()?.years || [] };
}
/* 変更履歴は直近1年分だけ ats/history に置き、それより前は ats/historyArchive/{年} に移す。
   普段は保管分を読み込まないので、年数がたっても重くならない。消すわけではない。 */
export const HISTORY_KEEP_DAYS = 365;
export const historyArchiveRef = year => ref(db, `stores/${STORE_ID}/ats/historyArchive${year ? "/"+year : ""}`);
export async function archiveOldHistory(){
  try{
    const limit = new Date(Date.now() - HISTORY_KEEP_DAYS*24*3600*1000).toISOString();
    const snap = await get(historyRef);
    const cur = entriesOf(snap.val()).map(([,h])=>h);
    const old = cur.filter(h=> h && h.id && h.ts && h.ts < limit);
    if(old.length===0) return;
    // 1) 年ごとの保管場所に足す(同じidは重ねない)
    const byYear = {};
    old.forEach(h=>{ const y = h.ts.slice(0,4); (byYear[y] ||= []).push(h); });
    for(const [y, list] of Object.entries(byYear)){
      await runTransaction(historyArchiveRef(y), (arc)=>{
        const base = Array.isArray(arc) ? arc : [];
        const ids = new Set(base.map(x=>x.id));
        return [...base, ...list.filter(x=>!ids.has(x.id))].sort((a,b)=> (b.ts||"").localeCompare(a.ts||""));
      }, {applyLocally:false});
    }
    // 2) 保管できたものを本体から外す(履歴は1件ずつの形なので、該当分だけ消す)
    const removal = {};
    old.forEach(h=>{ removal[h.id] = null; });
    await update(historyRef, removal);
  }catch(e){ console.error("変更履歴の保管に失敗", e); }
}
export async function pruneBackups(){
  const snap = await get(backupIndexRef());
  const idx = snap.val() || {};
  const limit = Date.now() - BACKUP_KEEP_DAYS*24*3600*1000;
  for(const [k, v] of Object.entries(idx)){
    if(v?.ts && new Date(v.ts).getTime() < limit){
      await set(backupRef(k), null);
      await set(backupIndexRef(k), null);
    }
  }
}
export const deletedStaffRef = ()=> ref(db, `stores/${STORE_ID}/ats/deletedStaff`);
export const membersRef = ref(db, `members/${STORE_ID}`);
/* 「見た」記録の置き場所(新着の目印 NEW・赤丸に使う)。説明は index.html の「新着の目印」の見出し */
export const seenRef = (id, sub)=> ref(db, `stores/${STORE_ID}/ats/seen/${id}${sub ? "/"+sub : ""}`);

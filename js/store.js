/* データの置き場所(stores/{店舗}/ats/... のパス)と、データの読み書き・バックアップ・保存の本体(リファクタリング回3。2026-12-02 に index.html からそのまま移した)。
   パスを変えると既存のデータや Firebase のルールと合わなくなるので、変える前に利用者の承認を得る。
   ただし、パスはここだけにあるわけではない。main.js・access.js・js/views/ の画面のファイルでも、パスを直接組み立てている所がある("ref(db" で探す。
   例:シフト(shifts・shiftDates)、meta/years・meta/defaultPeriod、ats/deletedStaff/{id}、移行の書き込み、メンバー表(members)・システム管理者(systemAdmins))。
   保存の本体(saveState・saveStateNow)は回3の後半で移した。共有する値は app-state.js の appState を読み書きする。
   購読(handleRemoteState)は画面の描き直しと結び付いているので、main.js にある。メンバー表の同期は access.js。
   access.js とはお互いに読み込み合っている。読み込んだ直後(ファイルのいちばん外側)で相手の関数を呼ぶと、まだ用意できていないことがあるので、呼ぶのは関数の中だけにする。
   保存の形との変換(profileOf・toRecord・fromRecord など)は、データベースに触らないので model.js にある。
   このファイルを読み込むところは、すべて同じ ?v= を付ける。変えたら、このファイルを読み込んでいるすべてのファイル("store.js?v=" で探す。js/ と js/views/)の ?v= を同じ値に新しくし、読み込む側も変わったことになるので、その読み込み元の ?v= も順に上げる */
import { get, ref, runTransaction, set, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, STORE_ID } from "./firebase.js?v=20261202d";
import { INITIAL_YEAR, jstParts, sameVal, merge3, profileOf, notesToMap, toRecord, entriesOf, staffArrayFromMap, migrateStaffObj } from "./model.js?v=20261202e";
import { isCurrentUserAdmin, isPrivilegedUser } from "./access.js?v=20261202f";
import { showToast, showModal, markDirty, clearDirty } from "./ui.js?v=20261202e";
import { appState } from "./app-state.js?v=20261202d";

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
/* 自動バックアップの保管日数と置き場所。仕組みの説明はこのファイルの「自動バックアップ」の見出し */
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
/* 「見た」記録の置き場所(新着の目印 NEW・赤丸に使う)。説明は main.js の「新着の目印」の見出し */
export const seenRef = (id, sub)=> ref(db, `stores/${STORE_ID}/ats/seen/${id}${sub ? "/"+sub : ""}`);

/* ============================== 自動バックアップ ==============================
   stores/.../ats/backups/{キー}      … その時点のデータ本体(スタッフ・年度)
   stores/.../ats/backupIndex/{キー}  … 一覧表示用の軽い情報(日時・理由・人数)
   ・誰かがアプリを開いたとき、その日のバックアップがまだなければ1つ作る(1日1回)
   ・スタッフ削除・年度移行・一括確定・復元の直前にも作る
   ・30日より古いものは自動で消す
   一覧は backupIndex だけを読む(本体を毎回読み込むと重くなるため)。 */
export function backupPayload(reason){
  return {
    ts: new Date().toISOString(), by: appState.currentPersonName || "", reason,
    staffCount: (appState.lastServerCore?.staff || appState.state.staff).length,
  };
}
/* サーバー上の最新(=全員で共有されている状態)を控える。未保存の手元の変更は含めない */
/* 戻り値:控えられた(または控えるデータが無い)なら true、失敗したら false */
export async function takeSnapshot(reason){
  if(!isCurrentUserAdmin()) return false; // バックアップの読み書きはルール上、管理者だけ
  try{
    const cur = await fetchServerCore();
    if(!cur) return true;
    const {date, time} = jstParts();
    const key = `${date}_${time}_${Math.random().toString(36).slice(2,6)}`;
    const meta = {...backupPayload(reason), staffCount: Array.isArray(cur.staff) ? cur.staff.length : 0};
    await set(backupRef(key), {...meta, staff: cur.staff, years: cur.years});
    await set(backupIndexRef(key), meta);
    return true;
  }catch(e){ console.error("バックアップに失敗", e); return false; }
}
/* 削除・一括確定・年度移行・全体復元など、戻すのが大変な操作の直前に使う。
   控えを作れなかったら操作を中止する(以前は失敗しても操作が進み、「直前の状態はバックアップに残る」という案内と食い違っていた) */
export async function snapshotOrAbort(reason){
  if(await takeSnapshot(reason)) return true;
  showModal("操作の前のバックアップを作れなかったため、中止しました。\n通信状況を確認して、もう一度やり直してください。", ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
  return false;
}
export let dailyBackupChecked = false;
export async function ensureDailyBackup(){
  if(dailyBackupChecked || !isCurrentUserAdmin()) return;
  dailyBackupChecked = true;
  try{
    const {date} = jstParts();
    const key = `${date}_daily`;
    // 複数の端末が同時に開いても1つだけ作るよう、一覧側の枠を先に取り合う
    const res = await runTransaction(backupIndexRef(key), cur => cur ? undefined : backupPayload("毎日の自動バックアップ"), {applyLocally:false});
    if(!res.committed) return;
    const cur = await fetchServerCore();
    if(!cur){ await set(backupIndexRef(key), null); return; }
    await set(backupRef(key), {...res.snapshot.val(), staff: cur.staff, years: cur.years, staffCount: Array.isArray(cur.staff) ? cur.staff.length : 0});
    await set(backupIndexRef(key), {...res.snapshot.val(), staffCount: Array.isArray(cur.staff) ? cur.staff.length : 0});
    await pruneBackups();
    await archiveOldHistory();
  }catch(e){ console.error("毎日のバックアップに失敗", e); }
}
/* 本体(staff/years)側の移行処理。履歴は別パスになったのでここでは扱わない。 */
export function migrateCoreState(s){
  if(!Array.isArray(s.staff)) s.staff = [];
  s.staff = s.staff.filter(st=> st && !appState.deletedStaffIds.has(String(st.id)));
  if(!s.years || s.years.length===0) s.years = [INITIAL_YEAR];
  s.staff.forEach(migrateStaffObj);
  return s;
}
/* 保存直前にサーバーの最新データを取り直し、自分が実際に触った部分(スタッフ・年度)だけを
   その最新データに重ねてから書き込む。
   理由:「編集中は他人の更新を取り込まない」ガードのせいで、長時間編集している間に
   他の人が保存した内容を、自分の保存時にまるごと上書きして消してしまう事故があったため。 */

/* 保存は1つずつ順番に行う。連続操作で保存が並行すると、古い取得結果で新しい変更を上書きしうるため。 */
export let saveChain = Promise.resolve();
/* 戻り値:保存できたら true、できなかったら false(呼び出し側は、false なら画面を進めない) */
export function saveState(){
  saveChain = saveChain.then(saveStateNow, saveStateNow);
  return saveChain;
}
/* 保存できなかったとき:未保存の印を付け直し(ページを閉じようとすると警告が出る)、消えない案内を出す。
   以前は1.8秒で消える表示だけで、未保存の印も先に外れていたため、気づかないまま入力を失うことがあった */
export let saveFailedModalOpen = false;
export function notifySaveFailed(){
  markDirty();
  if(saveFailedModalOpen) return;
  saveFailedModalOpen = true;
  showModal("保存できませんでした。\n通信状況を確認して、もう一度保存してください。\n(入力した内容は、この画面を閉じなければ残っています)", async ()=>{
    saveFailedModalOpen = false;
    if(await saveState()) clearDirty();
  }, {confirmLabel:"もう一度保存", cancelLabel:"閉じる", onCancel: ()=>{ saveFailedModalOpen = false; }});
}
export const SAVE_WAIT_NOTICE_MS = 10000; // これ以上かかったら「通信待ち」と知らせる
/* 保存:手元で変えた部分だけを、スタッフ1人ずつ・部分ごとに書き込む(段階3)。
   ・プロフィール(管理者だけ)と評価(管理者・評価者)は、その部分をトランザクションで「読み込み→合成→書き込み」する。
     2台がほぼ同時に保存しても、後の方は先の方の結果の上に合成し直されるので、どちらかの変更が消えることはない。
   ・一般スタッフは、自分の自己評価・目標・提出済みの印だけを項目ごとに書く(ルール上、それ以外は書けない)。
   ・一言メモは1件ずつ書く(書いた本人か、管理者・評価者だけが書ける)。
   保存した結果は、購読しているデータの更新として戻ってきて handleRemoteState で取り込まれる。 */
export const SELF_FIELDS = ["selfScores","selfGoal","selfSubmitted"];
export function committed(res){ if(!res.committed) throw new Error("not committed"); }
export async function saveStateNow(){
  migrateCoreState({staff: appState.state.staff, years: appState.state.years}); // 入社前の期間の自動対象外などを手元にも反映
  const local = JSON.parse(JSON.stringify(appState.state.staff));
  const base = appState.lastServerCore?.staff || [];
  const baseById = new Map(base.map(s=>[String(s.id), s]));
  const localIds = new Set(local.map(s=>String(s.id)));
  const admin = isCurrentUserAdmin();
  const privileged = isPrivilegedUser();
  const writes = [];
  let maxOrder = Math.max(-1, ...local.map(s=> Number.isFinite(s.order) ? s.order : -1), ...base.map(s=> Number.isFinite(s.order) ? s.order : -1));
  for(const l of local){
    const id = String(l.id);
    const b = baseById.get(id);
    if(!b){
      if(!admin) continue; // スタッフの追加は管理者だけ
      if(!Number.isFinite(l.order)){ // 一覧での並び順。新しい人は最後に付ける
        l.order = ++maxOrder;
        const live = appState.state.staff.find(x=>String(x.id)===id);
        if(live) live.order = l.order;
      }
      writes.push(set(staffRef(id), toRecord(l)));
      continue;
    }
    const lp = profileOf(l), bp = profileOf(b);
    if(admin && !sameVal(lp, bp)){
      writes.push(runTransaction(staffRef(id, "profile"), cur=>{
        if(!cur) return undefined; // 別の端末で削除された(半端なレコードを作らない)
        return merge3(bp, lp, profileOf(migrateStaffObj({...cur, yearData:{}, growthNotes:[]})));
      }, {applyLocally:false}));
    }
    if(!sameVal(l.yearData||{}, b.yearData||{})){
      if(privileged){
        writes.push(runTransaction(staffRef(id, "yearData"), cur=>{
          // まだ評価が1つも無い人は cur が空。その場合は手元の分をそのまま書く。
          // 基準点には評価があったのに空 = 別の端末で削除された人なので、半端なレコードを作らないよう中止する
          if(!cur && Object.keys(b.yearData||{}).length) return undefined;
          const latest = cur ? migrateStaffObj({...lp, yearData: cur, growthNotes:[]}).yearData : {};
          return merge3(b.yearData||{}, l.yearData||{}, latest);
        }, {applyLocally:false}).then(committed));
      } else {
        const upd = {};
        Object.entries(l.yearData||{}).forEach(([fy, yd])=> Object.entries(yd||{}).forEach(([period, pd])=>{
          SELF_FIELDS.forEach(f=>{ if(!sameVal(pd?.[f], b.yearData?.[fy]?.[period]?.[f])) upd[`${fy}/${period}/${f}`] = pd?.[f] ?? null; });
        }));
        if(Object.keys(upd).length) writes.push(update(staffRef(id, "yearData"), upd));
      }
    }
    const ln = notesToMap(l.growthNotes), bn = notesToMap(b.growthNotes);
    const noteUpd = {};
    Object.entries(ln).forEach(([nid, n])=>{ if(!sameVal(n, bn[nid])) noteUpd[nid] = n; });
    Object.keys(bn).forEach(nid=>{ if(!(nid in ln)) noteUpd[nid] = null; });
    // メモは、その人のレコードがまだある(別の端末で削除されていない)ことを確かめてから書く
    if(Object.keys(noteUpd).length) writes.push(get(staffRef(id, "profile")).then(snap=> snap.exists() ? update(staffRef(id, "growthNotes"), noteUpd) : null));
  }
  if(admin) base.forEach(b=>{ if(!localIds.has(String(b.id))) writes.push(set(staffRef(String(b.id)), null)); }); // 削除したスタッフ
  // 年度は増える一方の情報なので、サーバー側と合わせる(書けるのは管理者だけ)
  const localYears = appState.state.years || [];
  if(admin && localYears.some(y=> !appState.serverMetaYears.includes(y))){
    writes.push(runTransaction(ref(db, `stores/${STORE_ID}/ats/meta/years`), cur=>
      Array.from(new Set([...(Array.isArray(cur) ? cur : []), ...localYears])).sort()
    , {applyLocally:false}).then(committed));
  }
  // 通信が切れていると、書き込みは失敗にならず「つながるまで待つ」。待ちが長いときは、その間も入力が失われないよう知らせる
  const settled = Promise.allSettled(writes);
  let waitNoticeGen = null;
  const waitTimer = setTimeout(()=>{
    appState.unsaved = true; waitNoticeGen = ++appState.dirtyGen; // この時点の印。終わるまでに新しい入力が無ければ、終わったときに外す
    showModal("通信がつながっていないため、保存がまだ終わっていません。\nつながると自動で保存されます。それまで、この画面を閉じないでください。", ()=>{}, {confirmLabel:"わかりました", cancelLabel:"閉じる"});
  }, SAVE_WAIT_NOTICE_MS);
  const results = await settled;
  clearTimeout(waitTimer);
  const failed = results.filter(r=> r.status === "rejected");
  if(failed.length){
    failed.forEach(r=> console.error("save failed", r.reason));
    notifySaveFailed();
    return false;
  }
  if(waitNoticeGen !== null && appState.dirtyGen === waitNoticeGen) clearDirty(); // 通信待ちのあとで保存が終わった

  // ---- 変更履歴(1件ずつ。一般スタッフも追加はできるが、読めるのは管理者・評価者だけ) ----
  const baseHistIds = new Set((appState.lastServerHistory||[]).map(h=>h.id));
  const localHist = appState.state.history || [];
  const histUpd = {};
  localHist.forEach(h=>{ if(h && h.id && !baseHistIds.has(h.id)) histUpd[h.id] = h; });
  // 画面から履歴を消す操作はなくした(2026-12)ので、ここでは追加だけを書く。1年より前の分の移動は archiveOldHistory が行う
  if(Object.keys(histUpd).length){
    try{
      await update(historyRef, histUpd);
      // 書けた分を基準点に反映(反映しないと、次の保存でまた同じ履歴を書こうとする)
      const kept = (appState.lastServerHistory||[]).filter(h=> histUpd[h.id] !== null);
      const added = Object.values(histUpd).filter(Boolean);
      appState.lastServerHistory = JSON.parse(JSON.stringify([...added, ...kept].sort((x,y)=> (y.ts||"").localeCompare(x.ts||""))));
    }catch(e){
      console.error("history save failed", e);
    }
  }
  showToast(waitNoticeGen !== null ? "通信が戻り、保存が終わりました" : "保存しました(全員に共有されます)");
  return true;
}

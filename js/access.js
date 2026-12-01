/* 誰としてログインしているか、どの範囲のデータを読めるか(リファクタリング回3。2026-12-02 に index.html からそのまま移した)。
   実際に読み書きできる範囲は Firebase のルール(メンバー表 members と systemAdmins)で決まる。ここはそれに合わせて画面の動きを決める側。
   画面の権限の判定(isCurrentUserAdmin など)は、画面の状態と結び付いているので、まだ index.html にある。
   変えたら index.html の読み込みの ?v= を新しくする */
import { get, ref } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { db, STORE_ID, auth } from "./firebase.js?v=20261202";
import { codeIndexRef } from "./store.js?v=20261202";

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

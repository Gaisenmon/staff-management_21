/* メモ(チャット)の画面(リファクタリング回4の4。2026-12-02 に js/main.js からそのまま移した)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、main.js の読み込み(views/notes.js?v=)を新しくし、main.js も変わったことになるので index.html と views/ の main.js?v= も新しくする("main.js?v=" で探す) */
import { currentStaffObj } from "../access.js?v=20261202e";
import { renderGrowthNotes, freshNoteIds, unseenNotes, markSeen } from "../main.js?v=20261202c";

/* ============================== メモ(一般スタッフ専用) ============================== */
export function renderMyNotes(){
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

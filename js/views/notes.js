/* メモ(チャット)の画面(リファクタリング回4の4。2026-12-02 に js/main.js からそのまま移した)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("notes.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { currentStaffObj } from "../access.js?v=20261202f";
import { renderGrowthNotes, freshNoteIds, unseenNotes, markSeen } from "../main.js?v=20261202i";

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

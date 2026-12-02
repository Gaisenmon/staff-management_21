/* 画面の共通部品(リファクタリング回3の後半。2026-12-02 に index.html からそのまま移した)。
   文字のエスケープ、色の確かめ、トースト、同期の表示、確認の小窓(showModal)、未保存の印(markDirty・clearDirty)。
   変えたら、このファイルを読み込んでいるすべてのファイル("ui.js?v=" で探す。js/ と js/views/)の ?v= を同じ値に新しくし、読み込む側も変わったことになるので、その読み込み元の ?v= も順に上げる */
import { STORE_NAME } from "./firebase.js?v=20261202d";
import { appState } from "./app-state.js?v=20261202d";

/* 画面の部品(innerHTML)に文字を差し込むときは必ずこれを通す。名前やシフト表の文字などに < " & が入っていても、
   ただの文字として表示する(通さないと表示が崩れたり、悪意のある文字列が動いたりする)。
   textContent・showModal・showToast は、もともと文字として表示するので不要 */
export function esc(v){
  return String(v ?? "").replace(/[&<>"']/g, c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
/* 色として使ってよい値だけを通す(シフト表から取り込んだ色を style に入れるため) */
export function safeColor(v){ return /^#[0-9A-Fa-f]{3,8}$/.test(String(v)) ? v : "#999"; }
export function showToast(msg){
  const t = document.getElementById("toast");
  t.textContent = msg || "保存しました";
  t.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(()=>t.classList.remove("show"), 1800);
}
export function setSyncStatus(ok){
  const dot = document.getElementById("sync-dot");
  const lbl = document.getElementById("sync-label");
  dot.classList.toggle("off", !ok);
  lbl.textContent = (ok ? "全員と同期中(リアルタイム)" : "オフライン") + ` ・ 店舗: ${STORE_NAME}`;
}
/* ---------- 汎用モーダル(サンドボックス環境ではwindow.confirm/alertが動かないため自前で実装) ---------- */
export function showModal(message, onConfirm, opts){
  opts = opts || {};
  const overlay = document.createElement("div");
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(36,30,25,0.55);z-index:200;display:flex;align-items:center;justify-content:center;padding:20px;";
  overlay.className = "modal-overlay sheet";
  const box = document.createElement("div");
  box.style.cssText = "background:#fff;border-radius:14px;padding:22px;max-width:380px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.28);";
  box.className = "modal-box";
  const msg = document.createElement("div");
  msg.style.cssText = "font-size:14px;line-height:1.8;color:var(--ink);margin-bottom:20px;white-space:pre-wrap;max-height:60vh;overflow-y:auto;"; // 一括作成の結果など、長い文でもボタンに届くように
  msg.textContent = message;
  box.appendChild(msg);
  const btnRow = document.createElement("div");
  btnRow.style.cssText = "display:flex;justify-content:flex-end;gap:10px;flex-wrap:wrap;";
  const cancelBtn = document.createElement("button");
  cancelBtn.textContent = opts.cancelLabel || "キャンセル";
  cancelBtn.style.cssText = "background:#fff;border:1px solid var(--line);color:var(--muted);border-radius:8px;padding:8px 18px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit;";
  cancelBtn.onclick = ()=>{ overlay.remove(); if(opts.onCancel) opts.onCancel(); };
  if(opts.altLabel){
    // 3択のときは、押し間違えないよう縦に並べる(上から:保存して移動・保存せず移動・戻る)
    btnRow.style.cssText = "display:flex;flex-direction:column-reverse;gap:8px;";
    const altBtn = document.createElement("button");
    altBtn.textContent = opts.altLabel;
    altBtn.style.cssText = "background:#fff;border:1px solid #E7B4AD;color:var(--red, #B23A2E);border-radius:8px;padding:10px 14px;font-size:13.5px;font-weight:700;cursor:pointer;font-family:inherit;";
    altBtn.onclick = ()=>{ overlay.remove(); opts.onAlt(); };
    btnRow.appendChild(altBtn);
  }
  const okBtn = document.createElement("button");
  okBtn.className = "primary";
  okBtn.textContent = opts.confirmLabel || "OK";
  okBtn.onclick = ()=>{ overlay.remove(); onConfirm(); };
  btnRow.appendChild(cancelBtn);
  btnRow.appendChild(okBtn);
  if(opts.altLabel) btnRow.insertBefore(cancelBtn, btnRow.firstChild); // 縦並び時は上から:確定側・もう一方・戻る
  box.appendChild(btnRow);
  overlay.appendChild(box);
  document.body.appendChild(overlay);
}
export function markDirty(){ appState.unsaved = true; appState.editingForm = true; appState.dirtyGen++; }
export function clearDirty(){ appState.unsaved = false; appState.editingForm = false; }

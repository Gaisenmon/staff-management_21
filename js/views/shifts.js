/* シフトデータの画面(Excel の取り込み・日別の表・シフト×スキル充足チェック)(リファクタリング回4の17。2026-12-02 に js/main.js からそのまま移した。回4の23(2026-12-03)で、長い renderShifts を画面の区切りごとの関数に分けた)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("shifts.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す)
   このファイルの中で、stores/{店舗}/shifts・shiftDates のパスを直接組み立てている(store.js の外にあるパス)。パスを変える前に利用者の承認を得る。 */
import { ref, set, get, update } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { CATEGORIES, PERIODS, periodName, periodFull, starAt, todayISO, isValidShiftDate, timeStrToMinutes, hourLabel } from "../model.js?v=20261202f";
import { db, STORE_ID } from "../firebase.js?v=20261202d";
import { saveState } from "../store.js?v=20261202f";
import { isCurrentUserAdmin } from "../access.js?v=20261202f";
import { esc, safeColor, showToast, showModal } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { logGenericChange, render } from "../main.js?v=20261202h";

/* ============================== シフトデータ ==============================
   「日別シフト」形式のExcel(1日分)を取り込む。このシートは文字ではなく
   セルの塗りつぶし色で「誰が・いつ・何(ホール/キッチン/休憩等)をしているか」を
   表現しているため、色を凡例(シート内のC列ラベル+B列の色)と照合して読み取る。
   凡例はシートから毎回動的に読み取るので、色の意味が変わっても追従できる。 */
let shiftSelectedDate = todayISO();
let shiftUploadStatus = null;
export let shiftDataCache = {}; // {date: パース済みデータ|null(未取込確認済み)}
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
   シフトデータタブで使う(以前はデータ分析タブからも使っていた)。 */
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

/* シフト×スキル充足チェック。データ分析タブではなくシフトデータタブに表示する。
   開店準備(9-10時)・閉店後片付け(22時)は営業時間外の作業なのでチェック対象から除外する。 */
const SKILL_CHECK_EXCLUDED_HOURS = [9, 10, 22];
// 不足ポジション検知専用の年度・時期(データ分析タブのanalysisPeriodとは独立させ、
// タブをまたいで判定基準がこっそり変わらないようにする)。初回はnullでrenderShiftSkillCheck内で初期化。
let shiftSkillYear = null;
let shiftSkillPeriod = null;
/* 不足ポジション検知のカードの中身(その日のシフトで、ホール・キッチンの各項目ができる人が0人の時間を出す)。
   回4の27(2026-12-03)で、長かったこの関数を、評価基準の行・勤務の区間の読み取り・不足の判定に分けた。動きは変えていない */
function renderShiftSkillCheck(date){
  if(shiftSkillYear === null) shiftSkillYear = appState.selectedYear;
  if(shiftSkillPeriod === null) shiftSkillPeriod = appState.dashboardPeriod;

  const container = document.createElement("div");
  const title = document.createElement("div");
  title.style.cssText = "font-weight:800;font-size:15px;margin-bottom:10px;";
  title.textContent = "不足ポジション検知";
  container.appendChild(title);
  container.appendChild(buildSkillCriteriaRow());

  const shiftData = shiftDataCache[date];
  if(!shiftData){
    container.appendChild(emptyNote(`${date}のシフトデータがまだありません`));
    return container;
  }

  const staffSegments = shiftStaffSegments(shiftData);
  let minHour = Infinity, maxHour = -Infinity;
  staffSegments.forEach(s=> s.segments.forEach(seg=>{
    minHour = Math.min(minHour, Math.floor(seg.startMin/60));
    maxHour = Math.max(maxHour, Math.ceil(seg.endMin/60));
  }));
  if(!isFinite(minHour)){
    container.appendChild(emptyNote("この日は誰も勤務していません"));
    return container;
  }

  const findings = findSkillShortages(staffSegments, minHour, maxHour);
  if(findings.length === 0){
    container.appendChild(emptyNote("検出された不足はありません"));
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

/* 中身がないときの案内(シフトなし・勤務なし・不足なし) */
function emptyNote(text){
  const empty = document.createElement("div");
  empty.className = "empty";
  empty.textContent = text;
  return empty;
}

/* 評価基準(年度と評価時期)の選択 */
function buildSkillCriteriaRow(){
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
  return criteriaRow;
}

/* シフトの人ごとの勤務の区間(分)。名前の空白を除いて、スタッフマスタの人と結びつける */
function shiftStaffSegments(shiftData){
  const norm = s => s.replace(/\s+/g,"");
  return shiftData.staff.map(s=>{
    const match = appState.state.staff.find(st=> norm(st.name) === norm(s.name));
    const segs = (s.segments||[]).map(seg=>({
      label: seg.label,
      startMin: timeStrToMinutes(seg.start),
      endMin: timeStrToMinutes(seg.end),
    })).filter(seg=> seg.startMin!==null && seg.endMin!==null);
    return { name: s.name, staffObj: match, segments: segs };
  });
}

/* 1時間ごと・ホールとキッチンごとに、いる人の中に★の付く人が0人の項目を集める */
function findSkillShortages(staffSegments, minHour, maxHour){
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
  return findings;
}

/* 画面全体の組み立て(回4の23(2026-12-03)で、長かったこの関数を、画面の区切りごとの関数に分けた。動きは変えていない) */
export function renderShifts(){
  const wrap = document.createElement("div");
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = "シフトデータ";
  wrap.appendChild(h);

  if(isCurrentUserAdmin()){
    wrap.appendChild(buildUploadCard());
  }

  ensureShiftDateListLoaded();
  wrap.appendChild(buildDateListCard());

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
    wrap.appendChild(buildGridCard(currentData));
    const skillCheckCard = document.createElement("div");
    skillCheckCard.className = "card";
    skillCheckCard.appendChild(renderShiftSkillCheck(shiftSelectedDate));
    wrap.appendChild(skillCheckCard);
  }

  return wrap;
}

/* 「日別シフトを挿入・保存」のカード(管理者だけ) */
function buildUploadCard(){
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
    importShiftFile(file, shiftSelectedDate);
  };
  uploadCard.appendChild(uploadBtn);

  if(shiftUploadStatus){
    const statusEl = document.createElement("div");
    statusEl.style.cssText = `margin-top:10px;font-size:13px;font-weight:700;color:${shiftUploadStatus.type==="error" ? "var(--red)" : "var(--green)"};`;
    statusEl.textContent = shiftUploadStatus.message;
    uploadCard.appendChild(statusEl);
  }
  return uploadCard;
}

/* 「挿入」:Excel を読んで、その日のシフトとして保存する */
function importShiftFile(file, targetDate){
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
}

/* 「取り込み済みの日」のカード(日付を押すとその日を表示。管理者には削除の ✕ も出す) */
function buildDateListCard(){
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
    appState.shiftDateListCache.forEach(d=> chipWrap.appendChild(buildDateChip(d)));
    listCard.appendChild(chipWrap);
  }
  return listCard;
}

function buildDateChip(d){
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
      deleteShiftDate(d);
    };
    group.appendChild(delBtn);
  }
  return group;
}

/* 日付の ✕:確かめてから、その日のシフトを消す */
function deleteShiftDate(d){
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
}

/* その日のシフト表(図)と色の凡例 */
function buildGridCard(currentData){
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
  return gridCard;
}

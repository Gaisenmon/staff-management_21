/* ATS の計算の部分(リファクタリング回2。2026-12-02 に index.html からそのまま移した)。
   評価項目・評価時期・点数・勤続・日付・3-wayマージ・集計・Excel の取り込みの変換など、
   画面(document)にもデータベース(Firebase)にも触らないものだけを置く。ブラウザなしで tests/model.test.mjs から確かめられる。
   変えたら index.html の読み込みの ?v= を新しくする(スマホに古い版が残らないように) */

export const CATEGORIES = [
  { id:"kitchen",  label:"①キッチン",   items:[
    {name:"洗い場", max:4},{name:"サラキ", max:4},{name:"ファイヤー", max:4},{name:"バック", max:4},{name:"センター", max:4},
  ]},
  { id:"hall",     label:"②ホール",     items:[
    {name:"オンリー", max:4},{name:"ドリンカー", max:4},{name:"出し", max:4},{name:"ご案内・電話", max:4},{name:"レジ", max:4},
  ]},
  { id:"special",  label:"③特殊技能",   items:[
    {name:"夜集計", max:4},{name:"予約管理", max:5},{name:"従業員統率", max:5},{name:"肉カット", max:5, employTypeOnly:["社員"]},{name:"教育・評価", max:3},
  ]},
  { id:"shift",    label:"④シフト協力", items:[
    {name:"シフト作成", max:5, employTypeOnly:["社員"]},{name:"土日祝60%／月", max:1},{name:"イベント参加", max:1},{name:"不足協力", max:1},{name:"長期繁忙期70%", max:1},
  ]},
  { id:"attitude", label:"⑤勤務態度",   items:[
    {name:"遅刻・欠勤", max:1},{name:"シフト提出", max:1},{name:"服務規律", max:1},{name:"姿勢のルール", max:1},{name:"行事参加", max:1},
  ]},
];
export const ALL_ITEMS = CATEGORIES.flatMap(c => c.items.map(it => ({...it, categoryId:c.id})));
export const PERIODS = ["4月","7月","10月","1月"]; // データ上の評価時期の名前(保存済みデータとの互換のため変えない)
/* 画面に出す名前。「4月」は2〜4月の働きぶりを5月に評価する回、という意味 */
export const PERIOD_INFO = {
  "4月": {name:"5月評価",  range:"2〜4月分"},
  "7月": {name:"8月評価",  range:"5〜7月分"},
  "10月":{name:"11月評価", range:"8〜10月分"},
  "1月": {name:"2月評価",  range:"11〜1月分"},
};
export function periodName(p){ return PERIOD_INFO[p]?.name || p || "-"; }          // 例:5月評価
export function periodFull(p){ return PERIOD_INFO[p] ? `${PERIOD_INFO[p].name}(${PERIOD_INFO[p].range})` : (p || "-"); } // 例:5月評価(2〜4月分)
export function starAt(max){ return Math.min(3, max); }
export function scoreClass(value, max){
  if(max > 0 && value === max) return "perfect";
  const th = starAt(max);
  if(value >= th) return "ready";
  if(value >= 1) return "mid";
  return "low";
}
export function starCount(scores){
  return ALL_ITEMS.filter(it => (scores[it.name] ?? 0) >= starAt(it.max)).length;
}
export function totalScore(periodData){
  return starCount(periodData.scores) + (periodData.bonus ?? 0);
}
export function formatTotal(periodData){
  return periodData.exempt ? "対象外" : String(totalScore(periodData));
}
export function emptyScores(){
  const s = {};
  ALL_ITEMS.forEach(it => { s[it.name] = 0; });
  return s;
}
export function emptyPeriods(){
  const p = {};
  PERIODS.forEach(period => { p[period] = {
    scores: emptyScores(), comment:"", evaluator:"", bonus:0, confirmed:false, exempt:false,
    selfScores: emptyScores(), selfGoal:"", selfSubmitted:false, evaluatorGoal:"",
  }; });
  return p;
}
export function computeTenureText(hireDateStr){
  if(!hireDateStr) return "-";
  const hire = new Date(hireDateStr);
  const now = new Date();
  let years = now.getFullYear() - hire.getFullYear();
  let months = now.getMonth() - hire.getMonth();
  if(now.getDate() < hire.getDate()) months -= 1;
  if(months < 0){ years -= 1; months += 12; }
  if(years < 0) return "-";
  return `${years}年${months}ヶ月`;
}
export function computeTenureMonths(hireDateStr){
  if(!hireDateStr) return null;
  const hire = new Date(hireDateStr);
  const now = new Date();
  if(isNaN(hire.getTime())) return null;
  let months = (now.getFullYear()-hire.getFullYear())*12 + (now.getMonth()-hire.getMonth());
  if(now.getDate() < hire.getDate()) months -= 1;
  return months < 0 ? null : months;
}
export const INITIAL_YEAR = "2026";
export function jstParts(d = new Date()){
  const j = new Date(d.getTime() + 9*3600*1000);
  const p = n => String(n).padStart(2,"0");
  return { date: `${j.getUTCFullYear()}-${p(j.getUTCMonth()+1)}-${p(j.getUTCDate())}`, time: `${p(j.getUTCHours())}${p(j.getUTCMinutes())}${p(j.getUTCSeconds())}` };
}
/* 評価時期ごとの対象期間の最終日(年度yの「4月」=y年2〜4月分 → y-04-30 など) */
export function periodEndDate(fy, period){
  const y = Number(fy);
  return {"4月":`${y}-04-30`, "7月":`${y}-07-31`, "10月":`${y}-10-31`, "1月":`${y+1}-01-31`}[period] || null;
}
/* 入社日が、その評価の対象期間の最終日より後 = その期間はまだ働いていない */
export function isBeforeHire(hireDate, fy, period){
  const end = periodEndDate(fy, period);
  return !!(hireDate && end && hireDate > end);
}
/* ---- 端末間の変更を「項目単位」で合成する(3-wayマージ) ----
   base=最後にサーバーと一致していた状態 / local=この端末の今の状態 / latest=サーバーの最新。
   この端末で変えた項目だけ自分の値を使い、それ以外は最新を採用する。同じ人の別々の項目
   (例:Aさんが点数、Bさんが評価担当)を同時に変えても、どちらも残る。
   id付きの配列(一言メモなど)はid単位で、追加・削除を両方の端末分反映する。 */
export function canon(v){
  if(Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if(v && typeof v === "object") return "{" + Object.keys(v).filter(k=>v[k]!==undefined).sort().map(k=>JSON.stringify(k)+":"+canon(v[k])).join(",") + "}";
  return JSON.stringify(v ?? null);
}
export function sameVal(a, b){ return canon(a) === canon(b); }
export const isPlainObj = v => v && typeof v === "object" && !Array.isArray(v);
export const isIdArray = v => Array.isArray(v) && v.every(x=> isPlainObj(x) && x.id !== undefined);
export function merge3(base, local, latest){
  if(sameVal(local, base)) return latest;
  if(sameVal(latest, base) || sameVal(local, latest)) return local;
  if(isPlainObj(local) && isPlainObj(latest)){
    const b = isPlainObj(base) ? base : {};
    const out = {};
    new Set([...Object.keys(local), ...Object.keys(latest), ...Object.keys(b)]).forEach(k=>{
      const v = merge3(b[k], local[k], latest[k]);
      if(v !== undefined) out[k] = v;
    });
    return out;
  }
  if(isIdArray(local) && isIdArray(latest)){
    const bMap = new Map((isIdArray(base) ? base : []).map(x=>[x.id, x]));
    const lMap = new Map(local.map(x=>[x.id, x]));
    const rMap = new Map(latest.map(x=>[x.id, x]));
    const out = [];
    latest.forEach(r=>{
      const bi = bMap.get(r.id), li = lMap.get(r.id);
      if(!li){ if(bi && sameVal(bi, r)) return; out.push(r); return; } // この端末で消した(相手が未変更なら消す)
      out.push(merge3(bi, li, r));
    });
    local.forEach(l=>{ if(!rMap.has(l.id) && !bMap.has(l.id)) out.push(l); }); // この端末で追加した分
    return out;
  }
  return local; // 同じ項目を両方が変えた場合は、今保存しようとしている側を優先
}
/* 変更履歴は「追加」と「削除」だけのログなので、id単位の3-wayマージで正しく合成できる。
   自分が追加した分は足す、自分が削除した分は(他人がまだ持っていても)消す、
   それ以外(他人が追加/削除した分)は最新データをそのまま尊重する。 */
export function mergeHistoryForSave(latest, local, base){
  const baseIds = new Set((base||[]).map(h=>h.id));
  const localIds = new Set((local||[]).map(h=>h.id));
  const addedLocally = (local||[]).filter(h=>!baseIds.has(h.id));
  const deletedLocally = new Set((base||[]).filter(h=>!localIds.has(h.id)).map(h=>h.id));
  const merged = (latest||[]).filter(h=>!deletedLocally.has(h.id));
  const mergedIds = new Set(merged.map(h=>h.id));
  addedLocally.forEach(h=>{ if(!mergedIds.has(h.id)){ merged.push(h); mergedIds.add(h.id); } });
  merged.sort((a,b)=> (b.ts||"").localeCompare(a.ts||"")); // 新しい順
  return merged;
}
/* 今日時点で「行っている最中、または直近に行った評価」と、それが属する年度を判定する。
   (例:2026年9月なら → 2026年度・8月評価。2027年3月なら → 2026年度・2月評価) */
export function computeCurrentPeriodDefault(){
  const now = new Date();
  const month = now.getMonth() + 1; // 1-12
  const calYear = now.getFullYear();
  let period, fiscalYear;
  // 評価は5・8・11・2月に行うので、「今やっている、または直近に行った評価」を既定にする
  if(month>=5 && month<=7){ period="4月"; fiscalYear=calYear; }          // 5月評価(2〜4月分)
  else if(month>=8 && month<=10){ period="7月"; fiscalYear=calYear; }    // 8月評価(5〜7月分)
  else if(month>=11 || month===1){ period="10月"; fiscalYear = month===1 ? calYear-1 : calYear; } // 11月評価(8〜10月分)
  else { period="1月"; fiscalYear=calYear-1; }                           // 2〜4月:2月評価(11〜1月分)
  return { period, fiscalYear: String(fiscalYear) };
}
/* CSV の1項目のエスケープ(「,」「"」改行を含むときは " で囲む)。CSV の書き出し(downloadCSV)は index.html */
export function csvEscape(v){
  const s = String(v ?? "");
  if(/[",\n]/.test(s)) return `"${s.replace(/"/g,'""')}"`;
  return s;
}
export function affiliationMatches(aff, filter){
  if(filter==="all") return true;
  if(filter==="hall") return aff==="ホール" || aff==="両方";
  if(filter==="kitchen") return aff==="キッチン" || aff==="両方";
  return true;
}
export function clonePeriod(p){ return JSON.parse(JSON.stringify(p)); }
export function categoryPct(scores, cat){
  const vals = cat.items.map(it => (scores[it.name] ?? 0) / it.max);
  return Math.round((vals.reduce((a,b)=>a+b,0) / vals.length) * 100);
}
export const OPERATION_ITEMS = CATEGORIES.slice(0,3).flatMap(c=>c.items.map(it=>({...it, categoryId:c.id}))); // ①キッチン②ホール③特殊技能=15項目
/* ホール項目はホール+両方の人だけ、キッチン項目はキッチン+両方の人だけで平均を取る。
   ③特殊技能はホール/キッチン専属どちらにも該当し得る項目のため絞り込まない。 */
export function affiliationMatchesItem(staffAffiliation, categoryId){
  if(categoryId === "hall") return staffAffiliation === "ホール" || staffAffiliation === "両方";
  if(categoryId === "kitchen") return staffAffiliation === "キッチン" || staffAffiliation === "両方";
  return true;
}
/* 所属に加えて、項目側の「社員専用」等の指定(employTypeOnly)も考慮する。
   肉カット・シフト作成のように、原則社員の仕事であってアルバイト・パートには
   そもそも割り当てられない項目を、達成率や★保持者数の計算から正しく除外するため。 */
export function itemAppliesToStaff(item, staffObj){
  if(item.employTypeOnly && !item.employTypeOnly.includes(staffObj.employType)) return false;
  return affiliationMatchesItem(staffObj.affiliation, item.categoryId);
}
/* その人の所属に関係する項目(①②③のオペレーション15項目)だけで達成率%を出す */
export function personalAchievementPct(staffObj, scores){
  const relevant = OPERATION_ITEMS.filter(it => itemAppliesToStaff(it, staffObj));
  if(relevant.length===0) return 0;
  const sum = relevant.reduce((acc,it)=> acc + (scores[it.name] ?? 0)/it.max, 0);
  return Math.round((sum/relevant.length)*1000)/10; // 小数第1位まで
}
/* 今日の日付(日本時間)。以前は toISOString() の世界標準時の日付で、日本時間の0:00〜8:59 は前の日になっていた */
export function todayISO(){ return jstParts().date; }
/* 日付欄を消すと空文字になる。空のままパスに入れると shifts/ 全体を読み書きしてしまうため、
   Firebaseに触る前に必ずこの形式チェックを通す */
export function isValidShiftDate(d){ return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d); }
/* "HH:MM" または "HH:MM(翌)" を、その日の0:00からの分数に変換する(翌日分は+1440) */
export function timeStrToMinutes(t){
  const m = /^(\d{2}):(\d{2})(\(翌\))?$/.exec(t||"");
  if(!m) return null;
  let mins = parseInt(m[1],10)*60 + parseInt(m[2],10);
  if(m[3]) mins += 24*60;
  return mins;
}
export function hourLabel(h){
  const displayHour = h % 24;
  return `${displayHour}時台` + (h>=24 ? "(翌)" : "");
}
/* 見出しの名前から列を決める(列の並びが変わっても読めるように)。ふりがなが付いていても先頭で判定する */
export function importHeaderKey(text){
  const t = String(text ?? "").replace(/\s/g, "");
  if(/^(社員名|氏名|名前)/.test(t)) return "name";
  if(/^(社員CD|社員コード|社員番号)/i.test(t)) return "code";
  if(/^雇用区分/.test(t)) return "employType";
  if(/^所属/.test(t)) return "affiliation";
  if(/^入社日/.test(t)) return "hireDate";
  return null;
}
export const toHalfDigits = s=> String(s).replace(/[０-９]/g, c=> String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
export function importEmployType(v){
  const t = String(v ?? "").replace(/\s/g, "");
  return ["社員","パート","アルバイト"].find(x=> t === x || t.startsWith(x)) || null;
}
export function importAffiliation(v){
  const t = toHalfDigits(String(v ?? "").replace(/\s/g, ""));
  if(t === "ホール" || t === "キッチン") return t;
  if(/^(両方|2刀流|二刀流)/.test(t)) return "両方";
  return null;
}
/* 入社日。Excel の日付(1900年1月1日からの日数)、日付の値、「2023/4/1」などの文字を YYYY-MM-DD にする。空欄は null */
export function importDate(v){
  if(v === "" || v === null || v === undefined) return {ok:true, value:null};
  let y, m, d;
  if(typeof v === "number"){
    const dt = new Date(Math.round((v - 25569) * 86400000)); // 25569 = 1970-01-01 の Excel の日数
    y = dt.getUTCFullYear(); m = dt.getUTCMonth() + 1; d = dt.getUTCDate();
  } else if(v instanceof Date){
    y = v.getFullYear(); m = v.getMonth() + 1; d = v.getDate();
  } else {
    const t = toHalfDigits(String(v).trim());
    if(t === "") return {ok:true, value:null};
    const mm = t.match(/^(\d{4})\s*[\/\-.年]\s*(\d{1,2})\s*[\/\-.月]\s*(\d{1,2})\s*日?$/);
    if(!mm) return {ok:false};
    y = Number(mm[1]); m = Number(mm[2]); d = Number(mm[3]);
  }
  const check = new Date(Date.UTC(y, m - 1, d));
  if(!(y >= 1950 && y <= 2100) || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return {ok:false};
  return {ok:true, value:`${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`};
}

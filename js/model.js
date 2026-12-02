/* ATS の計算の部分(リファクタリング回2。2026-12-02 に index.html からそのまま移した)。
   評価項目・評価時期・点数・勤続・日付・3-wayマージ・集計・Excel の取り込みの変換など、
   画面(document)にもデータベース(Firebase)にも触らないものだけを置く。ブラウザなしで tests/model.test.mjs から確かめられる。
   回3 で、保存の形(スタッフ1人ずつ)との変換と、読み込み時の補完(migrateStaffObj など)を最後に足した。
   変えたら、このファイルを読み込んでいるすべてのファイル("model.js?v=" で探す。js/ と js/views/)の ?v= を同じ値に新しくし、読み込む側も変わったことになるので、その読み込み元の ?v= も順に上げる(スマホに古い版が残らないように。
   読み込むところで ?v= がそろっていないと、別のファイルとして2回読み込まれる) */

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
/* CSV の1項目のエスケープ(「,」「"」改行を含むときは " で囲む)。CSV の書き出し(downloadCSV)は views/dashboard.js */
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

/* ---- 保存の形(スタッフ1人ずつ)との変換と、読み込み時の補完(リファクタリング回3。2026-12-02 に index.html からそのまま移した) ---- */
export function profileOf(st){ const p = {...st}; delete p.yearData; delete p.growthNotes; return p; }
export function notesToMap(arr){ const m = {}; (arr||[]).forEach(n=>{ if(n && n.id) m[n.id] = n; }); return m; }
export function notesToArray(map){ return Object.values(map||{}).filter(Boolean).sort((a,b)=> (a.ts||"").localeCompare(b.ts||"")); }
export function toRecord(st){ return { profile: profileOf(st), yearData: st.yearData || {}, growthNotes: notesToMap(st.growthNotes) }; }
export function fromRecord(id, rec){ return { ...(rec?.profile||{}), id: rec?.profile?.id ?? id, yearData: rec?.yearData || {}, growthNotes: notesToArray(rec?.growthNotes) }; }
export function staffOrder(a, b){ return (a.order ?? 1e9) - (b.order ?? 1e9) || String(a.id).localeCompare(String(b.id)); }
/* Realtime Database は、キーが連番の数字(スタッフid "1"〜"58" など)だと配列で返してくるので、どちらでも {キー: 値} として扱う */
export function entriesOf(val){
  if(Array.isArray(val)) return val.map((v,i)=>[String(i), v]).filter(([,v])=> v !== null && v !== undefined);
  return Object.entries(val || {});
}
/* 受け取ったデータはコピーしてから使う。画面は state.staff を直接書き換えるので、共有したままだと
   手元のキャッシュ(サーバーの値)まで書き換わり、未保存の入力が「保存済み」に見えてしまう */
export function staffArrayFromMap(val){ return entriesOf(val).map(([id, rec])=> fromRecord(id, JSON.parse(JSON.stringify(rec)))).sort(staffOrder); }
/* スタッフ1人分の補完・自動計算(読み込み時と、保存時にサーバーの最新値へ合成する前に使う) */
export function migrateStaffObj(st){
  if(st.code !== undefined && st.code !== null && typeof st.code !== "string") st.code = String(st.code); // ルールで社員CDを文字列として照合するため
  if(!st.status){ st.status = st.active===false ? "resigned" : "active"; }
  if(st.isEvaluator === undefined){ st.isEvaluator = false; } // 以前は氏名の一覧から初期値を決めていたが、個人情報をHTMLに置かないため廃止(既存データは設定済み)
  st.isEvaluatee = st.employType !== "社員" && !st.isSystemAdmin; // 被評価者かどうか。社員(別の評価指標のため)とシステム管理者は常に対象外(評価データはその時点の値のまま残る)
  if(st.isAdmin === undefined){ st.isAdmin = (st.employType === "社員") || st.name === "木内 健太"; } // 管理者かどうか。既存の社員+木内さんは自動でtrue
  if(st.hasLogin === undefined){ st.hasLogin = false; }
  if(!Array.isArray(st.growthNotes)) st.growthNotes = [];
  if(st.assignedEvaluatorId === undefined) st.assignedEvaluatorId = ""; // 評価担当(評価者のstaff id)
  if(st.yearData){
    Object.entries(st.yearData).forEach(([fy, yd])=>{
      Object.entries(yd).forEach(([period, pd])=>{
        if(pd.exempt === undefined) pd.exempt = false;
        // 入社より前の期間は自動で評価対象外にする(入社日を後から変えた場合は自動で解除)
        const beforeHire = isBeforeHire(st.hireDate, fy, period);
        if(beforeHire && !pd.exempt){ pd.exempt = true; pd.exemptAuto = true; }
        else if(!beforeHire && pd.exemptAuto){ pd.exempt = false; delete pd.exemptAuto; }
        if(!pd.scores) pd.scores = emptyScores(); // 中身が空の欄はFirebaseに残らないので、読み込み時に補う(無いと点数の計算で止まる)
        if(!pd.selfScores) pd.selfScores = emptyScores();
        if(pd.selfGoal === undefined) pd.selfGoal = "";
        if(pd.selfSubmitted === undefined) pd.selfSubmitted = false;
        if(pd.evaluatorGoal === undefined) pd.evaluatorGoal = "";
      });
    });
  }
  return st;
}
/* 新しい店舗を初めて開いたときの初期データ。システム管理者(木内)1人だけで始め、その後その店の社員・本社社員を追加してもらう。
   (以前は千葉NT店のスタッフ一覧をHTMLに持っていたが、公開されるファイルに個人情報を置かないため削除した) */
export function defaultCoreState(){
  const { fiscalYear } = computeCurrentPeriodDefault();
  return { staff: [{
    id: "sys-210107", code: "210107", name: "木内 健太", employType: "アルバイト", affiliation: "両方", hireDate: null,
    status: "active", isEvaluator: false, isEvaluatee: false, isAdmin: true, isSystemAdmin: true,
    hasLogin: true, growthNotes: [], assignedEvaluatorId: "", yearData: { [fiscalYear]: emptyPeriods() },
  }], years: [fiscalYear], updatedAt: null };
}
/* 旧形式のスタッフ配列(移行元・移行前に作られたバックアップ)を、1人ずつの形で書ける状態にそろえる。
   ・社員CDの文字列化などの補完(migrateStaffObj)
   ・メモに書き手の社員CD(authorCode)を補う(以前のメモは名前しか持っていない。同名の人がいる場合は補わない)
   ・idの無いメモは書けないので、作り直したidを付ける */
export function normalizeLegacyStaff(staffArr, nameSources = []){
  const all = [...staffArr, ...nameSources];
  const codesByName = new Map();
  all.forEach(st=>{ if(st?.name) codesByName.set(st.name, new Set([...(codesByName.get(st.name)||[]), String(st.code ?? "")])); });
  return staffArr.filter(Boolean).map(st=>{
    st = migrateStaffObj(JSON.parse(JSON.stringify(st)));
    st.growthNotes = (st.growthNotes||[]).filter(Boolean).map((n, i)=>{
      const note = {...n};
      if(!note.id) note.id = `n-mig-${st.id}-${i}`;
      if(!note.ts) note.ts = new Date(0).toISOString();
      if(typeof note.text !== "string") note.text = String(note.text ?? "");
      const codes = codesByName.get(note.author);
      if(note.authorCode === undefined && codes && codes.size === 1) note.authorCode = [...codes][0];
      return note;
    });
    return st;
  });
}

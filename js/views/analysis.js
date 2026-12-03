/* データ分析の画面(勤続 × 達成率の散布図・★保持者など)(リファクタリング回4の16。2026-12-02 に js/main.js からそのまま移した)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("analysis.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { CATEGORIES, starAt, computeTenureMonths, affiliationMatches, OPERATION_ITEMS, itemAppliesToStaff, personalAchievementPct } from "../model.js?v=20261202f";
import { esc } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { renderPeriodButtons, render } from "../main.js?v=20261202f";

/* ============================== データ分析(勤続 × 達成率の散布図・★保持者など) ============================== */
/* 勤続(横軸) × 達成率(縦軸)の散布図。バケツ分け・伸び率の判定は行わず、点をそのままプロットする。 */
function buildScatterSVG(points){
  const width=760, height=440, pad={top:16, right:80, bottom:54, left:60};
  const plotW = width-pad.left-pad.right, plotH = height-pad.top-pad.bottom;
  const maxMonths = Math.max(24, ...points.map(p=>p.months), 1);
  const xFor = m => pad.left + (m/maxMonths)*plotW;
  const yFor = pct => pad.top + plotH - (Math.max(0,Math.min(100,pct))/100)*plotH;
  const yGrid = [0,25,50,75,100].map(v=>{
    const yy = yFor(v);
    return `<line x1="${pad.left}" y1="${yy}" x2="${width-pad.right}" y2="${yy}" stroke="#E7DFD2" stroke-width="1"/><text x="${pad.left-8}" y="${yy+3}" font-size="9" fill="#8A7F72" text-anchor="end">${v}%</text>`;
  }).join("");
  const maxYears = Math.ceil(maxMonths/12);
  const xGrid = [];
  for(let yrs=0; yrs<=maxYears; yrs++){
    const xx = xFor(yrs*12);
    if(xx > width-pad.right+1) continue;
    xGrid.push(`<line x1="${xx}" y1="${pad.top}" x2="${xx}" y2="${height-pad.bottom}" stroke="#F1EBDF" stroke-width="1"/><text x="${xx}" y="${height-pad.bottom+16}" font-size="9" fill="#8A7F72" text-anchor="middle">${yrs}年</text>`);
  }
  const axisLines = `
    <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${height-pad.bottom}" stroke="#8A7F72" stroke-width="1.5"/>
    <line x1="${pad.left}" y1="${height-pad.bottom}" x2="${width-pad.right}" y2="${height-pad.bottom}" stroke="#8A7F72" stroke-width="1.5"/>
  `;
  const axisTitles = `
    <text x="${pad.left + plotW/2}" y="${height-8}" font-size="11.5" font-weight="700" fill="#2B2420" text-anchor="middle">勤続年数</text>
    <text x="16" y="${pad.top + plotH/2}" font-size="11.5" font-weight="700" fill="#2B2420" text-anchor="middle" transform="rotate(-90 16 ${pad.top + plotH/2})">オペレーション15項目達成率</text>
  `;
  const dots = points.map(p=>{
    const px = xFor(p.months), py = yFor(p.pct);
    return `<g>
      <circle cx="${px}" cy="${py}" r="5" fill="#C1531B" fill-opacity="0.78" stroke="#9C4013" stroke-width="1">
        <title>${esc(p.label)}:勤続${(p.months/12).toFixed(1)}年 ・ 達成率${p.pct}%</title>
      </circle>
      <text x="${px+7}" y="${py+3}" font-size="9" fill="#2B2420">${esc(p.label)}</text>
    </g>`;
  }).join("");
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:800px;display:block;">
    ${axisTitles}${yGrid}${xGrid.join("")}${axisLines}${dots}
  </svg>`;
}
let analysisFilter = "all"; // all | hall | kitchen
/* その項目に関係する所属・雇用区分の在籍・被評価者のうち、★基準を満たしている人を返す(単一障害点検出用)。
   対象母数(relevantCount)も一緒に返す:保持者数だけでなく「対象が何人中何人か」を見るため。 */
function itemStarHolders(item, year, period){
  const relevantStaff = appState.state.staff.filter(s=>
    s.isEvaluatee && s.status==="active" && itemAppliesToStaff(item, s)
  );
  const holders = [];
  relevantStaff.forEach(s=>{
    const yd = s.yearData[year];
    const pd = yd ? yd[period] : null;
    if(!pd || pd.exempt) return;
    const v = pd.scores[item.name] ?? 0;
    if(v >= starAt(item.max)) holders.push({staff:s, score:v, isPerfect: v>=item.max});
  });
  return { holders, relevantCount: relevantStaff.length };
}
/* ページ上部の全て/ホール/キッチンの絞り込みを、項目の表示可否として流用する */
function itemVisibleForFilter(item, filter){
  if(filter==="hall") return item.categoryId !== "kitchen";
  if(filter==="kitchen") return item.categoryId !== "hall";
  return true;
}
/* 分析モジュールの登録リスト。今後、新しい分析を増やす時はここに1つ追加するだけでよい。
   各モジュールは render() が中身のDOMノードを1つ返す、という形で自己完結させている。 */
const ANALYSIS_MODULES = [
  {
    id: "tenureScatter",
    label: "勤続 × 達成率 散布図",
    render(){
      const targets = appState.state.staff.filter(s=> s.isEvaluatee && s.status==="active" && affiliationMatches(s.affiliation, analysisFilter));
      const plotted = [];
      const unclassified = [];
      targets.forEach(st=>{
        const yd = st.yearData[appState.selectedYear];
        const pd = yd ? yd[appState.analysisPeriod] : null;
        if(!pd){ unclassified.push({staff:st, reason:"データなし"}); return; }
        if(pd.exempt){ unclassified.push({staff:st, reason:"評価対象外"}); return; }
        const months = computeTenureMonths(st.hireDate);
        if(months === null){ unclassified.push({staff:st, reason:"入社日未登録"}); return; }
        const pct = personalAchievementPct(st, pd.scores);
        plotted.push({staff:st, months, pct});
      });

      const container = document.createElement("div");
      if(plotted.length === 0){
        container.innerHTML = `<div class="empty">プロットできるデータがありません</div>`;
      } else {
        const svgWrap = document.createElement("div");
        svgWrap.innerHTML = buildScatterSVG(plotted.map(p=>({months:p.months, pct:p.pct, label:p.staff.name})));
        container.appendChild(svgWrap);
      }
      if(unclassified.length > 0){
        const uWrap = document.createElement("div");
        uWrap.style.cssText = "margin-top:16px;padding-top:14px;border-top:1px solid var(--line);";
        uWrap.innerHTML = `<div style="font-weight:800;font-size:12.5px;margin-bottom:8px;">プロット対象外(${unclassified.length}名)</div>`;
        const list = document.createElement("div");
        list.style.cssText = "display:flex;flex-wrap:wrap;gap:8px;";
        unclassified.forEach(u=>{
          const chip = document.createElement("span");
          chip.style.cssText = "font-size:12px;padding:4px 10px;border-radius:20px;background:var(--gray-bg);color:var(--gray-ink);";
          chip.textContent = `${u.staff.name}(${u.reason})`;
          list.appendChild(chip);
        });
        uWrap.appendChild(list);
        container.appendChild(uWrap);
      }
      return container;
    }
  },
  {
    id: "busFactor",
    label: "★保持者数(太字:満点)",
    render(){
      const container = document.createElement("div");

      const rows = OPERATION_ITEMS
        .filter(it => itemVisibleForFilter(it, analysisFilter))
        .map(it => {
          const { holders, relevantCount } = itemStarHolders(it, appState.selectedYear, appState.analysisPeriod);
          return { item: it, holders, relevantCount };
        })
        .filter(r => r.relevantCount > 0)
        .sort((a,b)=> (a.holders.length/a.relevantCount) - (b.holders.length/b.relevantCount));

      if(rows.length === 0){
        container.innerHTML += `<div class="empty">対象データがありません</div>`;
        return container;
      }
      rows.forEach(r=>{
        const catLabel = CATEGORIES.find(c=>c.id===r.item.categoryId)?.label ?? "";
        const pct = Math.round((r.holders.length / r.relevantCount) * 100);
        const isZero = r.holders.length === 0;
        const row = document.createElement("div");
        row.style.cssText = "display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:10px 4px;border-bottom:1px solid var(--line);";
        const left = document.createElement("div");
        const namesHTML = r.holders.map(h=>
          h.isPerfect
            ? `<span style="color:var(--gold);font-weight:800;">${esc(h.staff.name)}</span>`
            : `<span>${esc(h.staff.name)}</span>`
        ).join("、");
        left.innerHTML = `<div style="font-weight:800;font-size:13.5px;">${r.item.name} <span style="font-size:11px;color:var(--muted);font-weight:400;">(${catLabel})</span></div>` +
          (r.holders.length>0 ? `<div style="font-size:12px;color:var(--muted);margin-top:3px;">できる人:${namesHTML}</div>` : "");
        row.appendChild(left);
        const badge = document.createElement("span");
        badge.style.cssText = isZero
          ? "flex:none;font-size:11.5px;font-weight:800;padding:3px 10px;border-radius:20px;background:#FBE4E1;color:#B23A2E;white-space:nowrap;"
          : "flex:none;font-size:11.5px;font-weight:800;padding:3px 10px;border-radius:20px;background:var(--gray-bg);color:var(--gray-ink);white-space:nowrap;";
        badge.textContent = isZero ? `該当者なし(対象${r.relevantCount}人)` : `${r.holders.length}人 / 対象${r.relevantCount}人(${pct}%)`;
        row.appendChild(badge);
        container.appendChild(row);
      });
      return container;
    }
  },
];
const analysisOpenState = {}; // {[moduleId]: boolean} 未設定(undefined)は「開いている」扱い

export function renderAnalysis(){
  const wrap = document.createElement("div");
  const titleRow = document.createElement("div");
  titleRow.className = "title-row";
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = `データ分析(${appState.selectedYear}年度)`;
  titleRow.appendChild(h);

  const filterBtns = document.createElement("div");
  filterBtns.className = "btn-group";
  [{id:"all",label:"全て"},{id:"hall",label:"ホール"},{id:"kitchen",label:"キッチン"}].forEach(f=>{
    const b = document.createElement("button");
    b.textContent = f.label;
    b.className = analysisFilter===f.id ? "active" : "";
    b.onclick = ()=>{ analysisFilter = f.id; render(); };
    filterBtns.appendChild(b);
  });
  titleRow.appendChild(filterBtns);
  wrap.appendChild(titleRow);
  wrap.appendChild(renderPeriodButtons(appState.analysisPeriod, (p)=>{ appState.analysisPeriod = p; render(); }));

  ANALYSIS_MODULES.forEach(mod=>{
    const modCard = document.createElement("div");
    modCard.className = "card";
    const isOpen = analysisOpenState[mod.id] !== false;

    const modHeader = document.createElement("div");
    modHeader.style.cssText = "display:flex;align-items:flex-start;justify-content:space-between;gap:12px;cursor:pointer;";
    const modTitleBox = document.createElement("div");
    modTitleBox.innerHTML = `<div style="font-weight:800;font-size:14px;">${mod.label}</div>`;
    modHeader.appendChild(modTitleBox);
    const toggleBtn = document.createElement("button");
    toggleBtn.textContent = isOpen ? "閉じる" : "開く";
    toggleBtn.style.cssText = "background:transparent;border:1px solid var(--line);color:var(--muted);border-radius:20px;padding:5px 14px;font-size:11.5px;font-weight:700;cursor:pointer;font-family:inherit;flex:none;white-space:nowrap;";
    toggleBtn.onclick = (e)=>{ e.stopPropagation(); analysisOpenState[mod.id] = !isOpen; render(); };
    modHeader.appendChild(toggleBtn);
    modHeader.onclick = ()=>{ analysisOpenState[mod.id] = !isOpen; render(); };
    modCard.appendChild(modHeader);

    if(isOpen){
      const body = document.createElement("div");
      body.style.marginTop = "16px";
      body.appendChild(mod.render());
      modCard.appendChild(body);
    }
    wrap.appendChild(modCard);
  });

  return wrap;
}

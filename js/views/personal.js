/* ATS評価-個人の画面(紙の評価票と同じ形で4期間を横並びに表示・グラフ)(リファクタリング回4の15。2026-12-02 に js/main.js からそのまま移した。回4の25(2026-12-03)で、長い renderPersonal を画面の区切りごとの関数に分けた)。
   main.js とお互いに読み込み合っている。このファイルのいちばん外側(関数の外)では main.js の名前を使わない(読み込みの途中で、まだ用意できていないことがある)。
   変えたら、読み込んでいる所("personal.js?v=" で探す。main.js のことも、ほかの画面のファイルのこともある)をすべて同じ値に新しくし、読み込む側のファイルも変わったことになるので、その読み込み元の ?v= も同じように新しくする(最後は index.html と views/ の main.js?v=。"main.js?v=" で探す) */
import { CATEGORIES, PERIODS, periodName, periodFull, scoreClass, totalScore, emptyPeriods, computeTenureText, OPERATION_ITEMS, itemAppliesToStaff } from "../model.js?v=20261202f";
import { STORE_SHORT } from "../firebase.js?v=20261202d";
import { esc } from "../ui.js?v=20261202e";
import { appState } from "../app-state.js?v=20261202d";
import { renderPeriodButtons, render, buildStaffSearchInput, CAT_CLASS } from "../main.js?v=20261202i";

/* ============================== ATS評価-個人(紙の評価票と同じ形で、4期間を横並びに表示。閲覧専用) ============================== */
/* ---------- 個人タブ用:カテゴリ別達成率・店舗平均・SVGチャート ---------- */
function storeItemAvgPct(year, period, item){
  const relevantStaff = appState.state.staff.filter(s=>
    s.isEvaluatee && s.status==="active" && s.yearData[year] && itemAppliesToStaff(item, s)
  );
  if(relevantStaff.length===0) return 0;
  const sum = relevantStaff.reduce((acc,s)=> acc + ((s.yearData[year][period].scores[item.name] ?? 0) / item.max * 100), 0);
  return Math.round(sum / relevantStaff.length);
}
function storeAverageTotal(year, period){
  const activeStaff = appState.state.staff.filter(s=>s.isEvaluatee && s.status==="active" && s.yearData[year]);
  if(activeStaff.length===0) return 0;
  const sum = activeStaff.reduce((acc,s)=> acc + totalScore(s.yearData[year][period]), 0);
  return Math.round((sum / activeStaff.length) * 10) / 10;
}

function buildLineChartSVG(labels, seriesIndividual, seriesAvg, maxVal){
  const width=520, height=200, pad={top:16,right:16,bottom:26,left:30};
  const plotW = width-pad.left-pad.right, plotH = height-pad.top-pad.bottom;
  const n = labels.length;
  const xFor = i => pad.left + (n<=1?0:(plotW*i/(n-1)));
  const yFor = v => pad.top + plotH - (plotH * Math.max(0,Math.min(maxVal,v))/Math.max(1,maxVal));
  const grid = [0,0.5,1].map(f=>{
    const y = pad.top + plotH*(1-f);
    const val = Math.round(maxVal*f);
    return `<line x1="${pad.left}" y1="${y}" x2="${width-pad.right}" y2="${y}" stroke="#E7DFD2" stroke-width="1"/><text x="${pad.left-6}" y="${y+3}" font-size="9" fill="#8A7F72" text-anchor="end">${val}</text>`;
  }).join("");
  const xLabels = labels.map((l,i)=>`<text x="${xFor(i)}" y="${height-8}" font-size="10" fill="#2B2420" text-anchor="middle">${l}</text>`).join("");
  const pathFor = series => series.map((v,i)=> `${i===0?"M":"L"} ${xFor(i)} ${yFor(v)}`).join(" ");
  const dotsFor = (series,color) => series.map((v,i)=> `<circle cx="${xFor(i)}" cy="${yFor(v)}" r="3.5" fill="${color}"/>`).join("");
  const avgPart = seriesAvg ? `<path d="${pathFor(seriesAvg)}" fill="none" stroke="#8A7F72" stroke-width="2" stroke-dasharray="4,3"/>${dotsFor(seriesAvg,"#8A7F72")}` : "";
  const indPart = `<path d="${pathFor(seriesIndividual)}" fill="none" stroke="#C1531B" stroke-width="2.5"/>${dotsFor(seriesIndividual,"#C1531B")}`;
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:520px;display:block;">${grid}${xLabels}${avgPart}${indPart}</svg>`;
}
function buildPersonalRadarSVG(labels, individualPct, avgPct){
  const width=460, height=400, center={x:width/2, y:height/2}, radius=130;
  const n = labels.length;
  const angleStep = (2*Math.PI)/n;
  const pointFor = (val,i) => {
    const r = radius*(Math.max(0,Math.min(100,val))/100);
    const angle = -Math.PI/2 + i*angleStep;
    return [center.x + r*Math.cos(angle), center.y + r*Math.sin(angle)];
  };
  const polyStr = pts => pts.map(p=>p.join(",")).join(" ");
  const rings = [20,40,60,80,100].map(level=>{
    const pts = labels.map((_,i)=> pointFor(level,i));
    return `<polygon points="${polyStr(pts)}" fill="none" stroke="#E7DFD2" stroke-width="1"/>`;
  }).join("");
  const axisLines = labels.map((_,i)=>{
    const [x,y] = pointFor(100,i);
    return `<line x1="${center.x}" y1="${center.y}" x2="${x}" y2="${y}" stroke="#E7DFD2" stroke-width="1"/>`;
  }).join("");
  const textLabels = labels.map((lb,i)=>{
    const angle = -Math.PI/2 + i*angleStep;
    const lx = center.x + (radius+20)*Math.cos(angle);
    const ly = center.y + (radius+20)*Math.sin(angle);
    let anchor = "middle";
    if(Math.cos(angle) > 0.15) anchor = "start";
    else if(Math.cos(angle) < -0.15) anchor = "end";
    return `<text x="${lx}" y="${ly}" font-size="9.5" font-weight="700" fill="#2B2420" text-anchor="${anchor}" dominant-baseline="middle">${lb}</text>`;
  }).join("");
  const avgPts = labels.map((_,i)=> pointFor(avgPct[i],i));
  const indPts = labels.map((_,i)=> pointFor(individualPct[i],i));
  const avgPoly = `<polygon points="${polyStr(avgPts)}" fill="none" stroke="#8A7F72" stroke-width="2" stroke-dasharray="4,3"/>`;
  const indPoly = `<polygon points="${polyStr(indPts)}" fill="#C1531B" fill-opacity="0.22" stroke="#C1531B" stroke-width="2.5"/>`;
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" style="max-width:460px;display:block;margin:0 auto;">${rings}${axisLines}${avgPoly}${indPoly}${textLabels}</svg>`;
}

/* 画面全体の組み立て(回4の25(2026-12-03)で、長かったこの関数を、画面の区切りごとの関数に分けた。動きは変えていない) */
export function renderPersonal(){
  const wrap = document.createElement("div");
  const h = document.createElement("h2");
  h.className = "title";
  h.textContent = `ATS評価-個人(${appState.selectedYear}年度)`;
  wrap.appendChild(h);

  const card = document.createElement("div");
  card.className = "card no-print";
  const visibleStaff = appState.state.staff.filter(s => s.isEvaluatee && (appState.entryShowInactive || s.status==="active"));
  if(!appState.entrySelectedId || !visibleStaff.some(s=>s.id===appState.entrySelectedId)) appState.entrySelectedId = visibleStaff[0]?.id;
  card.appendChild(buildStaffPicker(visibleStaff));
  wrap.appendChild(card);

  const staffObj = appState.state.staff.find(s=>s.id===appState.entrySelectedId);
  if(!staffObj){ return wrap; }
  if(!staffObj.yearData[appState.selectedYear]) staffObj.yearData[appState.selectedYear] = emptyPeriods();

  wrap.appendChild(buildReportCard(staffObj));
  wrap.appendChild(buildChartCard(staffObj));
  return wrap;
}

/* 対象スタッフの検索欄と「印刷 / PDF保存」 */
function buildStaffPicker(visibleStaff){
  const picker = document.createElement("div");
  picker.className = "staff-picker";
  picker.innerHTML = `<label>対象スタッフ</label>`;
  const pickerRow = document.createElement("div");
  pickerRow.style.cssText = "display:flex;gap:10px;align-items:center;";
  pickerRow.appendChild(buildStaffSearchInput(visibleStaff, appState.entrySelectedId, (id)=>{ appState.entrySelectedId = id; render(); }));
  const printBtn = document.createElement("button");
  printBtn.className = "ghost";
  printBtn.textContent = "印刷 / PDF保存";
  printBtn.style.flex = "none";
  printBtn.onclick = ()=> window.print();
  pickerRow.appendChild(printBtn);
  picker.appendChild(pickerRow);
  return picker;
}

/* 評価票のカード(社員CDなどの行・4期間の点数表・4期間のコメント) */
function buildReportCard(staffObj){
  const reportCard = document.createElement("div");
  reportCard.className = "card";

  const meta = document.createElement("div");
  meta.className = "meta-row";
  meta.innerHTML = `
    <span>社員CD: <strong>${esc(staffObj.code)}</strong></span>
    <span>雇用区分: <strong>${esc(staffObj.employType)}</strong></span>
    <span>所属: <strong>${esc(staffObj.affiliation)}</strong></span>
    <span>勤続: <strong>${computeTenureText(staffObj.hireDate)}</strong></span>
  `;
  reportCard.appendChild(meta);
  reportCard.appendChild(buildReportTable(staffObj));

  const commentWrap = document.createElement("div");
  commentWrap.style.cssText = "margin-top:18px;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;";
  PERIODS.forEach(p=>{
    const pd = staffObj.yearData[appState.selectedYear][p];
    const box = document.createElement("div");
    box.style.cssText = "background:var(--cream);border:1px solid var(--line);border-radius:8px;padding:10px 12px;";
    box.innerHTML = `<div style="font-size:11.5px;font-weight:800;color:var(--muted);margin-bottom:4px;">${periodName(p)}のコメント</div><div style="font-size:13px;white-space:pre-wrap;">${pd.comment ? esc(pd.comment) : '<span style="color:var(--muted);">(なし)</span>'}</div>`;
    commentWrap.appendChild(box);
  });
  reportCard.appendChild(commentWrap);
  return reportCard;
}

/* 4期間の点数表(項目ごとの行と、加点・合計点数・評価者・状態の行) */
function buildReportTable(staffObj){
  const tableWrap = document.createElement("div");
  tableWrap.className = "table-wrap";
  const table = document.createElement("table");
  table.className = "pcard-table";

  const thead = document.createElement("thead");
  const headRow = document.createElement("tr");
  headRow.innerHTML = `<th class="cat-col-head"></th><th class="item-col-head">評価内容</th>` + PERIODS.map(p=>`<th title="${periodFull(p)}">${periodName(p)}</th>`).join("");
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  CATEGORIES.forEach(cat=>{
    cat.items.forEach((it, idx)=>{
      const tr = document.createElement("tr");
      if(idx===0){
        const catTd = document.createElement("td");
        catTd.className = "cat-col " + CAT_CLASS[cat.id];
        catTd.rowSpan = cat.items.length;
        catTd.textContent = cat.label;
        tr.appendChild(catTd);
      }
      const nameTd = document.createElement("td");
      nameTd.className = "item-col";
      nameTd.textContent = it.name;
      tr.appendChild(nameTd);
      PERIODS.forEach(p=>{
        const pd = staffObj.yearData[appState.selectedYear][p];
        const v = pd.scores[it.name] ?? 0;
        const cls = scoreClass(v, it.max);
        const td = document.createElement("td");
        td.innerHTML = `<span class="pcard-score ${cls}">${v}</span>`;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  });

  const summaryRows = [
    { label:"加点", render: pd => `<strong>${pd.bonus ?? 0}</strong>` },
    { label:"合計点数", render: pd => pd.exempt ? `<span style="color:var(--gray-ink);">対象外</span>` : `<strong style="color:var(--ember-dark);">${totalScore(pd)}</strong>` },
    { label:"評価者", render: pd => pd.evaluator || `<span style="color:var(--muted);">-</span>` },
    { label:"状態", render: pd => pd.confirmed
        ? `<span class="aff-chip" style="background:var(--green-bg);color:var(--green);">確定</span>`
        : `<span class="aff-chip" style="background:var(--gray-bg);color:var(--gray-ink);">未確定</span>` },
  ];
  summaryRows.forEach(row=>{
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="2" style="background:var(--cream);font-weight:800;text-align:left;padding-left:12px;">${row.label}</td>` +
      PERIODS.map(p=>`<td>${row.render(staffObj.yearData[appState.selectedYear][p])}</td>`).join("");
    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  tableWrap.appendChild(table);
  return tableWrap;
}

/* 推移グラフ + 店舗平均とのレーダーチャート比較 */
function buildChartCard(staffObj){
  const chartCard = document.createElement("div");
  chartCard.className = "card";
  chartCard.innerHTML = `<div style="font-weight:800;font-size:15px;margin-bottom:14px;">評価の推移と${STORE_SHORT}平均との比較</div>`;

  const chartGrid = document.createElement("div");
  chartGrid.className = "chart-grid";
  chartGrid.style.cssText = "display:grid;grid-template-columns:1.3fr 1fr;gap:24px;";
  chartGrid.appendChild(buildTotalLineBox(staffObj));
  chartGrid.appendChild(buildRadarBox(staffObj));

  chartCard.appendChild(chartGrid);
  return chartCard;
}

/* 左:合計点数の推移(4期間・店舗平均との比較) */
function buildTotalLineBox(staffObj){
  const lineBox = document.createElement("div");
  const lineTitle = document.createElement("div");
  lineTitle.style.cssText = "font-size:12.5px;font-weight:700;color:var(--muted);margin-bottom:8px;";
  lineTitle.textContent = "合計点数の推移(実線:本人 ・ 点線:店舗平均)";
  lineBox.appendChild(lineTitle);
  const indTotals = PERIODS.map(p => totalScore(staffObj.yearData[appState.selectedYear][p]));
  const avgTotals = PERIODS.map(p => storeAverageTotal(appState.selectedYear, p));
  const lineMax = Math.max(5, Math.ceil(Math.max(...indTotals, ...avgTotals, 5) / 5) * 5);
  const lineSvgWrap = document.createElement("div");
  lineSvgWrap.innerHTML = buildLineChartSVG(PERIODS.map(periodName), indTotals, avgTotals, lineMax);
  lineBox.appendChild(lineSvgWrap);
  return lineBox;
}

/* 右:オペレーション15項目(①キッチン②ホール③特殊技能)のレーダーチャート */
function buildRadarBox(staffObj){
  const radarBox = document.createElement("div");
  const radarPeriodRow = renderPeriodButtons(appState.personalChartPeriod, (p)=>{ appState.personalChartPeriod = p; render(); });
  radarPeriodRow.style.marginBottom = "6px";
  radarBox.appendChild(radarPeriodRow);
  const itemLabels = OPERATION_ITEMS.map(it=>it.name);
  const periodScores = staffObj.yearData[appState.selectedYear][appState.personalChartPeriod].scores;
  const indPct = OPERATION_ITEMS.map(it=> Math.round((periodScores[it.name] ?? 0) / it.max * 100));
  const avgPct = OPERATION_ITEMS.map(it=> storeItemAvgPct(appState.selectedYear, appState.personalChartPeriod, it));
  const radarSvgWrap = document.createElement("div");
  radarSvgWrap.innerHTML = buildPersonalRadarSVG(itemLabels, indPct, avgPct);
  radarBox.appendChild(radarSvgWrap);
  const radarLegend = document.createElement("div");
  radarLegend.style.cssText = "display:flex;gap:16px;justify-content:center;margin-top:4px;font-size:11.5px;color:var(--muted);flex-wrap:wrap;";
  radarLegend.innerHTML = `
    <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:12px;height:12px;background:var(--ember);border-radius:3px;display:inline-block;"></span>${esc(staffObj.name)}</span>
    <span style="display:inline-flex;align-items:center;gap:6px;"><span style="width:16px;height:0;border-top:2px dashed var(--muted);display:inline-block;"></span>${STORE_SHORT}平均</span>
  `;
  radarBox.appendChild(radarLegend);
  return radarBox;
}

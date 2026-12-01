// js/model.js(計算の部分)のテスト。ブラウザもデータベースも使わない。
// 使い方(ATSスタッフ評価システム のフォルダで):node --test tests/model.test.mjs
// 中の名前・データはすべて架空のもの。実際のスタッフの情報は入れない。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CATEGORIES, ALL_ITEMS, PERIODS, periodName, periodFull, scoreClass, starCount, totalScore, formatTotal,
  emptyScores, emptyPeriods, jstParts, periodEndDate, isBeforeHire, sameVal, merge3, mergeHistoryForSave,
  csvEscape, affiliationMatches, categoryPct, OPERATION_ITEMS, itemAppliesToStaff, personalAchievementPct,
  isValidShiftDate, timeStrToMinutes, hourLabel, importHeaderKey, toHalfDigits, importEmployType,
  importAffiliation, importDate,
  profileOf, toRecord, fromRecord, staffOrder, entriesOf, staffArrayFromMap, migrateStaffObj, defaultCoreState,
  normalizeLegacyStaff,
} from "../js/model.js";

test("評価項目は5分類・25項目、評価時期は4つ", () => {
  assert.equal(CATEGORIES.length, 5);
  assert.equal(ALL_ITEMS.length, 25);
  assert.equal(OPERATION_ITEMS.length, 15);
  assert.deepEqual(PERIODS, ["4月", "7月", "10月", "1月"]);
  assert.equal(periodName("4月"), "5月評価");
  assert.equal(periodFull("1月"), "2月評価(11〜1月分)");
  assert.equal(periodName(""), "-");
});

test("点数の色分けと★の数", () => {
  assert.equal(scoreClass(4, 4), "perfect");
  assert.equal(scoreClass(3, 4), "ready");
  assert.equal(scoreClass(1, 4), "mid");
  assert.equal(scoreClass(0, 4), "low");
  assert.equal(scoreClass(1, 1), "perfect");
  const s = emptyScores();
  assert.equal(starCount(s), 0);
  s["洗い場"] = 3;      // 満点4なので3で★
  s["遅刻・欠勤"] = 1;  // 満点1なので1で★
  s["サラキ"] = 2;      // ★にならない
  assert.equal(starCount(s), 2);
  assert.equal(totalScore({ scores: s, bonus: 1 }), 3);
  assert.equal(formatTotal({ scores: s, bonus: 1, exempt: true }), "対象外");
});

test("空の評価データは4時期ぶんあり、点数はすべて0", () => {
  const p = emptyPeriods();
  assert.deepEqual(Object.keys(p), PERIODS);
  assert.ok(Object.values(p["7月"].scores).every(v => v === 0));
  assert.equal(p["7月"].confirmed, false);
});

test("日本時間の日付と時刻(世界標準時の15:00は日本時間の翌0:00)", () => {
  assert.deepEqual(jstParts(new Date("2026-12-01T15:00:00Z")), { date: "2026-12-02", time: "000000" });
  assert.deepEqual(jstParts(new Date("2026-12-01T14:59:59Z")), { date: "2026-12-01", time: "235959" });
});

test("評価時期の最終日と、入社前かどうか", () => {
  assert.equal(periodEndDate("2026", "4月"), "2026-04-30");
  assert.equal(periodEndDate("2026", "1月"), "2027-01-31");
  assert.equal(isBeforeHire("2026-05-01", "2026", "4月"), true);
  assert.equal(isBeforeHire("2026-04-30", "2026", "4月"), false);
  assert.equal(isBeforeHire("", "2026", "4月"), false);
});

test("3-wayマージ:別々の項目の変更はどちらも残る", () => {
  const base = { a: 1, b: 1 };
  assert.deepEqual(merge3(base, { a: 2, b: 1 }, { a: 1, b: 3 }), { a: 2, b: 3 });
  // この端末が変えていなければ最新を使う
  assert.deepEqual(merge3(base, base, { a: 5, b: 1 }), { a: 5, b: 1 });
  // 同じ項目を両方が変えたら、今保存しようとしている側
  assert.deepEqual(merge3(base, { a: 2, b: 1 }, { a: 9, b: 1 }), { a: 2, b: 1 });
  // キーの順番が違っても同じ値
  assert.ok(sameVal({ x: 1, y: [1, 2] }, { y: [1, 2], x: 1 }));
});

test("3-wayマージ:id付きの配列は追加・削除を両方の端末ぶん反映する", () => {
  const base = [{ id: "n1", t: "a" }, { id: "n2", t: "b" }];
  const local = [{ id: "n1", t: "a" }, { id: "n3", t: "c" }];   // n2 を消し、n3 を足した
  const latest = [{ id: "n1", t: "a" }, { id: "n2", t: "b" }, { id: "n4", t: "d" }]; // 相手が n4 を足した
  assert.deepEqual(merge3(base, local, latest).map(x => x.id), ["n1", "n4", "n3"]);
});

test("変更履歴の合成:自分の追加は足し、自分の削除は消し、新しい順に並べる", () => {
  const base = [{ id: "h1", ts: "2026-01-01" }];
  const local = [{ id: "h1", ts: "2026-01-01" }, { id: "h2", ts: "2026-01-03" }];
  const latest = [{ id: "h1", ts: "2026-01-01" }, { id: "h3", ts: "2026-01-02" }];
  assert.deepEqual(mergeHistoryForSave(latest, local, base).map(h => h.id), ["h2", "h3", "h1"]);
  assert.deepEqual(mergeHistoryForSave(latest, [], base).map(h => h.id), ["h3"]);
});

test("CSV の書き出しと所属の絞り込み", () => {
  assert.equal(csvEscape("a,b"), '"a,b"');
  assert.equal(csvEscape('a"b'), '"a""b"');
  assert.equal(csvEscape(null), "");
  assert.equal(affiliationMatches("両方", "hall"), true);
  assert.equal(affiliationMatches("キッチン", "hall"), false);
});

test("達成率:所属と社員専用の項目を考える", () => {
  const meat = ALL_ITEMS.find(it => it.name === "肉カット");
  assert.equal(itemAppliesToStaff(meat, { employType: "アルバイト", affiliation: "両方" }), false);
  assert.equal(itemAppliesToStaff(meat, { employType: "社員", affiliation: "ホール" }), true);
  const scores = emptyScores();
  CATEGORIES[1].items.forEach(it => { scores[it.name] = it.max; }); // ホールをすべて満点
  assert.equal(categoryPct(scores, CATEGORIES[1]), 100);
  // ホールのアルバイト:ホール5項目+特殊技能4項目(肉カットを除く)=9項目のうち5項目が満点
  assert.equal(personalAchievementPct({ employType: "アルバイト", affiliation: "ホール" }, scores), 55.6);
});

test("シフトの日付と時刻", () => {
  assert.equal(isValidShiftDate("2026-12-02"), true);
  assert.equal(isValidShiftDate(""), false);
  assert.equal(timeStrToMinutes("09:30"), 570);
  assert.equal(timeStrToMinutes("01:00(翌)"), 1500);
  assert.equal(timeStrToMinutes("9:30"), null);
  assert.equal(hourLabel(25), "1時台(翌)");
  assert.equal(hourLabel(17), "17時台");
});

test("スタッフ名簿の取り込みの変換", () => {
  assert.equal(importHeaderKey("社員名(しゃいんめい)"), "name");
  assert.equal(importHeaderKey("社員CD"), "code");
  assert.equal(importHeaderKey("備考"), null);
  assert.equal(toHalfDigits("２０２３"), "2023");
  assert.equal(importEmployType("アルバイト(学生)"), "アルバイト");
  assert.equal(importEmployType("派遣"), null);
  assert.equal(importAffiliation("2刀流"), "両方");
  assert.equal(importAffiliation("ホール"), "ホール");
  assert.equal(importAffiliation("事務"), null);
  assert.deepEqual(importDate("2023/4/1"), { ok: true, value: "2023-04-01" });
  assert.deepEqual(importDate("２０２３年４月１日"), { ok: true, value: "2023-04-01" });
  assert.deepEqual(importDate(45017), { ok: true, value: "2023-04-01" }); // Excel の日付
  assert.deepEqual(importDate(""), { ok: true, value: null });
  assert.deepEqual(importDate("2023/2/30"), { ok: false });
  assert.deepEqual(importDate("1900/1/1"), { ok: false });
});

// ---- 回3 で足した、保存の形との変換と読み込み時の補完 ----
test("Realtime Database が配列で返したデータも {キー: 値} として扱う", () => {
  assert.deepEqual(entriesOf([null, { a: 1 }, undefined, { b: 2 }]), [["1", { a: 1 }], ["3", { b: 2 }]]);
  assert.deepEqual(entriesOf({ x: 1 }), [["x", 1]]);
  assert.deepEqual(entriesOf(null), []);
});

test("スタッフ1人分を保存の形に変えて、元に戻せる", () => {
  const st = { id: "7", name: "架空 太郎", code: "900007", yearData: { "2026": { "4月": { bonus: 1 } } },
    growthNotes: [{ id: "n2", ts: "2026-02-01", text: "後" }, { id: "n1", ts: "2026-01-01", text: "先" }] };
  const rec = toRecord(st);
  assert.deepEqual(rec.profile, { id: "7", name: "架空 太郎", code: "900007" }); // 評価とメモはプロフィールに入れない
  assert.deepEqual(Object.keys(rec.growthNotes).sort(), ["n1", "n2"]);
  const back = fromRecord("7", rec);
  assert.deepEqual(back.growthNotes.map(n => n.id), ["n1", "n2"]); // メモは古い順
  assert.deepEqual(back.yearData, st.yearData);
  assert.deepEqual(profileOf(back), rec.profile);
  // プロフィールに id が無い古いデータは、保存場所のキーを id にする
  assert.equal(fromRecord("12", { profile: { name: "架空" } }).id, "12");
});

test("全員分を並び順(order)の順にし、受け取ったデータとは別のものにする", () => {
  const map = { "2": { profile: { id: "2", order: 1 } }, "1": { profile: { id: "1", order: 0 } }, "3": { profile: { id: "3" } } };
  const arr = staffArrayFromMap(map);
  assert.deepEqual(arr.map(s => s.id), ["1", "2", "3"]); // order の無い人は最後
  arr[0].order = 99;
  assert.equal(map["1"].profile.order, 0);
  assert.ok(staffOrder({ id: "a", order: 2 }, { id: "b", order: 1 }) > 0);
});

test("読み込み時の補完:社員CDの文字列化、在籍の状態、入社前の期間の自動の対象外", () => {
  const st = migrateStaffObj({ id: "5", code: 900005, active: false, employType: "アルバイト", hireDate: "2026-06-01",
    yearData: { "2026": { "4月": { scores: null }, "7月": {} } } });
  assert.equal(st.code, "900005");
  assert.equal(st.status, "resigned");
  assert.equal(st.isEvaluatee, true);
  assert.equal(st.isAdmin, false);
  assert.deepEqual(st.growthNotes, []);
  const apr = st.yearData["2026"]["4月"], jul = st.yearData["2026"]["7月"];
  assert.equal(apr.exempt, true);      // 2〜4月分は入社前
  assert.equal(apr.exemptAuto, true);
  assert.equal(jul.exempt, false);     // 5〜7月分は入社後
  assert.equal(Object.keys(apr.scores).length, 25);
  // 入社日を前に直すと、自動で付けた対象外は外れる
  st.hireDate = "2026-01-01";
  migrateStaffObj(st);
  assert.equal(apr.exempt, false);
  assert.equal(apr.exemptAuto, undefined);
  // 社員は評価の対象外で、管理者になる
  const emp = migrateStaffObj({ id: "6", employType: "社員" });
  assert.equal(emp.isEvaluatee, false);
  assert.equal(emp.isAdmin, true);
});

test("新しい店舗の初期データは、システム管理者1人と今の年度", () => {
  const s = defaultCoreState();
  assert.equal(s.staff.length, 1);
  assert.equal(s.staff[0].isSystemAdmin, true);
  assert.equal(s.years.length, 1);
  assert.deepEqual(Object.keys(s.staff[0].yearData), s.years);
});

test("旧形式のメモに、id・時刻・書き手の社員CDを補う", () => {
  const legacy = [{ id: "1", name: "架空 一郎", code: "900001", growthNotes: [{ author: "架空 二郎", text: 5 }] },
                  { id: "2", name: "架空 二郎", code: 900002, growthNotes: [] }, null];
  const out = normalizeLegacyStaff(legacy);
  assert.equal(out.length, 2);
  const note = out[0].growthNotes[0];
  assert.equal(note.id, "n-mig-1-0");
  assert.equal(note.ts, new Date(0).toISOString());
  assert.equal(note.text, "5");
  assert.equal(note.authorCode, "900002");
  assert.equal(legacy[0].growthNotes[0].id, undefined); // 元のデータは書き換えない
});

test("書き手の社員CDは、同じ名前が2人いるときは補わず、すでにあるものは変えない", () => {
  const legacy = [{ id: "1", name: "架空 一郎", code: "900001", growthNotes: [
    { id: "a", ts: "2026-01-01", text: "x", author: "架空 同名" },
    { id: "b", ts: "2026-01-02", text: "y", author: "架空 二郎", authorCode: "999999" },
  ] }];
  // 同じ名前の人は、2つ目の引数(今のスタッフなど、名前を探す相手)にいても数える
  const others = [{ id: "8", name: "架空 同名", code: "900008" }, { id: "9", name: "架空 同名", code: "900009" },
                  { id: "2", name: "架空 二郎", code: "900002" }];
  const [st] = normalizeLegacyStaff(legacy, others);
  assert.equal(st.growthNotes[0].authorCode, undefined);
  assert.equal(st.growthNotes[1].authorCode, "999999");
  // 2つ目の引数にだけいる人も、1人なら補う
  const [st2] = normalizeLegacyStaff([{ id: "3", name: "架空 三郎", growthNotes: [{ id: "c", author: "架空 二郎" }] }], others);
  assert.equal(st2.growthNotes[0].authorCode, "900002");
});

test("手で付けた評価の対象外は、入社日を直しても外れない", () => {
  const st = migrateStaffObj({ id: "4", employType: "パート", hireDate: "2026-01-01",
    yearData: { "2026": { "4月": { exempt: true } } } });
  assert.equal(st.yearData["2026"]["4月"].exempt, true);
  assert.equal(st.yearData["2026"]["4月"].exemptAuto, undefined);
});

/* Firebase の初期化・エミュレーターの切り替え・店舗の設定・ログインの形(リファクタリング回3。2026-12-02 に index.html からそのまま移した)。
   本番の Firebase の設定はここにある(ブラウザに配られる前提の値。データの保護は Realtime Database のセキュリティルールに、ログインまわりは Authentication の設定による)。
   このファイルを読み込むところは、すべて同じ ?v= を付ける(違うと別のファイルとして2回読み込まれる。エミュレーターでは2回目の接続の切り替えで
   「Cannot call useEmulator() after instance has already been initialized」になって止まることを 2026-12-02 に確認。本番での動きは未確認)。
   変えたら、このファイルを読み込んでいるすべてのファイル("firebase.js?v=" で探す。js/ と js/views/)の ?v= を同じ値に新しくし、読み込む側も変わったことになるので、その読み込み元の ?v= も順に上げる */
import { connectAuthEmulator, getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { connectDatabaseEmulator, getDatabase } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";

/* ==============================================================
   会社用(赤門)本番接続。akamo-staff-management プロジェクトに接続。
   凱旋門店舗のホール運営システムとは別データ(ATS評価専用パス)を使う。
   ============================================================== */
export const firebaseConfig = {
  apiKey: "AIzaSyDzUmUoZsTpV8PlTU-qRyDiByOImpOc_Kk",
  authDomain: "akamo-staff-management.firebaseapp.com",
  databaseURL: "https://akamo-staff-management-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "akamo-staff-management",
  storageBucket: "akamo-staff-management.firebasestorage.app",
  messagingSenderId: "249759074777",
  appId: "1:249759074777:web:4b9b5332d22dae182bf1c8"
};
/* 開発用:手元(localhost)で ?emulator=1 を付けて開いたときだけ、Firebaseエミュレーター(本番とは無関係の架空のプロジェクト)に接続する。
   公開中のページ(github.io)では、この切り替えは働かない */
export const USE_EMULATOR = ["localhost","127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).get("emulator") === "1";
export const fbApp = initializeApp(USE_EMULATOR
  ? { apiKey:"fake-key", authDomain:"demo-ats.firebaseapp.com", databaseURL:"https://demo-ats-default-rtdb.firebaseio.com", projectId:"demo-ats" }
  : firebaseConfig);
export const db = getDatabase(fbApp);
if(USE_EMULATOR) connectDatabaseEmulator(db, "127.0.0.1", 9000);
/* ==============================================================
   店舗展開用の設定値。新しい店舗にこのファイルをコピーする時は、
   DEFAULT_STORE_ID をその店舗のIDに変更するだけでよい(他の行は触らない)。
   ここを変え忘れると、他店舗のデータと同じ場所に保存されてしまい、
   データが混ざる重大な事故につながるので、必ず店舗ごとに固有の値にすること。
   (?store=xxx というURLパラメータでも上書きできる。今は村上店を ?store=murakami で開いている)
   ============================================================== */
export const DEFAULT_STORE_ID = "gaisenmon"; // ← 千葉NT店。他店舗にコピーする時はここだけ変更する
export const STORE_ID = new URLSearchParams(window.location.search).get("store") || DEFAULT_STORE_ID;
/* 画面に出す店舗名。店舗を増やすときはここに1行足す(載っていない店舗はIDをそのまま表示) */
export const STORE_INFO = {
  gaisenmon: { name:"凱旋門千葉NT店", short:"千葉NT店" },
  murakami:  { name:"凱旋門村上店",   short:"村上店" },
  takeishi:  { name:"凱旋門武石店",   short:"武石店" },
  midori:    { name:"凱旋門八千代緑が丘店", short:"緑が丘店" },
};
export const STORE_NAME  = STORE_INFO[STORE_ID]?.name  || STORE_ID;
export const STORE_SHORT = STORE_INFO[STORE_ID]?.short || "店舗";
export const auth = getAuth(fbApp);
if(USE_EMULATOR) connectAuthEmulator(auth, "http://127.0.0.1:9099", {disableWarnings:true});
export const LOGIN_DOMAIN = "gaisenmon.local";
export function codeToEmail(code){ return `${code.trim()}@${LOGIN_DOMAIN}`; }

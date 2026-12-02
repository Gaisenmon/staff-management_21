/* 画面・保存・権限の判定で共有する、書き換えられる値の入れ物(リファクタリング回3の後半・回4の準備。2026-12-02)。
   別のファイルからは、ほかのファイルのトップレベルの変数を書き換えられない(ES modules の決まり)ため、
   複数のファイルから書き換える値は、ここの appState に入れて appState.state のように読み書きする。
   初めの値と説明は、index.html にあった宣言(let)をそのまま移した。
   (名前を app にしなかったのは、main.js(もとは index.html)のログイン画面の処理に、画面の要素を指す const app があるため)
   変えたら、読み込んでいるすべてのファイルの ?v= を新しくする */
export const appState = {
  state: null,
  editingForm: false,
  stateLoaded: false,
  historyLoaded: false,
  firstLoadDone: false,
  /* 削除したスタッフの記録(stores/.../ats/deletedStaff)。本体とは別の場所に置くので、
     古い版のアプリを開いたままの端末が保存しても消えない。ここに載っている人は、
     本体のデータに残っていても(=古い端末が書き戻しても)表示・保存の対象から外す。 */
  deletedStaffIds: new Set(),
  reloadStateFromServer: async ()=>{},
  /* 直近にサーバーから受け取った状態(=自分がまだ書き込んでいない基準点)。
     これと今の手元の state を比べることで「自分が実際に何を触ったか」を判定する。 */
  lastServerCore: null, // {staff, years} の基準点
  lastServerHistory: null, // history配列の基準点
  serverMetaYears: [],
  serverDefaultPeriod: null, // 管理者の端末が決めた「初期表示の時期」(meta/defaultPeriod)。一般スタッフの端末はこれを使う // サーバー上の年度一覧(読み込み時の補完=空なら初期年度を足す処理をかける前の値。年度を保存するかの判定に使う)
  currentPersonName: null,
  accessInfo: null,
  unsaved: false,
  dirtyGen: 0,
  /* 画面の選択状態(リファクタリング回4の準備。2026-12-02)。年度・開いているタブ・各画面で選んでいる時期や人など、
     複数の画面から書き換えたり読んだりする値。画面を別のファイルに分けたあとも同じ値を使えるように、ここに入れた */
  selectedYear: null,
  leaveGuard: null, // 今の画面の {save(), discard()}。各画面の描画時に設定される
  activeTab: "home",
  homePeriod: null, // ホーム画面用(初回ロード時に自動設定)
  dashboardPeriod: null, // 4月 | 7月 | 10月 | 1月 (初回ロード時に「直近で経過した時期」を自動設定)
  entrySelectedId: null,
  entryShowInactive: false,
  entrySelectedPeriod: null, // 初回ロード時に自動設定
  personalChartPeriod: null, // ATS評価-個人のレーダーチャート用(初回ロード時に自動設定)
  nineboxPeriod: null, // 9BOXマップ用(初回ロード時に自動設定)
  myPagePeriod: null, // マイページ用(初回ロード時に自動設定)
  mySelfPeriod: null, // 自己評価・目標設定用(初回ロード時に自動設定)
  mySelfStep: 0, // 自己評価の今の手順(CATEGORIES の番号)。評価時期を変えたり、ホーム・マイページから入ったときは最初に戻す
  goalTrainingPeriod: null, // 目標・教育タブ用(初回ロード時に自動設定)
  shiftDateListCache: null, // 取り込み済みの日付一覧(配列)。未取得ならnull
};

/* 画面・保存・権限の判定で共有する、書き換えられる値の入れ物(リファクタリング回3の後半。2026-12-02)。
   別のファイルからは、ほかのファイルのトップレベルの変数を書き換えられない(ES modules の決まり)ため、
   複数のファイルから書き換える値は、ここの appState に入れて appState.state のように読み書きする。
   初めの値と説明は、index.html にあった宣言(let)をそのまま移した。
   (名前を app にしなかったのは、index.html のログイン画面の処理に、画面の要素を指す const app があるため)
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
};

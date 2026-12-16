// 金券（L-Connec+）でアプリの中で使う形。L-Connec+ の API（src/server/lconnect/。デモは見本）から読んだら、この形に直してから渡す。
// 日付は 'YYYY-MM-DD'、日時は 'YYYY-MM-DD HH:MM'（日本時間）、金額は円の整数。

/** 社員（金券をわたす相手・申請者・承認者）。id は L-Connec+ の社員番号（bs） */
export type VoucherPerson = { id: string; name: string; dept: string };

/**
 * 社員の等級（被配分者の配分金額を、等級で振り分けるのに使う）。label は給与明細と同じ書き方（「SC3」）。
 * tier は段（AW 1・OD 2・SC 3・SI 4・SP 5・SA 6・IA 7。同じ段に別の名前の等級もある）。段のない等級（SCR など）は null。
 * level は段の中の号（数が大きいほど上。ないときは 0）
 */
export type VoucherRank = { label: string; tier: number | null; level: number };

/**
 * 被配分者をまとめて選ぶ組織の単位（EZCraft の組織の本部・ブロック・チーム）。
 * memberIds は、その組織と、その下の組織に属する人の社員番号（ブロックなら、ブロックに直接属する人と、下のチームの人）
 */
export type VoucherUnit = { id: string; name: string; kind: '本部' | 'ブロック' | 'チーム'; memberIds: string[] };

/** 有効期限ごとの金券の束（L-Connec+ は、期限の違う金券を別々に持つ） */
export type VoucherLot = { expire: string; amount: number };

/**
 * 履歴の種別。受け取り・インポートは増え、受け渡し・金券精算申請・インセンティブは減る
 * （L-Connec+ の金額はいつも正の数で、増えたか減ったかは種別で決まる）
 */
export type HistoryKind = 'receive' | 'give' | 'apply' | 'import' | 'incentive';

/** 金券精算申請の状態（L-Connec+ の名前のまま。知らない名前が来ても、そのまま出す） */
export type ApplyStatus = '配分者確認待ち' | '第１承認待ち' | '最終承認待ち' | '総務承認待ち' | '総務承認済み' | '決済完了' | '取消し' | '差し戻し' | '修正依頼' | (string & {});

export type VoucherHistory = {
  id: string;
  kind: HistoryKind;
  amount: number;
  /** 内容（「山田 太郎から金券受け取り」。申請は利用区分） */
  contents: string;
  at: string;
  /** 申請の状態（申請だけ。受け渡しなどは null） */
  status: ApplyStatus | null;
  /** 開く詳細（申請・受け渡しの id。インポートなど、詳細のないものは null） */
  detailId: string | null;
  /** 続きを読む位置（L-Connec+ の一覧での、この行の次。アプリが出さない行も数える。デモなど、位置のないものは持たない） */
  next?: number;
};

/** 申請種別（アプリから申請できるもの。L-Connec+ にはほかに「インセンティブ」がある） */
export type ApplyCategory = '一般' | '社内交際費';

/** 人数（L-Connec+ の選択肢。物品購入などで聞かないときは空） */
export type PeopleRange = '1〜5' | '6〜10' | '11〜' | '';

/**
 * 領収書。L-Connec+ の領収書は、S3 に置いた画像か PDF（file。id は置き場の名前、local はこの端末で選んだばかりの写真）。
 * 見本（審査用のデモ）は、絵で描く作り物の領収書（sample）
 */
export type Receipt =
  | { kind: 'file'; id: string; pdf: boolean; local: string | null }
  | { kind: 'sample'; id: string; store: string; date: string; amount: number; note: string };

/**
 * 承認の段（L-Connec+ の判定者のうち、第１承認・最終承認。見本は総務承認も）。
 * judgment は L-Connec+ の判定の名前のまま（未判定・承認・差し戻し・スキップ・取消し など。まだ回ってこない段は空）
 */
export type ApprovalStep = {
  label: string;
  approver: VoucherPerson | null;
  judgment: string;
  at: string | null;
  comment: string;
};

/**
 * 被配分者（申請の金額を分けて、それぞれの金券から使う人）。L-Connec+ の判定者のうちの「配分者」で、申請した本人も入る
 * （本人だけなら「１人精算」）。見本は、本人のほかの人だけ
 */
export type Distribution = {
  person: VoucherPerson;
  amount: number;
  /** その人の確認（L-Connec+ の判定の名前: 承認・未判定・差し戻し など。Web 版と同じく、申請の詳細に出す）。申請を作るときは無い */
  judgment?: string;
};

export type VoucherApply = {
  id: string;
  /** 申請番号（K-12345-00012345 の形） */
  applyNo: string;
  status: ApplyStatus;
  applicant: VoucherPerson;
  /** 自分の申請か（承認する側で開いたときは false） */
  mine: boolean;
  /** 自分が判定する番か（承認する側で、まだ判定していない） */
  myTurn: boolean;
  /** 自分が判定する番のときの段（「第１承認」「最終承認」、被配分者として配分を確かめるときは「配分者」）。番でなければ null */
  myStep: string | null;
  /** 自分が被配分者のときの、自分への配分金額（自分の申請・被配分者でないときは null） */
  myShare: number | null;
  createdAt: string;
  /** 申請種別（一般・社内交際費・インセンティブ） */
  category: string;
  /** 利用区分（飲食・差入 など） */
  usage: string;
  /** 摘要（店舗名称・催事名称・購入物品名称 など） */
  summary: string;
  useDate: string;
  /** 使用日が土日祝日のときの理由 */
  useDateReason: string;
  people: PeopleRange;
  /** １人精算のときの理由 */
  soloReason: string;
  /** リアルか、オンラインか（聞かないときは null） */
  online: boolean | null;
  /** 備考欄 */
  note: string;
  /** 金券使用額 */
  amount: number;
  receiptTotal: number;
  receipts: Receipt[];
  /** 入金予定日（決まるまで null） */
  paymentDate: string | null;
  distributions: Distribution[];
  steps: ApprovalStep[];
};

/** 受け取り・受け渡し 1 件 */
export type VoucherTransfer = {
  id: string;
  direction: 'receive' | 'give';
  amount: number;
  from: VoucherPerson;
  to: VoucherPerson;
  expire: string;
  at: string;
  /** メッセージ（L-Connec+ の purpose） */
  message: string;
};

/** 承認する申請の一覧の 1 件 */
export type ApprovalItem = {
  id: string;
  applyNo: string;
  applicant: VoucherPerson;
  createdAt: string;
  category: string;
  usage: string;
  amount: number;
  status: ApplyStatus;
  /** 続きを読む位置（VoucherHistory の next と同じ） */
  next?: number;
};

/** 金券をわたす: 相手ごとに、有効期限ごとの金額（lots と同じ並び） */
export type TransferDraft = {
  recipients: { person: VoucherPerson; amounts: number[] }[];
  message: string;
};

/** 振込先口座 */
export type BankAccount = '給与口座' | 'その他口座';

/**
 * 承認者（申請の承認の経路）。L-Connec+ が決める経路（第１承認者・最終承認者）に、第１承認者を足せる（Web 版と同じく 3 人まで。
 * 足した人は前に並ぶ）。最終承認者は外せない。route は L-Connec+ の経路の名前（画面の見出し）
 */
export type Approver = { role: 'first' | 'final'; person: VoucherPerson; route: string };

export type ApplyDraft = {
  category: ApplyCategory;
  amount: number | null;
  bankAccount: BankAccount;
  usage: string;
  summary: string;
  useDate: string;
  useDateReason: string;
  people: PeopleRange;
  soloReason: string;
  online: boolean;
  note: string;
  receiptTotal: number | null;
  receipts: Receipt[];
  /** 本人のほかの被配分者（本人の分は、金券使用額 − 配分合計額） */
  distributions: Distribution[];
  approvers: Approver[];
};

/** 判定（承認か、差し戻しか） */
export type Judgment = 'approve' | 'reject';

// 会議室予約（CoCoToru）でアプリの中で使う形。CoCoToru の API（審査用のデモは見本）から読んだら、この形に直してから渡す。
// 日付は 'YYYY-MM-DD'、時刻は 0 時からの分（10:30 は 630）。

/** 拠点（品川・関西 など。会議室のまとまり） */
export type RoomSite = { id: string; name: string };

/** 予約の種別（社内・来客 など。会議室ごとに選べるものが決まっている） */
export type ReservationKind = { id: string; name: string };

/**
 * 会議室でできること（CoCoToru の権限。人ごとに、CoCoToru の管理側で決まる。CoCoToru の Web 版と同じ扱い）:
 * view 見るだけ（予約できない）、own 予約でき、自分の予約（登録者か主催者）を変えられる、section 同じ部門の人の予約も、all すべての予約も
 */
export type RoomAccess = 'view' | 'own' | 'section' | 'all';

export type Room = {
  id: string;
  siteId: string;
  name: string;
  /** 広さ・設備など（なければ空） */
  description: string;
  kinds: ReservationKind[];
  access: RoomAccess;
};

export type Person = { id: string; name: string; dept: string };

export type Reservation = {
  id: string;
  roomId: string;
  date: string;
  start: number;
  end: number;
  title: string;
  detail: string;
  kind: ReservationKind;
  organizer: Person;
  /** 参加者の名前（なければ空） */
  attendees: string[];
  /** 自分の予約か（登録者か主催者が自分。時間の帯で差し色にする） */
  mine: boolean;
  /** 主催者が自分か（「（自分）」と出す。ほかの人の代わりに登録した予約は、登録者が自分でも主催者はその人） */
  organizerIsMe: boolean;
  /** 変更・取消ができるか（会議室の権限による。終わったかどうかは画面で見る） */
  editable: boolean;
  /** 繰り返しの予約の 1 件か（変更・取消は、この 1 件だけ） */
  repeating: boolean;
  /** 中身が公開されていない予約（件名などを出さず、詳細も開かない） */
  hidden: boolean;
};

/**
 * チェックイン・利用確認を待っている自分の予約（CoCoToru の「リマインド・チェックイン一覧」の 1 件）。
 * いつから出るか・答えないと何分で自動で取り消されるかは、CoCoToru の管理者が決める
 */
export type CheckinItem = {
  /** チェックイン・利用確認の ID（予約の ID とは別） */
  id: string;
  /** checkin: チェックインを待っている、confirm: 使うかどうかの確認（利用確認）を待っている */
  kind: 'checkin' | 'confirm';
  /** 会議室の名前（CoCoToru の名前のまま） */
  roomName: string;
  /** 始まる日（日をまたぐ予約は、始まる日の 24:00 までに切る） */
  date: string;
  start: number;
  end: number;
  title: string;
  /** 主催者の名前（なければ空） */
  organizer: string;
};

/** チェックイン・利用確認への答え: チェックインする・使う（確定する）・使わない（予約を取り消す） */
export type CheckinAnswer = 'checkin' | 'confirm' | 'cancel';

/** 予約できる時間の決まり（CoCoToru の設定） */
export type RoomRules = {
  /** 予約できる時刻の始まりと終わり（分） */
  open: number;
  close: number;
  /** 時刻の刻み（分） */
  step: number;
  /** 何日先まで予約できるか */
  maxDays: number;
  /**
   * 見る・予約できる曜日（0 が日曜）。CoCoToru の Web 版と同じく、ほかの曜日は空き状況も出さない。
   * 祝日は、曜日によらず見ない・予約しない（src/rooms/roomRules.ts の isRoomDay）
   */
  days: number[];
};

/** 予約の入力（新規・変更） */
export type ReservationDraft = {
  roomId: string;
  date: string;
  /** 時刻（分）。まだ選んでいなければ null */
  start: number | null;
  end: number | null;
  title: string;
  detail: string;
  kindId: string;
};

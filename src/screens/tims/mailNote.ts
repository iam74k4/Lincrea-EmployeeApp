// 書き込みはできたが、知らせのメールを送れなかったときの文（勤怠の申請・承認・却下・取消、勤務表の申請・承認・却下）。
// 書き込みは戻さない（docs/data-flow.md の「書き込みとトランザクション」）。

/** 申請は出せたが、承認依頼のメールを送れなかった */
export const MAIL_NOT_SENT_TO_APPROVER = 'ただし、承認者へのメールを送れませんでした。承認者に知らせてください。';
/** 承認・却下・取消はできたが、お知らせのメールを送れなかった */
export const MAIL_NOT_SENT = 'ただし、お知らせのメールを送れませんでした。';

/** できたことの知らせ（done）に、メールを送れなかったことを足す */
export const doneWithMail = (done: string, mailed: boolean) => (mailed ? done : `${done}。${MAIL_NOT_SENT}`);

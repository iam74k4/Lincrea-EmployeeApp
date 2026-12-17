// 撮る画面の一覧。name は docs/screens/images/ の画像の名前（.png を除く）。
// どれも審査用のデモでログインしたマイアプリ（/）から、画面を押してたどる（URL を直に開くと、起動の確かめのあいだにマイアプリへ戻る）。
// steps(page, snap) のあとに name の画像を撮る。1 つのページで何枚も撮るときは snap(名前) を使い、shot: false にする
// （デモの書き込みはページの中だけに残るので、予約したあとの画面などは同じページで続けて撮る）。
// デモの見本は今日の日付から作る。日付や行の字（「12/09(水)」など）は 2026-12-14 に撮ったときのもので、別の日に撮るなら直す。
const { tapTop, tapLabel, open } = require('./lib');

const tims = open('勤怠 TiMS');
const day = (d) => async (p) => {
  await tims(p);
  await tapTop(p, d, { wait: 3000 });
};
const health = open('健康診断');
const walk = open('Walk the Talk');
const rooms = async (p) => {
  await open('会議室予約')(p);
  await p.waitForTimeout(1500);
};
// 空き状況で次の日へ移り、会議室-1 の 10 時台の空きを押す（今日の過ぎた時間は選べないため）
const roomSelect = async (p) => {
  await rooms(p);
  await tapLabel(p, '次の営業日', { wait: 2500 });
  await p.mouse.click(97, 400);
  await p.waitForTimeout(2000);
};
const myBooking = async (p) => {
  await rooms(p);
  await tapTop(p, '予約一覧', { lowest: true, wait: 3000 });
  // 一覧の上のチェックイン・利用確認の行にも同じ時刻が出るので、下の予約一覧の行を押す
  await tapTop(p, '16:00〜17:30', { exact: false, lowest: true, wait: 2500 });
};
const vouchers = async (p) => {
  await open('金券')(p);
  await p.waitForTimeout(1500);
};
const newApply = async (p) => {
  await vouchers(p);
  await tapTop(p, '精算申請', { wait: 3500 });
};
const distributees = async (p) => {
  await p.getByText('被配分者', { exact: true }).first().scrollIntoViewIfNeeded();
  await p.waitForTimeout(800);
  await tapTop(p, '被配分者', { wait: 2500 });
};

module.exports = [
  // ログインとマイアプリ（login は capture.js が、ログインする前に撮る）
  { name: 'my-apps', steps: async () => {} },
  // 勤怠 TiMS
  { name: 'tims', steps: tims },
  { name: 'tims-copy', steps: async (p) => { await tims(p); await tapLabel(p, '一括コピー'); for (const d of ['12/09(水)', '12/10(木)', '12/11(金)']) await tapTop(p, d, { wait: 800 }); } },
  { name: 'tims-over', steps: async (p) => { await tims(p); await tapTop(p, '一括申請'); } },
  { name: 'tims-apply-over', steps: async (p) => { await tims(p); await tapTop(p, '一括申請', { wait: 1500 }); await tapTop(p, '次へ（', { exact: false, lowest: true, wait: 3000 }); } },
  { name: 'tims-kosu', steps: async (p) => { await tims(p); await tapTop(p, '工数', { lowest: true, wait: 3000 }); } },
  { name: 'tims-kosu-day', steps: async (p) => { await tims(p); await tapTop(p, '工数', { lowest: true, wait: 3000 }); await tapTop(p, '日ごと', { wait: 2500 }); } },
  { name: 'tims-day', steps: day('12/09(水)') },
  { name: 'tims-day-leave-sheet', steps: async (p) => { await day('12/09(水)')(p); await tapTop(p, '休暇'); } },
  { name: 'tims-day-copy-sheet', steps: async (p) => { await day('12/10(木)')(p); await tapTop(p, '別の日からコピー'); } },
  { name: 'tims-day-project-sheet', steps: async (p) => { await day('12/09(水)')(p); await tapTop(p, 'デモ 業務システム開発', { exact: false }); } },
  { name: 'tims-day-content-sheet', steps: async (p) => { await day('12/09(水)')(p); await tapTop(p, '詳細設計'); } },
  { name: 'tims-day-time-sheet', steps: async (p) => { await day('12/09(水)')(p); await tapTop(p, '09:00'); } },
  { name: 'tims-new-apply-sheet', steps: async (p) => { await day('12/09(水)')(p); await tapTop(p, '＋ 申請'); } },
  { name: 'tims-approver-sheet', steps: async (p) => { await tims(p); await p.getByText('勤務表を申請', { exact: true }).last().scrollIntoViewIfNeeded(); await tapTop(p, '勤務表を申請', { wait: 2500 }); } },
  { name: 'tims-apply-new', steps: async (p) => { await day('12/09(水)')(p); await tapTop(p, '残業申請', { wait: 3000 }); } },
  { name: 'tims-apply-new-yukyu', steps: async (p) => { await tims(p); await tapLabel(p, '新規申請'); await tapTop(p, '有給休暇申請', { wait: 3000 }); } },
  {
    name: 'tims-applied',
    shot: false,
    steps: async (p, snap) => {
      await day('12/09(水)')(p);
      await tapTop(p, '残業申請', { wait: 3000 });
      await p.getByLabel('理由', { exact: true }).first().fill('リリース前の確認のため');
      await tapTop(p, '次へ', { lowest: true, wait: 2500 });
      await tapTop(p, '申請', { lowest: true, wait: 3000 }); // 承認者の確認のシート →「申請しました」の知らせ
      await p.goBack(); // 勤怠実績登録 → 勤務表
      await p.waitForTimeout(2000);
      await tapTop(p, '申請', { lowest: true, wait: 3000 });
      await snap('tims-apply');
      await tapTop(p, '2026/12/09', { exact: false, wait: 3000 });
      await snap('tims-apply-detail');
    },
  },
  // 給与・住民税
  { name: 'payslip', steps: open('給与・賞与明細') },
  { name: 'payslip-detail', steps: async (p) => { await open('給与・賞与明細')(p); await tapTop(p, '11月 給与'); } },
  { name: 'payslip-detail-bonus', steps: async (p) => { await open('給与・賞与明細')(p); await tapTop(p, '12月 冬季賞与'); } },
  { name: 'tax-notice', steps: open('住民税の通知書') },
  // 健康診断
  { name: 'health', steps: health },
  { name: 'health-reserve', steps: async (p) => { await health(p); await tapTop(p, '予約登録'); } },
  { name: 'health-result', steps: async (p) => { await health(p); await tapTop(p, '受診登録'); } },
  { name: 'health-spouse', steps: async (p) => { await health(p); await tapTop(p, '配偶者受診登録'); } },
  {
    name: 'health-booked',
    shot: false,
    steps: async (p, snap) => {
      await health(p);
      await tapTop(p, '予約登録');
      await tapTop(p, '健診予定日');
      await tapTop(p, '10');
      await tapTop(p, '健診機関種別');
      await tapTop(p, '東中野保健センター');
      await tapTop(p, '登録', { lowest: true, wait: 2500 }); // 「受診予約を登録しますか？」→「データを保存しました」→ 健康診断へ戻る
      await tapTop(p, '予約登録');
      await snap('health-reserve-reserved');
      await p.goBack();
      await p.waitForTimeout(2000);
      await tapTop(p, '受診登録');
      await snap('health-result-reserved');
    },
  },
  // 資格取得者の検索
  { name: 'qualifications', steps: open('資格取得者の検索') },
  { name: 'qualifications-results', steps: async (p) => { await open('資格取得者の検索')(p); await tapTop(p, '検索', { wait: 3000 }); } },
  { name: 'qualifications-exam-sheet', steps: async (p) => { await open('資格取得者の検索')(p); await tapTop(p, '資格名', { wait: 2500 }); } },
  // Walk the Talk
  { name: 'walk', steps: walk },
  { name: 'walk-steps', steps: async (p) => { await walk(p); await tapTop(p, '歩数の記録'); } },
  { name: 'walk-week', steps: async (p) => { await walk(p); await tapTop(p, '歩数を入力'); } },
  { name: 'walk-week-closed', steps: async (p) => { await walk(p); await tapTop(p, '歩数の記録'); await p.getByText('この週の歩数を入力', { exact: true }).last().scrollIntoViewIfNeeded(); await tapTop(p, 'この週の歩数を入力', { lowest: true, wait: 2500 }); } },
  { name: 'walk-goal', steps: async (p) => { await walk(p); await tapTop(p, '目標歩数の設定'); } },
  { name: 'walk-ranking', steps: async (p) => { await walk(p); await tapTop(p, 'ランキング'); } },
  { name: 'walk-ranking-team', steps: async (p) => { await walk(p); await tapTop(p, 'ランキング'); await tapTop(p, '団体'); } },
  // 会議室予約
  { name: 'rooms', steps: rooms },
  {
    name: 'rooms-book',
    shot: false,
    steps: async (p, snap) => {
      await roomSelect(p);
      await snap('rooms-selection');
      await tapTop(p, '予約', { lowest: true });
      await snap('rooms-quick-book');
      await tapTop(p, '詳細も入力', { exact: false, wait: 3500 });
      await snap('rooms-new');
    },
  },
  { name: 'rooms-room-pick', steps: async (p) => { await roomSelect(p); await tapTop(p, '会議室-1', { lowest: true }); } },
  { name: 'rooms-mine', steps: async (p) => { await rooms(p); await tapTop(p, '予約一覧', { lowest: true, wait: 3000 }); } },
  { name: 'rooms-reservation', steps: myBooking },
  { name: 'rooms-room', steps: async (p) => { await myBooking(p); await tapTop(p, '時間割を見る', { exact: false, wait: 3500 }); } },
  {
    name: 'rooms-change',
    shot: false,
    steps: async (p, snap) => {
      await myBooking(p);
      await tapTop(p, '変更', { wait: 3500 });
      await snap('rooms-room-change');
      await tapTop(p, '変更', { lowest: true });
      await tapTop(p, '詳細も変更', { exact: false, wait: 3500 });
      await snap('rooms-edit');
    },
  },
  { name: 'rooms-room-view-only', steps: async (p) => { await rooms(p); await p.mouse.move(250, 500); await p.mouse.wheel(1200, 0); await p.waitForTimeout(1000); await tapTop(p, '役員会議室', { wait: 3500 }); } },
  // 金券
  { name: 'vouchers', steps: vouchers },
  {
    name: 'vouchers-give-flow',
    shot: false,
    steps: async (p, snap) => {
      await vouchers(p);
      await tapTop(p, 'わたす', { wait: 3500 });
      await tapTop(p, '相手を選択', { wait: 2500 });
      await snap('vouchers-give-people-sheet');
      await tapTop(p, '山田 太郎', { wait: 800 });
      await tapTop(p, '追加（1）', { wait: 2500 });
      await p.locator('input[aria-label^="期限 "]').first().fill('1000');
      await p.mouse.click(200, 120); // 欄から離れて、合計を出し直す
      await snap('vouchers-give');
    },
  },
  { name: 'vouchers-transfer', steps: async (p) => { await vouchers(p); await tapTop(p, '受け取り', { wait: 3500 }); } },
  { name: 'vouchers-new', steps: newApply },
  { name: 'vouchers-new-date-sheet', steps: async (p) => { await newApply(p); await tapTop(p, '使用日'); } },
  { name: 'vouchers-new-people-sheet', steps: async (p) => { await newApply(p); await distributees(p); } },
  {
    name: 'vouchers-new-distributees',
    steps: async (p) => {
      await newApply(p);
      await p.getByLabel('金券使用額').first().fill('10000');
      await distributees(p);
      await tapTop(p, '見本チーム', { wait: 1000 });
      await tapTop(p, '追加（4）', { wait: 3500 });
      await p.getByText('被配分者（4人）', { exact: false }).first().scrollIntoViewIfNeeded();
    },
  },
  {
    name: 'vouchers-apply-flow',
    shot: false,
    steps: async (p, snap) => {
      await vouchers(p);
      await tapTop(p, '金券精算申請', { wait: 3500 }); // 履歴のいちばん上（最終承認待ち）
      await snap('vouchers-apply');
      await p.getByLabel(/^領収書 1、/).first().click();
      await p.waitForTimeout(3500);
      await snap('vouchers-receipt');
    },
  },
  {
    name: 'vouchers-judge-flow',
    shot: false,
    steps: async (p, snap) => {
      await vouchers(p);
      await tapTop(p, '判定待ち', { wait: 3500 });
      await snap('vouchers-approvals');
      await tapTop(p, '高橋 健', { exact: false, wait: 3500 });
      await snap('vouchers-judge');
    },
  },
];

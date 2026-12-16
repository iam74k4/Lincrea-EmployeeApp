// 1 日 1 件の申請をまとめて出すときの、出し方と知らせ方（まとめて残業申請・飛び飛びの日の有給で同じ）。出す処理は src/apply/applySource.ts の submitApplies。
import type { BulkResult } from '../../apply/applySource';
import { dateLabel } from '../../core/calendar';
import { notify } from '../../components/ui/useWrite';

/** 'YYYY-MM-DD' → 「12/08(火)」 */
export const shortDate = (date: string) => dateLabel(date).slice(5);

/**
 * work（submitApplies などを、渡した results で呼ぶ）を run で 1 回だけ包んで出し、日ごとの結果を知らせる。
 * 結果は results に持つ: ログインが切れて入り直すと、run が同じ配列でもう一度 work を呼び、出した日は飛ばして続きから出す。
 * 入り直しをやめたとき（run が知らせて false）も、それまでに出した日と、出していない日を知らせる。
 * 1 日も出していなければ（理由は run が知らせた）null を返し、何もしない。出したら、知らせる前に onSent（承認者のシートを閉じる）を呼び、出せた日数を返す
 */
export async function sendBulk(
  run: (title: string, work: () => Promise<void>) => Promise<boolean>,
  title: string,
  dates: readonly string[],
  work: (results: BulkResult[]) => Promise<unknown>,
  onSent: () => void,
): Promise<number | null> {
  const results: BulkResult[] = [];
  const ok = await run(title, async () => {
    await work(results);
  });
  if (results.length === 0) return null;
  onSent();
  const failed = results.filter((r) => r.error);
  const done = results.length - failed.length;
  // 出せたが、承認依頼のメールを送れなかった日
  const unmailed = results.filter((r) => !r.error && r.mailed === false);
  const mailNote = unmailed.length > 0 ? `次の日付は、承認者へのメールを送れませんでした。承認者に知らせてください。\n${unmailed.map((r) => shortDate(r.date)).join('、')}` : '';
  const notSent = ok ? [] : dates.filter((d) => !results.some((r) => r.date === d));
  await notify(
    title,
    failed.length === 0 && notSent.length === 0
      ? [`${done}件申請しました。承認までお待ちください。`, mailNote].filter(Boolean).join('\n\n')
      : [
          done > 0 ? `${done}件申請しました。` : '',
          failed.length > 0 ? ['次の日付は申請できませんでした。', ...failed.map((r) => `${shortDate(r.date)}  ${r.error}`)].join('\n') : '',
          notSent.length > 0 ? `ログインの有効期限が切れたため、次の日付は申請していません。\n${notSent.map(shortDate).join('、')}` : '',
          mailNote,
          failed.some((r) => r.unsure) ? '保存を確認できなかった日付は、申請が完了している場合があります。申請一覧でご確認ください。' : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
  );
  return done;
}

// 社員を探す（金券をわたす相手・被配分者・承認者を選ぶ）。
// L-Connec+ の社員の一覧は、社員番号・名前・部署・部門コード・職位だけで、かなを持たない。かなは EZCraft（勤怠 TiMS）の社員の表から、
// 社員番号で引く（どちらも同じ社員番号。2026-12-13 に、L-Connec+ の一覧の全員が EZCraft の社員番号にあることを確かめた）。
// Web 版の「ユーザ選択」は、打った字をどれかの項目に含む人を一覧の並びのまま出し、選んである人は出さない。
// アプリは、打った語（空白で区切る）をすべて、名前・かな・社員番号・部署のどれかに含む人を、自分と同じ部署の人を先に、かな順で出す。
// 自分と、選んである人は出さない。
import { foldText, matchesWords } from '../core/text';
import type { VoucherPerson } from '../models/vouchers';

/** 一度に出す人数（多すぎると選べない。語を足して絞ってもらう） */
export const PEOPLE_SHOWN = 50;

export type PeopleSearch = {
  /** 社員番号 → かな（分からない人は入っていない） */
  readings: ReadonlyMap<string, string>;
  /** 自分（同じ部署の人を先に出す。自分は出さない） */
  me: VoucherPerson | null;
  /** 選んである人の社員番号（出さない） */
  exclude?: readonly string[];
};

/** 空白を除く（「山田太郎」「やまだたろう」と打っても、空白の入った名前・かなに当たるように） */
const despace = (text: string) => text.replace(/[\s　]+/g, '');

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function searchPeople(people: readonly VoucherPerson[], text: string, { readings, me, exclude = [] }: PeopleSearch): VoucherPerson[] {
  const hidden = new Set(exclude);
  if (me) hidden.add(me.id);
  const myDept = me?.dept ?? '';
  return people
    .filter((p) => !hidden.has(p.id))
    .map((p) => ({ p, kana: readings.get(p.id) ?? '' }))
    .filter(({ p, kana }) => matchesWords([p.name, kana, p.id, p.dept].map(despace), text))
    .map(({ p, kana }) => ({ p, near: myDept !== '' && p.dept === myDept, order: foldText(despace(kana)) }))
    // 同じ部署の人 → かなの分かる人（かな順） → かなの分からない人（名前順）
    .sort((a, b) => Number(b.near) - Number(a.near) || Number(!a.order) - Number(!b.order) || compare(a.order, b.order) || compare(a.p.name, b.p.name))
    .slice(0, PEOPLE_SHOWN)
    .map(({ p }) => p);
}

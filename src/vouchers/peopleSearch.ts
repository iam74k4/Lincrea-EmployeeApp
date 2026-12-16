// 社員を探す（金券をわたす相手・被配分者・承認者を選ぶ）。
// L-Connec+ の社員の一覧は、社員番号・名前・部署・部門コード・職位だけで、かなを持たない。かなは EZCraft（勤怠 TiMS）の社員の表から、
// 社員番号で引く（どちらも同じ社員番号。2026-12-13 に、L-Connec+ の一覧の全員が EZCraft の社員番号にあることを確かめた）。
// Web 版の「ユーザ選択」は、打った字をどれかの項目に含む人を一覧の並びのまま出し、選んである人は出さない。
// アプリは、打った語（空白で区切る）をすべて、名前・かな・社員番号・部署のどれかに含む人を、自分と同じ部署の人を先に、かな順で出す。
// 自分と、選んである人は出さない。
// 被配分者は、組織（本部・ブロック・チーム。EZCraft の組織の木）ごとにまとめても選べる（searchUnits）。
import { foldText, hasWords, matchesWords, wordsOf } from '../core/text';
import type { VoucherPerson, VoucherUnit } from '../models/vouchers';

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

/**
 * 人ごとの、比べる字（名前・かな・社員番号・部署を、空白を除いて foldText したもの）と、並べる字（かな）。
 * 字を打つたびに全員の 4 つの欄をそろえ直さないよう、人（一覧の同じ物）ごとに一度だけ作って覚える。
 * かなはあとから届く（はじめは、かななしで探すことがある）ので、作ったときの字と違えば作り直す
 */
type Folded = { name: string; kana: string; id: string; dept: string; fields: readonly string[]; order: string };
const foldedPeople = new WeakMap<VoucherPerson, Folded>();

function foldedOf(p: VoucherPerson, kana: string): Folded {
  const kept = foldedPeople.get(p);
  if (kept && kept.kana === kana && kept.name === p.name && kept.id === p.id && kept.dept === p.dept) return kept;
  const order = foldText(despace(kana));
  const made: Folded = { name: p.name, kana, id: p.id, dept: p.dept, fields: [foldText(despace(p.name)), order, foldText(despace(p.id)), foldText(despace(p.dept))], order };
  foldedPeople.set(p, made);
  return made;
}

export function searchPeople(people: readonly VoucherPerson[], text: string, { readings, me, exclude = [] }: PeopleSearch): VoucherPerson[] {
  const hidden = new Set(exclude);
  if (me) hidden.add(me.id);
  const myDept = me?.dept ?? '';
  // matchesWords と同じ当て方。人の側の字だけ、覚えたものを使う
  const words = wordsOf(text);
  return people
    .filter((p) => !hidden.has(p.id))
    .map((p) => ({ p, folded: foldedOf(p, readings.get(p.id) ?? '') }))
    .filter(({ folded }) => hasWords(folded.fields, words))
    .map(({ p, folded }) => ({ p, near: myDept !== '' && p.dept === myDept, order: folded.order }))
    // 同じ部署の人 → かなの分かる人（かな順） → かなの分からない人（名前順）
    .sort((a, b) => Number(b.near) - Number(a.near) || Number(!a.order) - Number(!b.order) || compare(a.order, b.order) || compare(a.p.name, b.p.name))
    .slice(0, PEOPLE_SHOWN)
    .map(({ p }) => p);
}

/** 一度に出す組織の数 */
export const UNITS_SHOWN = 10;

/** 組織の並び（小さい単位から） */
const KIND_ORDER: Readonly<Record<VoucherUnit['kind'], number>> = { チーム: 0, ブロック: 1, 本部: 2 };

/** まとめて選ぶ組織と、選べる人（かな順） */
export type UnitFound = { unit: VoucherUnit; members: VoucherPerson[] };

/**
 * 被配分者をまとめて選ぶ組織を探す。何も打たなければ、自分の属するチーム・ブロック・本部。打てば、名前か種類（「ブロック」など）に
 * 語をすべて含む組織を、自分の属する組織を先に、小さい単位から、木の並びで。members は、組織の人のうち L-Connec+ の社員の一覧
 * （people）にいる人で、自分と選んである人を除く。選べる人のいない組織は出さない
 */
export function searchUnits(units: readonly VoucherUnit[], people: readonly VoucherPerson[], text: string, { readings, me, exclude = [] }: PeopleSearch): UnitFound[] {
  const hidden = new Set(exclude);
  if (me) hidden.add(me.id);
  const byId = new Map(people.map((p) => [p.id, p]));
  const mine = (u: VoucherUnit) => me !== null && u.memberIds.includes(me.id);
  const typed = text.trim() !== '';
  const order = (p: VoucherPerson) => foldedOf(p, readings.get(p.id) ?? '').order;
  return units
    .map((unit, i) => ({ unit, i, mine: mine(unit) }))
    .filter(({ unit, mine }) => (typed ? matchesWords([despace(unit.name), unit.kind], text) : mine))
    .map((u) => ({ ...u, members: u.unit.memberIds.flatMap((id) => (hidden.has(id) ? [] : [byId.get(id)].filter((p): p is VoucherPerson => p !== undefined))) }))
    .filter((u) => u.members.length > 0)
    .sort((a, b) => Number(b.mine) - Number(a.mine) || KIND_ORDER[a.unit.kind] - KIND_ORDER[b.unit.kind] || a.i - b.i)
    .slice(0, UNITS_SHOWN)
    .map(({ unit, members }) => ({
      unit,
      // かなの分かる人（かな順） → かなの分からない人（名前順）。追加した被配分者は、この順に並ぶ
      members: members
        .map((p) => ({ p, order: order(p) }))
        .sort((a, b) => Number(!a.order) - Number(!b.order) || compare(a.order, b.order) || compare(a.p.name, b.p.name))
        .map(({ p }) => p),
    }));
}

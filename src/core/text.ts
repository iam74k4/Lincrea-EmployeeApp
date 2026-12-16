// 会社のデータの字を、画面で読みやすい字にそろえる（見せるときだけ。サーバーへ送る字や、比べる字は変えない）。
// 半角カナ（ﾗｲﾌﾌﾟﾗﾝ）は全角に、全角の英数字（ＩＴ）は半角にする。○付き数字や全角のかっこ・空白は、そのまま残す。

/** 半角カナを全角に、全角の英数字を半角にする */
export function tidyText(text: string): string {
  return text
    .replace(/[｡-ﾟ]+/g, (m) => m.normalize('NFKC'))
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

/** 比べる・並べるための字（全角の英数と空白は半角に、半角カナは全角に、英字は小文字に、ひらがなはカタカナに） */
export function foldText(text: string): string {
  // ひらがなはカタカナにそろえる（日本語のキーボードは確定するまでひらがななので、「てすと」の時点で「テスト」に当てる）
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

/**
 * 打った文字の語（空白・全角の空白で区切る）を、全部含むか。語ごとに、どれかの欄に入っていればよい。
 * 全角・半角、英字の大小、ひらがな・カタカナは見ない。空の文字なら、いつも当たる
 */
export function matchesWords(fields: readonly string[], text: string): boolean {
  return hasWords(fields.map(foldText), wordsOf(text));
}

/** 打った文字を、比べる語に分ける（foldText して、空白・全角の空白で区切る） */
export function wordsOf(text: string): string[] {
  return foldText(text).split(/\s+/).filter(Boolean);
}

/**
 * 語（wordsOf）を、全部含むか。folded は、もう foldText してある欄
 * （同じ欄を何度も比べるときに、欄の側を一度だけそろえて覚えておくための口。ふつうは matchesWords を使う）
 */
export function hasWords(folded: readonly string[], words: readonly string[]): boolean {
  return words.every((w) => folded.some((f) => f.includes(w)));
}

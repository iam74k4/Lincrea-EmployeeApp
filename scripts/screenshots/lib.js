// 画面の画像を撮るときに、画面を押す道具（scripts/screenshots/shots.js が使う）。
// 押す先は画面に出る字で探す。下のタブは開いたタブを裏に残すので、同じ字が裏にもある。
// そのため、いちばん上に見えている要素だけを、その座標で押す（tapTop）。

/**
 * 画面のいちばん上に見えている、その字の要素を押す。exact: 字が丸ごと同じか / lowest: 画面のいちばん下のもの / last: 並びの最後のもの。
 * 画面の外（一覧の下のほう）にあるか、下の帯などに隠れていれば、画面のまん中まで巻いてから押す。
 */
async function tapTop(page, label, opts = {}) {
  const args = { label, exact: opts.exact ?? true, last: !!opts.last, lowest: !!opts.lowest };
  let pt = await findTop(page, args);
  if (!pt && (await scrollTo(page, args))) {
    await page.waitForTimeout(800);
    pt = await findTop(page, args);
  }
  if (!pt) throw new Error(`画面の上に見つかりません: ${label}`);
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(opts.wait ?? 2000);
}

/** その字の、いちばん内側の要素のうち、画面の外にあるもの・ほかのもの（下の帯など）に隠れているものを、画面のまん中まで巻く（裏のタブのものも巻くが、見えないので構わない） */
function scrollTo(page, args) {
  return page.evaluate(({ label, exact }) => {
    const match = (el) => {
      const t = (el.textContent || '').trim();
      return exact ? t === label : t.includes(label);
    };
    let moved = false;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!match(n) || [...n.children].some(match)) continue;
      const r = n.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const top = y >= 0 && y <= innerHeight ? document.elementFromPoint(x, y) : null;
      if (top && (top === n || n.contains(top) || top.contains(n))) continue;
      n.scrollIntoView({ block: 'center' });
      moved = true;
    }
    return moved;
  }, args);
}

/** 画面のいちばん上に見えている、その字の要素のまん中の座標（なければ null） */
function findTop(page, args) {
  return page.evaluate(
    ({ label, exact, last, lowest }) => {
      const match = (el) => {
        const t = (el.textContent || '').trim();
        return exact ? t === label : t.includes(label);
      };
      const hits = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!match(n) || [...n.children].some(match)) continue; // いちばん内側の要素だけ
        const r = n.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
        const top = document.elementFromPoint(x, y);
        if (top && (top === n || n.contains(top) || top.contains(n))) hits.push({ x, y });
      }
      if (lowest) hits.sort((a, b) => b.y - a.y);
      return hits.length ? (last ? hits[hits.length - 1] : hits[0]) : null;
    },
    args,
  );
}

/** 読み上げの名前（aria-label）で押す。アイコンだけの押し手に使う */
async function tapLabel(page, label, opts = {}) {
  await page.getByLabel(label, { exact: true }).filter({ visible: true }).first().click();
  await page.waitForTimeout(opts.wait ?? 2000);
}

/** マイアプリからアプリを開く */
const open = (name) => async (page) => {
  await tapTop(page, name, { wait: 3000 });
};

module.exports = { tapTop, tapLabel, open };

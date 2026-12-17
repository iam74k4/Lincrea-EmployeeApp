// TestFlight の内部テスト・外部テストで、いちばん新しい版だけを配る（.github/workflows/testflight.yml の release の、送ったあと）。
//
// 2026-12-16 に持ち主が決めた:
//   - 新しい版は、内部のすべてのグループ（「先行」「社内」など）と外部のグループに、すぐ配る（「先行」で試してから「社内」に足す段階配布はやめた）
//   - 古い版は、テストを中止する（Expire。もう入れられず、入れた iPhone でも起動できなくなる）。
//     ただし外部テスターには、新しい版が Apple の審査（ベータ版 App Review）に通るまで届かないので、
//     通るまでは、外部テスターがいま使える古い版を 1 つだけ残す
//
// 流れ: 送った版を App Store Connect が処理し終わるのを待つ（30 分まで）→「テストの内容」に版の説明を入れる
//   → 全部の版が自動で届くグループのほかは、グループに足す → 外部のグループがあれば審査に出し、通るのを待つ（15 分まで）
//   → 古い版のテストを中止する。待ちきれなかった分は、次に版を送るとき（develop に入ったとき・毎月 1 日）に片づく。
// 処理し終わった直後は、グループに足そうとしても版が「ない」（404）と返ることがある（2026-12-18 に外部のグループで起きた）ので、
// 少しおいて足し直す。それでも足せないグループがあれば、古い版は中止しない（そのグループのテスターに配る版がなくなるため。
// 手で足してから中止する。次に版を送るときにも片づく）。
// App Store の版に使っている版（appStoreVersion がある）は中止しない。
// うまくいかなくても、版は送れているので、警告を出すだけでジョブは止めない。
//
//   ASC_KEY_ID・ASC_ISSUER_ID・ASC_KEY_PATH（AuthKey.p8 の場所）・BUILD_NUMBER（送った版のビルド番号）を入れて
//   node .github/testflight/latest-only.mjs（API は asc.mjs。バンドル ID は app.json から読む）
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { all, api } from './asc.mjs';

const MINUTE = 60 * 1000;
const PROCESSING_WAIT = 30 * MINUTE;
const REVIEW_WAIT = 15 * MINUTE;
const POLL = 30 * 1000;
/** グループに足す回数（POLL おき。処理の直後の 404 が消えるまで） */
const ADD_TRIES = 6;
/** 外部テスターに配れる（審査に通った）版の状態 */
const EXTERNAL_READY = new Set(['BETA_APPROVED', 'READY_FOR_BETA_TESTING', 'IN_BETA_TESTING']);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const warn = (message) => console.log(`::warning::${message}`);
const time = (build) => Date.parse(build.attributes.uploadedDate);

/** check が値を返すまで、POLL ごとに聞く。limit を過ぎたら null */
async function waitFor(limit, check) {
  const until = Date.now() + limit;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() >= until) return null;
    await sleep(POLL);
  }
}

/** 「テストの内容」: コミットの 1 行目（GitHub のマージのコミットなら、本文の 1 行目のプルリクエストの題） */
function whatToTest() {
  const git = (format) => execFileSync('git', ['log', '-1', `--format=${format}`], { encoding: 'utf8' }).trim();
  const subject = git('%s');
  const text = subject.startsWith('Merge pull request') ? git('%b').split('\n')[0] || subject : subject;
  return text.slice(0, 4000);
}

/** 版をグループに足す。足せなければ POLL おいて足し直し、ADD_TRIES 回まで。足せたら true */
async function addToGroup(group, build) {
  const { name } = group.attributes;
  for (let attempt = 1; ; attempt++) {
    try {
      await api('POST', `/betaGroups/${group.id}/relationships/builds`, { data: [{ type: 'builds', id: build.id }] });
      console.log(`「${name}」に足した`);
      return true;
    } catch (error) {
      if (attempt >= ADD_TRIES) {
        warn(`「${name}」に足せなかった（${ADD_TRIES} 回。${error.message.replace(/\s+/g, ' ')}）。App Store Connect の TestFlight で、グループに手で足す`);
        return false;
      }
      console.log(`「${name}」に足せなかったので、少しおいて足し直す（${attempt} 回目。${error.message.split('\n')[0]}）`);
      await sleep(POLL);
    }
  }
}

async function setWhatToTest(appId, buildId, text) {
  const { data: existing } = await all(`/betaBuildLocalizations?filter[build]=${buildId}&fields[betaBuildLocalizations]=locale,whatsNew&limit=50`);
  if (existing.length > 0) {
    for (const loc of existing) {
      await api('PATCH', `/betaBuildLocalizations/${loc.id}`, { data: { type: 'betaBuildLocalizations', id: loc.id, attributes: { whatsNew: text } } });
    }
    return;
  }
  const { data: appLocales } = await all(`/betaAppLocalizations?filter[app]=${appId}&fields[betaAppLocalizations]=locale&limit=50`);
  const locales = appLocales.length > 0 ? appLocales.map((loc) => loc.attributes.locale) : ['ja'];
  for (const locale of locales) {
    await api('POST', '/betaBuildLocalizations', {
      data: {
        type: 'betaBuildLocalizations',
        attributes: { locale, whatsNew: text },
        relationships: { build: { data: { type: 'builds', id: buildId } } },
      },
    });
  }
}

async function main() {
  const bundleId = JSON.parse(readFileSync('app.json', 'utf8')).expo.ios.bundleIdentifier;
  const buildNumber = process.env.BUILD_NUMBER;
  const app = (await api('GET', `/apps?filter[bundleId]=${encodeURIComponent(bundleId)}&fields[apps]=bundleId`)).data.find(
    (a) => a.attributes.bundleId === bundleId,
  );
  if (!app) throw new Error(`App Store Connect に ${bundleId} のアプリが見つからない`);

  // 1. 処理し終わるのを待つ（送ってすぐは、一覧に出ないこともある）
  const build = await waitFor(PROCESSING_WAIT, async () => {
    const { data } = await api(
      'GET',
      `/builds?filter[app]=${app.id}&filter[version]=${encodeURIComponent(buildNumber)}&filter[preReleaseVersion.platform]=IOS&fields[builds]=version,processingState,uploadedDate`,
    );
    const found = data[0];
    const state = found?.attributes.processingState;
    if (state === 'FAILED' || state === 'INVALID') throw new Error(`版 ${buildNumber} の処理が ${state} で終わった`);
    return state === 'VALID' ? found : null;
  });
  if (!build) {
    warn(`版 ${buildNumber} の処理が 30 分で終わらなかった。グループへの配布と古い版の中止は、次に版を送るときにする`);
    return;
  }
  console.log(`版 ${buildNumber} の処理が終わった`);

  // 2. テストの内容（外部テスターに見える。審査に出す前に入れる）
  try {
    await setWhatToTest(app.id, build.id, whatToTest());
  } catch (error) {
    warn(`「テストの内容」を入れられなかった（${error.message}）`);
  }

  // 3. グループに足す（全部の版が自動で届く内部のグループは、足さなくても届く）
  const { data: groups } = await all(`/betaGroups?filter[app]=${app.id}&fields[betaGroups]=name,isInternalGroup,hasAccessToAllBuilds&limit=200`);
  const missed = [];
  for (const group of groups) {
    const { name, isInternalGroup, hasAccessToAllBuilds } = group.attributes;
    if (isInternalGroup && hasAccessToAllBuilds) continue;
    if (!(await addToGroup(group, build))) missed.push(name);
  }

  // 4. 外部のグループがあれば審査に出し、通るのを待つ
  const hasExternal = groups.some((group) => !group.attributes.isInternalGroup);
  let approved = !hasExternal;
  if (hasExternal) {
    try {
      await api('POST', '/betaAppReviewSubmissions', {
        data: { type: 'betaAppReviewSubmissions', relationships: { build: { data: { type: 'builds', id: build.id } } } },
      });
      console.log('外部テストの審査に出した');
    } catch (error) {
      warn(`外部テストの審査に出せなかった（${error.message}）`);
    }
    const state = await waitFor(REVIEW_WAIT, async () => {
      const detail = await api('GET', `/builds/${build.id}/buildBetaDetail?fields[buildBetaDetails]=externalBuildState`);
      const value = detail.data.attributes.externalBuildState;
      return EXTERNAL_READY.has(value) || value === 'BETA_REJECTED' ? value : null;
    });
    approved = Boolean(state && EXTERNAL_READY.has(state));
    if (state === 'BETA_REJECTED') warn(`版 ${buildNumber} は外部テストの審査に通らなかった。外部テスターには、前の版を残す`);
    else if (!approved) console.log('外部テストの審査が 15 分で終わらなかった。外部テスターが使える前の版を 1 つ残し、次に版を送るときに中止する');
  }

  // 5. 古い版のテストを中止する（足せなかったグループがあれば、そのテスターが使える版を残すため、中止しない）
  if (missed.length > 0) {
    warn(`「${missed.join('」「')}」に版 ${buildNumber} を足せなかったので、古い版は中止しない。手で足してから、古い版を中止する`);
    return;
  }
  const { data: builds, included } = await all(
    `/builds?filter[app]=${app.id}&filter[expired]=false&filter[preReleaseVersion.platform]=IOS&include=buildBetaDetail,appStoreVersion` +
      '&fields[builds]=version,uploadedDate,buildBetaDetail,appStoreVersion&fields[buildBetaDetails]=externalBuildState&limit=200',
  );
  const externalState = (b) =>
    included.find((item) => item.type === 'buildBetaDetails' && item.id === b.relationships?.buildBetaDetail?.data?.id)?.attributes.externalBuildState;
  const older = builds.filter((b) => b.id !== build.id && time(b) < time(build)).sort((a, b) => time(b) - time(a));
  const keep = approved ? null : older.find((b) => EXTERNAL_READY.has(externalState(b)));
  for (const b of older) {
    const version = b.attributes.version;
    if (b === keep) {
      console.log(`版 ${version} は、新しい版が外部テストの審査に通るまで残す`);
      continue;
    }
    if (b.relationships?.appStoreVersion?.data) {
      console.log(`版 ${version} は App Store の版に使っているので残す`);
      continue;
    }
    try {
      await api('PATCH', `/builds/${b.id}`, { data: { type: 'builds', id: b.id, attributes: { expired: true } } });
      console.log(`版 ${version} のテストを中止した`);
    } catch (error) {
      warn(`版 ${version} のテストを中止できなかった（${error.message}）`);
    }
  }
}

main().catch((error) => {
  warn(`新しい版だけを配る片づけが途中で止まった（${error.message}）。App Store Connect の TestFlight で、グループと古い版を確かめる`);
});

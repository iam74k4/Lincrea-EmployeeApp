// 受け取ったファイル（住民税の通知書の PDF・ZIP など）を、一時的な場所に置く・見せる・消す。
//
// 個人の情報が入るので、置くのはアプリの一時的な場所（キャッシュ）だけ。見せるのは端末の標準のプレビュー
// （iPhone は Quick Look、Android は開けるアプリ）。残しておきたいときは、使う人がプレビューの共有から保存する。
// 見終わったことはアプリに分からないので、次のファイルを置くときに古いもの（10 分より前）を消し、ログアウトしたときはすべて消す。
import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

const FOLDER = 'myapp-files';
const KEEP_MS = 10 * 60 * 1000;

/** 中身の種類から、ファイルの拡張子を決める（名前に拡張子がないとき） */
const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
  'application/zip': 'zip',
};

/** 拡張子から中身の種類（EXTENSIONS の逆引き） */
const MIME_BY_EXTENSION: Record<string, string> = Object.fromEntries(Object.entries(EXTENSIONS).map(([mime, ext]) => [ext, mime]));

/**
 * 中身の種類を、名前の拡張子で補う。ページが種類を言わないファイルは octet-stream（何でもあり）で届く。
 * Android は、開くアプリを探すのに種類が要る（octet-stream だと探せず、共有の画面になる）。
 * iPhone は補わない: Quick Look は拡張子で見分けるので種類は要らず、種類を変えると、共有の画面に回ったとき
 * expo-sharing が種類の拡張子をつけた名前（実績.XLSX.xlsx など）で渡してしまう
 */
export function mimeFor(name: string, mime: string): string {
  if (Platform.OS !== 'android' || (mime && mime !== 'application/octet-stream')) return mime;
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '';
  return (Object.hasOwn(MIME_BY_EXTENSION, ext) ? MIME_BY_EXTENSION[ext] : undefined) ?? (mime || 'application/octet-stream');
}

/** ファイル名に使えない文字を除き、拡張子をそろえる。名前がなければ fallback（画面の名前と日時）にする */
export function fileName(name: string, mime: string, fallback: string): string {
  const ext = EXTENSIONS[mime] ?? '';
  let base = (name || fallback).replace(/[\\/:*?"<>|\r\n\t]/g, '_').trim() || 'download';
  if (ext && !base.toLowerCase().endsWith(`.${ext}`)) base = `${base.replace(/\.(pdf|bin|dat)$/i, '')}.${ext}`;
  return base;
}

/** 受け取った中身（base64）を、一時的な場所にファイルとして置く。置いたファイルを返す */
export async function saveIncoming(base64: string, name: string): Promise<File> {
  discardOld();
  const folder = new Directory(Paths.cache, FOLDER, String(Date.now())); // 同じ名前のファイルが重ならないように、毎回別のフォルダ
  folder.create({ intermediates: true });
  const file = new File(folder, name);
  await file.write(base64, { encoding: 'base64' });
  return file;
}

/** 受け取った中身（バイト列）を、一時的な場所にファイルとして置く。置いたファイルを返す */
export async function saveIncomingBytes(bytes: Uint8Array, name: string): Promise<File> {
  discardOld();
  const folder = new Directory(Paths.cache, FOLDER, String(Date.now()));
  folder.create({ intermediates: true });
  const file = new File(folder, name);
  await file.write(bytes);
  return file;
}

/** この端末のファイル（選んだ写真など）の中身を読む */
export async function readBytes(uri: string): Promise<Uint8Array<ArrayBuffer>> {
  return new File(uri).bytes();
}

/** 古い（10 分より前に置いた）ファイルを消す。all なら、すべて消す（ログアウト） */
export function discardOld(all = false): void {
  try {
    const root = new Directory(Paths.cache, FOLDER);
    if (!root.exists) return;
    for (const entry of root.list()) {
      const savedAt = Number(entry.name);
      if (all || !Number.isFinite(savedAt) || Date.now() - savedAt > KEEP_MS) entry.delete();
    }
  } catch {
    // 消せなくても困らない（キャッシュは iPhone も消す）
  }
}

/** 端末の標準のプレビュー（iPhone は Quick Look、Android は開けるアプリ）で見せる。見せられないときは、共有の画面を出す */
export async function openFile(file: File, title: string, mime: string): Promise<void> {
  try {
    if (await File.canPreview(file, { mimeType: mime })) {
      await File.preview(file, { title, mimeType: mime });
      return;
    }
  } catch {
    // プレビューできない（古い Expo Go など）→ 共有の画面へ
  }
  await shareFile(file.uri, mime);
}

/** 端末の共有の画面（iPhone は「ファイル」に保存・AirDrop・プリントなど。Android は保存・送る）を出す */
export async function shareFile(uri: string, mime: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) return;
  await Sharing.shareAsync(uri, {
    mimeType: mime,
    UTI: mime === 'application/pdf' ? 'com.adobe.pdf' : undefined,
  });
}

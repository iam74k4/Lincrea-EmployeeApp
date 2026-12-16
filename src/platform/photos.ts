// 写真を選ぶ・撮る（金券の領収書の添付）。端末の写真の選び方とカメラを、expo-image-picker で開く。
//
// iPhone で選んだ写真は HEIC のことがあるので、互換の形（JPEG）で受け取る（L-Connec+ は JPEG・PNG・PDF だけを受け付ける）。
// 大きすぎないよう、JPEG は画質を少し落として受け取り、長い辺が MAX_SIDE を超える写真は縮める（expo-image-manipulator。
// いまのカメラの写真は 1 枚で数 MB から 10 MB ほどあり、送るのに時間がかかる。領収書の字は、長い辺が 2000 あれば読める）。
// カメラは、使う人が許したときだけ開く（許していなければ 'denied'）。
// 写真の部品のないビルド（入れる前に作った開発用のビルドなど）では、読み込むだけでアプリ全体が止まるので、あるときだけ読む。
// 縮める部品がないビルドでは、縮めずにそのまま渡す。
import { requireOptionalNativeModule } from 'expo';
import type * as ImageManipulatorModule from 'expo-image-manipulator';
import type * as ImagePickerModule from 'expo-image-picker';

const ImagePicker: typeof ImagePickerModule | null = requireOptionalNativeModule('ExponentImagePicker')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('expo-image-picker') as typeof ImagePickerModule)
  : null;

const Manipulator: typeof ImageManipulatorModule | null = requireOptionalNativeModule('ExpoImageManipulator')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('expo-image-manipulator') as typeof ImageManipulatorModule)
  : null;

/** 写真の長い辺の上限（ピクセル）。これを超える写真だけ縮める */
export const MAX_SIDE = 2000;
const QUALITY = 0.7;

export type PickedPhoto = { uri: string; mime: string };

const OPTIONS: ImagePickerModule.ImagePickerOptions = {
  mediaTypes: 'images',
  quality: QUALITY,
  exif: false,
  preferredAssetRepresentationMode: 'compatible' as ImagePickerModule.UIImagePickerPreferredAssetRepresentationMode,
};

/** 拡張子から中身の種類（選んだ写真が種類を言わないとき） */
function mimeOf(asset: ImagePickerModule.ImagePickerAsset): string {
  if (asset.mimeType) return asset.mimeType === 'image/jpg' ? 'image/jpeg' : asset.mimeType;
  return /\.png$/i.test(asset.uri) ? 'image/png' : 'image/jpeg';
}

/**
 * 長い辺が MAX_SIDE を超える写真を、縦横の比のまま縮める（PNG は PNG のまま、ほかは JPEG）。
 * 縮める部品がない・縮められなかったときは、もとの写真をそのまま返す（添付を止めない）
 */
async function fit(asset: ImagePickerModule.ImagePickerAsset): Promise<PickedPhoto> {
  const mime = mimeOf(asset);
  if (!Manipulator || Math.max(asset.width, asset.height) <= MAX_SIDE) return { uri: asset.uri, mime };
  try {
    // 読むときから小さく読む（大きい写真をまるごとメモリに広げない）。そのうえで、長い辺を MAX_SIDE にそろえる
    const context = Manipulator.ImageManipulator.manipulate(asset.uri, { maxWidth: MAX_SIDE, maxHeight: MAX_SIDE });
    context.resize(asset.width >= asset.height ? { width: MAX_SIDE } : { height: MAX_SIDE });
    const image = await context.renderAsync();
    const png = mime === 'image/png';
    const saved = await image.saveAsync(png ? { format: Manipulator.SaveFormat.PNG } : { format: Manipulator.SaveFormat.JPEG, compress: QUALITY });
    image.release();
    context.release();
    return { uri: saved.uri, mime: png ? 'image/png' : 'image/jpeg' };
  } catch {
    return { uri: asset.uri, mime };
  }
}

/** 写真を 1 枚選ぶ・撮る。やめたら null、カメラを許していなければ 'denied'。写真の部品がなければ投げる */
export async function pickPhoto(source: 'library' | 'camera'): Promise<PickedPhoto | null | 'denied'> {
  if (!ImagePicker) throw new Error('このビルドでは写真を選べません。');
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return 'denied';
  }
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(OPTIONS) : await ImagePicker.launchImageLibraryAsync(OPTIONS);
  const asset = result.canceled ? undefined : result.assets[0];
  return asset ? fit(asset) : null;
}

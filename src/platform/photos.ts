// 写真を選ぶ・撮る（金券の領収書の添付）。端末の写真の選び方とカメラを、expo-image-picker で開く。
//
// iPhone で選んだ写真は HEIC のことがあるので、互換の形（JPEG）で受け取る（L-Connec+ は JPEG・PNG・PDF だけを受け付ける）。
// 大きすぎないよう、JPEG は少し縮めて受け取る。カメラは、使う人が許したときだけ開く（許していなければ 'denied'）。
import * as ImagePicker from 'expo-image-picker';

export type PickedPhoto = { uri: string; mime: string };

const OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: 'images',
  quality: 0.7,
  exif: false,
  preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
};

/** 拡張子から中身の種類（選んだ写真が種類を言わないとき） */
function mimeOf(asset: ImagePicker.ImagePickerAsset): string {
  if (asset.mimeType) return asset.mimeType === 'image/jpg' ? 'image/jpeg' : asset.mimeType;
  return /\.png$/i.test(asset.uri) ? 'image/png' : 'image/jpeg';
}

/** 写真を 1 枚選ぶ・撮る。やめたら null、カメラを許していなければ 'denied' */
export async function pickPhoto(source: 'library' | 'camera'): Promise<PickedPhoto | null | 'denied'> {
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) return 'denied';
  }
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(OPTIONS) : await ImagePicker.launchImageLibraryAsync(OPTIONS);
  const asset = result.canceled ? undefined : result.assets[0];
  return asset ? { uri: asset.uri, mime: mimeOf(asset) } : null;
}

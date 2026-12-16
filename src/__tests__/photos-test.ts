// 写真を選ぶ・撮る（src/platform/photos.ts）。長い辺が上限を超える写真だけ縮め、縮められなければそのまま渡す。
import * as ImagePicker from 'expo-image-picker';

import { MAX_SIDE, pickPhoto } from '../platform/photos';

const mockSave = jest.fn();
const mockResize = jest.fn();
const mockRender = jest.fn();
const mockManipulate = jest.fn();

jest.mock('expo', () => ({ requireOptionalNativeModule: () => ({}) }));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
  ImageManipulator: { manipulate: (...args: unknown[]) => mockManipulate(...args) },
}));
const picker = ImagePicker as jest.Mocked<typeof ImagePicker>;

type Asset = { uri: string; width: number; height: number; mimeType?: string };
const picked = (asset: Asset) => ({ canceled: false, assets: [asset] }) as unknown as ImagePicker.ImagePickerResult;

beforeEach(() => {
  jest.clearAllMocks();
  mockSave.mockResolvedValue({ uri: 'file:///cache/small.jpg', width: MAX_SIDE, height: 1500 });
  mockRender.mockResolvedValue({ saveAsync: mockSave, release: jest.fn() });
  mockManipulate.mockReturnValue({ resize: mockResize, renderAsync: mockRender, release: jest.fn() });
});

describe('pickPhoto', () => {
  test('長い辺が上限までの写真は、そのまま渡す（縮めない）', async () => {
    picker.launchImageLibraryAsync.mockResolvedValue(picked({ uri: 'file:///a.jpg', width: MAX_SIDE, height: 1200, mimeType: 'image/jpg' }));
    expect(await pickPhoto('library')).toEqual({ uri: 'file:///a.jpg', mime: 'image/jpeg' });
    expect(mockManipulate).not.toHaveBeenCalled();
  });

  test('横長の大きい写真は、幅を上限にして JPEG で保存する（読むときから小さく読む）', async () => {
    picker.launchImageLibraryAsync.mockResolvedValue(picked({ uri: 'file:///big.jpg', width: 4032, height: 3024, mimeType: 'image/jpeg' }));
    expect(await pickPhoto('library')).toEqual({ uri: 'file:///cache/small.jpg', mime: 'image/jpeg' });
    expect(mockManipulate).toHaveBeenCalledWith('file:///big.jpg', { maxWidth: MAX_SIDE, maxHeight: MAX_SIDE });
    expect(mockResize).toHaveBeenCalledWith({ width: MAX_SIDE });
    expect(mockSave).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.7 });
  });

  test('縦長の大きい PNG は、高さを上限にして PNG のまま保存する', async () => {
    mockSave.mockResolvedValue({ uri: 'file:///cache/small.png', width: 923, height: MAX_SIDE });
    picker.launchImageLibraryAsync.mockResolvedValue(picked({ uri: 'file:///shot.PNG', width: 1290, height: 2796 }));
    expect(await pickPhoto('library')).toEqual({ uri: 'file:///cache/small.png', mime: 'image/png' });
    expect(mockResize).toHaveBeenCalledWith({ height: MAX_SIDE });
    expect(mockSave).toHaveBeenCalledWith({ format: 'png' });
  });

  test('縮められなかったら、もとの写真をそのまま渡す（添付を止めない）', async () => {
    mockRender.mockRejectedValue(new Error('読めない'));
    picker.launchImageLibraryAsync.mockResolvedValue(picked({ uri: 'file:///big.jpg', width: 8064, height: 6048, mimeType: 'image/jpeg' }));
    expect(await pickPhoto('library')).toEqual({ uri: 'file:///big.jpg', mime: 'image/jpeg' });
  });

  test('カメラを許していなければ denied。やめたら null', async () => {
    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: false } as ImagePicker.PermissionResponse);
    expect(await pickPhoto('camera')).toBe('denied');
    expect(picker.launchCameraAsync).not.toHaveBeenCalled();

    picker.requestCameraPermissionsAsync.mockResolvedValue({ granted: true } as ImagePicker.PermissionResponse);
    picker.launchCameraAsync.mockResolvedValue({ canceled: true, assets: null });
    expect(await pickPhoto('camera')).toBeNull();
  });
});

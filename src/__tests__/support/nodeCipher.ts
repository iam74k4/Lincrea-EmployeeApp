// 端末の暗号の部品（modules/ezcraft-cipher の Swift・Kotlin）と同じ計算を、Node の crypto・zlib でする（テスト用）。
// 内部の口のテスト（sessionClient-test・sessionWrite-test）が、src/platform/ezcraftCipher の代わりに使う:
//   jest.mock('../platform/ezcraftCipher', () => jest.requireActual('./support/nodeCipher').cipherModule());
// unpack は、サーバーの側の戻し方。送った中身に戻ることを確かめるのに使う。
import * as crypto from 'crypto';
import * as zlib from 'zlib';

/** src/platform/ezcraftCipher の代わりの中身 */
export function cipherModule() {
  const evp = (password: Buffer, salt: Buffer) => {
    let derived = Buffer.alloc(0);
    let block = Buffer.alloc(0);
    while (derived.length < 48) {
      block = crypto.createHash('md5').update(Buffer.concat([block, password, salt])).digest();
      derived = Buffer.concat([derived, block]);
    }
    return { key: derived.subarray(0, 32), iv: derived.subarray(32, 48) };
  };
  return {
    ezcraftCipher: {
      pbkdf2Sha256: jest.fn(async (password: string, salt: string, iterations: number, keyBytes: number) =>
        crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(salt, 'utf8'), Math.min(iterations, 1000), keyBytes, 'sha256').toString('base64'),
      ),
      deflateRawBase64: jest.fn(async (text: string) => zlib.deflateRawSync(Buffer.from(text, 'utf8')).toString('base64')),
      aesEncrypt: jest.fn(async (plaintext: string, passphrase: string) => {
        const salt = crypto.randomBytes(8);
        const { key, iv } = evp(Buffer.from(passphrase, 'utf8'), salt);
        const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
        const sealed = Buffer.concat([cipher.update(Buffer.from(plaintext, 'utf8')), cipher.final()]);
        return Buffer.concat([Buffer.from('Salted__'), salt, sealed]).toString('base64');
      }),
    },
  };
}

/** サーバーの側の戻し方（CryptoJS.AES.decrypt と zlib.inflateRawSync と同じ） */
export function unpack(body: string, passphrase: string): string {
  const chunks = JSON.parse(body) as string[];
  const base64 = chunks
    .map((chunk) => {
      const raw = Buffer.from(chunk, 'base64');
      expect(raw.subarray(0, 8).toString()).toBe('Salted__');
      const salt = raw.subarray(8, 16);
      let derived = Buffer.alloc(0);
      let block = Buffer.alloc(0);
      while (derived.length < 48) {
        block = crypto.createHash('md5').update(Buffer.concat([block, Buffer.from(passphrase, 'utf8'), salt])).digest();
        derived = Buffer.concat([derived, block]);
      }
      const decipher = crypto.createDecipheriv('aes-256-cbc', derived.subarray(0, 32), derived.subarray(32, 48));
      return Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
    })
    .join('');
  return zlib.inflateRawSync(Buffer.from(base64, 'base64')).toString('utf8');
}

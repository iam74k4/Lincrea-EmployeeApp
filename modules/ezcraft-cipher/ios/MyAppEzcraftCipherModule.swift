// EZCraft の内部の口（/procedure/BigData/...）に送る中身を、ページの JS（CryptoJS と zlib）と同じ形にする（Android は ../android の同じ3つの関数）。
// 包み方の全体（base64 にして 1 MiB ごとに切り、JSON の配列にする）は、src/server/ezcraft/session/pack.ts。ここは重い計算だけをする:
//   - 合言葉: PBKDF2-HMAC-SHA256。ページは 25 万回まわす（JS では遅いので、端末の CommonCrypto で）
//   - 圧縮: raw DEFLATE（zlib の頭なし。Node の deflateRawSync と同じ形）
//   - 暗号: CryptoJS の AES.encrypt(文字, 合言葉) と同じ OpenSSL の形（8 バイトの塩、MD5 の EvpKDF で鍵と IV、AES-256-CBC・PKCS7、"Salted__" 付き）
// どれも端末の外に何も出さず、覚えもしない。
import CommonCrypto
import CryptoKit
import ExpoModulesCore
import Foundation

public class MyAppEzcraftCipherModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MyAppEzcraftCipher")

    // password・salt は UTF-8 のバイトで使う（CryptoJS が文字を受け取ったときと同じ）。返すのは base64
    AsyncFunction("pbkdf2Sha256") { (password: String, salt: String, iterations: Int, keyBytes: Int) throws -> String in
      guard iterations > 0, keyBytes > 0, !password.isEmpty else {
        throw CipherFailedException("pbkdf2: bad arguments")
      }
      let passwordBytes = Array(password.utf8)
      let saltBytes = Array(salt.utf8)
      var derived = [UInt8](repeating: 0, count: keyBytes)
      // 長さは先に取る（&derived と derived.count を同じ呼び出しに書くと、Swift の同時アクセスの決まりにふれる）
      let derivedLength = derived.count
      let status = passwordBytes.withUnsafeBufferPointer { passwordPointer in
        passwordPointer.withMemoryRebound(to: CChar.self) { passwordChars in
          CCKeyDerivationPBKDF(
            CCPBKDFAlgorithm(kCCPBKDF2),
            passwordChars.baseAddress, passwordChars.count,
            saltBytes, saltBytes.count,
            CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
            UInt32(iterations),
            &derived, derivedLength
          )
        }
      }
      guard status == kCCSuccess else {
        throw CipherFailedException("pbkdf2: \(status)")
      }
      return Data(derived).base64EncodedString()
    }

    // 文字（UTF-8）を raw DEFLATE で縮めて、base64 にする。NSData の .zlib は頭のない DEFLATE（RFC 1951）
    AsyncFunction("deflateRawBase64") { (text: String) throws -> String in
      let input = Data(text.utf8)
      guard !input.isEmpty else {
        throw CipherFailedException("deflate: empty input")
      }
      let compressed = try (input as NSData).compressed(using: .zlib)
      return (compressed as Data).base64EncodedString()
    }

    // CryptoJS.AES.encrypt(plaintext, passphrase).toString() と同じ形の文字を返す（塩は毎回新しく作る）
    AsyncFunction("aesEncrypt") { (plaintext: String, passphrase: String) throws -> String in
      var salt = [UInt8](repeating: 0, count: 8)
      let saltLength = salt.count
      guard SecRandomCopyBytes(kSecRandomDefault, saltLength, &salt) == errSecSuccess else {
        throw CipherFailedException("aes: no random bytes")
      }
      let (key, iv) = MyAppEzcraftCipherModule.evpBytesToKey(password: Array(passphrase.utf8), salt: salt, keyLength: 32, ivLength: 16)
      let input = Array(plaintext.utf8)
      let outputLength = input.count + kCCBlockSizeAES128
      var output = [UInt8](repeating: 0, count: outputLength)
      var written = 0
      let status = CCCrypt(
        CCOperation(kCCEncrypt),
        CCAlgorithm(kCCAlgorithmAES),
        CCOptions(kCCOptionPKCS7Padding),
        key, key.count,
        iv,
        input, input.count,
        &output, outputLength,
        &written
      )
      guard status == kCCSuccess else {
        throw CipherFailedException("aes: \(status)")
      }
      var sealed = Data("Salted__".utf8)
      sealed.append(contentsOf: salt)
      sealed.append(contentsOf: output[0..<written])
      return sealed.base64EncodedString()
    }
  }

  // OpenSSL の EVP_BytesToKey（MD5・1 回）。CryptoJS の EvpKDF の既定と同じ: D1 = MD5(合言葉 + 塩)、Dn = MD5(Dn-1 + 合言葉 + 塩)
  static func evpBytesToKey(password: [UInt8], salt: [UInt8], keyLength: Int, ivLength: Int) -> ([UInt8], [UInt8]) {
    var derived = [UInt8]()
    var block = [UInt8]()
    while derived.count < keyLength + ivLength {
      var md5 = Insecure.MD5()
      md5.update(data: block)
      md5.update(data: password)
      md5.update(data: salt)
      block = Array(md5.finalize())
      derived.append(contentsOf: block)
    }
    return (Array(derived[0..<keyLength]), Array(derived[keyLength..<(keyLength + ivLength)]))
  }
}

internal final class CipherFailedException: GenericException<String>, @unchecked Sendable {
  override var reason: String {
    "暗号の処理に失敗しました（\(param)）"
  }
}

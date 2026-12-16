// EZCraft の内部の口（/procedure/BigData/...）に送る中身を、ページの JS（CryptoJS と zlib）と同じ形にする（iPhone の ../../ios と同じ3つの関数）。
// 包み方の全体（base64 にして 1 MiB ごとに切り、JSON の配列にする）は、src/server/ezcraft/session/pack.ts。ここは重い計算だけをする:
//   - 合言葉: PBKDF2-HMAC-SHA256。ページは 25 万回まわす（JS では遅いので、端末で）
//   - 圧縮: raw DEFLATE（zlib の頭なし。Node の deflateRawSync と同じ形）
//   - 暗号: CryptoJS の AES.encrypt(文字, 合言葉) と同じ OpenSSL の形（8 バイトの塩、MD5 の EvpKDF で鍵と IV、AES-256-CBC・PKCS7、"Salted__" 付き）
// どれも端末の外に何も出さず、覚えもしない。
package expo.modules.myappezcraftcipher

import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.zip.Deflater
import javax.crypto.Cipher
import javax.crypto.Mac
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

class MyAppEzcraftCipherModule : Module() {
  private val random = SecureRandom()

  override fun definition() = ModuleDefinition {
    Name("MyAppEzcraftCipher")

    // password・salt は UTF-8 のバイトで使う（CryptoJS が文字を受け取ったときと同じ）。返すのは base64。
    // PBKDF2 は自分でまわす（SecretKeyFactory の PBKDF2 は、合言葉の文字をバイトに直す方法が端末によって違うことがあるため）
    AsyncFunction("pbkdf2Sha256") { password: String, salt: String, iterations: Int, keyBytes: Int ->
      if (iterations <= 0 || keyBytes <= 0 || password.isEmpty()) throw CipherFailedException("pbkdf2: bad arguments")
      val derived = pbkdf2Sha256(password.toByteArray(Charsets.UTF_8), salt.toByteArray(Charsets.UTF_8), iterations, keyBytes)
      Base64.encodeToString(derived, Base64.NO_WRAP)
    }

    // 文字（UTF-8）を raw DEFLATE で縮めて、base64 にする（Deflater の nowrap = 頭と終わりの印なし）
    AsyncFunction("deflateRawBase64") { text: String ->
      val input = text.toByteArray(Charsets.UTF_8)
      if (input.isEmpty()) throw CipherFailedException("deflate: empty input")
      val deflater = Deflater(Deflater.DEFAULT_COMPRESSION, true)
      try {
        deflater.setInput(input)
        deflater.finish()
        val out = ByteArrayOutputStream(input.size / 2 + 64)
        val buffer = ByteArray(8192)
        while (!deflater.finished()) {
          val n = deflater.deflate(buffer)
          out.write(buffer, 0, n)
        }
        Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
      } finally {
        deflater.end()
      }
    }

    // CryptoJS.AES.encrypt(plaintext, passphrase).toString() と同じ形の文字を返す（塩は毎回新しく作る）
    AsyncFunction("aesEncrypt") { plaintext: String, passphrase: String ->
      val salt = ByteArray(8).also { random.nextBytes(it) }
      val derived = evpBytesToKey(passphrase.toByteArray(Charsets.UTF_8), salt, 32 + 16)
      val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
      cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(derived, 0, 32, "AES"), IvParameterSpec(derived, 32, 16))
      val sealed = cipher.doFinal(plaintext.toByteArray(Charsets.UTF_8))
      Base64.encodeToString("Salted__".toByteArray(Charsets.US_ASCII) + salt + sealed, Base64.NO_WRAP)
    }
  }

  private fun pbkdf2Sha256(password: ByteArray, salt: ByteArray, iterations: Int, keyBytes: Int): ByteArray {
    val mac = Mac.getInstance("HmacSHA256")
    mac.init(SecretKeySpec(password, "HmacSHA256"))
    val blockLength = mac.macLength
    val blocks = (keyBytes + blockLength - 1) / blockLength
    val out = ByteArray(blocks * blockLength)
    for (index in 1..blocks) {
      mac.update(salt)
      mac.update(byteArrayOf((index ushr 24).toByte(), (index ushr 16).toByte(), (index ushr 8).toByte(), index.toByte()))
      var u = mac.doFinal()
      val t = u.copyOf()
      for (round in 1 until iterations) {
        u = mac.doFinal(u)
        for (k in t.indices) t[k] = (t[k].toInt() xor u[k].toInt()).toByte()
      }
      System.arraycopy(t, 0, out, (index - 1) * blockLength, blockLength)
    }
    return out.copyOf(keyBytes)
  }

  // OpenSSL の EVP_BytesToKey（MD5・1 回）。CryptoJS の EvpKDF の既定と同じ: D1 = MD5(合言葉 + 塩)、Dn = MD5(Dn-1 + 合言葉 + 塩)
  private fun evpBytesToKey(password: ByteArray, salt: ByteArray, length: Int): ByteArray {
    val md5 = MessageDigest.getInstance("MD5")
    val out = ByteArrayOutputStream(length + 16)
    var block = ByteArray(0)
    while (out.size() < length) {
      md5.reset()
      md5.update(block)
      md5.update(password)
      md5.update(salt)
      block = md5.digest()
      out.write(block)
    }
    return out.toByteArray().copyOf(length)
  }
}

private class CipherFailedException(detail: String) :
  CodedException("ERR_EZCRAFT_CIPHER", "暗号の処理に失敗しました（$detail）", null)

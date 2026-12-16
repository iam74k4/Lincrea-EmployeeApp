// ログアウトで、サーバー側のログインを終わらせる（いまは EZCraft の GET /logout）。
// 審査用のデモはサーバーにつないでいないので、何も送らない（ほかの *Source.ts と同じく、分かれ道はここに置く。
// src/__tests__/demoNoServer-test.ts が、デモで呼んでもサーバーに触れないことを確かめる）。
import { logout, type Session } from '../auth/login';

/** サーバー側のログインを終わらせる。失敗しても止めない（サーバーのログインは、期限で切れる） */
export async function endServerLogin(session: Session): Promise<void> {
  if (session.demo) return;
  await logout();
}

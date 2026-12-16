#!/usr/bin/env bash
# Gradle を動かす（android フォルダで `bash ../.github/android/gradle-retry.sh <Gradle の引数>`）。
# 部品（プラグイン・ライブラリ）を取ってこられずに落ちたときだけ、少し待ってもう一度動かす（3 回まで）。
# Gradle Plugin Portal・Maven の答えがときどき途切れるため（2026-12-16 に、控えのないプルリクエストで 2 回、
# foojay-resolver-convention を取れずに落ち、やり直したら通った）。コンパイルの誤りなど、ほかの理由で落ちたときはやり直さない。
set -uo pipefail

log="${RUNNER_TEMP:-/tmp}/gradle-retry.log"
for attempt in 1 2 3; do
  ./gradlew "$@" 2>&1 | tee "$log"
  status=${PIPESTATUS[0]}
  if [ "$status" -eq 0 ]; then
    exit 0
  fi
  if [ "$attempt" -lt 3 ] && grep -qiE 'could not resolve|could not (get|head|download)|read timed out|connect timed out|connection reset|remote host terminated' "$log"; then
    echo "::warning::Gradle が部品を取ってこられませんでした。60 秒待って、もう一度作ります（$((attempt + 1)) 回目）"
    sleep 60
    continue
  fi
  exit "$status"
done

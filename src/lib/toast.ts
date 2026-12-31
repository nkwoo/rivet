// 어느 컴포넌트에서나 앱 하단 토스트를 띄우기 위한 작은 구독 저장소. App이 구독합니다.
import { messages } from "../i18n/index.ts";

const listeners = new Set<(message: string) => void>();

export function notify(message: string): void {
  for (const fn of listeners) fn(message);
}

export function subscribeToast(fn: (message: string) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 클립보드에 복사하고 결과를 토스트로 알립니다. */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify(messages().menu.copied);
  } catch {
    notify(messages().menu.copyFailed);
  }
}

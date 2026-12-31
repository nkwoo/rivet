// 우클릭 메뉴에서 쓰는 순수 계산. 런타임 import가 없어야 `node --test`로 바로 검사할 수 있습니다.
import type { Profile } from "./api.ts";

/** POSIX 셸에 글자 그대로 넘기도록 작은따옴표로 감쌉니다. */
export function shellQuote(path: string): string {
  return `'${path.replaceAll("'", "'\\''")}'`;
}

/**
 * 터미널이 따옴표 안에서도 해석하는 제어 문자(^C, ^U, ESC, DEL 등)가 있는지.
 * 이런 이름을 셸에 입력하면 따옴표를 벗어나 다른 명령이 실행될 수 있어, 터미널로 보내지 않습니다.
 */
export function hasControlChars(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  return /[\u0000-\u001f\u007f]/.test(text);
}

/** `user@host:port` (사용자가 없으면 `host:port`) */
export function profileAddress(p: Pick<Profile, "username" | "host" | "port">): string {
  return `${p.username ? `${p.username}@` : ""}${p.host}:${p.port}`;
}

/** 같은 곳에 접속하는 OpenSSH 명령. 점프 연결이 있으면 접속 순서(바깥쪽부터)대로 `-J`에 넣습니다. */
export function sshCommand(p: Profile, profiles: Profile[]): string {
  const jumps: Profile[] = [];
  const seen = new Set([p.id]);
  let next = profiles.find((x) => x.id === p.jumpProfileId);
  while (next && !seen.has(next.id)) {
    seen.add(next.id);
    jumps.unshift(next);
    const id: string | null = next.jumpProfileId;
    next = profiles.find((x) => x.id === id);
  }
  const parts = ["ssh", "-p", String(p.port)];
  if (jumps.length > 0) parts.push("-J", jumps.map(profileAddress).join(","));
  parts.push(p.username ? `${p.username}@${p.host}` : p.host);
  return parts.join(" ");
}

/** `name`에 `suffix(1)`, `suffix(2)`, … 를 붙여 `existing`과 겹치지 않는 첫 이름 */
export function duplicateName(name: string, existing: string[], suffix: (n: number) => string): string {
  const taken = new Set(existing);
  for (let n = 1; ; n++) {
    const candidate = name + suffix(n);
    if (!taken.has(candidate)) return candidate;
  }
}

/** 메뉴가 창(`vw`×`vh`) 밖으로 나가지 않도록 왼쪽 위 좌표를 보정합니다. */
export function placeMenu(
  x: number,
  y: number,
  w: number,
  h: number,
  vw: number,
  vh: number,
  margin = 4,
): { left: number; top: number } {
  const clamp = (pos: number, size: number, limit: number) =>
    Math.max(margin, pos + size > limit - margin ? limit - size - margin : pos);
  return { left: clamp(x, w, vw), top: clamp(y, h, vh) };
}

/** 끊기면 사용자가 잃는 것이 있는 창(연결됨·연결 중) 수 */
export function liveCount(states: (string | undefined)[]): number {
  return states.filter((s) => s === "connected" || s === "connecting").length;
}

/** 우클릭한 행이 이미 선택돼 있으면 선택을 유지하고, 아니면 그 행만 선택합니다. */
export function contextSelection(selected: ReadonlySet<string>, clicked: string): Set<string> {
  return selected.has(clicked) ? new Set(selected) : new Set([clicked]);
}

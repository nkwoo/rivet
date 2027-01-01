// 빌드된 프론트엔드(dist/)를 WebKit에서 열어 첫 화면이 그려지는지 확인합니다.
//
//   npm run build && npm run test:webview
//
// 실제 앱과 같은 조건을 맞춥니다.
// - tauri.conf.json의 CSP를 응답 헤더로 적용
// - `freezePrototype`이 켜져 있으면 페이지 스크립트보다 먼저 Object.prototype을 얼림
//   (Tauri가 웹뷰에 주입하는 것과 같음. xterm 6이 이 조건에서 모듈 로드 중 예외를 던져
//   0.2.2가 검은 화면이 되었음)
// - Tauri IPC는 빈 결과를 돌려주는 최소 모의로 대체
//
// 페이지 예외가 나거나 #root가 비어 있으면 실패합니다.
import { webkit } from "playwright";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const dist = join(root, "dist");
const conf = JSON.parse(await readFile(join(root, "src-tauri/tauri.conf.json"), "utf8"));
const csp = conf.app?.security?.csp;
const freezePrototype = conf.app?.security?.freezePrototype === true;

const TYPES = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const server = http.createServer(async (req, res) => {
  const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
  const file = normalize(join(dist, path === "/" ? "index.html" : path));
  if (!file.startsWith(dist + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      ...(csp ? { "content-security-policy": csp } : {}),
    });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
const port = typeof address === "object" && address ? address.port : 0;

const browser = await webkit.launch();
const failures = [];
try {
  const page = await browser.newPage();
  await page.addInitScript((freeze) => {
    if (freeze) Object.freeze(Object.prototype);
    let next = 0;
    const callbacks = new Map();
    /** local_open으로 넘어온 경로 (확인 창을 거쳤는지 검사) */
    window.__opened = [];
    /** 터미널로 보낸 입력과, 웹 클립보드 읽기 호출 횟수 */
    window.__typed = "";
    window.__webClipboardReads = 0;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async () => {},
        readText: async () => {
          window.__webClipboardReads++;
          return "from-web";
        },
      },
    });
    window.__TAURI_INTERNALS__ = {
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { windowLabel: "main", label: "main" },
      },
      transformCallback: (fn) => {
        callbacks.set(++next, fn);
        return next;
      },
      unregisterCallback: () => {},
      convertFileSrc: (p) => p,
      invoke: async (cmd, args) => {
        if (cmd === "plugin:event|listen") return ++next;
        // 우클릭 메뉴 확인용 연결 하나
        if (cmd === "profile_list")
          return [
            {
              id: "p1", name: "web-01", protocol: "ssh", host: "web-01", port: 22, username: "deploy",
              authMethod: "agent", keyPath: null, group: null, tags: [], notes: "", favorite: false,
              rdp: null, jumpProfileId: null, createdAt: 0, updatedAt: 0,
            },
            {
              id: "p2", name: "files-01", protocol: "ftps", host: "files-01", port: 21, username: "deploy",
              authMethod: "password", keyPath: null, group: null, tags: [], notes: "", favorite: false,
              rdp: null, jumpProfileId: null, createdAt: 0, updatedAt: 0,
            },
          ];
        // 파일 탐색기 확인용: 바로 연결되는 FTPS 세션과 로컬 파일 하나
        if (cmd === "ftp_connect") {
          const message = { type: "connected", transport: "tlsCa", kex: "", cipher: "", hostKeyAlgorithm: "", fingerprint: "" };
          setTimeout(() => callbacks.get(args.events.id)({ index: 0, message }), 0);
          return "s1";
        }
        if (cmd === "ssh_connect") {
          const message = { type: "connected", transport: "ssh", kex: "k", cipher: "c", hostKeyAlgorithm: "h", fingerprint: "f" };
          setTimeout(() => callbacks.get(args.events.id)({ index: 0, message }), 0);
          return "s2";
        }
        if (cmd === "ssh_write") {
          window.__typed += args.data;
          return null;
        }
        if (cmd === "clipboard_read_text") return "echo hi";
        if (cmd === "local_home" || cmd === "sftp_open") return "/home";
        if (cmd === "local_list" || cmd === "sftp_list")
          return {
            path: "/home", parent: "/", truncated: false,
            entries: [{ name: "setup.exe", kind: "file", size: 1, modified: 0, permissions: null }],
          };
        if (cmd === "transfer_subscribe") return [];
        if (cmd === "local_open") {
          window.__opened.push(args.path);
          return null;
        }
        if (/list|pins|hosts/.test(cmd)) return [];
        return null;
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  }, freezePrototype);

  page.on("pageerror", (e) => failures.push(`page error: ${e.message}`));
  page.on("console", (m) => {
    // 폰트 data: URL 거부는 CSP font-src 정책에 따른 것으로, 화면 표시에는 영향이 없습니다.
    if (m.type() === "error" && !m.text().startsWith("Refused to load data:font/")) {
      failures.push(`console error: ${m.text()}`);
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForLoadState("networkidle");
  const rendered = await page
    .waitForFunction(() => (document.getElementById("root")?.childElementCount ?? 0) > 0, null, {
      timeout: 5000,
    })
    .then(() => true)
    .catch(() => false);
  if (!rendered) failures.push("#root is empty: the app did not render");

  // 웹뷰 기본 우클릭 메뉴는 막고, 입력칸에서는 OS 메뉴(잘라내기/복사/붙여넣기)를 그대로 둡니다.
  if (rendered) {
    const menu = await page.evaluate(() => {
      const fire = (el) => {
        const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        return ev.defaultPrevented;
      };
      const input = document.querySelector("input");
      return {
        app: fire(document.getElementById("root").firstElementChild),
        input: input ? fire(input) : null,
      };
    });
    if (!menu.app) failures.push("default context menu not suppressed");

    // 연결 행 우클릭 → Rivet 메뉴가 열리고, Esc로 닫히며, 포커스가 원래 자리로 돌아옴
    const host = page.locator(".host-open").first();
    if ((await host.count()) === 0) failures.push("no host row to right-click");
    else {
      // WebKit은 버튼을 우클릭하면 포커스를 body로 옮기므로, 포커스를 가진 채 contextmenu만 보냅니다
      // (파일 목록처럼 포커스가 남는 영역과 같은 조건).
      await host.focus();
      const box = await host.boundingBox();
      await host.dispatchEvent("contextmenu", { button: 2, clientX: box.x + 10, clientY: box.y + 10 });
      const opened = await page.locator('.context-menu [role="menuitem"]').count();
      if (opened === 0) failures.push("context menu did not open on a host row");
      await page.keyboard.press("Escape");
      if ((await page.locator(".context-menu").count()) !== 0) failures.push("context menu did not close on Escape");
      const refocused = await page.evaluate(() => document.activeElement?.classList.contains("host-open") ?? false);
      if (!refocused) failures.push("focus not restored after closing the context menu");
    }
    if (menu.input === null) failures.push("no input on the first screen to check the context menu");
    else if (menu.input) failures.push("input context menu was suppressed");

    // "프로그램으로 열기"는 확인 창에서 승인해야만 OS로 넘어감
    await page.locator(".host-open", { hasText: "files-01" }).click();
    const row = page.locator(".pane-body").first().locator("tbody tr", { hasText: "setup.exe" });
    const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    const openWithApp = async () => {
      await row.click({ button: "right", timeout: 5000 });
      await page.getByRole("menuitem", { name: /Open with default app|프로그램으로 열기/ }).click({ timeout: 5000 });
    };
    const opened = () => page.evaluate(() => window.__opened);
    try {
      await openWithApp();
      if ((await opened()).length !== 0) failures.push("local file opened without confirmation");
      await dialog.getByText("setup.exe").first().waitFor({ timeout: 2000 });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached", timeout: 2000 });
      if ((await opened()).length !== 0) failures.push("local file opened after cancelling");
      await openWithApp();
      await dialog.locator(".button-danger").click({ timeout: 2000 });
      await page.waitForFunction(() => window.__opened.length > 0, null, { timeout: 2000 });
      const paths = await opened();
      if (paths.length !== 1 || paths[0] !== "/home/setup.exe") failures.push(`unexpected open: ${paths.join(", ")}`);
    } catch (e) {
      failures.push(`open confirmation: ${e.message.split("\n")[0]}`);
    }

    // 터미널 메뉴의 "붙여넣기"는 백엔드로 클립보드를 읽음. WKWebView는 navigator.clipboard.readText()를
    // 부르면 별도의 "붙여넣기" 버튼을 띄우므로 쓰지 않아야 함
    try {
      await page.locator(".host-open", { hasText: "web-01" }).click();
      await page.locator(".terminal-host:visible").click({ button: "right", timeout: 5000 });
      await page.getByRole("menuitem", { name: /^(Paste|붙여넣기)/ }).click({ timeout: 5000 });
      await page.waitForFunction(() => window.__typed !== "", null, { timeout: 2000 });
      const typed = await page.evaluate(() => window.__typed);
      if (typed !== "echo hi") failures.push(`unexpected paste: ${typed}`);
      if ((await page.evaluate(() => window.__webClipboardReads)) !== 0) {
        failures.push("terminal paste used navigator.clipboard.readText()");
      }
    } catch (e) {
      failures.push(`terminal paste: ${e.message.split("\n")[0]}`);
    }
  }
} finally {
  await browser.close();
  server.close();
}

console.log(`WebKit smoke test (freezePrototype: ${freezePrototype}, CSP: ${csp ? "on" : "off"})`);
if (failures.length > 0) {
  for (const f of failures) console.error(`  FAIL ${f}`);
  process.exit(1);
}
console.log("  ok: first screen rendered without errors");

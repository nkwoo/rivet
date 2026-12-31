import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { placeMenu } from "../lib/menu.ts";

export type MenuItem =
  | {
      label: string;
      onSelect: () => void;
      disabled?: boolean | undefined;
      danger?: boolean | undefined;
      shortcut?: string | undefined;
    }
  | "separator";

type OpenMenu = (e: MouseEvent, items: MenuItem[], onClose?: () => void) => void;

const MenuContext = createContext<OpenMenu>(() => undefined);

/** 우클릭 메뉴를 엽니다. 기본 메뉴와 상위 영역의 메뉴는 막습니다. */
export function useContextMenu(): OpenMenu {
  return useContext(MenuContext);
}

/** 앞뒤·연속 구분선을 정리합니다. */
function tidy(items: MenuItem[]): MenuItem[] {
  const out: MenuItem[] = [];
  for (const item of items) {
    if (item === "separator" && (out.length === 0 || out[out.length - 1] === "separator")) continue;
    out.push(item);
  }
  while (out[out.length - 1] === "separator") out.pop();
  return out;
}

interface MenuState {
  /** 열 때마다 새 값. 같은 자리에서 다시 열어도 메뉴를 새로 그림 */
  id: number;
  x: number;
  y: number;
  items: MenuItem[];
  onClose: (() => void) | undefined;
}

/** 앱에서 한 번에 하나만 열리는 우클릭 메뉴 */
export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const current = useRef<MenuState | null>(null);
  /** 메뉴를 열기 전 포커스가 있던 곳. 닫을 때 되돌려 키보드 조작이 이어지게 함 */
  const returnFocus = useRef<HTMLElement | null>(null);
  const seq = useRef(0);

  const close = useCallback(() => {
    const was = current.current;
    current.current = null;
    setMenu(null);
    const back = returnFocus.current;
    returnFocus.current = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
    was?.onClose?.();
  }, []);

  const open = useCallback<OpenMenu>(
    (e, items, onClose) => {
      e.preventDefault();
      e.stopPropagation();
      const list = tidy(items);
      if (current.current) close();
      if (list.length === 0) return;
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const next = { id: ++seq.current, x: e.clientX, y: e.clientY, items: list, onClose };
      current.current = next;
      setMenu(next);
    },
    [close],
  );

  return (
    <MenuContext.Provider value={open}>
      {children}
      {menu && createPortal(<Menu key={menu.id} menu={menu} onClose={close} />, document.body)}
    </MenuContext.Provider>
  );
}

function Menu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const enabled = menu.items
    .map((item, i) => (item !== "separator" && !item.disabled ? i : -1))
    .filter((i) => i >= 0);
  const [active, setActive] = useState(enabled[0] ?? -1);

  // 크기를 잰 뒤 창 안으로 보정
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    setPos(placeMenu(menu.x, menu.y, box.width, box.height, window.innerWidth, window.innerHeight));
    el.focus({ preventScroll: true });
  }, [menu.x, menu.y]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const dismiss = () => onClose();
    const scroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    window.addEventListener("scroll", scroll, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("scroll", scroll, true);
    };
  }, [onClose]);

  const run = (index: number) => {
    const item = menu.items[index];
    if (!item || item === "separator" || item.disabled) return;
    onClose();
    item.onSelect();
  };

  const keyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (enabled.length === 0) return;
      const at = enabled.indexOf(active);
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive(enabled[(at + step + enabled.length) % enabled.length] ?? -1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      run(active);
    }
  };

  return (
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      className="context-menu"
      style={{ left: pos.left, top: pos.top }}
      onKeyDown={keyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.items.map((item, i) =>
        item === "separator" ? (
          <div key={`sep-${i}`} role="separator" className="context-menu-sep" />
        ) : (
          <div
            key={`${i}-${item.label}`}
            role="menuitem"
            aria-disabled={item.disabled || undefined}
            className={`context-menu-item ${item.danger ? "is-danger" : ""} ${i === active ? "is-active" : ""}`}
            onPointerEnter={() => !item.disabled && setActive(i)}
            onClick={() => run(i)}
          >
            <span>{item.label}</span>
            {item.shortcut && <span className="context-menu-key mono">{item.shortcut}</span>}
          </div>
        ),
      )}
    </div>
  );
}

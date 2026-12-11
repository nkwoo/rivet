import { CloseIcon, PlusIcon } from "../components/Icons.tsx";
import { useI18n } from "../i18n/index.ts";
import { findPane, paneList, type PaneNode } from "./layout.ts";
import { useContextMenu } from "../components/ContextMenu.tsx";

export interface TabInfo {
  id: string;
  /** 탭 안의 창 배치. 분할하지 않은 탭은 창 하나 */
  layout: PaneNode;
  /** 포커스된 창 ID */
  focused: string;
}

interface TabBarProps {
  tabs: TabInfo[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew: () => void;
  onCloseOthers: (id: string) => void;
  onCloseRight: (id: string) => void;
  onDuplicate: (id: string) => void;
  onReconnect: (id: string) => void;
  /** 탭 안에 연결이 끊긴 창이 있는지 */
  canReconnect: (id: string) => boolean;
}

export function TabBar({
  tabs,
  activeId,
  onSelect,
  onClose,
  onNew,
  onCloseOthers,
  onCloseRight,
  onDuplicate,
  onReconnect,
  canReconnect,
}: TabBarProps) {
  const { m } = useI18n();
  const openMenu = useContextMenu();
  const tabMenu = (e: React.MouseEvent, id: string, index: number) =>
    openMenu(e, [
      { label: m.menu.closeTab, onSelect: () => onClose(id) },
      { label: m.menu.closeOthers, disabled: tabs.length < 2, onSelect: () => onCloseOthers(id) },
      { label: m.menu.closeRight, disabled: index >= tabs.length - 1, onSelect: () => onCloseRight(id) },
      "separator",
      { label: m.menu.duplicateTab, onSelect: () => onDuplicate(id) },
      { label: m.menu.reconnect, disabled: !canReconnect(id), onSelect: () => onReconnect(id) },
    ]);
  return (
    <div role="tablist" aria-label={m.tabs.label} className="tabbar">
      {tabs.map((t, index) => {
        const selected = t.id === activeId;
        const panes = paneList(t.layout);
        const profile = (findPane(t.layout, t.focused) ?? panes[0])?.profile;
        if (!profile) return null;
        return (
          <div
            key={t.id}
            className={`tab ${selected ? "is-active" : ""}`}
            onContextMenu={(e) => tabMenu(e, t.id, index)}
          >
            <button
              type="button"
              role="tab"
              aria-selected={selected}
              className="tab-label"
              onClick={() => onSelect(t.id)}
              onAuxClick={(e) => e.button === 1 && onClose(t.id)}
            >
              <span className="tab-proto mono">{profile.protocol.toUpperCase()}</span>
              {profile.name}
              {panes.length > 1 && (
                <span className="tab-panes mono" title={panes.map((p) => p.profile.name).join(", ")}>
                  {panes.length}
                </span>
              )}
            </button>
            <button
              type="button"
              className="tab-close"
              aria-label={m.tabs.close(profile.name)}
              onClick={() => onClose(t.id)}
            >
              <CloseIcon />
            </button>
          </div>
        );
      })}
      <button type="button" className="tab-new" aria-label={m.common.newConnection} onClick={onNew}>
        <PlusIcon />
      </button>
    </div>
  );
}

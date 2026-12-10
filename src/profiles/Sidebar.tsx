import { useMemo, useRef, useState, type PointerEvent } from "react";
import type { Profile } from "../lib/api.ts";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { DownloadIcon, EditIcon, SelectIcon, StarIcon } from "../components/Icons.tsx";
import { ProtocolBadge } from "./ProtocolBadge.tsx";
import { useI18n } from "../i18n/index.ts";
import { useContextMenu, type MenuItem } from "../components/ContextMenu.tsx";
import { copyText } from "../lib/toast.ts";
import { profileAddress, sshCommand } from "../lib/menu.ts";

interface SidebarProps {
  profiles: Profile[];
  query: string;
  /** 열린 세션이 있는 프로필 (상태 점 표시) */
  connectedIds: Set<string>;
  /** 탭이 열려 있는 프로필 (삭제 확인에서 함께 닫힐 세션 수 표시) */
  openIds: Set<string>;
  activeProfileId: string | null;
  onOpen: (profile: Profile) => void;
  onEdit: (profile: Profile) => void;
  onImport: () => void;
  /** 여러 연결 삭제. 열린 세션도 함께 닫습니다. */
  onDeleteMany: (profiles: Profile[]) => Promise<void>;
  /** 끌어서 터미널 창을 나눌 수 있는 연결인지 */
  canDrag: (profile: Profile) => boolean;
  /** 연결을 끌기 시작함 (손을 뗄 때까지의 처리는 받는 쪽에서) */
  onDragStart: (profile: Profile, x: number, y: number) => void;
  /** 새 탭을 파일 화면으로 엽니다 (SSH) */
  onOpenFiles: (profile: Profile) => void;
  /** 활성 탭의 포커스된 창을 나눠 열 수 있는지 */
  canSplitOpen: (profile: Profile) => boolean;
  onSplitOpen: (profile: Profile, side: "right" | "bottom") => void;
  onDuplicate: (profile: Profile) => Promise<void>;
  onToggleFavorite: (profile: Profile) => Promise<void>;
  onForgetSecret: (profile: Profile) => Promise<void>;
  /** 그룹의 연결을 각각 새 탭으로 엽니다 */
  onOpenGroup: (profiles: Profile[]) => void;
}

/** 이만큼 움직여야 클릭이 아니라 끌기로 봄 (px) */
const DRAG_THRESHOLD = 6;

/** 그룹 이름과 겹치지 않는 내부 키. 화면에는 번역한 이름을 보여줌 */
const UNGROUPED = "\u0000ungrouped";
const FAVORITES = "\u0000favorites";

/** 검색어가 이름, 호스트, 사용자, 그룹, 태그 중 하나에 포함되면 일치 */
export function matchesQuery(p: Profile, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [p.name, p.host, p.username, p.group ?? "", ...p.tags].some((v) =>
    v.toLowerCase().includes(q),
  );
}

export function Sidebar({
  profiles,
  query,
  connectedIds,
  openIds,
  activeProfileId,
  onOpen,
  onEdit,
  onImport,
  onDeleteMany,
  canDrag,
  onDragStart,
  onOpenFiles,
  canSplitOpen,
  onSplitOpen,
  onDuplicate,
  onToggleFavorite,
  onForgetSecret,
  onOpenGroup,
}: SidebarProps) {
  const { m } = useI18n();
  const openMenu = useContextMenu();
  const [selecting, setSelecting] = useState(false);
  /** 끌기가 끝난 직후 같은 버튼에서 생기는 클릭을 무시 */
  const dragged = useRef(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const filtered = useMemo(() => profiles.filter((p) => matchesQuery(p, query)), [profiles, query]);
  const groups = useMemo(() => {
    const map = new Map<string, Profile[]>();
    const favorites = filtered.filter((p) => p.favorite);
    if (favorites.length > 0) map.set(FAVORITES, favorites);
    for (const p of filtered) {
      const key = p.group ?? UNGROUPED;
      map.set(key, [...(map.get(key) ?? []), p]);
    }
    return [...map.entries()];
  }, [filtered]);

  // 삭제되었거나 목록에 없는 항목은 선택에서 뺌
  const chosen = profiles.filter((p) => selected.has(p.id));
  const allVisibleSelected = filtered.length > 0 && filtered.every((p) => selected.has(p.id));

  const setMany = (items: Profile[], on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      for (const p of items) {
        if (on) next.add(p.id);
        else next.delete(p.id);
      }
      return next;
    });

  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  const remove = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      await onDeleteMany(chosen);
      stopSelecting();
    } finally {
      setBusy(false);
    }
  };

  if (profiles.length === 0) {
    return (
      <nav aria-label={m.sidebar.label} className="sidebar">
        <p className="sidebar-empty">{m.sidebar.empty}</p>
        <ImportButton onImport={onImport} />
      </nav>
    );
  }

  const openCount = chosen.filter((p) => openIds.has(p.id)).length;

  const hostMenu = (e: React.MouseEvent, p: Profile) => {
    if (selecting) return;
    const jump = p.jumpProfileId ? (profiles.find((x) => x.id === p.jumpProfileId) ?? null) : null;
    const split = canSplitOpen(p);
    const items: MenuItem[] = [
      { label: m.menu.connect, onSelect: () => onOpen(p) },
      ...(p.protocol === "ssh" ? [{ label: m.menu.openFiles, onSelect: () => onOpenFiles(p) }] : []),
      ...(canDrag(p)
        ? [
            { label: m.menu.splitRight, disabled: !split, onSelect: () => onSplitOpen(p, "right") },
            { label: m.menu.splitDown, disabled: !split, onSelect: () => onSplitOpen(p, "bottom") },
          ]
        : []),
      "separator",
      { label: m.menu.edit, onSelect: () => onEdit(p) },
      { label: m.menu.duplicate, onSelect: () => void onDuplicate(p) },
      { label: m.menu.copyAddress, onSelect: () => void copyText(profileAddress(p)) },
      ...(p.protocol === "ssh"
        ? [{ label: m.menu.copySshCommand, onSelect: () => void copyText(sshCommand(p, jump)) }]
        : []),
      "separator",
      {
        label: p.favorite ? m.menu.removeFavorite : m.menu.addFavorite,
        onSelect: () => void onToggleFavorite(p),
      },
      { label: m.menu.forgetSecret, onSelect: () => void onForgetSecret(p) },
      {
        label: m.menu.delete,
        danger: true,
        onSelect: () => {
          setSelected(new Set([p.id]));
          setConfirming(true);
        },
      },
    ];
    openMenu(e, items);
  };

  const groupMenu = (e: React.MouseEvent, items: Profile[]) => {
    if (selecting) return;
    openMenu(e, [
      { label: m.menu.openGroup, onSelect: () => onOpenGroup(items) },
      {
        label: m.menu.selectGroup,
        onSelect: () => {
          setSelecting(true);
          setSelected(new Set(items.map((p) => p.id)));
        },
      },
    ]);
  };

  const pointerDown = (e: PointerEvent, p: Profile) => {
    if (selecting || e.button !== 0 || !canDrag(p)) return;
    const startX = e.clientX;
    const startY = e.clientY;
    dragged.current = false;
    const move = (ev: globalThis.PointerEvent) => {
      if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
      dragged.current = true;
      done();
      onDragStart(p, ev.clientX, ev.clientY);
    };
    const done = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", done);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", done);
  };

  return (
    <nav aria-label={m.sidebar.label} className="sidebar">
      {selecting && (
        <div className="sidebar-tools">
          <label className="checkbox sidebar-select-all">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              onChange={() => setMany(filtered, !allVisibleSelected)}
            />
            <span>{m.sidebar.selectAll}</span>
          </label>
          <button
            type="button"
            className="button button-danger button-small"
            disabled={chosen.length === 0 || busy}
            onClick={() => setConfirming(true)}
          >
            {m.sidebar.deleteSelected(chosen.length)}
          </button>
          <button type="button" className="button button-ghost button-small" onClick={stopSelecting}>
            {m.common.cancel}
          </button>
        </div>
      )}
      {groups.length === 0 && <p className="sidebar-empty">{m.sidebar.noMatch(query)}</p>}
      {groups.map(([key, items]) => {
        const name = key === UNGROUPED ? m.sidebar.ungrouped : key === FAVORITES ? m.sidebar.favorites : key;
        const groupSelected = items.every((p) => selected.has(p.id));
        return (
          <section key={key} className="host-group">
            <h3 className="host-group-title" onContextMenu={(e) => groupMenu(e, items)}>
              {selecting ? (
                <label className="host-group-check">
                  <input
                    type="checkbox"
                    aria-label={m.sidebar.selectGroup(name)}
                    checked={groupSelected}
                    onChange={() => setMany(items, !groupSelected)}
                  />
                  <span>{name}</span>
                </label>
              ) : (
                <span>{name}</span>
              )}
              <span className="mono">{items.length}</span>
            </h3>
            <ul>
              {items.map((p) => {
                const isChecked = selected.has(p.id);
                return (
                  <li
                    key={p.id}
                    className={`host-row ${p.id === activeProfileId && !selecting ? "is-active" : ""} ${
                      selecting && isChecked ? "is-selected" : ""
                    }`}
                  >
                    <button
                      type="button"
                      className="host-open"
                      role={selecting ? "checkbox" : undefined}
                      aria-checked={selecting ? isChecked : undefined}
                      aria-label={selecting ? m.sidebar.select(p.name) : undefined}
                      onPointerDown={(e) => pointerDown(e, p)}
                      onContextMenu={(e) => hostMenu(e, p)}
                      onClick={() => {
                        if (dragged.current) {
                          dragged.current = false;
                          return;
                        }
                        if (selecting) setMany([p], !isChecked);
                        else onOpen(p);
                      }}
                      title={
                        selecting
                          ? m.sidebar.select(p.name)
                          : canDrag(p)
                            ? m.sidebar.openOrDrag(p.name)
                            : m.sidebar.open(p.name)
                      }
                    >
                      {selecting && (
                        <input
                          type="checkbox"
                          className="host-check"
                          checked={isChecked}
                          readOnly
                          tabIndex={-1}
                          aria-hidden="true"
                        />
                      )}
                      <ProtocolBadge protocol={p.protocol} />
                      <span className="host-text">
                        <span className="host-name">
                          {p.name}
                          {p.favorite && (
                            <span className="host-star" aria-label={m.sidebar.favorites}>
                              <StarIcon filled />
                            </span>
                          )}
                        </span>
                        <span className="host-addr mono">
                          {p.username ? `${p.username}@` : ""}
                          {p.host}
                          {p.port !== 22 ? `:${p.port}` : ""}
                        </span>
                      </span>
                      <span
                        className={`dot ${connectedIds.has(p.id) ? "dot-on" : ""}`}
                        aria-label={connectedIds.has(p.id) ? m.sidebar.connected : undefined}
                      />
                    </button>
                    {!selecting && (
                      <>
                        <button
                          type="button"
                          className="icon-button host-select"
                          aria-label={m.sidebar.selectToDelete(p.name)}
                          title={m.sidebar.selectToDeleteTitle}
                          onClick={() => {
                            setSelected(new Set([p.id]));
                            setSelecting(true);
                          }}
                        >
                          <SelectIcon />
                        </button>
                        <button
                          type="button"
                          className="icon-button host-edit"
                          aria-label={m.sidebar.edit(p.name)}
                          title={m.sidebar.editTitle}
                          onClick={() => onEdit(p)}
                        >
                          <EditIcon />
                        </button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <ImportButton onImport={onImport} />
      {confirming && (
        <ConfirmDialog
          title={m.sidebar.confirmTitle(chosen.length)}
          confirmLabel={m.sidebar.deleteSelected(chosen.length)}
          onConfirm={() => void remove()}
          onCancel={() => {
            setConfirming(false);
            // 우클릭 메뉴로 하나만 지우려다 취소하면 선택도 비움
            if (!selecting) setSelected(new Set());
          }}
        >
          <p className="dialog-text">
            {chosen
              .slice(0, 8)
              .map((p) => p.name)
              .join(", ")}
            {chosen.length > 8 ? m.sidebar.more(chosen.length - 8) : ""}
          </p>
          <p className="dialog-text muted">
            {m.sidebar.confirmSecrets}
            {openCount > 0 && m.sidebar.confirmOpen(openCount)}
          </p>
        </ConfirmDialog>
      )}
    </nav>
  );
}

function ImportButton({ onImport }: { onImport: () => void }) {
  const { m } = useI18n();
  return (
    <div className="sidebar-footer">
      <button type="button" className="button button-secondary button-small sidebar-import" onClick={onImport}>
        <DownloadIcon />
        {m.sidebar.import}
      </button>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AdminDestination } from './AdminMenu';
import {
  findActiveGroupIds,
  type AdminSidebarBadgeTone,
  type AdminSidebarNode,
} from './adminSidebarModel';
import './admin-sidebar.css';

/** Per-device localStorage key for nested sidebar "More" expand/collapse state (MIMA_ADMIN_SIDEBAR_NESTED). */
export const ADMIN_SIDEBAR_MORE_STORAGE_KEY = 'mima.admin.sidebar.moreExpanded.v1';

export interface AdminSidebarProps {
  nodes: readonly AdminSidebarNode[];
  activeScreen: AdminDestination | 'menu';
  viewingStudent?: boolean;
  mobileOpen: boolean;
  /** Feature flag MIMA_ADMIN_SIDEBAR_NESTED: enables per-device More persistence + keyboard/ARIA navigation. */
  nested?: boolean;
  onCloseMobile: () => void;
  onSelect: (destination: AdminDestination) => void;
}

function isPersistedGroupId(id: string): boolean {
  return id === 'more' || id.startsWith('more-');
}

export function readPersistedSidebarExpanded(): Record<string, boolean> {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage?.getItem(ADMIN_SIDEBAR_MORE_STORAGE_KEY) : null;
    if (!raw) return {};
    if (raw === '1' || raw === 'true') return { more: true };
    if (raw === '0' || raw === 'false') return { more: false };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (isPersistedGroupId(k) && typeof v === 'boolean') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export function writePersistedSidebarExpanded(state: Record<string, boolean>): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const toSave: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(state)) {
      if (isPersistedGroupId(k) && typeof v === 'boolean') toSave[k] = v;
    }
    window.localStorage.setItem(ADMIN_SIDEBAR_MORE_STORAGE_KEY, JSON.stringify(toSave));
  } catch {
    // Ignore storage failures (e.g., private browsing or quota errors).
  }
}

function collectDefaultExpanded(nodes: readonly AdminSidebarNode[]): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  function walk(list: readonly AdminSidebarNode[]) {
    for (const node of list) {
      if (node.kind === 'group') {
        if (node.defaultExpanded) map[node.id] = true;
        walk(node.children);
      }
    }
  }
  walk(nodes);
  return map;
}

function formatBadge(count: number): string {
  return count > 99 ? '99+' : String(count);
}

function SidebarBadge({
  id,
  count,
  tone,
  hiddenFromScreenReader = false,
}: {
  id: string;
  count: number;
  tone: AdminSidebarBadgeTone;
  hiddenFromScreenReader?: boolean;
}) {
  const effectiveTone = count > 0 ? 'alert' : tone;
  return (
    <span
      class={`mima-admin-sidebar-badge mima-admin-sidebar-badge--${effectiveTone}`}
      data-sidebar-badge={id}
      data-badge-count={String(count)}
      data-badge-tone={effectiveTone}
      aria-hidden={hiddenFromScreenReader ? 'true' : undefined}
      aria-label={hiddenFromScreenReader ? undefined : `${count} pending`}
    >
      {formatBadge(count)}
    </span>
  );
}

function visibleEnabledSidebarItems(nav: HTMLElement): HTMLElement[] {
  return [...nav.querySelectorAll<HTMLElement>('button[data-sidebar-node], a[data-sidebar-node]')].filter(
    (el) => !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true',
  );
}

function SidebarList({
  nodes,
  depth,
  parentGroupId,
  nested,
  activeScreen,
  viewingStudent,
  expanded,
  onToggleGroup,
  onPickDestination,
  onCloseMobile,
}: {
  nodes: readonly AdminSidebarNode[];
  depth: number;
  parentGroupId?: string;
  nested: boolean;
  activeScreen: AdminDestination | 'menu';
  viewingStudent: boolean;
  expanded: Record<string, boolean>;
  onToggleGroup: (id: string) => void;
  onPickDestination: (destination: AdminDestination) => void;
  onCloseMobile: () => void;
}) {
  return (
    <ul
      class={`mima-admin-sidebar-list mima-admin-sidebar-list--depth-${depth}`}
      data-sidebar-list-depth={String(depth)}
    >
      {nodes.map((node) => {
        const liClass = nested && depth === 0 && node.id === 'more'
          ? 'mima-admin-sidebar-li mima-admin-sidebar-li--more'
          : 'mima-admin-sidebar-li';

        if (node.kind === 'group') {
          const isOpen = !!expanded[node.id];
          const showBadge = node.alwaysShowBadge || node.badgeCount > 0;
          const panelId = `mima-sidebar-group-${node.id}`;
          const announcedLabel = nested && node.badgeCount > 0
            ? `${node.label}, ${node.badgeCount} to look at`
            : undefined;
          return (
            <li key={node.id} class={liClass}>
              <button
                type="button"
                class={`mima-admin-sidebar-item mima-admin-sidebar-group-btn${depth === 0 ? ' mima-admin-sidebar-group-btn--top' : ''}${nested && node.id === 'more' ? ' mima-admin-sidebar-more-btn' : ''}`}
                data-sidebar-node={node.id}
                data-sidebar-parent={nested ? parentGroupId : undefined}
                aria-expanded={isOpen}
                aria-controls={panelId}
                aria-label={announcedLabel}
                onClick={() => onToggleGroup(node.id)}
              >
                <span class="mima-admin-sidebar-item-main">
                  <span class={`mima-admin-sidebar-chevron${isOpen ? ' mima-admin-sidebar-chevron--open' : ''}`} aria-hidden="true" />
                  <span class="mima-admin-sidebar-label">{node.label}</span>
                </span>
                {showBadge && (
                  <SidebarBadge
                    id={node.id}
                    count={node.badgeCount}
                    tone={node.badgeTone}
                    hiddenFromScreenReader={!!announcedLabel}
                  />
                )}
              </button>
              {isOpen && (
                <div
                  id={panelId}
                  class="mima-admin-sidebar-children"
                  role={nested ? 'group' : undefined}
                  aria-label={nested ? node.label : undefined}
                >
                  <SidebarList
                    nodes={node.children}
                    depth={depth + 1}
                    parentGroupId={node.id}
                    nested={nested}
                    activeScreen={activeScreen}
                    viewingStudent={viewingStudent}
                    expanded={expanded}
                    onToggleGroup={onToggleGroup}
                    onPickDestination={onPickDestination}
                    onCloseMobile={onCloseMobile}
                  />
                </div>
              )}
            </li>
          );
        }

        if (node.kind === 'destination') {
          const isActive = activeScreen === node.destination;
          const showBadge = node.alwaysShowBadge || node.badgeCount > 0;
          const announcedLabel = nested && node.badgeCount > 0
            ? `${node.label}, ${node.badgeCount} to look at`
            : undefined;
          return (
            <li key={node.id} class={liClass}>
              <button
                type="button"
                class={`mima-admin-sidebar-item mima-admin-sidebar-dest${isActive ? ' mima-admin-sidebar-dest--active' : ''}${nested && depth === 0 ? ' mima-admin-sidebar-dest--top' : ''}`}
                data-sidebar-node={node.id}
                data-sidebar-parent={nested ? parentGroupId : undefined}
                data-sidebar-destination={node.destination}
                aria-current={isActive ? (viewingStudent ? 'location' : 'page') : undefined}
                aria-label={announcedLabel}
                onClick={() => onPickDestination(node.destination)}
              >
                <span class="mima-admin-sidebar-item-main">
                  <span class="mima-admin-sidebar-label">{node.label}</span>
                </span>
                {showBadge && (
                  <SidebarBadge
                    id={node.id}
                    count={node.badgeCount}
                    tone="neutral"
                    hiddenFromScreenReader={!!announcedLabel}
                  />
                )}
              </button>
            </li>
          );
        }

        if (node.kind === 'external-link') {
          const showBadge = node.alwaysShowBadge || node.badgeCount > 0;
          return (
            <li key={node.id} class={liClass}>
              <a
                class="mima-admin-sidebar-item mima-admin-sidebar-link"
                data-sidebar-node={node.id}
                data-sidebar-parent={nested ? parentGroupId : undefined}
                href={node.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onCloseMobile}
              >
                <span class="mima-admin-sidebar-item-main">
                  <span class="mima-admin-sidebar-label">{node.label}</span>
                  <span class="mima-admin-sidebar-ext" aria-hidden="true">↗</span>
                </span>
                {showBadge && (
                  <SidebarBadge id={node.id} count={node.badgeCount} tone="neutral" />
                )}
              </a>
            </li>
          );
        }

        const showBadge = node.alwaysShowBadge || node.badgeCount > 0;
        return (
          <li key={node.id} class={liClass}>
            <button
              type="button"
              disabled
              aria-disabled="true"
              class="mima-admin-sidebar-item mima-admin-sidebar-item--soon"
              data-sidebar-node={node.id}
              data-sidebar-parent={nested ? parentGroupId : undefined}
              data-coming-soon="true"
            >
              <span class="mima-admin-sidebar-item-main">
                <span class="mima-admin-sidebar-label">{node.label}</span>
                <span class="mima-admin-sidebar-soon-tag">{node.note}</span>
              </span>
              {showBadge && (
                <SidebarBadge id={node.id} count={node.badgeCount} tone="neutral" />
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function AdminSidebar({
  nodes,
  activeScreen,
  viewingStudent = false,
  mobileOpen,
  nested = false,
  onCloseMobile,
  onSelect,
}: AdminSidebarProps) {
  const navRef = useRef<HTMLElement>(null);
  const activeAncestors = useMemo(
    () => findActiveGroupIds(nodes, activeScreen),
    [nodes, activeScreen],
  );

  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const initial = collectDefaultExpanded(nodes);
    if (nested) Object.assign(initial, readPersistedSidebarExpanded());
    for (const id of activeAncestors) initial[id] = true;
    return initial;
  });

  // If nested mode activates after mount, hydrate persisted "More" state once.
  const prevNested = useRef(nested);
  useEffect(() => {
    if (nested && !prevNested.current) {
      const persisted = readPersistedSidebarExpanded();
      const defaults = collectDefaultExpanded(nodes);
      setExpanded((prev) => {
        const next: Record<string, boolean> = { ...prev, ...defaults, ...persisted };
        for (const id of activeAncestors) next[id] = true;
        return next;
      });
    }
    prevNested.current = nested;
  }, [nested, nodes, activeAncestors]);

  useEffect(() => {
    if (!activeAncestors.length) return;
    setExpanded((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const id of activeAncestors) {
        if (!next[id]) {
          next[id] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeAncestors]);

  // Close the portrait drawer on Escape before AdminGate's Escape handler closes Admin.
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onCloseMobile();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [mobileOpen, onCloseMobile]);

  const setGroupExpanded = (id: string, nextOpen: boolean) => {
    setExpanded((prev) => {
      if (!!prev[id] === nextOpen) return prev;
      const next = { ...prev, [id]: nextOpen };
      if (nested && isPersistedGroupId(id)) {
        const persisted = { ...readPersistedSidebarExpanded(), [id]: nextOpen };
        writePersistedSidebarExpanded(persisted);
      }
      return next;
    });
  };

  const toggleGroup = (id: string) => {
    setExpanded((prev) => {
      const nextOpen = !prev[id];
      const next = { ...prev, [id]: nextOpen };
      if (nested && isPersistedGroupId(id)) {
        const persisted = { ...readPersistedSidebarExpanded(), [id]: nextOpen };
        writePersistedSidebarExpanded(persisted);
      }
      return next;
    });
  };

  const pickDestination = (destination: AdminDestination) => {
    onSelect(destination);
    onCloseMobile();
  };

  const onNavKeyDown = (event: KeyboardEvent) => {
    if (!nested) return;
    const nav = navRef.current;
    if (!nav) return;
    const active = document.activeElement as HTMLElement | null;
    if (!active || !nav.contains(active)) return;

    if (event.key === 'ArrowRight') {
      const nodeId = active.getAttribute('data-sidebar-node');
      const ariaExpanded = active.getAttribute('aria-expanded');
      if (nodeId && ariaExpanded === 'false') {
        event.preventDefault();
        setGroupExpanded(nodeId, true);
        return;
      }
      if (ariaExpanded === 'true') {
        const panelId = active.getAttribute('aria-controls');
        const panel = panelId ? nav.querySelector<HTMLElement>(`#${panelId}`) : null;
        const firstChild = panel ? visibleEnabledSidebarItems(panel)[0] : undefined;
        if (firstChild) {
          event.preventDefault();
          firstChild.focus();
        }
      }
      return;
    }

    if (event.key === 'ArrowLeft') {
      const nodeId = active.getAttribute('data-sidebar-node');
      const ariaExpanded = active.getAttribute('aria-expanded');
      if (nodeId && ariaExpanded === 'true') {
        event.preventDefault();
        setGroupExpanded(nodeId, false);
        return;
      }
      const parentId = active.getAttribute('data-sidebar-parent');
      if (parentId) {
        const parentBtn = nav.querySelector<HTMLElement>(`button[data-sidebar-node="${parentId}"]`);
        if (parentBtn) {
          event.preventDefault();
          parentBtn.focus();
        }
      }
      return;
    }

    if (event.key === 'Escape') {
      const parentId = active.getAttribute('data-sidebar-parent');
      if (parentId) {
        event.preventDefault();
        event.stopPropagation();
        setGroupExpanded(parentId, false);
        const parentBtn = nav.querySelector<HTMLElement>(`button[data-sidebar-node="${parentId}"]`);
        parentBtn?.focus();
        return;
      }
      const nodeId = active.getAttribute('data-sidebar-node');
      if (nodeId && active.getAttribute('aria-expanded') === 'true') {
        event.preventDefault();
        event.stopPropagation();
        setGroupExpanded(nodeId, false);
      }
      return;
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') {
      return;
    }
    const items = visibleEnabledSidebarItems(nav);
    if (!items.length) return;
    event.preventDefault();
    const cur = items.indexOf(active);
    let next = 0;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowDown') next = cur < 0 ? 0 : (cur + 1) % items.length;
    else next = cur <= 0 ? items.length - 1 : cur - 1;
    items[next]?.focus();
  };

  return (
    <>
      {mobileOpen && (
        <div
          class="mima-admin-sidebar-backdrop"
          data-testid="admin-sidebar-backdrop"
          aria-hidden="true"
          onClick={onCloseMobile}
        />
      )}
      <aside
        class={`mima-admin-sidebar${nested ? ' mima-admin-sidebar--nested' : ''}${mobileOpen ? ' mima-admin-sidebar--open' : ''}`}
        data-testid="admin-sidebar"
        data-sidebar-nested={nested ? 'true' : undefined}
        aria-label="Admin navigation"
      >
        <div class="mima-admin-sidebar-drawer-head">
          <strong class="mima-admin-sidebar-drawer-title">Navigation</strong>
          <button
            type="button"
            class="mima-admin-sidebar-close"
            data-testid="admin-sidebar-close"
            aria-label="Close navigation menu"
            onClick={onCloseMobile}
          >
            ✕
          </button>
        </div>
        <nav
          ref={navRef}
          id="mima-admin-sidebar-nav"
          class="mima-admin-sidebar-nav"
          aria-label="Admin sections"
          onKeyDown={onNavKeyDown}
        >
          <SidebarList
            nodes={nodes}
            depth={0}
            nested={nested}
            activeScreen={activeScreen}
            viewingStudent={viewingStudent}
            expanded={expanded}
            onToggleGroup={toggleGroup}
            onPickDestination={pickDestination}
            onCloseMobile={onCloseMobile}
          />
        </nav>
      </aside>
    </>
  );
}

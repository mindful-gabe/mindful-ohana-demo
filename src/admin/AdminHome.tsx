import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { adminDestinations, type AdminDestination } from './AdminMenu';
import type { AdminSession } from './api';
import {
  filterAdminDestinations,
  groupAdminDestinations,
  type AdminDestinationItem,
  type AdminMenuGroup,
  type AdminMenuGroupId,
} from './adminMenuGroups';
import { useAdminDeclutterEnabled } from './useAdminDeclutter';
import './admin-home.css';

export interface AdminHomeProps {
  onSelect: (destination: AdminDestination) => void;
  trendsEnabled?: boolean;
  /** When explicitly false, renders nothing so flag-gated callers stay completely inert. */
  enabled?: boolean;
  /** Defaults to adminDestinations; override in tests to verify unknown keys fall into "More". */
  destinations?: readonly AdminDestinationItem[];
  /** Optional jump action reusing the existing header student search. */
  onStudentSearch?: () => void;
}

function screenCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'screen' : 'screens'}`;
}

export function AdminHome({
  onSelect,
  trendsEnabled = false,
  enabled = true,
  destinations = adminDestinations,
  onStudentSearch,
}: AdminHomeProps) {
  const [activeGroupId, setActiveGroupId] = useState<AdminMenuGroupId | null>(null);
  const [query, setQuery] = useState('');
  const groupHeading = useRef<HTMLHeadingElement>(null);

  const groups = useMemo(
    () => groupAdminDestinations(destinations, { trendsEnabled }),
    [destinations, trendsEnabled],
  );

  const primaryGroups = useMemo(
    () => groups.filter((group) => !group.collapsedByDefault),
    [groups],
  );

  const collapsedGroups = useMemo(
    () => groups.filter((group) => group.collapsedByDefault),
    [groups],
  );

  const activeGroup: AdminMenuGroup | undefined = activeGroupId
    ? groups.find((group) => group.id === activeGroupId)
    : undefined;

  const trimmedQuery = query.trim();
  const searchMatches = useMemo(
    () => (trimmedQuery ? filterAdminDestinations(groups, trimmedQuery) : []),
    [groups, trimmedQuery],
  );

  useEffect(() => {
    if (activeGroup) groupHeading.current?.focus({ preventScroll: true });
  }, [activeGroup?.id]);

  if (!enabled) return null;

  const pick = (key: string) => onSelect(key as AdminDestination);

  return (
    <section class="mima-admin-home" aria-labelledby="admin-home-heading">
      <div class="mima-admin-home-head">
        <div>
          <h2 id="admin-home-heading">Admin menu</h2>
          <p class="mima-admin-home-lede">Everyday tools first. Pick a section or jump straight to any screen.</p>
        </div>
        <div class="mima-admin-home-jump" role="search" aria-label="Find an Admin screen">
          <label>
            Find a screen
            <input
              type="search"
              placeholder="Filter screens (e.g. billing, pause, health)"
              value={query}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
          </label>
          {trimmedQuery && (
            <button type="button" onClick={() => setQuery('')}>
              Clear
            </button>
          )}
          {onStudentSearch && (
            <button type="button" onClick={onStudentSearch}>
              Find a student
            </button>
          )}
        </div>
      </div>

      {trimmedQuery ? (
        <div aria-label="Matching Admin screens">
          <p class="mima-admin-home-status" role="status">
            {searchMatches.length === 1
              ? '1 matching screen'
              : `${searchMatches.length} matching screens`}
          </p>
          {searchMatches.length > 0 ? (
            <div class="mima-admin-home-items">
              {searchMatches.map(({ item, groupTitle }) => (
                <button
                  key={item.key}
                  type="button"
                  class="mima-admin-home-item"
                  onClick={() => pick(item.key)}
                >
                  <span class="mima-admin-home-item-head">
                    <strong>{item.label}</strong>
                    <span class="mima-admin-chip">{groupTitle}</span>
                  </span>
                  <small>{item.detail}</small>
                </button>
              ))}
            </div>
          ) : (
            <p class="mima-admin-empty" role="status">
              No screens match “{trimmedQuery}”.
            </p>
          )}
        </div>
      ) : activeGroup ? (
        <div class="mima-admin-home-group-view" aria-label={`${activeGroup.title} screens`}>
          <div class="mima-admin-home-group-bar">
            <button
              type="button"
              class="mima-admin-home-back"
              onClick={() => setActiveGroupId(null)}
            >
              <span aria-hidden="true">‹</span> All sections
            </button>
            <div class="mima-admin-home-group-heading">
              <h3 ref={groupHeading} tabIndex={-1}>{activeGroup.title}</h3>
              <p>{activeGroup.summary}</p>
            </div>
          </div>
          <div class="mima-admin-home-items">
            {activeGroup.items.map((item) => (
              <button
                key={item.key}
                type="button"
                class="mima-admin-home-item"
                onClick={() => pick(item.key)}
              >
                <strong>{item.label}</strong>
                <small>{item.detail}</small>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div class="mima-admin-home-groups" role="group" aria-label="Admin sections">
            {primaryGroups.map((group) => (
              <button
                key={group.id}
                type="button"
                class="mima-admin-home-tile"
                data-admin-home-tile={group.id}
                onClick={() => setActiveGroupId(group.id)}
              >
                <span class="mima-admin-home-tile-top">
                  <span class="mima-admin-home-tile-title">{group.title}</span>
                  <span class="mima-admin-chip">{screenCountLabel(group.items.length)}</span>
                </span>
                <span class="mima-admin-home-tile-summary">{group.summary}</span>
                <span class="mima-admin-home-tile-preview">
                  {group.items.map((item) => item.label).join(' · ')}
                </span>
              </button>
            ))}
          </div>

          {collapsedGroups.length > 0 && (
            <div class="mima-admin-home-collapsed">
              {collapsedGroups.map((group) => (
                <details
                  key={group.id}
                  class="mima-admin-home-disclosure"
                  data-admin-home-group={group.id}
                >
                  <summary data-admin-home-tile={group.id}>
                    <span class="mima-admin-home-disclosure-meta">
                      <span>{group.title}</span>
                      <small>{group.summary}</small>
                    </span>
                    <span class="mima-admin-chip">{screenCountLabel(group.items.length)}</span>
                  </summary>
                  <div class="mima-admin-home-disclosure-body">
                    <div class="mima-admin-home-items">
                      {group.items.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          class="mima-admin-home-item"
                          onClick={() => pick(item.key)}
                        >
                          <strong>{item.label}</strong>
                          <small>{item.detail}</small>
                        </button>
                      ))}
                    </div>
                  </div>
                </details>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/**
 * Self-gating wrapper that queries /admin-api/admin-declutter/status and renders
 * nothing when the MIMA_ADMIN_DECLUTTER flag is off or not yet confirmed on.
 */
export function AdminDeclutterHome({
  session,
  onUnauthorized,
  onSelect,
  trendsEnabled = false,
  destinations,
  onStudentSearch,
}: {
  session: AdminSession;
  onUnauthorized: () => void;
  onSelect: (destination: AdminDestination) => void;
  trendsEnabled?: boolean;
  destinations?: readonly AdminDestinationItem[];
  onStudentSearch?: () => void;
}) {
  const status = useAdminDeclutterEnabled(session, onUnauthorized);
  if (status.data?.enabled !== true) return null;
  return (
    <AdminHome
      onSelect={onSelect}
      trendsEnabled={trendsEnabled}
      destinations={destinations}
      onStudentSearch={onStudentSearch}
    />
  );
}

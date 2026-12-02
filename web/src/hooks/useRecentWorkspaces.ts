// localStorage-backed recent workspace directories, keyed per host (paths are
// host-specific) and per signed-in viewer, so one account's last-used folder
// never seeds another account's next session. Feeds the combobox "Recent"
// group.

import { useCallback, useMemo, useState } from "react";

import { getCurrentUserId } from "@/lib/identity";

const STORAGE_KEY = "omnigent:recent-workspaces";
const MAX_PER_HOST = 8;

// Map of host_id -> most-recent-first list of absolute paths.
type RecentMap = Record<string, string[]>;

// `GET /v1/me` reports the server's single-user sentinel as the viewer.
const RESERVED_USER_LOCAL = "local";

/**
 * Storage key holding one viewer's recents.
 *
 * A signed-in account gets a key of its own. Local (single-user) and anonymous
 * use share the unscoped legacy key: entries written before identity scoping
 * have unknown provenance, so a later account sign-in must never adopt them.
 *
 * @param viewerId Viewer id, or null when local/signed out.
 */
export function recentWorkspacesStorageKey(viewerId: string | null): string {
  return viewerId === null || viewerId === RESERVED_USER_LOCAL
    ? STORAGE_KEY
    : `${STORAGE_KEY}:v2:${JSON.stringify(viewerId)}`;
}

function readAll(key: string): RecentMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return {};
    // Keep only string[] values; drop anything malformed so a
    // corrupted entry can't crash the picker.
    const out: RecentMap = {};
    for (const [host, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(list)) {
        out[host] = list.filter((x): x is string => typeof x === "string");
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(key: string, map: RecentMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // Quota exceeded or storage disabled — non-fatal; recents just
    // stop persisting until the next successful write.
  }
}

/**
 * The host's recent paths for one viewer.
 *
 * @param hostId Host whose recents to read. ``null`` yields an empty list.
 * @param viewerId Signed-in user id; defaults to the current one. Anonymous
 *   readers use the unscoped legacy list.
 */
export function readRecentWorkspaces(
  hostId: string | null,
  viewerId: string | null = getCurrentUserId(),
): string[] {
  return hostId === null ? [] : (readAll(recentWorkspacesStorageKey(viewerId))[hostId] ?? []);
}

export interface RecentWorkspaces {
  /** Most-recent-first absolute paths used on this host. */
  recent: string[];
  /**
   * Record ``path`` as the newest recent for the current host.
   * De-duplicates (moves an existing entry to the front) and caps
   * the list. No-op when ``hostId`` is null or the path is blank.
   */
  addRecent: (path: string) => void;
}

/**
 * Track recently-used workspace directories for one host and viewer.
 *
 * @param hostId Host whose recents to read/write, e.g.
 *   ``"host_a1b2..."``. ``null`` yields an empty list and a no-op
 *   ``addRecent`` (nothing is host-scoped yet).
 * @param viewerId Viewer id whose list to use. Omit (``undefined``) to read the
 *   current identity synchronously; pass ``null`` for the shared unscoped
 *   list (local/signed out). A caller resolving identity asyncly passes
 *   ``undefined`` until it lands, then the account id.
 * @returns The viewer's recent paths plus an ``addRecent`` recorder.
 */
export function useRecentWorkspaces(
  hostId: string | null,
  viewerId: string | null | undefined = getCurrentUserId(),
): RecentWorkspaces {
  // Bumped by addRecent to recompute after a write; the host's list is read
  // synchronously below, not hydrated via an effect.
  const [revision, setRevision] = useState(0);
  const resolvedViewerId = viewerId === undefined ? getCurrentUserId() : viewerId;

  // Read synchronously and keyed on host and viewer so ``recent`` is always
  // consistent with the current pair on the same render. A prior effect-based
  // hydration lagged one render behind hostId, which let a consumer briefly
  // observe the previous host's paths right after a host switch (a cross-host
  // leak).
  const recent = useMemo(() => {
    void revision;
    return readRecentWorkspaces(hostId, resolvedViewerId);
  }, [hostId, resolvedViewerId, revision]);

  const addRecent = useCallback(
    (path: string) => {
      if (hostId === null) return;
      const trimmed = path.trim();
      if (!trimmed) return;
      const key = recentWorkspacesStorageKey(resolvedViewerId);
      const all = readAll(key);
      const existing = all[hostId] ?? [];
      const next = [trimmed, ...existing.filter((p) => p !== trimmed)].slice(0, MAX_PER_HOST);
      all[hostId] = next;
      writeAll(key, all);
      setRevision((r) => r + 1);
    },
    [hostId, resolvedViewerId],
  );

  return { recent, addRecent };
}

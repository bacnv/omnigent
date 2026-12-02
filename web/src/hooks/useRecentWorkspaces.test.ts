import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { recentWorkspacesStorageKey, useRecentWorkspaces } from "./useRecentWorkspaces";

const RECENT_KEY = "omnigent:recent-workspaces";

describe("useRecentWorkspaces", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("returns the host's persisted paths, most-recent first", () => {
    localStorage.setItem(RECENT_KEY, JSON.stringify({ host_1: ["/a", "/b"] }));
    const { result } = renderHook(() => useRecentWorkspaces("host_1"));
    expect(result.current.recent).toEqual(["/a", "/b"]);
  });

  it("never exposes the previous host's paths on any render after a host switch", () => {
    // Regression guard for the cross-host leak Copilot caught. The prior
    // effect-based hydration updated `recent` a render *after* hostId changed,
    // so the render right after a switch transiently showed the old host's
    // paths; a consumer reading `recent` in an effect keyed on the host (e.g.
    // the landing composer's prefill) would seed a path from the wrong host. We must
    // assert on *every* render, not just the settled value — the settled value
    // is correct under both implementations; only the intermediate render
    // differs. Capturing each render makes the stale frame observable: with
    // the buggy effect-based hook a host_2 render carries host_1's ["/repo-one"];
    // the synchronous read never produces it.
    localStorage.setItem(
      RECENT_KEY,
      JSON.stringify({ host_1: ["/repo-one"], host_2: ["/repo-two"] }),
    );
    const renders: { host: string; recent: string[] }[] = [];
    const { rerender } = renderHook(
      ({ host }) => {
        const { recent } = useRecentWorkspaces(host);
        renders.push({ host, recent });
      },
      { initialProps: { host: "host_1" } },
    );
    rerender({ host: "host_2" });

    const host2Renders = renders.filter((r) => r.host === "host_2");
    expect(host2Renders.length).toBeGreaterThan(0);
    // Every render where the prop is host_2 must already show host_2's list.
    for (const r of host2Renders) {
      expect(r.recent).toEqual(["/repo-two"]);
    }
  });

  it("returns an empty list for a null host", () => {
    localStorage.setItem(RECENT_KEY, JSON.stringify({ host_1: ["/a"] }));
    const { result } = renderHook(() => useRecentWorkspaces(null));
    expect(result.current.recent).toEqual([]);
  });

  it("addRecent prepends, de-duplicates, and reflects the write synchronously", () => {
    const { result } = renderHook(() => useRecentWorkspaces("host_1"));
    act(() => result.current.addRecent("/a"));
    act(() => result.current.addRecent("/b"));
    // Re-adding /a moves it to the front rather than duplicating it — proves
    // the dedupe and the most-recent-first ordering, and that the displayed
    // list refreshes after a write (the revision bump) without a host change.
    act(() => result.current.addRecent("/a"));
    expect(result.current.recent).toEqual(["/a", "/b"]);
    expect(JSON.parse(localStorage.getItem(RECENT_KEY)!)).toEqual({ host_1: ["/a", "/b"] });
  });

  it("addRecent is a no-op for a null host", () => {
    const { result } = renderHook(() => useRecentWorkspaces(null));
    act(() => result.current.addRecent("/a"));
    expect(result.current.recent).toEqual([]);
    expect(localStorage.getItem(RECENT_KEY)).toBeNull();
  });

  it("keeps each viewer's recents apart on the same host", () => {
    localStorage.setItem(
      recentWorkspacesStorageKey("alice@example.test"),
      JSON.stringify({ host_1: ["/home/alice/repo"] }),
    );
    const alice = renderHook(() => useRecentWorkspaces("host_1", "alice@example.test"));
    const bob = renderHook(() => useRecentWorkspaces("host_1", "bob@example.test"));

    // Bob never sees Alice's folder, and his write lands in his own list.
    expect(bob.result.current.recent).toEqual([]);
    act(() => bob.result.current.addRecent("/home/bob/repo"));
    expect(alice.result.current.recent).toEqual(["/home/alice/repo"]);
  });

  it("never adopts unscoped recents after a viewer signs in", () => {
    // Entries written before identity scoping have unknown provenance: another
    // account may have used this browser. They stay anonymous-only.
    localStorage.setItem(RECENT_KEY, JSON.stringify({ host_1: ["/srv/anonymous"] }));
    const { result } = renderHook(() => useRecentWorkspaces("host_1", "alice@example.test"));
    expect(result.current.recent).toEqual([]);
  });

  it("keeps anonymous local use on the shared unscoped list", () => {
    localStorage.setItem(RECENT_KEY, JSON.stringify({ host_1: ["/srv/local"] }));
    const { result } = renderHook(() => useRecentWorkspaces("host_1", "local"));
    expect(result.current.recent).toEqual(["/srv/local"]);
    act(() => result.current.addRecent("/srv/new"));
    expect(JSON.parse(localStorage.getItem(RECENT_KEY)!)).toEqual({
      host_1: ["/srv/new", "/srv/local"],
    });
  });

  it("reads the shared list when the caller leaves the viewer unresolved", () => {
    // The default viewer reads identity synchronously; a caller passing
    // `undefined` gets the same list until it knows the account.
    localStorage.setItem(RECENT_KEY, JSON.stringify({ host_1: ["/srv/shared"] }));
    const { result } = renderHook(() => useRecentWorkspaces("host_1", undefined));
    expect(result.current.recent).toEqual(["/srv/shared"]);
  });
});

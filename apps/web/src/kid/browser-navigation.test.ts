// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBrowserNavigation } from "./browser-navigation";

/** The guard entry over a real (jsdom) history: how many entries there are and where each Back lands. */

const onGuard = () => (history.state as { umiemBack?: boolean } | null)?.umiemBack === true;
/** Longer than a traversal and the correction that may follow it: jsdom takes five timers, each up to 16 ms on Windows. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 200));
async function userBack() {
  history.back();
  await settle();
}

let detach: (() => void) | null = null;
function setup(touched = true) {
  history.pushState({ __NA: true, page: "kid" }, "");
  const navigation = createBrowserNavigation();
  detach = navigation.attach();
  if (touched) window.dispatchEvent(new Event("click"));
  return { navigation, length: history.length };
}

afterEach(() => {
  detach?.();
  detach = null;
  vi.unstubAllGlobals();
});

describe("createBrowserNavigation", () => {
  it("adds one entry for a screen with an action and none for screens without", async () => {
    const { navigation, length } = setup();
    navigation.setBack("hold");
    navigation.setBack(null);
    expect(history.length).toBe(length);
    navigation.setBack(() => undefined);
    navigation.setBack(() => undefined);
    navigation.setBack("hold");
    await settle();
    expect(history.length).toBe(length + 1);
    expect(onGuard()).toBe(true);
  });

  it("calls the current action once per Back and keeps the entry", async () => {
    const { navigation, length } = setup();
    const stale = vi.fn();
    const back = vi.fn();
    navigation.setBack(stale);
    navigation.setBack(back);
    await userBack();
    await userBack();
    expect(back).toHaveBeenCalledTimes(2);
    expect(stale).not.toHaveBeenCalled();
    expect(onGuard()).toBe(true);
    expect(history.length).toBe(length + 1);
  });

  it("swallows Back while the app is busy", async () => {
    const { navigation } = setup();
    navigation.setBack(() => undefined);
    navigation.setBack("hold");
    await userBack();
    expect(onGuard()).toBe(true);
  });

  it("stays below the entry when the action led to a screen without one, and Forward changes nothing", async () => {
    const { navigation } = setup();
    navigation.setBack(() => navigation.setBack(null));
    await userBack();
    expect(onGuard()).toBe(false);
    history.forward();
    await settle();
    expect(onGuard()).toBe(false);
    expect(history.state).toMatchObject({ page: "kid" });
  });

  it("removes the entry when a tap leads to a screen without an action, also when the next screen comes at once", async () => {
    const { navigation, length } = setup();
    const back = vi.fn();
    navigation.setBack(back);
    navigation.setBack(null);
    navigation.setBack(null);
    await settle();
    expect(onGuard()).toBe(false);
    navigation.setBack(back);
    navigation.setBack(null);
    navigation.setBack(back);
    await settle();
    expect(onGuard()).toBe(true);
    expect(back).not.toHaveBeenCalled();
    expect(history.length).toBe(length + 1);
  });

  it("waits with the entry for the first gesture", async () => {
    const { navigation, length } = setup(false);
    navigation.setBack(() => undefined);
    expect(history.length).toBe(length);
    window.dispatchEvent(new Event("click"));
    expect(history.length).toBe(length + 1);
  });

  it("takes over the entry left by a reload, and a second attach changes nothing", async () => {
    const first = setup();
    first.navigation.setBack(() => undefined);
    detach?.();
    expect(onGuard()).toBe(true);
    const reloaded = createBrowserNavigation();
    reloaded.attach()();
    detach = reloaded.attach();
    const back = vi.fn();
    reloaded.setBack("hold");
    reloaded.setBack(back);
    expect(history.length).toBe(first.length + 1);
    await userBack();
    expect(back).toHaveBeenCalledTimes(1);
    reloaded.setBack(null);
    await settle();
    expect(onGuard()).toBe(false);
  });

  it("still answers Back after the page returned from the browser's cache in the middle of a Back", async () => {
    const { navigation } = setup();
    const back = vi.fn();
    navigation.setBack(back);
    const onRestore = () => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    window.addEventListener("popstate", onRestore, { once: true });
    await userBack();
    expect(onGuard()).toBe(true);
    await userBack();
    expect(back).toHaveBeenCalledTimes(2);
  });

  it("keeps the entry when the action fails", async () => {
    const { navigation } = setup();
    vi.stubGlobal("reportError", vi.fn());
    navigation.setBack(() => { throw new Error("boom"); });
    const onError = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener("error", onError);
    await userBack();
    window.removeEventListener("error", onError);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onGuard()).toBe(true);
  });
});

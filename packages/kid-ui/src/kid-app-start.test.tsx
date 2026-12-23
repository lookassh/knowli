import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { KidApi } from "./api/KidApi";
import { KidApp } from "./KidApp";
import type { PlatformMedia } from "./media/platform";
import { createMemoryPreferences } from "./storage";

describe("KidApp as the server sends it", () => {
  it("shows the loading text without any script and carries a retry that works without one", () => {
    const html = renderToString(<KidApp api={{} as KidApi} media={{} as PlatformMedia} storage={createMemoryPreferences()} />);
    expect(html).toContain("Chwilka…");
    expect(html).not.toMatch(/opacity:\s*0[;"]/);
    expect(html).toMatch(/<form[^>]*data-testid="kid-start-stalled".*Coś długo się wczytuje\..*<button[^>]*type="submit".*Spróbuj ponownie.*<\/form>/s);
  });
});

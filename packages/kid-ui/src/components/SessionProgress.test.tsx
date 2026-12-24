// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, renderKid, screen } from "../test/render-kid";
import { SessionProgress } from "./SessionProgress";

afterEach(cleanup);

const fillTransform = () => screen.getByTestId("kid-progress-fill").style.transform;

describe("SessionProgress", () => {
  it.each([{ total: 5, done: 2 }, { total: 30, done: 12 }])("shows $done of $total tasks as one hidden line", ({ total, done }) => {
    renderKid(<SessionProgress remaining={null} total={total} done={done} />);
    const line = screen.getByTestId("kid-progress-bar");
    expect(line.getAttribute("aria-hidden")).toBe("true");
    expect([...line.querySelectorAll("*")]).toEqual([screen.getByTestId("kid-progress-fill")]);
    expect([...line.parentElement!.children]).toEqual([line]);
    expect(fillTransform()).toBe("scaleX(0.4)");
  });

  it("shows an empty line before the session size is known", () => {
    renderKid(<SessionProgress remaining={null} />);
    expect(fillTransform()).toBe("scaleX(0)");
  });

  it("never fills the line past its end", () => {
    renderKid(<SessionProgress remaining={null} total={4} done={9} />);
    // Motion writes the full scale (1) as no transform.
    expect(fillTransform()).toBe("none");
  });

  it("closing story label says Jeszcze N i historyjka!", () => {
    renderKid(<SessionProgress remaining={2} total={6} done={4} closingStory />);
    expect(screen.getByTestId("kid-remaining").textContent).toBe("Jeszcze 2 i historyjka!");
  });

  it("default label stays Jeszcze N i koniec! and updates its live region in place", () => {
    const { rerender } = renderKid(<SessionProgress remaining={3} total={6} done={3} />);
    const label = screen.getByRole("status");
    expect(label).toBe(screen.getByTestId("kid-remaining"));
    expect(label.textContent).toBe("Jeszcze 3 i koniec!");
    expect(label.closest("[aria-hidden]")).toBeNull();
    rerender(<SessionProgress remaining={2} total={6} done={4} closingStory={false} />);
    expect(screen.getByRole("status")).toBe(label);
    expect(label.textContent).toBe("Jeszcze 2 i koniec!");
  });
});

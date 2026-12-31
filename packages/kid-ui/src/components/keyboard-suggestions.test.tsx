// @vitest-environment jsdom
import { createRef, type ReactElement, type Ref } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderKid, screen } from "../test/render-kid";
import { AnswerField } from "./AnswerField";
import { LetterField } from "./LetterField";

const APP = "Mozilla/5.0 (Linux; Android 14; SM-A156B Build/UP1A; wv) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36";
const CHROME = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Field = (props: { ref?: Ref<HTMLInputElement>; value: string }) => ReactElement;
const FIELDS: Array<[string, Field]> = [
  ["AnswerField", (props) => <AnswerField {...props} aria-label="Pole" onChange={() => {}} />],
  ["LetterField", (props) => <LetterField {...props} aria-label="Pole" onChange={() => {}} />],
];

describe.each(FIELDS)("%s and the phone keyboard", (_name, Field) => {
  function typesSet(userAgent: string): string[] {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    const types: string[] = [];
    const setType = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "type")!.set!;
    vi.spyOn(HTMLInputElement.prototype, "type", "set").mockImplementation(function (this: HTMLInputElement, value) {
      types.push(value);
      setType.call(this, value);
    });
    return types;
  }

  it("was a password field for a moment in the Android app, once, and stays readable text", () => {
    const types = typesSet(APP);
    const ref = createRef<HTMLInputElement>();
    const { rerender } = renderKid(<Field ref={ref} value="Sun" />);
    // Przed kolejnym renderem, bo React sam przywraca wtedy `type`.
    expect(ref.current!.type).toBe("text");
    rerender(<Field ref={ref} value="Sund" />);
    const input = screen.getByRole("textbox", { name: "Pole" }) as HTMLInputElement;
    expect(types.filter((type) => type === "password")).toHaveLength(1);
    expect(input.type).toBe("text");
    expect(input.value).toBe("Sund");
    expect(ref.current).toBe(input);
  });

  it("is never a password field in a browser, which has its own password manager", () => {
    const types = typesSet(CHROME);
    renderKid(<Field value="Sun" />);
    expect(types).not.toContain("password");
  });
});

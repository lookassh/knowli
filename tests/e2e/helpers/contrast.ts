import { expect, type Locator, type Page } from "@playwright/test";

/** Computed rgb() of a Kid UI color token, so assertions survive palette regeneration. */
export async function kidTokenColor(page: Page, token: `--${string}`): Promise<string> {
  return page.locator(".kid-ui").first().evaluate((root, name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    root.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, token);
}

/** WCAG contrast of an element's own text color against its own background. */
export async function ownColorContrast(element: Locator): Promise<{ ratio: number; color: string; background: string; backgroundLuminance: number }> {
  return element.evaluate((node) => {
    const style = getComputedStyle(node);
    const luminance = (color: string) => {
      const [red, green, blue] = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return red! * 0.2126 + green! * 0.7152 + blue! * 0.0722;
    };
    const text = luminance(style.color);
    const background = luminance(style.backgroundColor);
    return {
      ratio: (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05),
      color: style.color,
      background: style.backgroundColor,
      backgroundLuminance: background,
    };
  });
}

/** Readable text on a dark container of the forced night theme. */
export async function expectReadableOnDarkContainer(element: Locator): Promise<void> {
  const contrast = await ownColorContrast(element);
  expect(contrast.ratio, JSON.stringify(contrast)).toBeGreaterThanOrEqual(4.5);
  expect(contrast.backgroundLuminance, `light container in the night theme: ${JSON.stringify(contrast)}`).toBeLessThan(0.2);
}

/**
 * WCAG contrast as painted: translucent colors and the element's `opacity` are composited over the surfaces behind it.
 * `text` is the text against its own fill, `border` the edge against the surface around the control, `frame` the edge against its own fill.
 */
export async function paintedContrast(element: Locator): Promise<{ text: number; border: number; frame: number }> {
  return element.evaluate((node) => {
    const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const over = (base: number[], color: string): number[] => {
      context.fillStyle = `rgb(${base.join(" ")})`;
      context.fillRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const chain: Element[] = [];
    for (let parent = node.parentElement; parent !== null; parent = parent.parentElement) chain.unshift(parent);
    const around = chain.reduce((base, parent) => over(base, getComputedStyle(parent).backgroundColor), [255, 255, 255]);
    const style = getComputedStyle(node);
    const fade = (color: number[]) => color.map((value, index) => value * Number(style.opacity) + around[index]! * (1 - Number(style.opacity)));
    const fill = over(around, style.backgroundColor);
    const luminance = (color: number[]) => {
      const [red, green, blue] = color.map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return red! * 0.2126 + green! * 0.7152 + blue! * 0.0722;
    };
    const ratio = (left: number[], right: number[]) => {
      const [a, b] = [luminance(left), luminance(right)];
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    };
    const edge = style.borderTopStyle === "none" || Number.parseFloat(style.borderTopWidth) === 0 ? fill : over(fill, style.borderTopColor);
    return { text: ratio(fade(over(fill, style.color)), fade(fill)), border: ratio(fade(edge), around), frame: ratio(fade(edge), fade(fill)) };
  });
}

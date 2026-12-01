import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { act, createElement } from "react";
import { readFileSync } from "node:fs";
import ViewportModeSwitcher from "@/components/ViewportModeSwitcher";
import {
  VIEWPORT_COOKIE_NAME,
  getViewportMetaConfig,
  nextViewportMode,
  parseViewportMode,
  readViewportModeFromCookieString,
} from "@/lib/viewportMode";

describe("lib/viewportMode — helpers de mode d'affichage", () => {
  it("parseViewportMode valide auto / mobile / desktop et retombe sur auto", () => {
    expect(parseViewportMode("auto")).toBe("auto");
    expect(parseViewportMode("mobile")).toBe("mobile");
    expect(parseViewportMode("desktop")).toBe("desktop");
    expect(parseViewportMode("invalid")).toBe("auto");
    expect(parseViewportMode(undefined)).toBe("auto");
    expect(parseViewportMode(null)).toBe("auto");
  });

  it("getViewportMetaConfig retourne les balises attendues pour chaque mode", () => {
    expect(getViewportMetaConfig("auto")).toEqual({
      width: "device-width",
      initialScale: 1,
      maximumScale: 5,
      content: "width=device-width, initial-scale=1, maximum-scale=5",
    });
    expect(getViewportMetaConfig("mobile")).toEqual({
      width: "device-width",
      initialScale: 1,
      maximumScale: 5,
      content: "width=device-width, initial-scale=1, maximum-scale=5",
    });
    expect(getViewportMetaConfig("desktop")).toEqual({
      width: 1280,
      initialScale: 0.35,
      maximumScale: 5,
      content: "width=1280, initial-scale=0.35, maximum-scale=5",
    });
  });

  it("readViewportModeFromCookieString extrait correctement bna_viewport_mode", () => {
    expect(readViewportModeFromCookieString("foo=1; bna_viewport_mode=desktop; bar=2")).toBe("desktop");
    expect(readViewportModeFromCookieString("bna_viewport_mode=mobile")).toBe("mobile");
    expect(readViewportModeFromCookieString("foo=1")).toBe("auto");
  });

  it("nextViewportMode cycle dans l'ordre auto -> mobile -> desktop -> auto", () => {
    expect(nextViewportMode("auto")).toBe("mobile");
    expect(nextViewportMode("mobile")).toBe("desktop");
    expect(nextViewportMode("desktop")).toBe("auto");
  });
});

describe("ViewportModeSwitcher — mise à jour DOM et cookie", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeAll(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(() => {
    delete (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
  });

  beforeEach(() => {
    document.cookie = `${VIEWPORT_COOKIE_NAME}=; path=/; max-age=0`;
    document.head.querySelectorAll('meta[name="viewport"]').forEach((m) => m.remove());
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("met à jour <meta name='viewport'> et persiste le cookie lors du passage en mode desktop puis mobile", async () => {
    await act(async () => {
      root.render(createElement(ViewportModeSwitcher));
    });

    const metaInitial = document.head.querySelector('meta[name="viewport"]');
    expect(metaInitial?.getAttribute("content")).toBe("width=device-width, initial-scale=1, maximum-scale=5");

    const btnDesktop = container.querySelector(
      'button[aria-label="Mode d\'affichage : Ordinateur (1280 px)"]'
    ) as HTMLButtonElement | null;
    expect(btnDesktop).not.toBeNull();

    await act(async () => {
      btnDesktop!.click();
    });

    const metaDesktop = document.head.querySelector('meta[name="viewport"]');
    expect(metaDesktop?.getAttribute("content")).toBe("width=1280, initial-scale=0.35, maximum-scale=5");
    expect(document.cookie).toContain(`${VIEWPORT_COOKIE_NAME}=desktop`);

    const btnMobile = container.querySelector(
      'button[aria-label="Mode d\'affichage : Mobile"]'
    ) as HTMLButtonElement | null;
    expect(btnMobile).not.toBeNull();

    await act(async () => {
      btnMobile!.click();
    });

    expect(document.head.querySelector('meta[name="viewport"]')?.getAttribute("content")).toBe(
      "width=device-width, initial-scale=1, maximum-scale=5"
    );
    expect(document.cookie).toContain(`${VIEWPORT_COOKIE_NAME}=mobile`);
  });

  it("app/layout.tsx lit bna_viewport_mode via cookies() dans generateViewport()", () => {
    const layout = readFileSync("app/layout.tsx", "utf8");
    expect(layout).toContain('from "next/headers"');
    expect(layout).toContain("generateViewport");
    expect(layout).toContain("VIEWPORT_COOKIE_NAME");
  });
});

export type ViewportMode = "auto" | "mobile" | "desktop";

export const VIEWPORT_COOKIE_NAME = "bna_viewport_mode";
export const VIEWPORT_COOKIE_MAX_AGE = 31536000; // 1 an

export type ViewportMetaConfig = {
  width: "device-width" | number;
  initialScale: number;
  maximumScale: number;
  content: string;
};

export function parseViewportMode(raw: string | undefined | null): ViewportMode {
  if (raw === "mobile" || raw === "desktop" || raw === "auto") {
    return raw;
  }
  return "auto";
}

export function getViewportMetaConfig(mode: ViewportMode): ViewportMetaConfig {
  if (mode === "desktop") {
    return {
      width: 1280,
      initialScale: 0.35,
      maximumScale: 5,
      content: "width=1280, initial-scale=0.35, maximum-scale=5",
    };
  }
  return {
    width: "device-width",
    initialScale: 1,
    maximumScale: 5,
    content: "width=device-width, initial-scale=1, maximum-scale=5",
  };
}

export function readViewportModeFromCookieString(cookieString: string): ViewportMode {
  const parts = cookieString.split(";");
  for (const part of parts) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName === VIEWPORT_COOKIE_NAME) {
      return parseViewportMode(decodeURIComponent(rest.join("=")));
    }
  }
  return "auto";
}

export function nextViewportMode(current: ViewportMode): ViewportMode {
  if (current === "auto") return "mobile";
  if (current === "mobile") return "desktop";
  return "auto";
}

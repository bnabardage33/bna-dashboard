"use client";

import { useEffect, useState } from "react";
import { Monitor, MonitorSmartphone, Smartphone } from "lucide-react";
import {
  type ViewportMode,
  VIEWPORT_COOKIE_MAX_AGE,
  VIEWPORT_COOKIE_NAME,
  getViewportMetaConfig,
  nextViewportMode,
  readViewportModeFromCookieString,
} from "@/lib/viewportMode";

type OptionMode = {
  id: ViewportMode;
  label: string;
  titre: string;
  Icone: typeof MonitorSmartphone;
};

const OPTIONS: readonly OptionMode[] = [
  {
    id: "auto",
    label: "Auto",
    titre: "Mode d'affichage : Auto (adaptatif)",
    Icone: MonitorSmartphone,
  },
  {
    id: "mobile",
    label: "Mobile",
    titre: "Mode d'affichage : Mobile",
    Icone: Smartphone,
  },
  {
    id: "desktop",
    label: "Ordi",
    titre: "Mode d'affichage : Ordinateur (1280 px)",
    Icone: Monitor,
  },
] as const;

export function applyViewportMeta(mode: ViewportMode): void {
  if (typeof document === "undefined" || !document.head) return;
  const { content } = getViewportMetaConfig(mode);
  let meta = document.head.querySelector('meta[name="viewport"]') as HTMLMetaElement | null;
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "viewport";
    document.head.appendChild(meta);
  }
  meta.setAttribute("content", content);
}

export function persistViewportCookie(mode: ViewportMode): void {
  if (typeof document === "undefined") return;
  document.cookie = `${VIEWPORT_COOKIE_NAME}=${mode}; path=/; max-age=${VIEWPORT_COOKIE_MAX_AGE}; SameSite=Lax`;
}

export default function ViewportModeSwitcher({
  initialMode,
}: {
  initialMode?: ViewportMode;
}) {
  const [mode, setMode] = useState<ViewportMode>(initialMode ?? "auto");

  useEffect(() => {
    const resolved = initialMode ?? readViewportModeFromCookieString(document.cookie);
    setMode(resolved);
    applyViewportMeta(resolved);
  }, [initialMode]);

  const handleSelect = (nextMode: ViewportMode) => {
    setMode(nextMode);
    applyViewportMeta(nextMode);
    persistViewportCookie(nextMode);
  };

  const optionActive = OPTIONS.find((o) => o.id === mode) ?? OPTIONS[0];
  const IconeActive = optionActive.Icone;

  return (
    <div className="flex items-center" data-viewport-mode={mode}>
      {/* Bouton compact sur petit mobile : cycle Auto → Mobile → Ordi */}
      <button
        type="button"
        onClick={() => handleSelect(nextViewportMode(mode))}
        title={`${optionActive.titre} (cliquer pour changer)`}
        aria-label={optionActive.titre}
        className={`sm:hidden min-h-11 min-w-11 w-9 h-9 flex items-center justify-center rounded-xl border transition-all ${
          mode === "desktop"
            ? "bg-[#D96B27]/15 border-[#D96B27]/50 text-[#D96B27]"
            : "bg-white/[0.07] hover:bg-white/15 border-[#27272a] text-[#a1a1aa] hover:text-white"
        }`}
      >
        <IconeActive size={15} />
      </button>

      {/* Sélecteur segmenté compact sur tablette / desktop */}
      <div
        role="group"
        aria-label="Mode d'affichage"
        className="hidden sm:inline-flex items-center rounded-xl border border-[#27272a] bg-[#18181b] p-0.5"
      >
        {OPTIONS.map(({ id, label, titre, Icone }) => {
          const actif = mode === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleSelect(id)}
              title={titre}
              aria-label={titre}
              aria-pressed={actif}
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition-all cursor-pointer ${
                actif
                  ? "bg-[#D96B27] text-white shadow-xs"
                  : "text-[#a1a1aa] hover:text-white hover:bg-[#27272a]"
              }`}
            >
              <Icone size={13} />
              <span className="hidden xl:inline">{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

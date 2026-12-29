"use client";

import {
  Accessibility,
  ArrowLeft,
  ArrowRight,
  Eye,
  HelpCircle,
  Info,
  Lightbulb,
  MousePointer2,
  Settings2,
  X,
} from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

type ActionGuideConfig = {
  title: string;
  description: string;
  confirmLabel?: string;
  alwaysConfirm?: boolean;
};

type Preferences = {
  explanations: boolean;
  textSize: "standard" | "large" | "extra-large";
  contrast: "standard" | "high";
};

type GuideContent = {
  title: string;
  description: string;
};

type QueuedAction = {
  config: ActionGuideConfig;
  resolve: (confirmed: boolean) => void;
  previousFocus: HTMLElement | null;
};

type ClickGuide = {
  target: HTMLElement;
  content: GuideContent;
  label: string;
  previousFocus: HTMLElement | null;
};

type TourState = {
  elements: HTMLElement[];
  index: number;
};

const DEFAULT_PREFERENCES: Preferences = {
  explanations: true,
  textSize: "standard",
  contrast: "standard",
};
const PREFERENCES_PREFIX = "sunrise-admin-preferences:";
const CONTROL_SELECTOR = "button, a, [role='button'], [role='tab'], [role='menuitem'], input:not([type='hidden']), select, textarea, summary";
const CLICK_CONTROL_SELECTOR = "button, a, [role='button'], [role='tab']";
const SURFACE_SELECTOR = "article, section, figure, [role='tabpanel'], [role='img'], [role='meter'], [role='progressbar'], tr";
const GUIDE_TARGET_SELECTOR = `${CONTROL_SELECTOR}, ${SURFACE_SELECTOR}, [data-guide-description], [tabindex]:not([tabindex='-1'])`;
let activeRequester: ((config: ActionGuideConfig) => Promise<boolean>) | null = null;

function preferenceStorageKey(userId: string) {
  return `${PREFERENCES_PREFIX}${userId}`;
}

function readPreferences(userId: string): { preferences: Preferences; error: string | null } {
  try {
    const stored = window.localStorage.getItem(preferenceStorageKey(userId));
    if (!stored) return { preferences: DEFAULT_PREFERENCES, error: null };
    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== "object") throw new Error("Saved display settings are not valid.");
    const value = parsed as Partial<Preferences>;
    if (
      typeof value.explanations !== "boolean" ||
      !["standard", "large", "extra-large"].includes(value.textSize ?? "") ||
      !["standard", "high"].includes(value.contrast ?? "")
    ) {
      throw new Error("Saved display settings are incomplete or invalid.");
    }
    return {
      preferences: {
        explanations: value.explanations,
        textSize: value.textSize as Preferences["textSize"],
        contrast: value.contrast as Preferences["contrast"],
      },
      error: null,
    };
  } catch (error) {
    return {
      preferences: DEFAULT_PREFERENCES,
      error: error instanceof Error ? error.message : "Could not read saved display settings.",
    };
  }
}

function controlLabel(element: HTMLElement) {
  const explicit = element.getAttribute("aria-label") || element.getAttribute("title");
  if (explicit?.trim()) return explicit.trim();
  if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) {
    const labels = Array.from(element.labels ?? []).map((label) => label.textContent?.trim()).filter(Boolean);
    if (labels.length) return labels.join(" ");
    if ((element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && element.placeholder) {
      return element.placeholder;
    }
  }
  const text = element.innerText?.trim().replace(/\s+/g, " ");
  return text?.slice(0, 100) || "";
}

function controlContext(element: HTMLElement) {
  const parent = element.closest("section, form, [role='tabpanel'], article");
  const heading = parent?.querySelector("h1, h2, h3, [data-section-title]");
  return heading?.textContent?.trim().replace(/\s+/g, " ") || "";
}

function describeControl(element: HTMLElement): GuideContent | null {
  const surfaceHeading = element.matches(SURFACE_SELECTOR)
    ? element.querySelector<HTMLElement>("h1, h2, h3, h4, th, [data-guide-title]")?.textContent?.trim().replace(/\s+/g, " ")
    : "";
  const label = element.dataset.guideTitle?.trim() ||
    (element.matches(SURFACE_SELECTOR) ? element.getAttribute("aria-label") || element.title || surfaceHeading || controlLabel(element) : controlLabel(element)) ||
    "";
  if (!label) return null;
  const explicit = element.dataset.guideDescription?.trim();
  if (explicit) {
    return { title: label, description: explicit };
  }

  const context = controlContext(element);
  const inContext = context && context !== label ? ` in ${context}` : "";
  const lower = label.toLowerCase();
  if (element.matches(SURFACE_SELECTOR)) {
    return {
      title: label,
      description: `This area shows ${label}${inContext}. Review its contents for the related records, totals, or details; hovering does not change saved information.`,
    };
  }
  if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement) {
    const action = element instanceof HTMLSelectElement ? "Choose" : "Enter";
    return {
      title: label,
      description: `${action} the ${label}${inContext}. The value is used by this form and is applied when you save or confirm the form.`,
    };
  }
  if (element instanceof HTMLAnchorElement) {
    return {
      title: `Open ${label}`,
      description: `Opens ${label}${inContext}. This navigation does not change saved records.`,
    };
  }
  if (/^(refresh|reload|sync)\b/.test(lower)) {
    return { title: label, description: `Loads the latest information${inContext}. It does not change saved records.` };
  }
  if (/^(search|filter|sort)\b/.test(lower)) {
    return { title: label, description: `Changes which records are shown${inContext}; it does not edit or remove records.` };
  }
  if (/\b(download|export|print)\b/.test(lower)) {
    return { title: label, description: `Creates a copy or report from the current information${inContext}. It does not change saved records.` };
  }
  if (isWriteControl(element)) {
    return {
      title: label,
      description: `This action may change saved system records${inContext}. Continue to run the action, or go back to leave the current information unchanged.`,
    };
  }
  if (/\b(close|cancel|back)\b/.test(lower)) {
    return { title: label, description: `Closes or leaves the current view${inContext}. Unsaved changes may be discarded.` };
  }
  return {
    title: label,
    description: `Runs “${label}”${inContext}. The result depends on the selected item; saved changes are confirmed before they are submitted.`,
  };
}

function isWriteControl(element: HTMLElement) {
  if (element instanceof HTMLButtonElement && element.type === "submit" && element.closest("form")) return true;
  const label = controlLabel(element);
  return /\b(save|create|add|update|delete|remove|approve|reject|submit|send|record|publish|invite|confirm|refund|collect|deactivate|restore|assign|verify|charge|extend|complete|activate|block|unblock|check[-\s]?(in|out)|cancel (booking|invoice|order|reservation)|open shift|close shift|mark as (paid|verified|complete))\b/i.test(label);
}

function isVisibleControl(element: HTMLElement) {
  return element.isConnected &&
    !element.closest("[data-admin-guide-ui], [inert], [aria-hidden='true']") &&
    !element.hasAttribute("disabled") &&
    element.getClientRects().length > 0;
}

function findGuideTarget(element: Element) {
  return element.closest<HTMLElement>(GUIDE_TARGET_SELECTOR);
}

function tooltipPosition(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const margin = 12;
  const width = Math.min(320, Math.max(0, window.innerWidth - margin * 2));
  const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
  const estimatedHeight = Math.min(200, Math.max(0, window.innerHeight - margin * 2));
  const below = rect.bottom + 10;
  const top = below + estimatedHeight <= window.innerHeight - margin
    ? below
    : Math.max(margin, rect.top - estimatedHeight - 10);
  return { left, top };
}

function removeTooltipDescription(element: HTMLElement) {
  const ids = (element.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter((id) => id && id !== "admin-control-help-tooltip");
  if (ids.length) element.setAttribute("aria-describedby", ids.join(" "));
  else element.removeAttribute("aria-describedby");
}

function trapDialogFocus(event: ReactKeyboardEvent<HTMLElement>, onEscape: () => void) {
  if (event.key === "Escape") {
    event.preventDefault();
    onEscape();
    return;
  }
  if (event.key !== "Tab") return;
  const controls = event.currentTarget.querySelectorAll<HTMLElement>(
    "button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)",
  );
  const first = controls.item(0);
  const last = controls.item(controls.length - 1);
  if (!first || !last) {
    event.preventDefault();
  } else if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export function requestActionGuide(config: ActionGuideConfig): Promise<boolean> {
  if (!activeRequester) return Promise.reject(new Error("Action guidance is unavailable. Please refresh the admin page."));
  return activeRequester(config);
}

export function AdminActionGuideProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [userId, setUserId] = useState<string | null>(null);
  const [settingsReady, setSettingsReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueuedAction[]>([]);
  const [hoverGuide, setHoverGuide] = useState<(GuideContent & { left: number; top: number }) | null>(null);
  const [clickGuide, setClickGuide] = useState<ClickGuide | null>(null);
  const [tour, setTour] = useState<TourState | null>(null);
  const [tourPosition, setTourPosition] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const queueRef = useRef(queue);
  const preferencesRef = useRef(preferences);
  const replayingClick = useRef<HTMLElement | null>(null);
  const tooltipTarget = useRef<HTMLElement | null>(null);
  const tooltipRef = useRef<HTMLElement | null>(null);
  const tourPreviousFocus = useRef<HTMLElement | null>(null);

  const clearTooltip = () => {
    if (tooltipTarget.current) removeTooltipDescription(tooltipTarget.current);
    tooltipTarget.current = null;
    setHoverGuide(null);
  };
  const showTooltip = (control: HTMLElement, content: GuideContent) => {
    if (tooltipTarget.current && tooltipTarget.current !== control) {
      removeTooltipDescription(tooltipTarget.current);
    }
    const describedBy = (control.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter(Boolean);
    if (!describedBy.includes("admin-control-help-tooltip")) {
      control.setAttribute("aria-describedby", [...describedBy, "admin-control-help-tooltip"].join(" "));
    }
    tooltipTarget.current = control;
    setHoverGuide({ ...content, ...tooltipPosition(control) });
  };

  useEffect(() => {
    preferencesRef.current = preferences;
    document.documentElement.dataset.adminTextSize = preferences.textSize;
    document.documentElement.dataset.adminContrast = preferences.contrast;
    return () => {
      delete document.documentElement.dataset.adminTextSize;
      delete document.documentElement.dataset.adminContrast;
    };
  }, [preferences]);

  useEffect(() => () => {
    if (tooltipTarget.current) removeTooltipDescription(tooltipTarget.current);
  }, []);

  useLayoutEffect(() => {
    if (!tooltipTarget.current) return;
    const updatePosition = () => {
      const target = tooltipTarget.current;
      const tooltip = tooltipRef.current;
      if (!target?.isConnected || !tooltip) return;
      const targetRect = target.getBoundingClientRect();
      const tooltipRect = tooltip.getBoundingClientRect();
      const margin = 12;
      const gap = 10;
      const left = Math.max(
        margin,
        Math.min(targetRect.left, window.innerWidth - tooltipRect.width - margin),
      );
      const below = targetRect.bottom + gap;
      const preferredTop = below + tooltipRect.height <= window.innerHeight - margin
        ? below
        : targetRect.top - tooltipRect.height - gap;
      const top = Math.max(
        margin,
        Math.min(preferredTop, window.innerHeight - tooltipRect.height - margin),
      );
      setHoverGuide((current) => current && (current.left !== left || current.top !== top)
        ? { ...current, left, top }
        : current);
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [hoverGuide]);

  useEffect(() => {
    let cancelled = false;
    const loadCurrentUser = async () => {
      try {
        const response = await fetch("/api/admin/login", { cache: "no-store" });
        if (!response.ok) throw new Error(`Account settings could not be loaded (HTTP ${response.status}).`);
        const data = (await response.json()) as { authed?: boolean; user?: { id?: string } | null };
        if (cancelled) return;
        const nextUserId = data.authed && data.user?.id ? data.user.id : "anonymous";
        const stored = readPreferences(nextUserId);
        setUserId(nextUserId);
        setPreferences(stored.preferences);
        setSettingsError(stored.error);
        setSettingsReady(true);
      } catch (error) {
        if (cancelled) return;
        setSettingsError(error instanceof Error ? error.message : "Account settings could not be loaded.");
        setSettingsReady(true);
      }
    };
    void loadCurrentUser();
    window.addEventListener("sunrise-admin-session-change", loadCurrentUser);
    return () => {
      cancelled = true;
      window.removeEventListener("sunrise-admin-session-change", loadCurrentUser);
    };
  }, []);

  useEffect(() => {
    activeRequester = (config) => {
      if (!preferencesRef.current.explanations && !config.alwaysConfirm) return Promise.resolve(true);
      return new Promise((resolve) => setQueue((current) => {
        const next = [...current, {
          config,
          resolve,
          previousFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
        }];
        queueRef.current = next;
        return next;
      }));
    };
    return () => {
      activeRequester = null;
      queueRef.current.forEach((item) => item.resolve(false));
      queueRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!tour) {
      setTourPosition(null);
      return;
    }
    const element = tour.elements[tour.index];
    if (!element?.isConnected) return;
    element.scrollIntoView({ block: "center", inline: "nearest", behavior: "smooth" });
    const timer = window.setTimeout(() => {
      if (!element.isConnected) return;
      const rect = element.getBoundingClientRect();
      const width = Math.min(360, window.innerWidth - 32);
      const left = Math.max(16, Math.min(rect.left, window.innerWidth - width - 16));
      const below = rect.bottom + 18;
      const top = below + 230 < window.innerHeight ? below : Math.max(16, rect.top - 240);
      setTourPosition({ left, top, width, height: rect.height });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [tour]);

  useEffect(() => {
    const onPointerOver = (event: PointerEvent) => {
      if (!preferencesRef.current.explanations || !(event.target instanceof Element)) return;
      const control = findGuideTarget(event.target);
      if (!control || !isVisibleControl(control)) return;
      const content = describeControl(control);
      if (!content) return;
      showTooltip(control, content);
    };
    const onPointerOut = (event: PointerEvent) => {
      const oldTarget = event.target instanceof Element ? findGuideTarget(event.target) : null;
      if (oldTarget && event.relatedTarget instanceof Node && oldTarget.contains(event.relatedTarget)) return;
      clearTooltip();
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!preferencesRef.current.explanations || !(event.target instanceof Element)) return;
      const control = findGuideTarget(event.target);
      if (!control || !isVisibleControl(control)) return;
      const content = describeControl(control);
      if (!content) return;
      showTooltip(control, content);
    };
    const onFocusOut = () => clearTooltip();
    document.addEventListener("pointerover", onPointerOver, true);
    document.addEventListener("pointerout", onPointerOut, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    return () => {
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
    };
  }, []);

  useEffect(() => {
    const onClickCapture = (event: MouseEvent) => {
      if (!preferencesRef.current.explanations || !(event.target instanceof Element)) return;
      const control = event.target.closest<HTMLElement>(CLICK_CONTROL_SELECTOR);
      if (!control || !isVisibleControl(control)) return;
      if (replayingClick.current === control) {
        replayingClick.current = null;
        return;
      }
      if (!event.isTrusted) return;
      const content = describeControl(control);
      if (!content) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      clearTooltip();
      setClickGuide({
        target: control,
        content,
        label: controlLabel(control),
        previousFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      });
    };
    document.addEventListener("click", onClickCapture, true);
    return () => document.removeEventListener("click", onClickCapture, true);
  }, []);

  const savePreferences = (next: Preferences) => {
    preferencesRef.current = next;
    setPreferences(next);
    if (!next.explanations) clearTooltip();
    if (!userId) {
      setSettingsError("Your account could not be identified. Reload the portal before saving personal settings.");
      return;
    }
    try {
      window.localStorage.setItem(preferenceStorageKey(userId), JSON.stringify(next));
      setSettingsError(null);
    } catch (error) {
      setSettingsError(error instanceof Error ? `Settings apply for this visit but could not be saved: ${error.message}` : "Settings apply for this visit but could not be saved.");
    }
  };

  const resolveCurrent = (confirmed: boolean) => {
    const [current, ...rest] = queueRef.current;
    if (!current) return;
    current.resolve(confirmed);
    queueRef.current = rest;
    setQueue(rest);
    if (current.previousFocus?.isConnected) {
      window.requestAnimationFrame(() => current.previousFocus?.isConnected && current.previousFocus.focus());
    }
  };

  const continueClickGuide = () => {
    if (!clickGuide) return;
    const { target } = clickGuide;
    setClickGuide(null);
    if (!target.isConnected) return;
    replayingClick.current = target;
    target.click();
    if (replayingClick.current === target) replayingClick.current = null;
  };

  const cancelClickGuide = () => {
    const previousFocus = clickGuide?.previousFocus;
    setClickGuide(null);
    if (previousFocus?.isConnected) {
      window.requestAnimationFrame(() => previousFocus.isConnected && previousFocus.focus());
    }
  };

  const finishTour = () => {
    setTour(null);
    const previousFocus = tourPreviousFocus.current;
    tourPreviousFocus.current = null;
    if (previousFocus?.isConnected) {
      window.requestAnimationFrame(() => previousFocus.isConnected && previousFocus.focus());
    }
  };

  const startTour = () => {
    const elements = Array.from(document.querySelectorAll<HTMLElement>(CLICK_CONTROL_SELECTOR))
      .filter((element) => isVisibleControl(element) && Boolean(controlLabel(element)));
    tourPreviousFocus.current = document.querySelector<HTMLElement>('[aria-label="Open help and display settings"]');
    setSettingsOpen(false);
    if (elements.length) setTour({ elements, index: 0 });
    else setSettingsError("There are no visible controls on this screen to include in a tour.");
  };

  const moveTour = (direction: -1 | 1) => {
    if (!tour) return;
    const nextIndex = tour.index + direction;
    if (nextIndex < 0) return;
    if (nextIndex >= tour.elements.length) {
      finishTour();
      return;
    }
    setTour({ ...tour, index: nextIndex });
  };

  const tourElement = tour?.elements[tour.index];
  const tourContent = tourElement ? describeControl(tourElement) : null;
  const pending = queue[0];

  return (
    <>
      {children}

      {hoverGuide && preferences.explanations && (
        <aside
          ref={tooltipRef}
          id="admin-control-help-tooltip"
          className="pointer-events-none fixed z-[1050] max-h-[calc(100dvh-1.5rem)] w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto rounded-xl border border-[#d9c8b4] bg-white p-3 text-[#241c16] shadow-xl"
          style={{ left: hoverGuide.left, top: hoverGuide.top }}
          role="tooltip"
        >
          <div className="flex items-start gap-2">
            <HelpCircle className="mt-0.5 shrink-0 text-[#9b5211]" size={17} aria-hidden="true" />
            <div>
              <p className="text-sm font-bold">{hoverGuide.title}</p>
              <p className="mt-1 text-xs leading-5 text-[#5c5147]">{hoverGuide.description}</p>
            </div>
          </div>
        </aside>
      )}

      <div className="fixed bottom-4 right-4 z-[80]" data-admin-guide-ui>
        {settingsOpen && (
          <section
            id="admin-accessibility-settings"
            role="dialog"
            aria-modal="false"
            aria-labelledby="admin-accessibility-title"
            className="mb-3 w-[min(23rem,calc(100vw-2rem))] rounded-2xl border border-[#e7ddd1] bg-white p-5 text-[#171513] shadow-2xl"
          >
            <div className="flex items-start gap-3">
              <span className="rounded-full bg-[#fff2dc] p-2.5 text-[#97510c]"><Accessibility size={20} aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <h2 id="admin-accessibility-title" className="text-base font-bold">Help & display</h2>
                <p className="mt-1 text-xs leading-5 text-[#5c5147]">Your settings are saved separately for each manager account in this browser.</p>
              </div>
              <button
                type="button"
                className="rounded-lg p-2 text-[#6b6259] hover:bg-[#f4f1ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12]"
                aria-label="Close help and display settings"
                onClick={() => setSettingsOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <p className="mb-2 text-sm font-semibold">Explanations and confirmations</p>
                <button
                  type="button"
                  className="min-h-10 rounded-lg border border-[#cfc3b7] px-3 text-sm font-semibold hover:bg-[#f7f4ef] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12]"
                  aria-pressed={preferences.explanations}
                  onClick={() => savePreferences({ ...preferences, explanations: !preferences.explanations })}
                >
                  {preferences.explanations ? "On — show help and action explanations" : "Off — hide optional explanations"}
                </button>
                <p className="mt-1 text-xs leading-5 text-[#6b6259]">Required confirmations for sensitive actions remain in place.</p>
              </div>

              <fieldset>
                <legend className="mb-2 text-sm font-semibold">Text size</legend>
                <div className="grid grid-cols-3 gap-2">
                  {([
                    ["standard", "Standard"],
                    ["large", "Large"],
                    ["extra-large", "Extra large"],
                  ] as const).map(([value, label]) => (
                    <button
                      type="button"
                      key={value}
                      className={`min-h-10 rounded-lg border px-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12] ${preferences.textSize === value ? "border-[#9b5211] bg-[#fff2dc] text-[#713b0b]" : "border-[#cfc3b7] hover:bg-[#f7f4ef]"}`}
                      aria-pressed={preferences.textSize === value}
                      onClick={() => savePreferences({ ...preferences, textSize: value })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend className="mb-2 text-sm font-semibold">Contrast</legend>
                <div className="grid grid-cols-2 gap-2">
                  {([
                    ["standard", "Standard"],
                    ["high", "High contrast"],
                  ] as const).map(([value, label]) => (
                    <button
                      type="button"
                      key={value}
                      className={`min-h-10 rounded-lg border px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12] ${preferences.contrast === value ? "border-[#9b5211] bg-[#fff2dc] text-[#713b0b]" : "border-[#cfc3b7] hover:bg-[#f7f4ef]"}`}
                      aria-pressed={preferences.contrast === value}
                      onClick={() => savePreferences({ ...preferences, contrast: value })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>

              <button
                type="button"
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-[#183d32] px-4 text-sm font-bold text-white hover:bg-[#123126] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#183d32]"
                onClick={startTour}
              >
                <MousePointer2 size={16} aria-hidden="true" />
                Tour the controls on this page
              </button>
              {settingsError && <p className="text-xs leading-5 text-[#8b2f22]" role="alert">{settingsError}</p>}
              {!settingsReady && <p className="text-xs text-[#6b6259]" role="status">Loading your saved settings…</p>}
            </div>
          </section>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#d9c8b4] bg-white px-4 py-2 text-sm font-semibold text-[#4a3b2e] shadow-lg hover:bg-[#fff9f1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a45b12]"
            aria-pressed={preferences.explanations}
            onClick={() => savePreferences({ ...preferences, explanations: !preferences.explanations })}
          >
            <Lightbulb size={16} aria-hidden="true" />
            Explanations: {preferences.explanations ? "On" : "Off"}
          </button>
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#d9c8b4] bg-white px-4 py-2 text-sm font-semibold text-[#4a3b2e] shadow-lg hover:bg-[#fff9f1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a45b12]"
            aria-expanded={settingsOpen}
            aria-controls="admin-accessibility-settings"
            aria-label="Open help and display settings"
            onClick={() => setSettingsOpen((open) => !open)}
          >
            <Settings2 size={16} aria-hidden="true" />
            Settings
          </button>
        </div>
      </div>

      {clickGuide && (
        <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-[#171513]/60 p-4" data-admin-guide-ui>
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-click-guide-title"
            aria-describedby="admin-click-guide-description"
            className="w-full max-w-lg rounded-2xl border border-[#e7ddd1] bg-white p-6 text-[#171513] shadow-2xl"
            onKeyDown={(event) => trapDialogFocus(event, cancelClickGuide)}
          >
            <div className="flex items-start gap-4">
              <span className="rounded-full bg-[#fff2dc] p-3 text-[#97510c]"><Info size={22} aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9a5a20]">Action explanation</p>
                <h2 id="admin-click-guide-title" className="mt-1 text-xl font-bold">{clickGuide.content.title}</h2>
                <p id="admin-click-guide-description" className="mt-3 text-sm leading-6 text-[#5c5147]">{clickGuide.content.description}</p>
              </div>
              <button
                type="button"
                className="rounded-lg p-2 text-[#6b6259] hover:bg-[#f4f1ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12]"
                aria-label="Go back without continuing"
                onClick={cancelClickGuide}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[#cfc3b7] px-4 py-2 text-sm font-semibold text-[#443a32] hover:bg-[#f7f4ef] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12]"
                onClick={cancelClickGuide}
              >
                Go back
              </button>
              <button
                type="button"
                autoFocus
                className="min-h-11 rounded-lg bg-[#9b5211] px-4 py-2 text-sm font-bold text-white hover:bg-[#7c400b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9b5211]"
                onClick={continueClickGuide}
              >
                Continue to {clickGuide.label || "action"}
              </button>
            </div>
          </section>
        </div>
      )}

      {tour && tourPosition && tourContent && (
        <>
          <div className="fixed inset-0 z-[1080] bg-[#171513]/45" data-admin-guide-ui />
          {tourElement && (
            <div
              className="pointer-events-none fixed z-[1081] rounded-xl border-2 border-[#f1b85f] shadow-[0_0_0_9999px_rgba(23,21,19,0.28)]"
              style={{
                left: tourElement.getBoundingClientRect().left - 6,
                top: tourElement.getBoundingClientRect().top - 6,
                width: tourElement.getBoundingClientRect().width + 12,
                height: tourPosition.height + 12,
              }}
              aria-hidden="true"
            />
          )}
          <section
            className="fixed z-[1082] rounded-2xl border border-[#e7ddd1] bg-white p-5 text-[#171513] shadow-2xl"
            style={{ left: tourPosition.left, top: tourPosition.top, width: tourPosition.width }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-tour-title"
            aria-describedby="admin-tour-description"
            data-admin-guide-ui
            onKeyDown={(event) => trapDialogFocus(event, finishTour)}
          >
            <div className="flex items-start gap-3">
              <span className="rounded-full bg-[#fff2dc] p-2.5 text-[#97510c]"><Eye size={19} aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9a5a20]">Page tour · {tour.index + 1} of {tour.elements.length}</p>
                <h2 id="admin-tour-title" className="mt-1 text-lg font-bold">{tourContent.title}</h2>
                <p id="admin-tour-description" className="mt-2 text-sm leading-6 text-[#5c5147]">{tourContent.description}</p>
              </div>
              <button
                type="button"
                className="rounded-lg p-2 text-[#6b6259] hover:bg-[#f4f1ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12]"
                aria-label="End page tour"
                onClick={finishTour}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="mt-5 flex items-center justify-between gap-3">
              <button
                type="button"
                className="min-h-10 rounded-lg px-3 text-sm font-semibold text-[#5c5147] hover:bg-[#f7f4ef] disabled:opacity-40"
                disabled={tour.index === 0}
                onClick={() => moveTour(-1)}
              >
                <span className="inline-flex items-center gap-1"><ArrowLeft size={15} aria-hidden="true" /> Back</span>
              </button>
              <button
                type="button"
                autoFocus
                className="min-h-10 rounded-lg bg-[#9b5211] px-4 text-sm font-bold text-white hover:bg-[#7c400b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9b5211]"
                onClick={() => moveTour(1)}
              >
                <span className="inline-flex items-center gap-1">{tour.index === tour.elements.length - 1 ? "Finish" : "Next"} <ArrowRight size={15} aria-hidden="true" /></span>
              </button>
            </div>
          </section>
        </>
      )}

      {pending && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-[#171513]/60 p-4"
          data-admin-guide-ui
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) resolveCurrent(false);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-action-guide-title"
            aria-describedby="admin-action-guide-description"
            className="w-full max-w-lg rounded-2xl border border-[#e7ddd1] bg-white p-6 text-[#171513] shadow-2xl"
            onKeyDown={(event) => {
              if (event.key === "Escape") resolveCurrent(false);
              if (event.key !== "Tab") return;
              const controls = event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)");
              const first = controls.item(0);
              const last = controls.item(controls.length - 1);
              if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last?.focus();
              } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first?.focus();
              }
            }}
          >
            <div className="flex items-start gap-4">
              <span className="rounded-full bg-[#fff2dc] p-3 text-[#97510c]"><Info size={22} aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9a5a20]">Before you continue</p>
                <h2 id="admin-action-guide-title" className="mt-1 text-xl font-bold">{pending.config.title}</h2>
                <p id="admin-action-guide-description" className="mt-3 text-sm leading-6 text-[#5c5147]">{pending.config.description}</p>
              </div>
              <button
                type="button"
                className="rounded-lg p-2 text-[#6b6259] hover:bg-[#f4f1ed] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12]"
                aria-label="Go back without making changes"
                onClick={() => resolveCurrent(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[#cfc3b7] px-4 py-2 text-sm font-semibold text-[#443a32] hover:bg-[#f7f4ef] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#a45b12]"
                autoFocus
                onClick={() => resolveCurrent(false)}
              >
                Go back
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg bg-[#9b5211] px-4 py-2 text-sm font-bold text-white hover:bg-[#7c400b] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9b5211]"
                onClick={() => resolveCurrent(true)}
              >
                {pending.config.confirmLabel ?? "Yes, continue"}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

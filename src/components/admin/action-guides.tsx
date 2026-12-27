"use client";

import { Info, Lightbulb, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";

type ActionGuideConfig = {
  title: string;
  description: string;
  confirmLabel?: string;
  alwaysConfirm?: boolean;
};

type QueuedAction = {
  config: ActionGuideConfig;
  resolve: (confirmed: boolean) => void;
  previousFocus: HTMLElement | null;
};

const STORAGE_KEY = "sunrise-admin-action-guides";
let activeRequester: ((config: ActionGuideConfig) => Promise<boolean>) | null = null;
const preferenceListeners = new Set<() => void>();

function getPreferenceSnapshot() {
  return window.localStorage.getItem(STORAGE_KEY) !== "off";
}

function subscribeToPreference(listener: () => void) {
  preferenceListeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    preferenceListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function savePreference(enabled: boolean) {
  window.localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  preferenceListeners.forEach((listener) => listener());
}

export function requestActionGuide(config: ActionGuideConfig): Promise<boolean> {
  if (!activeRequester) return Promise.reject(new Error("Action guidance is unavailable. Please refresh the admin page."));
  return activeRequester(config);
}

export function AdminActionGuideProvider({ children }: { children: ReactNode }) {
  const enabled = useSyncExternalStore(subscribeToPreference, getPreferenceSnapshot, () => true);
  const [queue, setQueue] = useState<QueuedAction[]>([]);
  const queueRef = useRef(queue);

  useEffect(() => {
    activeRequester = (config) => {
      if (!getPreferenceSnapshot() && !config.alwaysConfirm) return Promise.resolve(true);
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
  const pending = queue[0];

  return (
    <>
      {children}
      <div className="fixed bottom-4 right-4 z-[80]">
        <button
          type="button"
          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#d9c8b4] bg-white px-4 py-2 text-sm font-semibold text-[#4a3b2e] shadow-lg hover:bg-[#fff9f1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a45b12]"
          aria-pressed={enabled}
          onClick={() => savePreference(!enabled)}
        >
          <Lightbulb size={16} aria-hidden="true" />
          Action explanations: {enabled ? "On" : "Off"}
        </button>
      </div>
      {pending && (
        <div
          className="fixed inset-0 z-[1100] flex items-center justify-center bg-[#171513]/60 p-4"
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
              <span className="rounded-full bg-[#fff2dc] p-3 text-[#97510c]">
                <Info size={22} aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#9a5a20]">Before you continue</p>
                <h2 id="admin-action-guide-title" className="mt-1 text-xl font-bold">{pending.config.title}</h2>
                <p id="admin-action-guide-description" className="mt-3 text-sm leading-6 text-[#5c5147]">
                  {pending.config.description}
                </p>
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

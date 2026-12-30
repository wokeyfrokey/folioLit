import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

export type StudioOverlayId =
  | "none"
  | "sidebar"
  | "words"
  | "simulator"
  | "linter"
  | "tres"
  | "changes"
  | "branch"
  | "functions"
  | "contents"
  | "bbcode"
  | "more"
  | "map-add"
  | "map-tools";

export interface StudioOverlayContextValue {
  activeOverlay: StudioOverlayId;
  openOverlay: (id: StudioOverlayId) => void;
  closeOverlay: (id?: StudioOverlayId) => void;
  toggleOverlay: (id: StudioOverlayId) => void;
  isOverlayOpen: (id: StudioOverlayId) => boolean;
}

const DEFAULT_VALUE: StudioOverlayContextValue = {
  activeOverlay: "none",
  openOverlay: () => {},
  closeOverlay: () => {},
  toggleOverlay: () => {},
  isOverlayOpen: () => false,
};

const StudioOverlayContext = createContext<StudioOverlayContextValue>(DEFAULT_VALUE);

/**
 * Single mutually-exclusive overlay coordinator for tablet & smartphone chrome.
 * Opening any drawer/sheet automatically closes any previously open sibling.
 */
export function StudioOverlayProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [activeOverlay, setActiveOverlay] = useState<StudioOverlayId>("none");

  const openOverlay = useCallback((id: StudioOverlayId) => {
    setActiveOverlay(id);
  }, []);

  const closeOverlay = useCallback((id?: StudioOverlayId) => {
    setActiveOverlay((prev) => {
      if (id === undefined) return "none";
      return prev === id ? "none" : prev;
    });
  }, []);

  const toggleOverlay = useCallback((id: StudioOverlayId) => {
    setActiveOverlay((prev) => (prev === id ? "none" : id));
  }, []);

  const isOverlayOpen = useCallback(
    (id: StudioOverlayId) => activeOverlay === id,
    [activeOverlay]
  );

  const value = useMemo<StudioOverlayContextValue>(
    () => ({
      activeOverlay,
      openOverlay,
      closeOverlay,
      toggleOverlay,
      isOverlayOpen,
    }),
    [activeOverlay, openOverlay, closeOverlay, toggleOverlay, isOverlayOpen]
  );

  return React.createElement(StudioOverlayContext.Provider, { value }, children);
}

export function useStudioOverlay(): StudioOverlayContextValue {
  return useContext(StudioOverlayContext);
}

const NON_TEXT_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "range",
  "button",
  "submit",
  "reset",
  "file",
  "color",
]);

function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === "TEXTAREA") return true;
  if (target.tagName === "INPUT") {
    const type = (target as HTMLInputElement).type.toLowerCase();
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

/**
 * Tracks whether a text input/textarea currently holds focus so smartphone
 * bottom navigation can auto-hide and leave room for the virtual keyboard.
 */
export function useMobileKeyboardVisible(enabled: boolean): boolean {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setVisible(false);
      return;
    }

    let blurTimer: number | null = null;
    const onFocusIn = (e: FocusEvent) => {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
      if (isTextInputTarget(e.target)) {
        setVisible(true);
      }
    };
    const onFocusOut = () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        if (!isTextInputTarget(document.activeElement)) {
          setVisible(false);
        }
        blurTimer = null;
      }, 60);
    };

    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      if (blurTimer !== null) window.clearTimeout(blurTimer);
    };
  }, [enabled]);

  return visible;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "button" ||
    tag === "select" ||
    tag === "a" ||
    target.isContentEditable
  );
}

let lastInputWasPointer = false;

// Hotkeys skip a focused control, so a pointer click or pick hands focus back to the page.
// Keyboard-driven controls and controls in a dialog keep focus.
export function releasePointerFocus(event: Event): void {
  if (event.type === "pointerdown" || event.type === "keydown") {
    lastInputWasPointer = event.type === "pointerdown";
    return;
  }
  // A click carries detail > 0 only from a pointer; a change carries no such mark.
  const isClick = event.type === "click";
  const byPointer = isClick ? (event as MouseEvent).detail > 0 : lastInputWasPointer;
  const active = document.activeElement;
  if (
    byPointer &&
    active instanceof HTMLElement &&
    active.matches(isClick ? "button, a" : 'select, input[type="checkbox"], input[type="range"]') &&
    !active.closest('[role="dialog"]')
  ) {
    active.blur();
  }
}

// Listens on document in the bubble phase, after React handlers have moved focus. Returns the cleanup.
export function watchPointerFocus(isEnabled: () => boolean = () => true): () => void {
  const types = ["pointerdown", "keydown", "click", "change"];
  const onEvent = (event: Event) => {
    if (event.type === "pointerdown" || event.type === "keydown" || isEnabled()) {
      releasePointerFocus(event);
    }
  };
  types.forEach((type) => document.addEventListener(type, onEvent));
  return () => types.forEach((type) => document.removeEventListener(type, onEvent));
}

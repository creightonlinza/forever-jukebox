import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isEditableTarget, releasePointerFocus } from "./editableTarget";

class MockElement {
  tagName: string;
  isContentEditable: boolean;
  inDialog = false;
  blur = vi.fn();

  constructor(tagName: string, isContentEditable = false) {
    this.tagName = tagName;
    this.isContentEditable = isContentEditable;
  }

  matches(selector: string) {
    return selector.split(", ").includes(this.tagName.toLowerCase());
  }

  closest(selector: string) {
    return this.inDialog && selector === '[role="dialog"]' ? this : null;
  }
}

describe("isEditableTarget", () => {
  const originalHTMLElement = (globalThis as any).HTMLElement;

  beforeEach(() => {
    (globalThis as any).HTMLElement = MockElement;
  });

  afterEach(() => {
    (globalThis as any).HTMLElement = originalHTMLElement;
  });

  it("detects editable targets", () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(new MockElement("DIV") as unknown as EventTarget)).toBe(false);
    expect(isEditableTarget(new MockElement("INPUT") as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget(new MockElement("SPAN", true) as unknown as EventTarget)).toBe(true);
  });
});

describe("releasePointerFocus", () => {
  const originalHTMLElement = (globalThis as any).HTMLElement;
  const originalDocument = (globalThis as any).document;

  function focus(tagName: string) {
    const element = new MockElement(tagName);
    (globalThis as any).document = { activeElement: element };
    return element;
  }

  // "click" is a pointer click (detail 1); "keyclick" is a keyboard or assistive click (detail 0).
  function send(...types: string[]) {
    types.forEach((type) =>
      releasePointerFocus({
        type: type === "keyclick" ? "click" : type,
        detail: type === "click" ? 1 : 0,
      } as unknown as Event),
    );
  }

  beforeEach(() => {
    (globalThis as any).HTMLElement = MockElement;
  });

  afterEach(() => {
    (globalThis as any).HTMLElement = originalHTMLElement;
    (globalThis as any).document = originalDocument;
  });

  it("blurs a button or link after a pointer click", () => {
    const button = focus("BUTTON");
    send("pointerdown", "click");
    expect(button.blur).toHaveBeenCalledOnce();
    const link = focus("A");
    send("pointerdown", "click");
    expect(link.blur).toHaveBeenCalledOnce();
  });

  it("keeps focus on a button clicked by keyboard or assistive tech", () => {
    const button = focus("BUTTON");
    send("pointerdown", "keyclick");
    expect(button.blur).not.toHaveBeenCalled();
  });

  it("blurs a dropdown on a pointer pick, not on the click that opens it", () => {
    const select = focus("SELECT");
    send("pointerdown", "click");
    expect(select.blur).not.toHaveBeenCalled();
    send("change");
    expect(select.blur).toHaveBeenCalledOnce();
  });

  it("blurs a checkbox or slider changed by pointer", () => {
    const checkbox = focus('INPUT[TYPE="CHECKBOX"]');
    send("pointerdown", "click", "change");
    expect(checkbox.blur).toHaveBeenCalledOnce();
    const slider = focus('INPUT[TYPE="RANGE"]');
    send("pointerdown", "change");
    expect(slider.blur).toHaveBeenCalledOnce();
  });

  it("keeps focus on a dropdown changed by keyboard", () => {
    const select = focus("SELECT");
    send("pointerdown", "click", "keydown", "change");
    expect(select.blur).not.toHaveBeenCalled();
  });

  it("keeps focus on typing fields and on controls in a dialog", () => {
    const input = focus("INPUT");
    send("pointerdown", "click", "change");
    expect(input.blur).not.toHaveBeenCalled();
    const button = focus("BUTTON");
    button.inDialog = true;
    send("pointerdown", "click");
    expect(button.blur).not.toHaveBeenCalled();
  });
});

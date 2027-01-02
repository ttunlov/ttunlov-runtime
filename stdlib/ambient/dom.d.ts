/// <reference path="./core.d.ts" />

/**
 * Isolated window documents, CSSOM, media queries, DOM UI events, and Web Animations.
 *
 * @module globalThis/dom
 * @category Globals
 */

/**
 * Bounding rectangle coordinates and dimensions returned by `Element.getBoundingClientRect()`.
 */
interface DOMRect {
  /** Y coordinate of the bottom edge of the rectangle. */
  readonly bottom: number;
  /** Height of the rectangle in CSS pixels. */
  readonly height: number;
  /** X coordinate of the left edge of the rectangle. */
  readonly left: number;
  /** X coordinate of the right edge of the rectangle. */
  readonly right: number;
  /** Y coordinate of the top edge of the rectangle. */
  readonly top: number;
  /** Width of the rectangle in CSS pixels. */
  readonly width: number;
  /** Horizontal origin coordinate of the rectangle. */
  readonly x: number;
  /** Vertical origin coordinate of the rectangle. */
  readonly y: number;
  /**
   * Returns a plain JSON-serializable object containing the rectangle's numeric fields.
   *
   * @returns Plain object of bounding box coordinates and dimensions.
   */
  toJSON(): Record<string, number>;
}

/**
 * Set of space-separated tokens, such as `element.classList`.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "ClassList Example", width: 480, height: 320 });
 * const card = win.document.createElement("div");
 * card.classList.add("card", "active");
 * card.classList.toggle("active");
 * console.log("Has active:", card.classList.contains("active")); // false
 * ```
 */
interface DOMTokenList {
  /** Number of tokens. */
  readonly length: number;
  /** Full space-separated token string. */
  value: string;
  /**
   * Adds one or more tokens to the list.
   *
   * @param tokens Tokens to add.
   */
  add(...tokens: string[]): void;
  /**
   * Returns `true` if `token` is present in the list.
   *
   * @param token Token to check.
   * @returns Whether the token is present.
   */
  contains(token: string): boolean;
  /**
   * Returns the token at `index`, or `null` if out of bounds.
   *
   * @param index Zero-based token index.
   * @returns Token string or `null`.
   */
  item(index: number): string | null;
  /**
   * Removes one or more tokens from the list.
   *
   * @param tokens Tokens to remove.
   */
  remove(...tokens: string[]): void;
  /**
   * Replaces an existing `token` with `newToken`.
   *
   * @param token Existing token to replace.
   * @param newToken Replacement token.
   * @returns `true` if `token` was replaced, `false` otherwise.
   */
  replace(token: string, newToken: string): boolean;
  /**
   * Toggles `token` in the list, or forces addition/removal when `force` is provided.
   *
   * @param token Token to toggle.
   * @param force `true` adds `token` and `false` removes it.
   * @returns `true` if `token` is present after toggling, `false` otherwise.
   */
  toggle(token: string, force?: boolean): boolean;
  /**
   * Returns the serialized space-separated token string.
   *
   * @returns Space-separated tokens.
   */
  toString(): string;
}

/**
 * Inline or computed CSS declaration block, accessible via `element.style` or
 * `win.getComputedStyle(element)`.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Style Example", width: 480, height: 320 });
 * const box = win.document.createElement("div");
 * box.style.setProperty("background-color", "#2563eb");
 * box.style.setProperty("padding", "16px");
 * win.document.body.appendChild(box);
 *
 * const computed = win.getComputedStyle(box);
 * console.log("Computed padding:", computed.getPropertyValue("padding"));
 * ```
 */
interface CSSStyleDeclaration {
  /** Shorthand `background` CSS property. */
  background: string;
  /** `background-color` CSS property. */
  backgroundColor: string;
  /** `background-image` CSS property. */
  backgroundImage: string;
  /** Shorthand `border` CSS property. */
  border: string;
  /** `border-radius` CSS property. */
  borderRadius: string;
  /** Foreground text `color` CSS property. */
  color: string;
  /** Serialized CSS text of the declaration block. */
  cssText: string;
  /** `display` CSS property. */
  display: string;
  /** `flex-direction` CSS property. */
  flexDirection: string;
  /** `font-family` CSS property. */
  fontFamily: string;
  /** `font-size` CSS property. */
  fontSize: string;
  /** `font-weight` CSS property. */
  fontWeight: string;
  /** `gap` CSS property. */
  gap: string;
  /** `grid-template-columns` CSS property. */
  gridTemplateColumns: string;
  /** `grid-template-rows` CSS property. */
  gridTemplateRows: string;
  /** `height` CSS property. */
  height: string;
  /** Number of CSS properties set in the declaration. */
  readonly length: number;
  /** `margin` CSS property. */
  margin: string;
  /** `opacity` CSS property. */
  opacity: string;
  /** `padding` CSS property. */
  padding: string;
  /** `position` CSS property. */
  position: string;
  /** `transform` CSS property. */
  transform: string;
  /** `width` CSS property. */
  width: string;
  [property: string]: unknown;
  /**
   * Returns the value of `property`, or `""` if unset.
   *
   * @param property CSS property name in kebab-case.
   * @returns Current property value or `""`.
   */
  getPropertyValue(property: string): string;
  /**
   * Removes `property` and returns its previous value.
   *
   * @param property CSS property name in kebab-case.
   * @returns Previous property value, or `""` if it was not set.
   */
  removeProperty(property: string): string;
  /**
   * Sets `property` to `value` with optional priority (`"important"` or `""`).
   *
   * @param property CSS property name in kebab-case.
   * @param value New CSS value, or `null` to remove the property.
   * @param priority Optional priority (`"important"` or `""`).
   * @throws `DOMException` When mutating a read-only computed `CSSStyleDeclaration` returned by `win.getComputedStyle()` (`"NoModificationAllowedError"`).
   */
  setProperty(property: string, value: string | null, priority?: string): void;
}

/**
 * Constructable CSS stylesheet attachable via `document.adoptedStyleSheets`.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Adopted Styles", width: 480, height: 320 });
 * const sheet = win.document.adoptedStyleSheets[0];
 * if (sheet !== undefined) {
 *   sheet.replaceSync("body { background: #111827; color: #f9fafb; padding: 20px; }");
 *   console.log(`Adopted ${sheet.cssRules.length} rule(s)`);
 * }
 * ```
 */
interface CSSStyleSheet {
  /** List of parsed CSS rules in the stylesheet. */
  readonly cssRules: readonly string[];
  /** Whether the stylesheet is disabled. */
  readonly disabled: boolean;
  /**
   * Synchronously replaces the stylesheet's contents with `text`.
   *
   * @param text CSS stylesheet source text.
   */
  replaceSync(text: string): void;
}

/**
 * Event object passed to `MediaQueryList` `"change"` listeners.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "MediaQuery Event", width: 640, height: 480 });
 * const wideQuery = win.matchMedia("(min-width: 600px)");
 * wideQuery.addEventListener("change", (event: MediaQueryListEvent) => {
 *   console.log(`${event.media}: ${event.matches}`);
 * });
 * ```
 */
interface MediaQueryListEvent extends Event {
  /** Updated match status of the media query. */
  readonly matches: boolean;
  /** Serialized media query string. */
  readonly media: string;
}

/**
 * Media query evaluated against a `Window` (via `win.matchMedia(query)`). Emits `"change"`
 * when match state updates.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "MediaQuery Example", width: 640, height: 480 });
 * const darkQuery = win.matchMedia("(prefers-color-scheme: dark)");
 * console.log(`Dark mode (${darkQuery.media}): ${darkQuery.matches}`);
 *
 * darkQuery.addEventListener("change", (event: MediaQueryListEvent) => {
 *   console.log(`Media query "${event.media}" changed: matches=${event.matches}`);
 * });
 * ```
 */
interface MediaQueryList extends EventTarget {
  /** `true` if the document currently matches `media`, otherwise `false`. */
  readonly matches: boolean;
  /** Serialized media query string. */
  readonly media: string;
  /** Event handler for `"change"` events. */
  onchange: ((this: MediaQueryList, ev: MediaQueryListEvent) => unknown) | null;
  /**
   * Registers a listener for `"change"` events.
   *
   * @param type `"change"`.
   * @param listener Callback receiving the `MediaQueryListEvent`.
   * @param options Optional listener options or capture flag.
   */
  addEventListener(
    type: "change",
    listener: (this: MediaQueryList, ev: MediaQueryListEvent) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers an event listener on this `MediaQueryList`.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Optional listener options or capture flag.
   */
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Removes a previously registered `"change"` listener.
   *
   * @param type `"change"`.
   * @param listener Previously registered callback.
   * @param options Optional listener options or capture flag.
   */
  removeEventListener(
    type: "change",
    listener: (this: MediaQueryList, ev: MediaQueryListEvent) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered event listener.
   *
   * @param type Event type name.
   * @param listener Previously registered listener.
   * @param options Optional listener options or capture flag.
   */
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
}

/**
 * Single keyframe in an array passed to `element.animate(keyframes, options)`.
 */
interface Keyframe {
  /** How the keyframe's values combine with underlying styles. */
  readonly composite?: "replace" | "add" | "accumulate";
  /** Timing function applied between this keyframe and the next (e.g., `"ease-in-out"`, `"linear"`). */
  readonly easing?: string;
  /** Normalized position in `[0, 1]` along the animation timeline. */
  readonly offset?: number | null;
  /** CSS property name in camelCase (e.g., `opacity`, `transform`, `backgroundColor`) and its value. */
  readonly [property: string]: string | number | null | undefined;
}

/**
 * Timing options for the second argument of `element.animate(keyframes, options)`.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Animations", width: 480, height: 320 });
 *
 * const box = win.document.createElement("div");
 * box.style.width = "120px";
 * box.style.height = "120px";
 * box.style.backgroundColor = "#3b82f6";
 * win.document.body.appendChild(box);
 *
 * const keyframes: Keyframe[] = [
 *   { opacity: 0, transform: "translateY(16px)" },
 *   { opacity: 1, transform: "translateY(0px)" },
 * ];
 *
 * const options: KeyframeAnimationOptions = {
 *   duration: 300,
 *   easing: "ease-out",
 *   fill: "forwards",
 * };
 *
 * const anim = box.animate(keyframes, options);
 * console.log(`Initial state: ${anim.playState}`);
 *
 * await anim.finished;
 * console.log(`Final state: ${anim.playState}`);
 * ```
 */
interface KeyframeAnimationOptions {
  /** Milliseconds to wait before starting playback (defaults to `0`). */
  readonly delay?: number;
  /** Playback direction (`"normal"`, `"reverse"`, `"alternate"`, `"alternate-reverse"`). */
  readonly direction?: "normal" | "reverse" | "alternate" | "alternate-reverse";
  /** Duration of a single iteration in milliseconds. */
  readonly duration?: number;
  /** Overall timing function (e.g., `"ease"`, `"cubic-bezier(0.4, 0, 0.2, 1)"`). */
  readonly easing?: string;
  /** Milliseconds to wait after the active interval finishes. */
  readonly endDelay?: number;
  /** Whether animated styles persist before `delay` or after completion (`"forwards"`, `"backwards"`, `"both"`, `"none"`, `"auto"`). */
  readonly fill?: "none" | "forwards" | "backwards" | "both" | "auto";
  /** Optional identifier for the animation. */
  readonly id?: string;
  /**
   * Number of times to repeat (`Infinity` for continuous playback).
   *
   * @default `1`
   */
  readonly iterations?: number;
}

/**
 * Playback controller returned by `element.animate(keyframes, options)` on a UI element.
 */
interface Animation extends EventTarget {
  /** Current playback time of the animation in milliseconds, or `null` if unresolved. */
  currentTime: number | null;
  /** Promise that resolves with this `Animation` once playback reaches `"finished"`. */
  readonly finished: Promise<Animation>;
  /** Optional identifier for the animation. */
  id: string;
  /** Playback rate multiplier (`1` for normal speed, negative for reverse). */
  playbackRate: number;
  /** Current playback state (`"idle"`, `"running"`, `"paused"`, or `"finished"`). */
  readonly playState: "idle" | "running" | "paused" | "finished";
  /** Aborts the animation immediately, removes its visual effect, and transitions `playState` to `"idle"`. */
  cancel(): void;
  /** Jumps the animation immediately to its end state and transitions `playState` to `"finished"`. */
  finish(): void;
  /** Pauses playback at the current time and transitions `playState` to `"paused"`. */
  pause(): void;
  /** Starts or resumes playback and transitions `playState` to `"running"`. */
  play(): void;
}

/**
 * Base interface extending `Event` for user-interface events.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "UI Events", width: 480, height: 320 });
 *
 * const input = win.document.createElement("input");
 * input.addEventListener("input", (event: Event) => {
 *   const inputEvent = event as InputEvent;
 *   console.log(`Input (${inputEvent.inputType}): ${inputEvent.data ?? ""}`);
 * });
 *
 * input.addEventListener("keydown", (event: Event) => {
 *   const keyEvent = event as KeyboardEvent;
 *   if (keyEvent.key === "Enter" && keyEvent.ctrlKey) {
 *     console.log("Ctrl+Enter submitted");
 *   }
 * });
 *
 * win.document.body.addEventListener("pointerdown", (event: Event) => {
 *   const pointer = event as PointerEvent;
 *   console.log(`Pointer ${pointer.pointerType} at (${pointer.clientX}, ${pointer.clientY})`);
 * });
 *
 * win.document.body.appendChild(input);
 * ```
 */
interface UIEvent extends Event {
  /** Event-specific numeric detail (such as click count for `"click"` / `"dblclick"`). */
  readonly detail: number;
}

/**
 * Extends `UIEvent` for `"click"`, `"dblclick"`, `"contextmenu"`, `"mousedown"`, `"mousemove"`,
 * `"mouseenter"`, `"mouseleave"`, and `"mouseup"` events.
 */
interface MouseEvent extends UIEvent {
  /** `true` when Alt/Option is held. */
  readonly altKey: boolean;
  /** Primary button index (`0` primary, `1` auxiliary, `2` secondary). */
  readonly button: number;
  /** Bitmask of currently pressed mouse buttons. */
  readonly buttons: number;
  /** Horizontal coordinate in CSS pixels relative to the viewport. */
  readonly clientX: number;
  /** Vertical coordinate in CSS pixels relative to the viewport. */
  readonly clientY: number;
  /** `true` when Control is held. */
  readonly ctrlKey: boolean;
  /** `true` when Meta is held. */
  readonly metaKey: boolean;
  /** Horizontal coordinate relative to the document. */
  readonly pageX: number;
  /** Vertical coordinate relative to the document. */
  readonly pageY: number;
  /** Horizontal coordinate in screen space. */
  readonly screenX: number;
  /** Vertical coordinate in screen space. */
  readonly screenY: number;
  /** `true` when Shift is held. */
  readonly shiftKey: boolean;
}

/**
 * Extends `MouseEvent` for `"pointerdown"`, `"pointermove"`, `"pointerup"`, `"pointercancel"`,
 * `"pointerenter"`, and `"pointerleave"` events.
 */
interface PointerEvent extends MouseEvent {
  /** `true` for the primary pointer of its type. */
  readonly isPrimary: boolean;
  /** Unique identifier for the active pointer. */
  readonly pointerId: number;
  /** Device kind (`"mouse"`, `"pen"`, or `"touch"`). */
  readonly pointerType: string;
  /** Normalized contact pressure (`0` to `1`). */
  readonly pressure: number;
}

/**
 * Extends `UIEvent` for `"keydown"` and `"keyup"` events.
 */
interface KeyboardEvent extends UIEvent {
  /** `true` when Alt/Option is held. */
  readonly altKey: boolean;
  /** Physical key code (e.g., `"KeyA"`, `"Enter"`). */
  readonly code: string;
  /** `true` when Control is held. */
  readonly ctrlKey: boolean;
  /** `true` during an IME composition session. */
  readonly isComposing: boolean;
  /** Logical key value (e.g., `"a"`, `"Enter"`, `"Escape"`). */
  readonly key: string;
  /** Physical key location (`0` standard, `1` left, `2` right, `3` numpad). */
  readonly location: number;
  /** `true` when Meta (Command/Windows) is held. */
  readonly metaKey: boolean;
  /** `true` when the key is auto-repeating while held down. */
  readonly repeat: boolean;
  /** `true` when Shift is held. */
  readonly shiftKey: boolean;
}

/**
 * Extends `UIEvent` for `"compositionstart"`, `"compositionupdate"`, and `"compositionend"`
 * IME composition events.
 */
interface CompositionEvent extends UIEvent {
  /** Characters generated by the composition session. */
  readonly data: string;
}

/**
 * Event dispatched for CSS animation lifecycle events (`"animationstart"`, `"animationend"`,
 * `"animationiteration"`).
 */
interface AnimationEvent extends Event {
  /** Name of the CSS `@keyframes` animation. */
  readonly animationName: string;
  /** Elapsed time the animation has been running, in seconds. */
  readonly elapsedTime: number;
  /** Pseudo-element selector on which the animation ran, or `""` for the element itself. */
  readonly pseudoElement: string;
}

/**
 * Event dispatched for CSS transition lifecycle events (`"transitionstart"`, `"transitionend"`).
 */
interface TransitionEvent extends Event {
  /** Elapsed time the transition ran, in seconds. */
  readonly elapsedTime: number;
  /** Name of the CSS property associated with the transition. */
  readonly propertyName: string;
  /** Pseudo-element selector on which the transition ran, or `""` for the element itself. */
  readonly pseudoElement: string;
}

/**
 * Extends `MouseEvent` for `"wheel"` events.
 */
interface WheelEvent extends MouseEvent {
  /** Unit of delta values (`0` pixels, `1` lines, `2` pages). */
  readonly deltaMode: number;
  /** Horizontal scroll amount. */
  readonly deltaX: number;
  /** Vertical scroll amount. */
  readonly deltaY: number;
  /** Depth-axis scroll amount. */
  readonly deltaZ: number;
}

/**
 * Extends `UIEvent` for `"focus"`, `"blur"`, `"focusin"`, and `"focusout"` events.
 */
interface FocusEvent extends UIEvent {
  /** Secondary target losing or gaining focus, if applicable. */
  readonly relatedTarget: EventTarget | null;
}

/**
 * Extends `UIEvent` for `"input"` and `"beforeinput"` events fired when an editable element's
 * value changes.
 */
interface InputEvent extends UIEvent {
  /** Inserted text or `null` for non-character edits (such as deletions). */
  readonly data: string | null;
  /** Kind of edit (e.g., `"insertText"`, `"deleteContentBackward"`). */
  readonly inputType: string;
  /** `true` if fired during an active IME composition session. */
  readonly isComposing: boolean;
}

/**
 * Mapping of standard UI, input, composition, animation, and transition event names to their
 * corresponding event interfaces for typed `addEventListener()` / `removeEventListener()` calls.
 */
interface GlobalEventHandlersEventMap {
  animationend: AnimationEvent;
  animationiteration: AnimationEvent;
  animationstart: AnimationEvent;
  beforeinput: InputEvent;
  blur: FocusEvent;
  click: MouseEvent;
  compositionend: CompositionEvent;
  compositionstart: CompositionEvent;
  compositionupdate: CompositionEvent;
  dblclick: MouseEvent;
  focus: FocusEvent;
  focusin: FocusEvent;
  focusout: FocusEvent;
  input: InputEvent;
  keydown: KeyboardEvent;
  keyup: KeyboardEvent;
  mousedown: MouseEvent;
  mouseenter: MouseEvent;
  mouseleave: MouseEvent;
  mousemove: MouseEvent;
  mouseup: MouseEvent;
  pointerdown: PointerEvent;
  pointerenter: PointerEvent;
  pointerleave: PointerEvent;
  pointermove: PointerEvent;
  pointerup: PointerEvent;
  transitionend: TransitionEvent;
  transitionstart: TransitionEvent;
  wheel: WheelEvent;
}

/**
 * Abstract base interface for all DOM nodes (`Element`, `Text`, `Comment`, `Document`,
 * `DocumentFragment`). Inherits from `EventTarget` (`addEventListener`, `removeEventListener`,
 * `dispatchEvent` with capture, target, and bubble phases).
 */
interface Node extends EventTarget {
  /** Ordered list of direct child nodes. */
  readonly childNodes: readonly Node[];
  /** First child node, or `null` if this node has no children. */
  readonly firstChild: Node | null;
  /** Last child node, or `null` if this node has no children. */
  readonly lastChild: Node | null;
  /** Immediately following sibling node, or `null`. */
  readonly nextSibling: Node | null;
  /** Name of the node (e.g., uppercase tag name for elements, `"#text"` for text nodes). */
  readonly nodeName: string;
  /** Numeric DOM node type constant (`1` element, `3` text, `8` comment, `9` document, `11` fragment). */
  readonly nodeType: number;
  /** Owning `Document`, or `null` for a `Document` itself. */
  readonly ownerDocument: Document | null;
  /** Parent `Element`, or `null` if the parent is not an element or does not exist. */
  readonly parentElement: Element | null;
  /** Parent `Node`, or `null` if detached. */
  readonly parentNode: Node | null;
  /** Immediately preceding sibling node, or `null`. */
  readonly previousSibling: Node | null;
  /** Concatenated text content of this node and its descendants. */
  textContent: string | null;
  /**
   * Appends `node` as the last child of this node and returns `node`.
   *
   * @param node Child node to append.
   * @returns The appended node.
   */
  appendChild<T extends Node>(node: T): T;
  /**
   * Clones this node and, when `deep` is `true`, its entire descendant subtree.
   *
   * @param deep Whether to clone descendant nodes as well.
   * @returns Cloned `Node`.
   */
  cloneNode(deep?: boolean): Node;
  /**
   * Returns `true` if `other` is this node or a descendant of this node.
   *
   * @param other Node to test for containment.
   * @returns Whether `other` is contained within this node.
   */
  contains(other: Node | null): boolean;
  /**
   * Inserts `node` before `child` (or appends it if `child` is `null`) and returns `node`.
   *
   * @param node Node to insert.
   * @param child Reference child node, or `null` to append at the end.
   * @returns The inserted node.
   */
  insertBefore<T extends Node>(node: T, child: Node | null): T;
  /**
   * Removes `child` from this node's children and returns it.
   *
   * @param child Child node to remove.
   * @returns The removed child node.
   */
  removeChild<T extends Node>(child: T): T;
  /**
   * Replaces `child` with `node` and returns the replaced `child`.
   *
   * @param node Replacement node.
   * @param child Existing child node to replace.
   * @returns The replaced child node.
   */
  replaceChild<T extends Node>(node: Node, child: T): T;
}

/**
 * Text node created via `document.createTextNode(data)`.
 */
interface Text extends Node {
  /** Text content of the node. */
  data: string;
}

/**
 * HTML/XML comment node created via `document.createComment(data)`.
 */
interface Comment extends Node {
  /** Text content of the comment. */
  data: string;
}

/**
 * A lightweight container for building DOM subtrees before inserting them into a `Document`.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Fragment Example", width: 480, height: 320 });
 * const { document } = win;
 *
 * const fragment = document.createDocumentFragment();
 * for (const label of ["One", "Two"]) {
 *   const item = document.createElement("li");
 *   item.textContent = label;
 *   fragment.append(item);
 * }
 * document.body.appendChild(fragment);
 * ```
 */
interface DocumentFragment extends Node {
  /** Direct child `Element` nodes of the fragment. */
  readonly children: readonly Element[];
  /**
   * Appends one or more `Node` or string objects after the fragment's last child.
   *
   * @param nodes Nodes or text strings to append.
   */
  append(...nodes: (Node | string)[]): void;
  /**
   * Returns the first descendant `Element` matching the CSS `selectors`, or `null`.
   *
   * @param selectors CSS selector list.
   * @returns Matching element or `null`.
   */
  querySelector(selectors: string): Element | null;
  /**
   * Returns all descendant `Element` nodes matching the CSS `selectors`.
   *
   * @param selectors CSS selector list.
   * @returns Matched elements in document order.
   */
  querySelectorAll(selectors: string): readonly Element[];
}

/**
 * Base interface for all HTML and SVG element nodes.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Element Example", width: 480, height: 320 });
 * const box = win.document.createElement("div");
 * box.setAttribute("role", "status");
 * box.innerHTML = "<span>Ready</span>";
 * win.document.body.appendChild(box);
 *
 * const anim = box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
 * console.log("Animation state:", anim.playState);
 * ```
 */
interface Element extends Node {
  /** Direct child `Element` nodes. */
  readonly children: readonly Element[];
  /** Space-separated class token list. */
  readonly classList: DOMTokenList;
  /** Value of the `class` attribute. */
  className: string;
  /** Value of the `id` attribute. */
  id: string;
  /** HTML markup contained within the element. */
  innerHTML: string;
  /** XML namespace URI of the element (e.g., `"http://www.w3.org/2000/svg"`), or `null`. */
  readonly namespaceURI: string | null;
  /** Inline `CSSStyleDeclaration` for this element. */
  readonly style: CSSStyleDeclaration;
  /** Tag name of the element. */
  readonly tagName: string;
  /**
   * Registers a typed event listener for a known UI/animation event type.
   *
   * @param type Event type name from `GlobalEventHandlersEventMap`.
   * @param listener Callback receiving the typed event object.
   * @param options Optional listener options or capture flag.
   */
  addEventListener<K extends keyof GlobalEventHandlersEventMap>(
    type: K,
    listener: (this: Element, ev: GlobalEventHandlersEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers an event listener on this element.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Optional listener options or capture flag.
   */
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Creates and starts a Web Animation on this element.
   *
   * @param keyframes Array of `Keyframe` objects describing animated CSS properties.
   * @param options Duration in milliseconds or `KeyframeAnimationOptions`.
   * @returns Playback handle (`Animation`).
   */
  animate(keyframes: readonly Keyframe[], options?: number | KeyframeAnimationOptions): Animation;
  /**
   * Appends one or more `Node` or string objects after the element's last child.
   *
   * @param nodes Nodes or text strings to append.
   */
  append(...nodes: (Node | string)[]): void;
  /**
   * Returns the value of attribute `qualifiedName`, or `null` if absent.
   *
   * @param qualifiedName Attribute name.
   * @returns Attribute value or `null`.
   */
  getAttribute(qualifiedName: string): string | null;
  /**
   * Returns the element's size and position relative to the viewport.
   *
   * @returns Bounding `DOMRect`.
   */
  getBoundingClientRect(): DOMRect;
  /**
   * Returns `true` if the element has an attribute named `qualifiedName`.
   *
   * @param qualifiedName Attribute name.
   * @returns Whether the attribute exists.
   */
  hasAttribute(qualifiedName: string): boolean;
  /**
   * Returns the first descendant `Element` matching the CSS `selectors`, or `null`.
   *
   * @param selectors CSS selector list.
   * @returns Matching element or `null`.
   */
  querySelector(selectors: string): Element | null;
  /**
   * Returns all descendant `Element` nodes matching the CSS `selectors`.
   *
   * @param selectors CSS selector list.
   * @returns Matched elements in document order.
   */
  querySelectorAll(selectors: string): readonly Element[];
  /** Removes this element from its parent node. */
  remove(): void;
  /**
   * Removes the attribute named `qualifiedName`.
   *
   * @param qualifiedName Attribute name to remove.
   */
  removeAttribute(qualifiedName: string): void;
  /**
   * Removes a previously registered typed event listener.
   *
   * @param type Event type name from `GlobalEventHandlersEventMap`.
   * @param listener Previously registered callback.
   * @param options Optional listener options or capture flag.
   */
  removeEventListener<K extends keyof GlobalEventHandlersEventMap>(
    type: K,
    listener: (this: Element, ev: GlobalEventHandlersEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered event listener.
   *
   * @param type Event type name.
   * @param listener Previously registered listener.
   * @param options Optional listener options or capture flag.
   */
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Sets attribute `qualifiedName` to `value`.
   *
   * @param qualifiedName Attribute name.
   * @param value Attribute value.
   */
  setAttribute(qualifiedName: string, value: string): void;
}

/**
 * Base interface for all HTML elements.
 */
interface HTMLElement extends Element {
  /** Whether the element is hidden from rendering. */
  hidden: boolean;
  /** Tab order index for keyboard focus navigation. */
  tabIndex: number;
  /** Advisory tooltip title for the element. */
  title: string;
  /** Removes keyboard focus from this element. */
  blur(): void;
  /** Simulates a mouse click on this element. */
  click(): void;
  /** Moves keyboard focus to this element. */
  focus(): void;
}

/**
 * `<template>` element whose parsed HTML subtree is stored in `content`.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Template Example", width: 480, height: 320 });
 * const tpl = win.document.createElement("template") as HTMLTemplateElement;
 * tpl.innerHTML = "<p>Cloned row</p>";
 * win.document.body.appendChild(tpl.content.cloneNode(true));
 * ```
 */
interface HTMLTemplateElement extends HTMLElement {
  /** Parsed `DocumentFragment` containing the template's inert DOM subtree. */
  readonly content: DocumentFragment;
}

/**
 * Base interface for all SVG elements created via
 * `document.createElementNS("http://www.w3.org/2000/svg", tagName)`.
 */
interface SVGElement extends Element {}

/**
 * Extends `SVGElement` for vector shapes with measurable path geometry.
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "SVG Path Example", width: 480, height: 320 });
 * const svgNs = "http://www.w3.org/2000/svg";
 * const svg = win.document.createElementNS(svgNs, "svg");
 * const path = win.document.createElementNS(svgNs, "path") as SVGGeometryElement;
 * path.setAttribute("d", "M 0 0 L 30 40");
 * svg.appendChild(path);
 * win.document.body.appendChild(svg);
 *
 * console.log("Path length:", path.getTotalLength()); // 50
 * ```
 */
interface SVGGeometryElement extends SVGElement {
  /**
   * Returns the computed length of the geometry in user units.
   *
   * @returns Total path length in user units.
   */
  getTotalLength(): number;
}

/**
 * Isolated DOM tree owned by a `Window` (`win.document`).
 *
 * @example
 * ```ts
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Document Example", width: 480, height: 320 });
 * const { document } = win;
 *
 * const title = document.createElement("h1");
 * title.id = "greeting";
 * title.textContent = "Hello from Document";
 * document.body.append(title);
 *
 * const found = document.getElementById("greeting");
 * console.log("Found element:", found?.tagName, found?.textContent);
 * ```
 */
interface Document extends Node {
  /** Currently focused element, or `null`. */
  readonly activeElement: Element | null;
  /** Array of constructable `CSSStyleSheet` instances applied to the document. */
  readonly adoptedStyleSheets: CSSStyleSheet[];
  /** The `<body>` element. */
  readonly body: HTMLElement;
  /** The root `<html>` element. */
  readonly documentElement: HTMLElement;
  /** The `<head>` element. */
  readonly head: HTMLElement;
  /** Document title string. */
  title: string;
  /**
   * Registers a typed event listener on the document for a known UI/animation event type.
   *
   * @param type Event type name from `GlobalEventHandlersEventMap`.
   * @param listener Callback receiving the typed event object.
   * @param options Optional listener options or capture flag.
   */
  addEventListener<K extends keyof GlobalEventHandlersEventMap>(
    type: K,
    listener: (this: Document, ev: GlobalEventHandlersEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers an event listener on the document.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Optional listener options or capture flag.
   */
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Creates a `Comment` node.
   *
   * @param data Text content of the comment.
   * @returns Newly created `Comment` node.
   */
  createComment(data: string): Comment;
  /**
   * Creates an empty `DocumentFragment`.
   *
   * @returns Newly created `DocumentFragment`.
   */
  createDocumentFragment(): DocumentFragment;
  /**
   * Creates an HTML element with tag `tagName`.
   *
   * @param tagName HTML element tag name (e.g., `"div"`, `"button"`).
   * @returns Newly created `HTMLElement`.
   */
  createElement(tagName: string): HTMLElement;
  /**
   * Creates an element in the specified namespace (e.g., `"http://www.w3.org/2000/svg"`).
   *
   * @param namespaceURI XML namespace URI, or `null`.
   * @param qualifiedName Element tag name.
   * @returns Newly created `Element`.
   */
  createElementNS(namespaceURI: string | null, qualifiedName: string): Element;
  /**
   * Creates a `Text` node.
   *
   * @param data Text content of the node.
   * @returns Newly created `Text` node.
   */
  createTextNode(data: string): Text;
  /**
   * Finds the first element with `id === elementId`.
   *
   * @param elementId Element `id` attribute value to match.
   * @returns Matching `HTMLElement` or `null`.
   */
  getElementById(elementId: string): HTMLElement | null;
  /**
   * Returns the first element in the document matching the CSS `selectors`, or `null`.
   *
   * @param selectors CSS selector list.
   * @returns Matching `Element` or `null`.
   */
  querySelector(selectors: string): Element | null;
  /**
   * Returns all elements in the document matching the CSS `selectors`.
   *
   * @param selectors CSS selector list.
   * @returns Matched `Element` nodes in document order.
   */
  querySelectorAll(selectors: string): readonly Element[];
  /**
   * Removes a previously registered typed event listener from the document.
   *
   * @param type Event type name from `GlobalEventHandlersEventMap`.
   * @param listener Previously registered callback.
   * @param options Optional listener options or capture flag.
   */
  removeEventListener<K extends keyof GlobalEventHandlersEventMap>(
    type: K,
    listener: (this: Document, ev: GlobalEventHandlersEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered event listener from the document.
   *
   * @param type Event type name.
   * @param listener Previously registered listener.
   * @param options Optional listener options or capture flag.
   */
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
}

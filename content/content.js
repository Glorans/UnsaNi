// UnsaNi content script.
// Runs on every web page. When you select 1 to 3 English words,
// it shows the UnsaNi box near the selected text.
//
// Phase 1: opening, placing and closing the box.
// The meaning, translations and saving are added in later phases.

(() => {
  'use strict';

  // ---------- Settings ----------
  const MAX_WORDS = 3;
  const MAX_CHARS = 60;     // longer selections are ignored
  const GAP = 10;           // space between the text and the box
  const EDGE = 8;           // keep the box this far from the window edges
  const ARROW_SIZE = 14;
  const ARROW_OFFSET = 44;  // where the arrow sits from the box's left edge

  // One English word: letters, with optional ' or - inside (don't, data-driven).
  const WORD = "[A-Za-z]+(?:['’-][A-Za-z]+)*";
  const PHRASE_RE = new RegExp(`^${WORD}(?: ${WORD}){0,${MAX_WORDS - 1}}$`);

  // Places where we never open the box (typing areas, passwords, etc.).
  const EDITABLE_SELECTOR =
    'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

  // ---------- State ----------
  let host = null;          // <unsani-box> element on the page
  let shadow = null;        // its closed Shadow DOM
  let wrap = null;          // the box + arrow
  let arrow = null;
  let currentRange = null;  // the selected text, used for placing the box
  let currentText = '';
  let frame = 0;            // requestAnimationFrame id for re-placing

  // ---------- Small helpers ----------

  // Make an element. Text is always set with textContent (never innerHTML).
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  // Make a small SVG icon from our own fixed drawings.
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const ICONS = {
    close: [{ tag: 'path', d: 'M4 4l8 8M12 4l-8 8', stroke: true, width: 1.8 }],
  };
  function icon(name, size = 16) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', size);
    svg.setAttribute('height', size);
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    for (const part of ICONS[name]) {
      const shape = document.createElementNS(SVG_NS, part.tag);
      shape.setAttribute('d', part.d);
      if (part.stroke) {
        shape.setAttribute('fill', 'none');
        shape.setAttribute('stroke', 'currentColor');
        shape.setAttribute('stroke-width', part.width);
        shape.setAttribute('stroke-linecap', 'round');
      } else {
        shape.setAttribute('fill', 'currentColor');
      }
      svg.appendChild(shape);
    }
    return svg;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(value, max));
  }

  // Is this node inside a text box, password field or editable area?
  function isEditable(node) {
    const element = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
    if (!element) return false;
    return element.isContentEditable || !!element.closest(EDITABLE_SELECTOR);
  }

  // Did this event happen inside our own box?
  function isInsideBox(event) {
    return !!host && event.composedPath().includes(host);
  }

  // ---------- Reading the selection ----------

  // Returns { text, range } if the selection is 1 to 3 English words, else null.
  function readSelection() {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

    // Ignore text boxes, password fields and editable areas.
    if (isEditable(document.activeElement) && document.activeElement !== document.body) return null;
    if (isEditable(selection.anchorNode) || isEditable(selection.focusNode)) return null;

    const raw = selection.toString();
    if (raw.length > 200) return null;

    const text = raw
      .replace(/\s+/g, ' ')                        // join spaces and line breaks
      .replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');    // drop punctuation at the ends
    if (!text || text.length > MAX_CHARS || !PHRASE_RE.test(text)) return null;

    return { text, range: selection.getRangeAt(0).cloneRange() };
  }

  // The rectangle (on screen) the box should point at:
  // the last line of the selection, so the box never covers it.
  function targetRect(range) {
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    if (rects.length) return rects[rects.length - 1];
    const box = range.getBoundingClientRect();
    return box.width > 0 || box.height > 0 ? box : null;
  }

  // ---------- Building the box ----------

  function ensureHost() {
    if (host && host.isConnected) return;

    host = document.createElement('unsani-box');
    // Inline !important styles win over any website CSS aimed at our element.
    host.style.cssText = [
      'all: initial !important',
      'position: fixed !important',
      'top: 0 !important',
      'left: 0 !important',
      'width: 0 !important',
      'height: 0 !important',
      'margin: 0 !important',
      'padding: 0 !important',
      'border: 0 !important',
      'overflow: visible !important',
      'z-index: 2147483647 !important',
      'display: block !important',
    ].join(';');

    // "closed" means the website's scripts can't reach inside.
    shadow = host.attachShadow({ mode: 'closed' });

    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(UNSANI_CSS);
      shadow.adoptedStyleSheets = [sheet];
    } catch {
      shadow.appendChild(el('style', null, UNSANI_CSS)); // older browsers
    }

    document.documentElement.appendChild(host);
  }

  function buildBox(word) {
    wrap = el('div', 'un-wrap');
    arrow = el('div', 'un-arrow up');

    const box = el('div', 'un-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', `UnsaNi: ${word}`);

    // 1. Header: the word and the close button
    const head = el('div', 'un-head');
    const title = el('div', 'un-title');
    const wordEl = el('h2', 'un-word', word);
    wordEl.lang = 'en';
    title.appendChild(wordEl);

    const closeBtn = el('button', 'un-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.title = 'Close (Esc)';
    closeBtn.appendChild(icon('close'));
    closeBtn.addEventListener('click', closeBox);

    head.append(title, closeBtn);

    // Body: in Phase 1 there's no meaning yet.
    const body = el('div', 'un-body');
    body.appendChild(el('p', 'un-msg-text', 'The meaning will appear here (coming in Phase 2).'));

    // Footer: the small UnsaNi logo
    const foot = el('div', 'un-foot no-line');
    const brand = el('span', 'un-brand', 'Unsa');
    brand.appendChild(el('span', 'acc', 'Ni'));
    foot.appendChild(brand);

    box.append(head, body, foot);
    wrap.append(arrow, box);
    return wrap;
  }

  // ---------- Placing the box ----------

  function placeBox() {
    frame = 0;
    if (!wrap || !currentRange) return;

    const rect = targetRect(currentRange);
    if (!rect) {
      // The text is gone from the page (for example, the page changed).
      closeBox();
      return;
    }

    const viewW = document.documentElement.clientWidth || window.innerWidth;
    const viewH = window.innerHeight;
    const boxW = wrap.offsetWidth;
    const boxH = wrap.offsetHeight;
    const centerX = rect.left + rect.width / 2;

    // Left: put the arrow under the middle of the text, but stay on screen.
    const left = clamp(centerX - ARROW_OFFSET - ARROW_SIZE / 2, EDGE, Math.max(EDGE, viewW - boxW - EDGE));

    // Top: below the text if it fits, otherwise above it.
    let top = rect.bottom + GAP;
    let below = true;
    if (top + boxH > viewH - EDGE && rect.top - GAP - boxH >= EDGE) {
      top = rect.top - GAP - boxH;
      below = false;
    }

    wrap.style.left = `${Math.round(left)}px`;
    wrap.style.top = `${Math.round(top)}px`;

    arrow.className = below ? 'un-arrow up' : 'un-arrow down';
    const arrowX = clamp(centerX - left - ARROW_SIZE / 2, 14, boxW - ARROW_SIZE - 14);
    wrap.style.setProperty('--arrow-x', `${Math.round(arrowX)}px`);
  }

  // Re-place at most once per screen frame (on scroll and resize).
  function schedulePlace() {
    if (!frame) frame = requestAnimationFrame(placeBox);
  }

  // ---------- Open and close ----------

  function openBox({ text, range }) {
    // Same word, same place: nothing to do (happens on double-click).
    if (wrap && text === currentText && currentRange &&
        range.compareBoundaryPoints(Range.START_TO_START, currentRange) === 0 &&
        range.compareBoundaryPoints(Range.END_TO_END, currentRange) === 0) {
      return;
    }

    removeBox();
    ensureHost();
    currentText = text;
    currentRange = range;
    shadow.appendChild(buildBox(text));
    placeBox();

    window.addEventListener('scroll', schedulePlace, { capture: true, passive: true });
    window.addEventListener('resize', schedulePlace, { passive: true });
  }

  function removeBox() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (wrap) wrap.remove();
    wrap = null;
    arrow = null;
    currentRange = null;
    currentText = '';
    window.removeEventListener('scroll', schedulePlace, { capture: true });
    window.removeEventListener('resize', schedulePlace);
  }

  function closeBox() {
    removeBox();
  }

  // ---------- Page events ----------

  // After you finish selecting with the mouse (drag or double-click).
  document.addEventListener('mouseup', (event) => {
    if (event.button !== 0 || isInsideBox(event)) return;
    if (isEditable(event.target)) return;
    // Wait a moment: the browser updates the selection after mouseup.
    setTimeout(() => {
      const found = readSelection();
      if (found) openBox(found);
    }, 0);
  }, true);

  // A click outside the box closes it.
  document.addEventListener('mousedown', (event) => {
    if (wrap && !isInsideBox(event)) closeBox();
  }, true);

  // Esc closes the box.
  document.addEventListener('keydown', (event) => {
    if (wrap && event.key === 'Escape') {
      event.stopPropagation();
      closeBox();
    }
  }, true);
})();

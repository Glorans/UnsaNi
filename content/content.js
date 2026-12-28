// UnsaNi content script.
// Runs on every web page. When you select 1 to 3 English words,
// it shows the UnsaNi box near the selected text.
//
// Phase 1: opening, placing and closing the box.
// Phase 2: the meaning, symbols, sound and similar words. The words are looked
// up by background/background.js.
// Translations and saving are added in later phases.

(() => {
  'use strict';

  // ---------- Settings ----------
  const MAX_WORDS = 3;
  const MAX_CHARS = 60;     // longer selections are ignored
  const GAP = 10;           // space between the text and the box
  const EDGE = 8;           // keep the box this far from the window edges
  const ARROW_SIZE = 14;
  const ARROW_OFFSET = 44;  // where the arrow sits from the box's left edge
  const COMFORT_H = 360;    // a taller box may scroll inside instead of moving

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
  let box = null;           // the box itself (it scrolls when it's too tall)
  let content = null;       // the part of the box that changes after loading
  let posEl = null;         // "noun", next to the word
  let lookupId = '';        // changes for every word; older answers are ignored
  let below = null;         // is the box below the text? (null = not placed yet)
  let clippers = [];        // scroll areas around the selected text
  let scrollRoots = [];     // where we listen for scrolling
  let audioContext = null;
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
    speaker: [
      { tag: 'path', d: 'M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z' },
      { tag: 'path', d: 'M10.4 5.6a3.4 3.4 0 0 1 0 4.8M12.3 3.8a6 6 0 0 1 0 8.4', stroke: true, width: 1.5 },
    ],
    slow: [
      { tag: 'path', d: 'M2.5 6h2.2L8 3.2v9.6L4.7 10H2.5z' },
      { tag: 'path', d: 'M10.4 5.6a3.4 3.4 0 0 1 0 4.8', stroke: true, width: 1.5 },
    ],
    search: [
      { tag: 'path', d: 'M11.2 7a4.2 4.2 0 1 1-8.4 0a4.2 4.2 0 0 1 8.4 0M10.2 10.2L13.5 13.5', stroke: true, width: 1.7 },
    ],
    offline: [
      { tag: 'path', d: 'M1.8 6.2a9 9 0 0 1 12.4 0M4 8.6a5.8 5.8 0 0 1 8 0M6.2 11a2.6 2.6 0 0 1 3.6 0M2.5 2.5l11 11', stroke: true, width: 1.6 },
    ],
    retry: [
      { tag: 'path', d: 'M13 8a5 5 0 1 1-1.5-3.6M13 2.5v3h-3', stroke: true, width: 1.7 },
    ],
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

  // A button with an icon and a label.
  function button(className, iconName, label, onClick) {
    const node = el('button', className);
    node.type = 'button';
    if (iconName) node.appendChild(icon(iconName));
    node.appendChild(document.createTextNode(label));
    node.addEventListener('click', onClick);
    return node;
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

  // ---------- Scroll areas ----------

  // The parent as you see it on screen, also through Shadow DOM.
  function visualParent(node) {
    return node.assignedSlot || node.parentElement ||
      (node.getRootNode() instanceof ShadowRoot ? node.getRootNode().host : null);
  }

  // Find the scroll areas that can hide the selected text, and every place we
  // must listen for scrolling (scrolling inside a Shadow DOM stays inside it).
  function findScrollAreas(range) {
    clippers = [];
    const roots = new Set([window]);
    const root = document.documentElement;
    let node = range.startContainer;
    if (node.nodeType !== Node.ELEMENT_NODE) node = visualParent(node);
    let escape = '';  // set while passing parents that can't hide the text

    for (; node && node !== root; node = visualParent(node)) {
      if (node.getRootNode() instanceof ShadowRoot) roots.add(node.getRootNode());
      const style = getComputedStyle(node);
      const holds = style.transform !== 'none' || (escape === 'absolute' && style.position !== 'static');
      if (escape && !holds) continue;
      escape = '';
      // The scrolling of <body> usually belongs to the whole window.
      const isPage = node === document.body && getComputedStyle(root).overflowY === 'visible';
      if (!isPage && !/^(inline|contents)$/.test(style.display) &&
          (style.overflowX !== 'visible' || style.overflowY !== 'visible')) {
        clippers.push(node);
      }
      if (style.position === 'fixed' || style.position === 'absolute') escape = style.position;
    }
    scrollRoots = [...roots];
  }

  // Is the text completely outside one of its scroll areas?
  function isScrolledAway(rect) {
    return clippers.some((area) => {
      const a = area.getBoundingClientRect();
      return rect.bottom <= a.top + 2 || rect.top >= a.bottom - 2 ||
        rect.right <= a.left + 2 || rect.left >= a.right - 2;
    });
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

    box = el('div', 'un-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', `UnsaNi: ${word}`);

    // 1. Header: the word and the close button
    const head = el('div', 'un-head');
    const title = el('div', 'un-title');
    const wordEl = el('h2', 'un-word', word);
    wordEl.lang = 'en';
    posEl = el('span', 'un-pos');
    title.append(wordEl, posEl);

    const closeBtn = el('button', 'un-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.title = 'Close (Esc)';
    closeBtn.appendChild(icon('close'));
    closeBtn.addEventListener('click', closeBox);

    head.append(title, closeBtn);

    // Everything between the header and the footer is filled in later.
    content = el('div', 'un-body');

    // Footer: the small UnsaNi logo
    const foot = el('div', 'un-foot no-line');
    const brand = el('span', 'un-brand', 'Unsa');
    brand.appendChild(el('span', 'acc', 'Ni'));
    foot.appendChild(brand);

    box.append(head, content, foot);
    wrap.append(arrow, box);
    return wrap;
  }

  // ---------- What the box shows ----------

  function showLoading() {
    const status = el('p', 'un-status', `Looking up “${currentText}”…`);
    status.setAttribute('role', 'status');
    const bar = (className, width) => {
      const node = el('span', className);
      if (width) node.style.width = width;
      return node;
    };
    box.setAttribute('aria-busy', 'true');
    content.replaceChildren(status, bar('sk', '42%'), bar('sk-gap'),
      bar('sk tall', '100%'), bar('sk tall', '88%'), bar('sk tall', '55%'));
  }

  const MESSAGES = {
    notfound: (word) => ['search', `Sorry, we couldn't find “${word}”.`, 'Check the spelling, or select only one word.'],
    offline: () => ['offline', "You're offline.", 'Connect to the internet and try again.'],
    busy: () => ['offline', 'The dictionary is busy.', 'You looked up many words quickly. Wait a few minutes, then try again.'],
    error: () => ['offline', "We can't reach the dictionary.", 'Check your internet, then try again.'],
    // After the extension is updated, pages that were already open lose contact with it.
    stale: () => ['retry', 'UnsaNi was updated.', 'Refresh this page to keep using it.'],
  };

  function showMessage(status) {
    const [iconName, title, text] = (MESSAGES[status] || MESSAGES.error)(currentText);
    const row = el('div', 'un-msg');
    row.setAttribute('role', 'status');
    const picture = el('span', 'un-msg-icon');
    picture.appendChild(icon(iconName, 18));
    const words = el('div');
    words.append(el('p', 'un-msg-title', title), el('p', 'un-msg-text', text));
    row.append(picture, words);
    content.replaceChildren(row);
    if (status !== 'notfound' && status !== 'stale') {
      const retry = button('un-btn primary un-retry', 'retry', 'Try again', () => lookUp());
      content.appendChild(retry);
    }
  }

  // The part of speech, if all the meanings have the same one.
  function sharedPos(meanings) {
    return meanings.every((m) => m.pos === meanings[0].pos) ? meanings[0].pos : '';
  }

  // Fill a list with the top 3 short meanings, or with all of them in full.
  function fillMeanings(list, meanings, showAll) {
    const shown = showAll ? meanings : meanings.filter((m) => m.top);
    const labelEach = !sharedPos(meanings);
    list.className = shown.length > 1 ? 'un-list many' : 'un-list';
    list.replaceChildren(...shown.map((m) => {
      const item = el('li', 'un-meaning');
      if (labelEach && m.pos) item.append(el('span', 'un-pos', m.pos), ' ');
      item.append(showAll ? m.text : m.short);
      return item;
    }));
  }

  function showResult(result) {
    const lists = [];  // [list element, its meanings]
    const addList = (meanings) => {
      const list = el('ul');
      lists.push([list, meanings]);
      return list;
    };
    const parts = [buildSound(result)];

    posEl.textContent = sharedPos(result.meanings);
    parts.push(addList(result.meanings));

    // "plural of outlier": also show what "outlier" means.
    for (const main of result.mains) {
      const section = el('div', 'un-section');
      const head = el('div', 'un-title');
      head.appendChild(el('h3', 'un-main', main.word));
      section.appendChild(head);
      if (main.meanings.length) {
        head.appendChild(el('span', 'un-pos', sharedPos(main.meanings)));
        section.appendChild(addList(main.meanings));
      } else {
        section.appendChild(el('p', 'un-msg-text', `We couldn't get the meaning of “${main.word}”.`));
      }
      parts.push(section);
    }

    const fill = (showAll) => {
      for (const [list, meanings] of lists) fillMeanings(list, meanings, showAll);
    };
    fill(false);

    // "More" when some meanings are hidden or shortened.
    if (lists.some(([, meanings]) => meanings.some((m) => !m.top || m.short !== m.text))) {
      let open = false;
      const more = button('un-more', null, 'More', () => {
        open = !open;
        fill(open);
        more.textContent = open ? 'Less' : 'More';
        more.setAttribute('aria-expanded', String(open));
        placeBox();
      });
      more.setAttribute('aria-expanded', 'false');
      parts.push(more);
    }

    if (result.similar.length) {
      const section = el('div', 'un-section');
      const chips = el('ul', 'un-chips');
      chips.append(...result.similar.map((word) => el('li', null, word)));
      section.append(el('p', 'un-label', 'Similar words'), chips);
      parts.push(section);
    }
    content.replaceChildren(...parts);
  }

  // ---------- Looking up the word ----------

  // Send a message to background.js.
  async function ask(message) {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch {
      return { status: chrome.runtime?.id ? 'error' : 'stale' };
    }
  }

  async function lookUp() {
    const id = crypto.getRandomValues(new Uint32Array(2)).join('-');
    lookupId = id;
    showLoading();
    placeBox();

    const result = await ask({ type: 'lookup', text: currentText, id });
    if (id !== lookupId) return;  // closed, or a newer word was selected

    box.removeAttribute('aria-busy');
    if (result?.status === 'found') showResult(result);
    else showMessage(result?.status);
    below = null;  // the size changed a lot, so choose the best side again
    placeBox();
  }

  // Another frame of this page opened a box: close this one.
  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'opened' && wrap && message.id !== lookupId) closeBox();
  });

  // ---------- Sound ----------

  function buildSound({ symbols, audio }) {
    const word = currentText;
    let recording = audio;  // emptied if the recording turns out to be missing
    const row = el('div', 'un-say');
    if (symbols) row.appendChild(el('span', 'un-ipa', symbols));

    const note = el('p', 'un-sound-note');
    note.setAttribute('role', 'status');
    const say = (rate) => {
      if (!speak(word, rate)) {
        note.textContent = 'No English voice was found on this computer.';
        placeBox();
      }
    };
    const listen = async () => {
      const id = lookupId;
      stopSound();
      if (recording) {
        const data = await ask({ type: 'audio', url: recording });
        if (id !== lookupId) return;
        if (typeof data === 'string' && await playRecording(data, id)) return;
        if (id !== lookupId) return;
        recording = '';
      }
      say(0.95);
    };

    const buttons = el('div', 'un-say-btns');
    buttons.append(
      button('un-btn', 'speaker', 'Listen', listen),
      button('un-btn', 'slow', 'Slow', () => { stopSound(); say(0.5); }),
    );
    row.append(buttons, note);
    return row;
  }

  // Play a recording. Web Audio also works on sites that block outside media.
  async function playRecording(base64, id) {
    try {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      audioContext = audioContext || new AudioContext();
      await audioContext.resume();
      const buffer = await audioContext.decodeAudioData(bytes.buffer);
      if (id !== lookupId) return true;  // the box closed meanwhile
      const source = audioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(audioContext.destination);
      source.start();
      return true;
    } catch {
      return false;
    }
  }

  // Say the word with an English voice installed on this computer.
  // Online voices are skipped, so the word isn't sent to another company.
  let speaking = false;
  function speak(word, rate) {
    const voices = speechSynthesis.getVoices().filter((v) => v.localService && /^en\b/i.test(v.lang));
    const voice = voices.find((v) => /^en[-_]US/i.test(v.lang)) || voices[0];
    if (!voice) return false;
    const speech = new SpeechSynthesisUtterance(word);
    speech.voice = voice;
    speech.lang = voice.lang;
    speech.rate = rate;
    speaking = true;
    speechSynthesis.speak(speech);
    return true;
  }
  speechSynthesis.getVoices();  // the browser loads its voices after the first call

  function stopSound() {
    if (speaking) speechSynthesis.cancel();
    speaking = false;
  }

  // ---------- Placing the box ----------

  function placeBox() {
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
    const centerX = rect.left + rect.width / 2;

    // Left: put the arrow under the middle of the text, but stay on screen.
    const left = clamp(centerX - ARROW_OFFSET - ARROW_SIZE / 2, EDGE, Math.max(EDGE, viewW - boxW - EDGE));

    // Top: below the text if it fits, otherwise above it, otherwise the side
    // with more space. Stay on the same side while there's enough room.
    const spaceBelow = viewH - EDGE - rect.bottom - GAP;
    const spaceAbove = rect.top - GAP - EDGE;
    const fullH = box.scrollHeight + box.offsetHeight - box.clientHeight;
    const needed = Math.min(fullH, COMFORT_H);
    if (below === null || (below ? spaceBelow : spaceAbove) < Math.min(needed, COMFORT_H / 2)) {
      below = spaceBelow >= needed || (spaceAbove < needed && spaceBelow >= spaceAbove);
    }

    // A box taller than the space scrolls inside.
    const boxH = Math.max(80, Math.min(fullH, below ? spaceBelow : spaceAbove, viewH - 2 * EDGE));
    box.style.maxHeight = `${Math.floor(boxH)}px`;

    wrap.style.left = `${Math.round(left)}px`;
    wrap.style.top = `${Math.round(below ? rect.bottom + GAP : rect.top - GAP - boxH)}px`;

    arrow.className = below ? 'un-arrow up' : 'un-arrow down';
    const arrowX = clamp(centerX - left - ARROW_SIZE / 2, 14, boxW - ARROW_SIZE - 14);
    wrap.style.setProperty('--arrow-x', `${Math.round(arrowX)}px`);
  }

  // After scrolling or resizing: close if the word was scrolled out of its
  // scroll area, otherwise follow it.
  function followText() {
    frame = 0;
    const rect = currentRange && targetRect(currentRange);
    if (rect && isScrolledAway(rect)) closeBox();
    else placeBox();
  }

  // Re-place at most once per screen frame (on scroll and resize).
  function schedulePlace() {
    if (!frame) frame = requestAnimationFrame(followText);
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
    findScrollAreas(range);
    lookUp();

    for (const root of scrollRoots) {
      root.addEventListener('scroll', schedulePlace, { capture: true, passive: true });
    }
    window.addEventListener('resize', schedulePlace, { passive: true });
  }

  function removeBox() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (wrap) wrap.remove();
    stopSound();
    wrap = arrow = box = content = posEl = null;
    lookupId = '';  // ignore an answer that is still on its way
    below = null;
    clippers = [];
    currentRange = null;
    currentText = '';
    for (const root of scrollRoots) {
      root.removeEventListener('scroll', schedulePlace, { capture: true });
    }
    scrollRoots = [];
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

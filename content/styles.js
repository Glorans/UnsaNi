// Styles for the UnsaNi box, taken from preview.html.
// They are put inside a Shadow DOM by content.js, so the website's CSS
// cannot change them, and these styles cannot change the website.
// Light/dark follows the browser/system setting (prefers-color-scheme).

const UNSANI_CSS = `
:host {
  /* Light colors (all text passes WCAG AA, 4.5:1 or more) */
  --text: #1a1f24;        --muted: #4a5560;
  --box: #ffffff;         --box-border: #d3dae1;
  --shadow: 0 6px 24px rgba(20, 30, 40, .12), 0 1px 3px rgba(20, 30, 40, .08);
  --accent: #15803D;      --accent-hover: #166534;  --on-accent: #ffffff;
  --soft: #eef3f5;        --soft-hover: #e2eaee;    --soft-border: #d0dbe1;
  --divider: #e4e9ee;     --skeleton: #e1e7ec;      --focus: #15803D;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :host {
    --text: #eef1f4;        --muted: #b4bec8;
    --box: #1f252b;         --box-border: #37414a;
    --shadow: 0 8px 28px rgba(0, 0, 0, .45), 0 1px 3px rgba(0, 0, 0, .4);
    --accent: #4ADE80;      --accent-hover: #86efac;  --on-accent: #052e16;
    --soft: #2a3239;        --soft-hover: #333c44;    --soft-border: #3b454f;
    --divider: #323a42;     --skeleton: #2f373f;      --focus: #4ADE80;
    color-scheme: dark;
  }
}

*, *::before, *::after { box-sizing: border-box; }

.un-box {
  position: absolute;
  width: 320px; max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 14px 16px 12px;
  background: var(--box); color: var(--text);
  border: 1px solid var(--box-border);
  border-radius: 12px;
  box-shadow: var(--shadow);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 15px; font-weight: 400; line-height: 1.5;
  text-align: left; letter-spacing: normal; word-spacing: normal; text-transform: none;
  white-space: normal; direction: ltr;
  animation: un-in .12s ease-out;
}
@keyframes un-in { from { opacity: 0; } to { opacity: 1; } }

/* Small arrow pointing at the selected text. --arrow-x is set by content.js */
.un-arrow {
  position: absolute; left: var(--arrow-x, 44px);
  width: 14px; height: 14px;
  background: var(--box);
  transform: rotate(45deg);
  pointer-events: none;
}
.un-arrow.up {
  top: -8px;
  border-top: 1px solid var(--box-border); border-left: 1px solid var(--box-border);
  border-top-left-radius: 3px;
}
.un-arrow.down {
  bottom: -8px;
  border-bottom: 1px solid var(--box-border); border-right: 1px solid var(--box-border);
  border-bottom-right-radius: 3px;
}
/* The arrow sits outside the scrolling box, in a wrapper */
.un-wrap { position: absolute; width: 320px; max-width: calc(100vw - 16px); }
.un-wrap .un-box { position: relative; }
.un-wrap .un-arrow { z-index: 1; }

/* 1. word + part of speech + close */
.un-head { display: flex; align-items: flex-start; gap: 8px; }
.un-title {
  flex: 1; min-width: 0;
  display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px;
}
.un-word {
  margin: 0; padding: 0;
  font-size: 22px; font-weight: 700; line-height: 1.3;
  overflow-wrap: anywhere; hyphens: auto;
}
.un-pos { font-size: 15px; font-style: italic; color: var(--muted); }
.un-close {
  flex: none;
  width: 32px; height: 32px; margin: -3px -6px 0 0; padding: 0;
  display: grid; place-items: center;
  border: 0; border-radius: 8px;
  background: transparent; color: var(--muted);
  cursor: pointer;
}
.un-close:hover { background: var(--soft); color: var(--text); }

/* 2. pronunciation */
.un-say { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; margin-top: 6px; }
.un-ipa { margin-right: auto; min-width: 0; font-size: 16px; color: var(--muted); overflow-wrap: anywhere; }
.un-say-btns { display: flex; gap: 6px; }

/* buttons */
.un-btn {
  display: inline-flex; align-items: center; gap: 6px;
  height: 34px; margin: 0; padding: 0 12px;
  border: 1px solid var(--soft-border); border-radius: 8px;
  background: var(--soft); color: var(--text);
  font: inherit; font-size: 15px; font-weight: 600; line-height: 1;
  cursor: pointer;
}
.un-btn:hover { background: var(--soft-hover); }
.un-btn svg { flex: none; }
.un-btn.primary { background: var(--accent); border-color: transparent; color: var(--on-accent); height: 36px; padding: 0 14px; }
.un-btn.primary:hover { background: var(--accent-hover); }
button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }

/* 3. meaning */
.un-meaning { margin: 12px 0 0; font-size: 18px; line-height: 1.5; overflow-wrap: anywhere; }
.un-list { list-style: none; margin: 0; padding: 0; }
.un-list.many .un-meaning { margin-top: 10px; font-size: 16px; }
.un-section .un-meaning { margin-top: 6px; }
.un-main { margin: 0; padding: 0; font-size: 17px; font-weight: 700; line-height: 1.4; overflow-wrap: anywhere; }
.un-more {
  margin: 8px 0 0 -8px; padding: 4px 8px;
  border: 0; border-radius: 8px; background: transparent; color: var(--accent);
  font: inherit; font-weight: 600; cursor: pointer;
}
.un-more:hover { background: var(--soft); }
.un-sound-note { flex-basis: 100%; margin: 0; color: var(--muted); }
.un-sound-note:empty { display: none; }

/* 4. translations */
.un-section { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--divider); }
.un-trans { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; }
.un-trans dt { font-weight: 600; color: var(--muted); }
.un-trans dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.un-none { color: var(--muted); font-style: italic; }

/* 5. similar words */
.un-section > .un-label:first-child { margin-top: 0; }
.un-label { margin: 12px 0 6px; font-weight: 600; color: var(--muted); }
.un-chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.un-chips li {
  max-width: 100%; padding: 2px 10px;
  background: var(--soft); border: 1px solid var(--soft-border); border-radius: 999px;
  overflow-wrap: anywhere;
}

/* 6. save + brand */
.un-foot {
  display: flex; align-items: flex-end; justify-content: space-between; gap: 12px;
  margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--divider);
}
.un-foot.no-line { border-top: 0; padding-top: 0; }
.un-brand { margin-left: auto; font-size: 13px; font-weight: 800; letter-spacing: -.01em; color: var(--text); }
.un-brand .acc { color: var(--accent); }

/* states */
.un-status { margin: 8px 0 12px; color: var(--muted); }
.sk { display: block; height: 12px; border-radius: 6px; background: var(--skeleton); animation: un-pulse 1.6s ease-in-out infinite; }
.sk.tall { height: 16px; }
.sk + .sk { margin-top: 8px; }
.sk-gap { height: 14px; }
@keyframes un-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .5; } }

.un-msg { display: flex; gap: 12px; align-items: flex-start; margin-top: 10px; }
.un-msg-icon {
  flex: none; width: 36px; height: 36px; border-radius: 50%;
  display: grid; place-items: center;
  background: var(--soft); color: var(--accent);
}
.un-msg-title { margin: 4px 0 0; font-size: 18px; font-weight: 600; line-height: 1.4; }
.un-msg-text { margin: 4px 0 0; color: var(--muted); }
.un-retry { margin-top: 14px; }

@media (prefers-reduced-motion: reduce) {
  .un-box, .sk { animation: none; }
}
`;

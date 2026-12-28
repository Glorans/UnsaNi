// UnsaNi background script.
// Asks dictionaryapi.dev for a word and sends a tidy answer back to content.js.
// It runs outside the web page, so the page's security rules can't block it.

const API = 'https://api.dictionaryapi.dev/';
const LOOKUP_TIMEOUT = 10000;  // stop waiting for a word after 10 seconds
const AUDIO_TIMEOUT = 3000;    // recordings: give up sooner, there's a backup voice
const SHORT_LENGTH = 140;      // meanings longer than this are shortened
const MAX_SIMILAR = 5;
const MAX_MAIN_WORDS = 2;      // "axes" can be the plural of "axe" and of "axis"

// ---------- "plural of outlier" ----------

// Finds meanings that only point to another word, like "plural of outlier" or
// "simple past tense and past participle of run". Every word before "of" must
// be a grammar word, so "a form of exercise" is not matched.
const POINTER_WORDS =
  'plural|past|participle|tense|comparative|superlative|gerund|spelling|misspelling|' +
  'inflection|indicative|alternative|alternate|variant|contraction|abbreviation';
const GRAMMAR_WORDS =
  `${POINTER_WORDS}|a|an|the|and|or|simple|present|singular|first|second|third|person|` +
  'first-person|second-person|third-person|subjunctive|form|inflected|archaic|obsolete|dated|' +
  'rare|informal|nonstandard|non-standard|standard|common|british|american|us|uk';
const POINTER_RE = new RegExp(
  '^(?:\\([^)]*\\)\\s*)?' +                                    // (label)
  `(?=[^.;:]*\\b(?:${POINTER_WORDS})\\b)` +
  `(?:(?:${GRAMMAR_WORDS})[\\s,/]+)+of\\s+` +
  '(?:the\\s+(?:word|noun|verb|adjective|adverb)\\s+)?' +
  "[\"“‘']?(?!(?:a|an|the)\\s)([a-z][a-z'’-]*(?: [a-z][a-z'’-]*){0,2})[\"”’']?" +  // the main word
  '\\s*(?:[.,;:(].*)?$', 'i');

function mainWordOf(definition) {
  const match = POINTER_RE.exec(definition);
  return match ? normalize(match[1]).replace(/'$/, '') : null;
}

// ---------- Tidying the answer ----------

// How a word is searched: lowercase, with a plain apostrophe.
function normalize(text) {
  return text.toLowerCase().replace(/’/g, "'").trim();
}

// A shorter version of a long meaning. The full one is shown by "More".
function shorten(text) {
  if (text.length <= SHORT_LENGTH) return text;
  const sentence = /^.{30,}?[.!?](?=\s+[A-Z])/.exec(text);
  if (sentence && sentence[0].length <= SHORT_LENGTH) return sentence[0];
  const start = text.slice(0, SHORT_LENGTH);
  const pause = Math.max(start.lastIndexOf(';'), start.lastIndexOf(' ('));
  const cut = pause >= 50 ? pause : start.lastIndexOf(' ');
  return `${start.slice(0, cut).replace(/[\s,;:(]+$/, '')}…`;
}

function readMeanings(entries) {
  const seen = new Set();
  const list = [];
  for (const entry of entries) {
    for (const group of entry.meanings || []) {
      for (const def of group.definitions || []) {
        const text = (def.definition || '').trim();
        const pos = group.partOfSpeech || '';
        // Skip empty ones, repeats, and lone labels such as "(of people)".
        if (!text || /^\([^)]*\)$/.test(text) || seen.has(`${pos}|${text}`)) continue;
        seen.add(`${pos}|${text}`);
        list.push({
          pos,
          text,
          short: shorten(text),
          similar: [...(def.synonyms || []), ...(group.synonyms || [])],
        });
      }
    }
  }
  return list;
}

// Mark the 3 meanings to show first: one for each part of speech (noun, verb...),
// then fill up with the next ones in the dictionary's own order.
function markTop(meanings) {
  const top = new Set();
  const kinds = new Set();
  for (const m of meanings) {
    if (top.size < 3 && !kinds.has(m.pos)) { kinds.add(m.pos); top.add(m); }
  }
  for (const m of meanings) if (top.size < 3) top.add(m);
  for (const m of meanings) m.top = top.has(m);
}

// Similar words, starting with those for the meanings shown first.
function readSimilar(meanings, ownWords) {
  const skip = new Set(ownWords);
  const found = [];
  for (const m of [...meanings].sort((a, b) => b.top - a.top)) {
    for (const word of m.similar) {
      const key = normalize(word);
      if (!key || skip.has(key) || found.length >= MAX_SIMILAR) continue;
      skip.add(key);
      found.push(word);
    }
  }
  return found;
}

// The symbols and the recording must match, so take them from the same item.
function readSound(entries) {
  const items = entries.flatMap((entry) => entry.phonetics || []);
  const both = items.filter((p) => p.text && p.audio);
  const best = both.find((p) => /-us\.mp3$/.test(p.audio)) || both[0];
  if (best) return { symbols: best.text, audio: best.audio };
  return {
    symbols: entries.map((e) => e.phonetic).find(Boolean) || items.map((p) => p.text).find(Boolean) || '',
    audio: items.map((p) => p.audio).find(Boolean) || '',
  };
}

// ---------- Asking the dictionary ----------

// Returns { status, entries }. Status: found, notfound, offline, busy or error.
async function fetchEntries(word) {
  try {
    const response = await fetch(`${API}api/v2/entries/en/${encodeURIComponent(word)}`, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT),
      credentials: 'omit',
    });
    if (response.status === 404) return { status: 'notfound' };
    if (response.status === 429) return { status: 'busy' };
    if (!response.ok) return { status: 'error' };
    const entries = await response.json();
    return Array.isArray(entries) ? { status: 'found', entries } : { status: 'notfound' };
  } catch {
    return { status: navigator.onLine ? 'error' : 'offline' };
  }
}

// If every meaning only points to other words, return those words.
function mainWords(meanings, ownWord) {
  const words = meanings.map((m) => mainWordOf(m.text));
  if (!words.length || words.includes(null)) return [];
  return [...new Set(words)].filter((w) => w !== ownWord).slice(0, MAX_MAIN_WORDS);
}

async function lookUpMain(word, mayFollow = true) {
  const { status, entries } = await fetchEntries(word);
  const meanings = status === 'found' ? readMeanings(entries) : [];
  // The main word can point to one more word: "analysed" > "analyse" > "analyze".
  const next = mayFollow ? mainWords(meanings, word)[0] : null;
  if (next) return lookUpMain(next, false);
  markTop(meanings);
  return { word, meanings };
}

async function lookUp(text) {
  const word = normalize(text);
  const { status, entries } = await fetchEntries(word);
  if (status !== 'found') return { status };

  const meanings = readMeanings(entries);
  if (!meanings.length) return { status: 'notfound' };
  markTop(meanings);

  const mains = await Promise.all(mainWords(meanings, word).map((w) => lookUpMain(w)));
  const all = [...meanings, ...mains.flatMap((m) => m.meanings)];
  return {
    status: 'found',
    ...readSound(entries),
    meanings,
    mains,
    similar: readSimilar(all, [word, ...mains.map((m) => m.word)]),
  };
}

// Download a recording. Returns it as base64 text, or null if it isn't there.
async function fetchAudio(url) {
  try {
    const full = new URL(url, API).href;
    if (!full.startsWith(API)) return null;
    const response = await fetch(full, {
      signal: AbortSignal.timeout(AUDIO_TIMEOUT),
      credentials: 'omit',
    });
    if (!response.ok || !/^audio\//.test(response.headers.get('content-type') || '')) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  } catch {
    return null;
  }
}

// ---------- Messages from content.js ----------

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === 'lookup') {
    // Lessons can have frames (pages inside the page), each with its own box.
    // Tell the others to close, so only the newest word is shown.
    if (sender.tab) {
      chrome.tabs.sendMessage(sender.tab.id, { type: 'opened', id: message.id }).catch(() => {});
    }
    lookUp(message.text).then(reply, () => reply({ status: 'error' }));
    return true; // the answer comes later
  }
  if (message.type === 'audio') {
    fetchAudio(message.url).then(reply);
    return true;
  }
});

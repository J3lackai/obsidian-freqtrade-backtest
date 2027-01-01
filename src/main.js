'use strict';

const { Plugin, PluginSettingTab, Setting, Notice, MarkdownView } = require('obsidian');

const DEFAULT_SETTINGS = {
  autoWrapOnPaste: true,
  fenceLanguage: 'backtest',
};

/* ------------------------------------------------------------------ */
/*  Helpers                                                            */
/* ------------------------------------------------------------------ */

function stripAnsi(text) {
  // Remove ANSI escape sequences (terminal colors etc.).
  return String(text || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
}

function looksLikeBacktest(text) {
  if (!text) return false;
  const t = stripAnsi(text);
  // Leave already-wrapped blocks untouched to avoid nested fences.
  if (/^\s*(`{3,}|~{3,})\s*backtest\b/m.test(t)) return false;
  const hasTables = /[┏┌]/.test(t) && /[│┃]/.test(t);
  const hasReport = /BACKTESTING REPORT|SUMMARY METRICS|STRATEGY SUMMARY/.test(t);
  return hasTables && hasReport;
}

function wrapBacktest(text, language) {
  const clean = stripAnsi(text).replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
  const runs = clean.match(/`+/g) || [];
  const longest = runs.reduce((max, r) => Math.max(max, r.length), 0);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  const lang = language || 'backtest';
  return fence + lang + '\n' + clean + '\n' + fence;
}

/*
 * Obsidian doesn't recognize a fenced code block that begins on the very
 * first line of a note (with no preceding blank line). When inserting at
 * the top of the document, add a leading blank line.
 */
function insertBacktestBlock(editor, text, language) {
  let pos = null;
  try {
    pos = editor.getCursor('from') || editor.getCursor();
  } catch (e) {
    pos = null;
  }
  const needLeadingNewline = pos && pos.line === 0 && pos.ch === 0;
  editor.replaceSelection((needLeadingNewline ? '\n' : '') + wrapBacktest(text, language));
}

function isInsideCodeBlock(editor) {
  let pos;
  try {
    pos = editor.getCursor('from') || editor.getCursor();
  } catch (e) {
    return false;
  }
  const lines = editor.getValue().split('\n');
  let fenceCount = 0;
  for (let i = 0; i < pos.line && i < lines.length; i++) {
    if (/^\s*(`{3,}|~{3,})/.test(lines[i])) fenceCount++;
  }
  return fenceCount % 2 === 1;
}

/* ------------------------------------------------------------------ */
/*  Freqtrade output parser (Rich tables)                              */
/* ------------------------------------------------------------------ */

const TOP_CHARS = '┏┌';
const TOP_BORDER = '┏┳┓┌┬┐';
const BOTTOM_START = /^\s*[└┗]/;
const ROW_START = /^\s*[│┃]/;
const SEPARATOR_RE = /[┡╇├┼┤]/;

function isTopBorder(line) {
  const t = line.trim();
  return t.length > 0 && TOP_CHARS.includes(t[0]);
}

function parseTable(lines, start) {
  const topRaw = lines[start];
  const left = topRaw.search(/[┏┌]/);
  if (left < 0) return null;

  const top = topRaw.slice(left);
  const cuts = [];
  for (let i = 0; i < top.length; i++) {
    if (TOP_BORDER.includes(top[i])) cuts.push(i);
  }
  if (cuts.length < 2) return null;

  // Find the bottom border of the table.
  let end = start + 1;
  while (end < lines.length && !BOTTOM_START.test(lines[end]) && !isTopBorder(lines[end])) {
    end++;
  }
  if (end >= lines.length) return null;

  const headerLines = [];
  const bodyLines = [];
  let headerDone = false;

  for (let i = start + 1; i < end; i++) {
    const line = lines[i];
    if (SEPARATOR_RE.test(line) && !ROW_START.test(line)) {
      headerDone = true;
      continue;
    }
    if (!ROW_START.test(line)) continue;

    const part = line.slice(left);
    const cells = [];
    for (let k = 0; k < cuts.length - 1; k++) {
      cells.push(part.slice(cuts[k] + 1, cuts[k + 1]).trim());
    }
    if (cells.every((c) => c === '')) continue; // skip empty separator rows

    if (!headerDone) headerLines.push(cells);
    else bodyLines.push(cells);
  }

  if (headerLines.length === 0 && bodyLines.length === 0) return null;

  const cols = cuts.length - 1;
  let headers = [];
  for (let k = 0; k < cols; k++) {
    const parts = headerLines.map((cells) => cells[k] || '').filter(Boolean);
    headers.push(parts.join(' '));
  }
  // If no header separator was found, treat the first row as the header.
  if (headerLines.length > 0 && bodyLines.length === 0) {
    const rows = [];
    for (let r = 1; r < headerLines.length; r++) rows.push(headerLines[r].slice());
    return { headers, rows, next: end + 1 };
  }

  const rows = [];
  for (const cells of bodyLines) {
    const isContinuation = cells[0] === '' && rows.length > 0;
    if (isContinuation) {
      const prev = rows[rows.length - 1];
      for (let k = 0; k < cols; k++) {
        const c = cells[k] || '';
        if (c) prev[k] = prev[k] ? prev[k] + ' ' + c : c;
      }
    } else {
      const row = cells.slice(0, cols);
      while (row.length < cols) row.push('');
      rows.push(row);
    }
  }

  return { headers, rows, next: end + 1 };
}

function classifyTextLine(line) {
  const t = line.trim();
  if (/^Result for strategy\b/i.test(t)) return { type: 'caption', text: t };
  if (/^Backtested\b/i.test(t) || /\bMax open trades\s*:/i.test(t)) {
    return { type: 'footnote', text: t };
  }
  // Rich table titles: uppercase letters, digits and spaces only.
  if (t.length <= 80 && t.length > 2 && !/[a-z]/.test(t) && /[A-Z]/.test(t)) {
    return { type: 'title', text: t };
  }
  return { type: 'text', text: t };
}

function parseBacktest(source) {
  const lines = stripAnsi(source).replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let textBuf = [];

  const flushText = () => {
    const raw = textBuf.join('\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '');
    textBuf = [];
    if (!raw) return;
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t) continue;
      blocks.push(classifyTextLine(t));
    }
  };

  let i = 0;
  while (i < lines.length) {
    if (isTopBorder(lines[i])) {
      const table = parseTable(lines, i);
      if (table) {
        flushText();
        blocks.push({ type: 'table', headers: table.headers, rows: table.rows });
        i = table.next;
        continue;
      }
    }
    textBuf.push(lines[i]);
    i++;
  }
  flushText();

  return blocks;
}

/* ------------------------------------------------------------------ */
/*  Rendering                                                          */
/* ------------------------------------------------------------------ */

function isNumericCell(value) {
  const t = String(value || '').trim();
  if (!t) return false;
  return /^[+-]?[\d][\d\s.,:/%()]*$/.test(t);
}

/*
 * Rich prints "Win Draw Loss Win%" as a single cell (sometimes wrapped
 * over two lines). Split it into four columns for readability.
 */
function expandCompositeColumns(headers, rows) {
  const norm = headers.map((h) => String(h || '').replace(/\s+/g, ' ').trim());
  const layout = [];
  norm.forEach((h, src) => {
    if (/^Win\s+Draw\s+Loss\s+Win%$/i.test(h) || /^Win\s+Draw\b/i.test(h)) {
      ['Win', 'Draw', 'Loss', 'Win%'].forEach((name, part) => {
        layout.push({ header: name, src, part });
      });
    } else {
      layout.push({ header: headers[src] || '', src, part: null });
    }
  });

  const expandedHeaders = layout.map((c) => c.header);
  const expandedRows = rows.map((row) => {
    const out = [];
    for (const c of layout) {
      const cell = row[c.src] !== undefined ? row[c.src] : '';
      if (c.part === null) {
        out.push(cell);
      } else {
        const parts = String(cell).trim().split(/\s+/).filter(Boolean);
        out.push(parts[c.part] !== undefined ? parts[c.part] : '');
      }
    }
    return out;
  });

  return { headers: expandedHeaders, rows: expandedRows };
}

/*
 * In BACKTESTING REPORT, pairs with 0 trades are mixed into the list.
 * Move them to the end of the coin list, before TOTAL.
 */
function orderPairRows(headers, rows) {
  const norm = headers.map((h) => String(h || '').replace(/\s+/g, ' ').trim().toLowerCase());
  if (norm[0] !== 'pair') return rows;
  const tradesIdx = norm.indexOf('trades');
  if (tradesIdx < 0) return rows;

  const traded = [];
  const zero = [];
  const totals = [];
  for (const row of rows) {
    const first = String(row[0] || '').trim().toUpperCase();
    if (first === 'TOTAL') {
      totals.push(row);
      continue;
    }
    const raw = String(row[tradesIdx] || '').replace(/[^\d]/g, '');
    const trades = raw === '' ? NaN : parseInt(raw, 10);
    if (trades === 0) zero.push(row);
    else traded.push(row);
  }
  return [...traded, ...zero, ...totals];
}

function makeCell(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}

function renderTableElement(doc, headers, rows) {
  rows = orderPairRows(headers, rows);
  const expanded = expandCompositeColumns(headers, rows);
  headers = expanded.headers;
  rows = expanded.rows;

  // STRATEGY SUMMARY: keep only the drawdown percentage
  // (e.g. "455.29 USDT 62.97%" -> "62.97%").
  const ddIdx = headers.findIndex((h) => /^drawdown\s*%?$/i.test(String(h || '').replace(/\s+/g, ' ').trim()));
  if (ddIdx >= 0) {
    rows = rows.map((row) => {
      const m = String(row[ddIdx] || '').match(/([+-]?\d[\d\s.,]*%)\s*$/);
      if (!m) return row;
      const copy = row.slice();
      copy[ddIdx] = m[1].replace(/\s+/g, ' ').trim();
      return copy;
    });
  }

  const cols = Math.max(headers.length, ...rows.map((r) => r.length), 0);
  if (cols === 0) return null;

  const paddedHeaders = [];
  for (let k = 0; k < cols; k++) paddedHeaders.push(headers[k] || '');

  const colNumeric = [];
  const colCompact = [];
  for (let k = 0; k < cols; k++) {
    const cells = rows.map((r) => r[k] || '').filter(Boolean);
    const numericCount = cells.filter(isNumericCell).length;
    colNumeric.push(cells.length > 0 && numericCount >= cells.length * 0.6);
    const h = String(paddedHeaders[k] || '').replace(/\s+/g, ' ').trim().toLowerCase();
    colCompact.push(/^avg profit\b/.test(h) || ['win', 'draw', 'loss', 'win%'].includes(h));
  }

  const cellClass = (k) => {
    const classes = [];
    if (colNumeric[k]) classes.push('bt-num');
    if (colCompact[k]) classes.push('bt-compact');
    return classes.join(' ');
  };

  const wrap = doc.createElement('div');
  wrap.className = 'bt-table-wrap';
  const table = doc.createElement('table');
  table.className = 'bt-table';
  const thead = doc.createElement('thead');
  const headRow = doc.createElement('tr');
  paddedHeaders.forEach((h, k) => {
    headRow.appendChild(makeCell(doc, 'th', cellClass(k), h));
  });
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = doc.createElement('tbody');
  const normHeaders = paddedHeaders.map((h) => String(h || '').replace(/\s+/g, ' ').trim().toLowerCase());
  const isMetricValue = cols === 2 && normHeaders[0] === 'metric' && normHeaders[1] === 'value';

  for (const row of rows) {
    const tr = doc.createElement('tr');
    const first = String(row[0] || '').trim();
    const second = String(row[1] || '').trim();

    // In SUMMARY METRICS, rows such as "Wallet based Metrics" (empty value)
    // are section headings rather than metrics: bold and full width.
    if (isMetricValue && first !== '' && second === '') {
      tr.className = 'bt-section-row';
      const td = makeCell(doc, 'td', 'bt-section', first);
      td.setAttribute('colspan', String(cols));
      tr.appendChild(td);
      tbody.appendChild(tr);
      continue;
    }

    for (let k = 0; k < cols; k++) {
      tr.appendChild(makeCell(doc, 'td', cellClass(k), row[k] || ''));
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

function renderBacktest(source, container) {
  const doc = (container && container.ownerDocument) || document;
  const root = doc.createElement('div');
  root.className = 'bt-root';

  for (const b of parseBacktest(source)) {
    if (b.type === 'table') {
      const tableEl = renderTableElement(doc, b.headers, b.rows);
      if (tableEl) root.appendChild(tableEl);
    } else {
      const type = ['caption', 'footnote', 'title'].includes(b.type) ? b.type : 'text';
      const div = doc.createElement('div');
      div.className = 'bt-' + type;
      div.textContent = b.text;
      root.appendChild(div);
    }
  }

  container.textContent = '';
  container.appendChild(root);
}

/* ------------------------------------------------------------------ */
/*  Plugin                                                             */
/* ------------------------------------------------------------------ */

class FreqtradeBacktestPlugin extends Plugin {
  async onload() {
    await this.loadSettings();

    // Render ```backtest code blocks.
    this.registerMarkdownCodeBlockProcessor('backtest', (source, el) => {
      renderBacktest(source, el);
    });

    // Automatically wrap pasted raw Freqtrade output.
    this.registerEvent(
      this.app.workspace.on('editor-paste', (evt, editor) => {
        if (!this.settings.autoWrapOnPaste) return;
        if (!evt.clipboardData) return;
        const text = evt.clipboardData.getData('text/plain') || evt.clipboardData.getData('text');
        if (!text || !looksLikeBacktest(text)) return;
        if (isInsideCodeBlock(editor)) return;
        evt.preventDefault();
        insertBacktestBlock(editor, text, this.settings.fenceLanguage);
      })
    );

    // Command for when the paste event wasn't intercepted (e.g. context menu).
    this.addCommand({
      id: 'wrap-backtest-from-clipboard',
      name: 'Wrap backtest from clipboard',
      editorCallback: async (editor) => {
        let text = '';
        try {
          text = await navigator.clipboard.readText();
        } catch (e) {
          new Notice('Clipboard access is not available');
          return;
        }
        if (!text || !looksLikeBacktest(text)) {
          new Notice('Clipboard does not contain Freqtrade backtest output');
          return;
        }
        if (isInsideCodeBlock(editor)) {
          editor.replaceSelection(stripAnsi(text).replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, ''));
        } else {
          insertBacktestBlock(editor, text, this.settings.fenceLanguage);
        }
      },
    });

    // If a backtest block sits on the first line of a note, shift it down.
    this.addCommand({
      id: 'fix-backtest-block-at-top',
      name: 'Add blank line before backtest block at top of note',
      editorCallback: (editor) => {
        if (/^(`{3,}|~{3,})\s*backtest\b/.test(editor.getValue())) {
          editor.replaceRange('\n', { line: 0, ch: 0 });
          new Notice('Added a blank line before the backtest block');
        } else {
          new Notice('Backtest block is not at the top of the note');
        }
      },
    });

    // Auto-fix old notes: Obsidian doesn't parse a fenced block that starts
    // at the very first character of a file. Add a leading blank line.
    const fixLeadingBacktestFence = () => {
      const view = this.app.workspace.getActiveViewOfType(MarkdownView);
      if (!view || !view.editor) return;
      const value = view.editor.getValue();
      if (/^(`{3,}|~{3,})\s*backtest\b/.test(value)) {
        view.editor.replaceRange('\n', { line: 0, ch: 0 });
      }
    };
    this.registerEvent(this.app.workspace.on('active-leaf-change', fixLeadingBacktestFence));
    this.app.workspace.onLayoutReady(fixLeadingBacktestFence);

    this.addSettingTab(new FreqtradeBacktestSettingTab(this.app, this));
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }

  async saveSettings() {
    await this.saveData(this.settings);
  }
}

class FreqtradeBacktestSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Auto-wrap on paste')
      .setDesc('Automatically wrap pasted Freqtrade backtest output in a backtest code block.')
      .addToggle((toggle) =>
        toggle.setValue(this.plugin.settings.autoWrapOnPaste).onChange(async (value) => {
          this.plugin.settings.autoWrapOnPaste = value;
          await this.plugin.saveSettings();
        })
      );
  }
}

module.exports = FreqtradeBacktestPlugin;
module.exports.parseBacktest = parseBacktest;
module.exports.renderBacktest = renderBacktest;
module.exports.looksLikeBacktest = looksLikeBacktest;
module.exports.wrapBacktest = wrapBacktest;
module.exports.isNumericCell = isNumericCell;
module.exports.orderPairRows = orderPairRows;
module.exports.insertBacktestBlock = insertBacktestBlock;


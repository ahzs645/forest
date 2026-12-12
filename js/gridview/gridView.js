/**
 * Grid View
 * The full-ASCII alternate renderer. The DOM game screen keeps running as
 * the invisible source of truth; this projects it onto a TextmodeRenderer
 * cell grid every frame — panes drawn with box characters, choices as menu
 * rows with an inverse-video selection bar, art panes blitted as frames.
 * Clicks and taps are hit-tested against cell regions and forwarded to the
 * real DOM controls, so game logic and keyboard handling never notice
 * which renderer is on.
 */

import { TextmodeRenderer } from './renderer.js';
import { progressBar } from '../ascii.js';
import { renderTrailFrame } from '../scene/trailView.js';

const SIDEBAR_W = 34;
const MIN_COLS_FOR_SIDEBAR = 96;
const DRAG_SLOP = 6;

function wrap(text, width) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    let line = raw;
    if (!line.length) {
      out.push('');
      continue;
    }
    while (line.length > width) {
      let cut = line.lastIndexOf(' ', width);
      if (cut <= 0) cut = width;
      out.push(line.slice(0, cut));
      line = line.slice(cut).replace(/^ /, '');
    }
    out.push(line);
  }
  return out;
}

// Fit text to a cell budget. Too-long text ends on a word with an ellipsis
// rather than mid-word, so a clipped option detail reads as clipped
// ("Fuel, food, repa" read as a typo).
function clip(text, width) {
  const s = String(text ?? '');
  if (width <= 0) return '';
  if (s.length <= width) return s;
  if (width === 1) return '…';
  let cut = s.lastIndexOf(' ', width - 1);
  if (cut < width * 0.6) cut = width - 1;
  return `${s.slice(0, cut).trimEnd()}…`;
}

export class GridView {
  constructor(ui) {
    this.ui = ui;
    this.canvas = document.getElementById('grid-canvas');
    this.enabled = false;
    this._dirty = true;
    this._regions = [];
    this._scrollOffset = 0;
    this._optionStart = 0;
    this._observers = [];
    this._logLineCount = 0;
    this._drag = null;
    this._suppressClick = false;
    this._raf = 0;

    // Touch devices get tap chips instead of key hints, roomier option rows
    // and drag-to-scroll on the log.
    this._touch = (navigator.maxTouchPoints || 0) > 0
      || window.matchMedia?.('(pointer: coarse)').matches === true;

    if (!this.canvas) return;
    this.renderer = new TextmodeRenderer(this.canvas);

    this._onResize = () => {
      this.renderer.resize();
      // Keep hit targets in the new cell coordinates even on the first
      // tap after rotating the phone or opening the software keyboard.
      this._draw();
    };
    this._onFocus = () => { this._dirty = true; };
    this._onClick = (e) => this._handleClick(e);
    this._onWheel = (e) => this._handleWheel(e);
    this._onTouchStart = (e) => this._handleTouchStart(e);
    this._onTouchMove = (e) => this._handleTouchMove(e);
    this._onTouchEnd = () => this._handleTouchEnd();
  }

  enable() {
    if (!this.canvas || this.enabled) return;
    this.enabled = true;
    this.canvas.hidden = false;
    this.renderer.resize();
    this._scrollOffset = 0;

    window.addEventListener('resize', this._onResize);
    document.addEventListener('focusin', this._onFocus);
    document.addEventListener('focusout', this._onFocus);
    this.canvas.addEventListener('click', this._onClick);
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });
    this.canvas.addEventListener('touchstart', this._onTouchStart, { passive: true });
    this.canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
    this.canvas.addEventListener('touchend', this._onTouchEnd);
    this.canvas.addEventListener('touchcancel', this._onTouchEnd);

    const observer = new MutationObserver(() => { this._dirty = true; });
    observer.observe(document.querySelector('.game-wrapper'), {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['hidden', 'class', 'style', 'value']
    });
    this._observers.push(observer);

    this.ui.textInput?.addEventListener('input', this._onFocus);

    // Repaint loop: mutation-driven, with a heartbeat for the input cursor
    // blink and any animation the observer misses.
    this._timer = setInterval(() => {
      const inputVisible = this.ui.inputWrapper && !this.ui.inputWrapper.hidden;
      if (this._dirty || inputVisible || this.ui.trailView?.timer) this._draw();
    }, 120);
    this._draw();
  }

  disable() {
    if (!this.canvas || !this.enabled) return;
    this.enabled = false;
    this.canvas.hidden = true;
    clearInterval(this._timer);
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._drag = null;
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('focusin', this._onFocus);
    document.removeEventListener('focusout', this._onFocus);
    this.canvas.removeEventListener('click', this._onClick);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('touchstart', this._onTouchStart);
    this.canvas.removeEventListener('touchmove', this._onTouchMove);
    this.canvas.removeEventListener('touchend', this._onTouchEnd);
    this.canvas.removeEventListener('touchcancel', this._onTouchEnd);
    this.ui.textInput?.removeEventListener('input', this._onFocus);
    for (const observer of this._observers) observer.disconnect();
    this._observers = [];
  }

  // ── input routing ──────────────────────────────────

  _handleClick(e) {
    // A finger that just dragged the log ends with a synthetic click; drop it
    // so scrolling never picks an option.
    if (this._suppressClick) {
      this._suppressClick = false;
      return;
    }
    const { col, row } = this.renderer.cellAt(e.offsetX, e.offsetY);
    for (const region of this._regions) {
      if (row >= region.y && row < region.y + region.h && col >= region.x && col < region.x + region.w) {
        region.action();
        return;
      }
    }
  }

  _handleWheel(e) {
    if (!this._logGeom) return;
    const { col, row } = this.renderer.cellAt(e.offsetX, e.offsetY);
    const g = this._logGeom;
    if (col < g.x || col >= g.x + g.w || row < g.y || row >= g.y + g.h) return;
    e.preventDefault();
    this._scrollLog(this._scrollOffset + (e.deltaY > 0 ? -3 : 3));
  }

  _handleTouchStart(e) {
    this._suppressClick = false;
    this._drag = null;
    if (e.touches.length !== 1) return;
    const p = this._point(e.touches[0]);
    const g = this._logGeom;
    if (!g) return;
    const inLog = p.col >= g.boxX && p.col < g.boxX + g.boxW
      && p.row >= g.boxY && p.row < g.boxY + g.boxH;
    if (inLog) this._drag = { y: p.y, offset: this._scrollOffset, moved: false };
  }

  _handleTouchMove(e) {
    if (!this._drag || e.touches.length !== 1) return;
    const dy = this._point(e.touches[0]).y - this._drag.y;
    if (!this._drag.moved && Math.abs(dy) < DRAG_SLOP) return;
    this._drag.moved = true;
    e.preventDefault();
    // Finger down pulls older lines into view, the way a paper log would move.
    this._scrollLog(this._drag.offset + Math.round(dy / this.renderer.cellH));
  }

  _handleTouchEnd() {
    if (this._drag?.moved) this._suppressClick = true;
    this._drag = null;
  }

  _point(touch) {
    const rect = this.canvas.getBoundingClientRect();
    const x = touch.clientX - rect.left;
    const y = touch.clientY - rect.top;
    return { x, y, ...this.renderer.cellAt(x, y) };
  }

  usesStatusOverlay() {
    return this.enabled && this.renderer.cols < MIN_COLS_FOR_SIDEBAR;
  }

  pageLog(direction) {
    if (!this._logGeom) return;
    const step = Math.max(1, this._logGeom.h - 1);
    this._scrollLog(this._scrollOffset + direction * step);
  }

  _scrollLog(offset) {
    const g = this._logGeom;
    if (!g) return;
    const next = Math.max(0, Math.min(Math.max(0, g.totalLines - g.h), offset));
    if (next === this._scrollOffset) return;
    this._scrollOffset = next;
    this._scheduleDraw();
  }

  /** Repaint on the next frame — the 120ms heartbeat is too slow to drag against. */
  _scheduleDraw() {
    this._dirty = true;
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      if (this._dirty && this.enabled) this._draw();
    });
  }

  // ── painting ───────────────────────────────────────

  _colors() {
    const style = getComputedStyle(document.body);
    const get = (name, fallback) => (style.getPropertyValue(name) || fallback).trim();
    return {
      canvas: get('--canvas', '#0a0e14'),
      border: get('--border', '#2b3646'),
      borderStrong: get('--border-strong', '#40506a'),
      text: get('--text', '#c3cedd'),
      bright: get('--text-bright', '#eaf1fa'),
      muted: get('--text-muted', '#8494ab'),
      dim: get('--text-dim', '#738199'),
      accent: get('--accent', '#58a6ff'),
      accentContrast: get('--accent-contrast', '#04121f'),
      ok: get('--ok', '#3fb950'),
      warn: get('--warn', '#d29922'),
      danger: get('--danger', '#f85149'),
      surface: get('--surface', '#10161f')
    };
  }

  _draw() {
    this._dirty = false;
    this._regions = [];
    this._logGeom = null;
    const t = this.renderer;
    const C = this._colors();
    t.clear();

    const cols = t.cols;
    const rows = t.rows;
    const hasSidebar = cols >= MIN_COLS_FOR_SIDEBAR;
    const sideW = hasSidebar ? SIDEBAR_W : 0;
    const mainX = sideW;
    const mainW = cols - sideW;

    this._drawHeader(t, C, cols);
    if (document.getElementById('save-warning')?.hidden === false) {
      t.drawText('AUTOSAVE FAILED · Unsaved progress', 1, 1, C.danger);
    } else {
      this._drawStatusStrip(t, C, cols);
    }

    const top = 2;
    const bottom = rows - (this._touch ? 2 : 1); // footer row (tap chips need a spacer)

    // Narrow screens: [S] opens the status view as a full grid overlay
    // (there is no sidebar to project it into).
    if (!hasSidebar && this.ui._isPanelOpen) {
      t.drawBox(0, top, cols, bottom - top, C.borderStrong, 'STATUS REPORT');
      this._drawSidebar(t, C, 1, top + 1, cols - 2, bottom - top - 2);
      const close = this._touch ? '[close]' : '[S] close';
      t.drawText(close, cols - close.length - 3, top, C.warn);
      this._regions.push({
        x: 0, y: top, w: cols, h: this._touch ? 2 : 1,
        action: () => this.ui.closeStatusPanel()
      });
      this._drawFooter(t, C, rows - 1, cols);
      t.flush(C.canvas);
      return;
    }

    // Options pane height: measured from live choices/input
    const optionRows = this._optionEntries();
    const inputVisible = this.ui.inputWrapper && !this.ui.inputWrapper.hidden;
    let optH = 0;
    if (optionRows.length) {
      const step = this._touch ? Math.ceil(44 / this.renderer.cellH) : 1;
      const cap = Math.max(2 + step * 2, Math.floor(rows * 0.45));
      const detail = this._focusedDetailRows(optionRows, mainW - 4).length;
      const extra = detail ? Math.max(0, 1 + detail - step) : 0;
      optH = Math.min(optionRows.length * step + 2 + extra, cap);
    } else if (inputVisible) optH = this._touch ? Math.max(3, Math.ceil(44 / this.renderer.cellH)) : 3;

    const logH = bottom - top - optH - (hasSidebar ? 0 : (this.ui._missionStatus ? 1 : 0));

    if (hasSidebar) this._drawSidebar(t, C, 0, top, sideW, bottom - top);
    if (!hasSidebar && this.ui._missionStatus) this._drawMissionStrip(t, C, 0, top, cols);

    const logY = top + (!hasSidebar && this.ui._missionStatus ? 1 : 0);
    // Keep a readable log and full-size choice targets on short grids. Larger
    // grids project the same live diorama as the DOM, with semantic cell tones.
    const trail = this.ui.trailView;
    // A shortcut card folds the picture, as the DOM does: its pitch and odds
    // need the rows.
    const shortcutUp = Boolean(this.ui.terminal?.querySelector?.('.term-shortcut.term-anchor'));
    const sceneH = trail?.state && !trail.collapsed && !shortcutUp && mainW >= 48 && logH >= 26 ? 16 : 0;
    if (sceneH) {
      t.drawBox(mainX, logY, mainW, sceneH, C.borderStrong, `TRAIL VIEW · ${trail.state.title}`);
      const frame = renderTrailFrame(trail.state, trail.tick, { cols: Math.min(120, mainW - 4), rows: 14, action: trail.action });
      const offset = mainX + Math.floor((mainW - frame.cells[0].length) / 2);
      for (let y = 0; y < frame.cells.length; y++) {
        for (let x = 0; x < frame.cells[y].length; x++) {
          const cell = frame.cells[y][x];
          const color = cell.tone === 'danger' ? C.warn : ['crew', 'truck', 'paper', 'seedling'].includes(cell.tone) ? C.bright : C.accent;
          if (cell.ch !== ' ') t.drawText(cell.ch, offset + x, logY + 1 + y, color);
        }
      }
      const label = trail.paused ? '[Play]' : '[Pause]';
      t.drawText(label, mainX + mainW - label.length - 2, logY, C.warn);
      this._regions.push({ x: mainX + mainW - label.length - 3, y: logY, w: label.length + 2,
        h: this._touch ? Math.ceil(44 / this.renderer.cellH) : 1,
        type: 'trail-motion', action: () => trail.motion.click() });
    }
    this._drawLog(t, C, mainX, logY + sceneH, mainW, logH - sceneH);

    if (optionRows.length) {
      this._drawOptions(t, C, mainX, bottom - optH, mainW, optH, optionRows);
    } else if (inputVisible) {
      this._drawInput(t, C, mainX, bottom - optH, mainW, optH);
    }

    this._drawFooter(t, C, rows - 1, cols);
    t.flush(C.canvas);
  }

  _actionButtons() {
    return Array.from(document.querySelectorAll('.header-actions .header-btn')).map((btn) => ({
      key: btn.querySelector('.header-btn-key')?.textContent.trim() || '',
      label: btn.querySelector('.header-btn-label')?.textContent.trim() || btn.textContent.trim(),
      click: () => btn.click()
    }));
  }

  _drawHeader(t, C, cols) {
    const title = cols >= 84 ? '▲ BC FORESTRY TRAIL' : '▲ BCFT';
    t.drawText(title, 1, 0, C.bright);

    // Hotkeys sit right-aligned in header order, and the tail (Restart, Help…)
    // is what drops on a narrow row — Status and Glossary are the last to go.
    const fitted = [];
    const room = cols - 3 - title.length;
    let used = 0;
    for (const btn of this._actionButtons()) {
      const label = `${btn.key}${btn.label}`;
      const width = label.length + (fitted.length ? 2 : 0);
      if (used + width > room) break;
      used += width;
      fitted.push({ label, click: btn.click });
    }

    let x = cols - 1 - used;
    for (const btn of fitted) {
      t.drawText(btn.label, x, 0, C.muted);
      this._regions.push({ x, y: 0, w: btn.label.length, h: 1, action: btn.click });
      x += btn.label.length + 2;
    }
  }

  _drawStatusStrip(t, C, cols) {
    // Strategy cards hide the expedition HUD. Its old crew and day still
    // live in the DOM, so draw the active season and role in their place.
    if (document.getElementById('status-bar')?.style.display === 'none') {
      const facts = this.ui._missionStatus?.facts || [];
      const context = facts.filter((fact) => ['Season', 'Role'].includes(fact.label))
        .map((fact) => fact.value).join(' · ');
      t.drawText(clip(context || 'STRATEGY DASHBOARD', cols - 2), 1, 1, C.bright);
      return;
    }
    const items = Array.from(document.querySelectorAll('#status-bar .status-item'));
    let x = 1;
    for (const item of items) {
      const label = item.querySelector('.status-label')?.textContent.trim() || '';
      const value = (item.querySelector('.status-value')?.textContent || '').replace(/\s+/g, ' ').trim();
      // Whole stats or none: a bar cut to "█" (or "-12" without its °C)
      // reads as a value.
      const width = (x > 1 ? 2 : 0) + label.length + 1 + value.length;
      if (x + width > cols - 1) break;
      if (x > 1) {
        t.drawText('│', x, 1, C.border);
        x += 2;
      }
      t.drawText(label, x, 1, C.dim);
      x += label.length + 1;
      t.drawText(value, x, 1, C.bright);
      x += value.length + 1;
    }
  }

  _drawSidebar(t, C, x, y, w, h) {
    const innerX = x + 1;
    const innerW = w - 3;
    let row = y;
    const limit = y + h;

    const section = (title) => {
      if (row >= limit - 1) return false;
      t.drawText(`── ${title} `.padEnd(innerW + 1, '─'), innerX, row, C.dim);
      row += 1;
      return true;
    };
    const line = (text, fg) => {
      if (row >= limit) return;
      t.drawText(clip(text, innerW - 1), innerX + 1, row, fg);
      row += 1;
    };

    // Vertical divider between sidebar and main pane
    for (let r = y; r < limit; r++) t.set(x + w - 1, r, '│', C.border);

    // FIELD RADIO
    const strategy = document.getElementById('status-bar')?.style.display === 'none';
    const radioVisible = !strategy && this.ui.radioSection && !this.ui.radioSection.hidden
      && this.ui.radioPanel?.textContent;
    if (radioVisible && section('FIELD RADIO')) {
      const frame = this.ui.radioPanel.textContent.split('\n');
      const artW = Math.max(...frame.map((l) => l.length));
      const artX = innerX + Math.max(1, Math.floor((innerW - artW) / 2));
      t.drawLines(frame, artX, row, C.accent, innerW);
      row += frame.length + 1;
    }

    // MISSION
    const mission = this.ui._missionStatus;
    if (mission && section('MISSION')) {
      if (mission.objective) {
        for (const l of wrap(mission.objective, innerW - 1)) line(l, C.bright);
      }
      if (mission.meter && Number.isFinite(mission.meter.value)) {
        const v = Math.max(0, Math.min(100, Math.round(mission.meter.value)));
        const label = (mission.meter.label || 'PROGRESS').toUpperCase();
        const text = mission.meter.text || `${v}%`;
        line(`${label}${' '.repeat(Math.max(1, innerW - 1 - label.length - text.length))}${text}`, C.dim);
        line(progressBar(v, innerW - 1, false), C.accent);
      }
      for (const fact of mission.facts || []) {
        if (fact?.value === undefined || fact?.value === null || fact?.value === '') continue;
        const label = String(fact.label);
        const value = String(fact.value);
        const tone = fact.tone === 'danger' ? C.danger : fact.tone === 'warn' ? C.warn : fact.tone === 'ok' ? C.ok : C.text;
        if (row >= limit) break;
        t.drawText(clip(label, innerW - 1), innerX + 1, row, C.muted);
        if (label.length + 1 + value.length <= innerW - 1) {
          t.drawText(value, innerX + innerW - value.length, row, tone);
          row += 1;
          continue;
        }
        // A value too long for the label's row goes under it, whole where it
        // can be: "Freezing Conditions -12" without its °C read as a value.
        row += 1;
        const rows = wrap(value, innerW - 3);
        if (rows.length > 2) rows.splice(1, rows.length - 1, clip(rows.slice(1).join(' '), innerW - 3));
        for (const l of rows) {
          if (row >= limit) break;
          t.drawText(l, innerX + innerW - l.length, row, tone);
          row += 1;
        }
      }
      for (const item of mission.checklist || []) {
        const rows = wrap(`${item.done ? '[x]' : '[ ]'} ${item.label}`, innerW - 5);
        rows.forEach((l, i) => line(i ? `    ${l}` : l, item.done ? C.ok : C.text));
      }
      if (mission.guidance) {
        for (const l of wrap(`> ${mission.guidance}`, innerW - 1)) line(l, C.accent);
      }
      for (const alert of mission.alerts || []) {
        const tone = alert.level === 'danger' ? C.danger : alert.level === 'ok' ? C.ok : C.warn;
        for (const l of wrap(`▎${alert.text}`, innerW - 1)) line(l, tone);
      }
      row += 1;
    }

    if (strategy) return;

    // CREW
    const crew = Array.from(document.querySelectorAll('#crew-panel .crew-member, #crew-panel .protagonist-status'));
    if (crew.length && section('CREW')) {
      for (const member of crew) {
        if (row >= limit) break;
        const name = member.querySelector('.crew-name')?.textContent.trim();
        const role = member.querySelector('.crew-role')?.textContent.trim();
        const hp = member.querySelector('.crew-stats')?.textContent.replace(/\s+/g, ' ').trim();
        const status = member.classList.contains('critical') ? C.danger
          : member.classList.contains('injured') ? C.warn
            : member.classList.contains('inactive') ? C.dim : C.text;
        if (name) {
          line(`${name}${role ? ` · ${role}` : ''}`, status);
          if (hp) line(` ${hp}`, C.muted);
        } else {
          // The desk roles' own status card: one row per stat, not the whole
          // card flattened into a run-on line.
          const rows = Array.from(member.querySelectorAll(
            '.protagonist-header, .protagonist-stat, .expertise-header, .expertise-skill'
          )).map((el) => ({
            text: el.textContent.replace(/\s+/g, ' ').trim(),
            heading: /header/.test(el.className),
          })).filter((r) => r.text);
          if (rows.length) {
            for (const r of rows) line(r.heading ? r.text : ` ${r.text}`, r.heading ? C.muted : C.text);
          } else {
            for (const l of wrap(member.textContent.replace(/\s+/g, ' ').trim(), innerW - 1).slice(0, 4)) line(l, C.text);
          }
        }
      }
      row += 1;
    }

    // SUPPLIES
    const supplies = Array.from(document.querySelectorAll('#resources-panel .resource-row'));
    if (supplies.length && section('SUPPLIES')) {
      const rows = supplies.map((supply) => {
        const bar = supply.querySelector('.resource-bar-text');
        return {
          label: supply.querySelector('.resource-label')?.textContent.trim() || '',
          barText: bar?.textContent.trim() || '',
          value: supply.querySelector('.resource-value')?.textContent.trim() || '',
          tone: bar?.classList.contains('critical') ? C.danger
            : bar?.classList.contains('low') ? C.warn : C.text,
        };
      });
      // Size the columns from the actual labels and values: a fixed 7-cell
      // label column cut "FUEL (L)" to "FUEL (L" and the bar drew over the rest.
      const valueW = Math.min(10, Math.max(...rows.map((r) => r.value.length)));
      const labelW = Math.min(12, Math.max(...rows.map((r) => r.label.length)));
      const barW = Math.max(4, innerW - 1 - labelW - 1 - valueW - 1);
      for (const r of rows) {
        if (row >= limit) break;
        t.drawText(r.label.padEnd(labelW).slice(0, labelW), innerX + 1, row, C.muted);
        t.drawText(r.barText.slice(0, barW), innerX + 2 + labelW, row, r.tone);
        t.drawText(r.value.padStart(valueW).slice(0, valueW), innerX + innerW - valueW, row, C.bright);
        row += 1;
      }
      row += 1;
    }

    // LOCATION
    const location = document.getElementById('location-panel');
    const locationText = location?.textContent.trim();
    if (locationText && section('LOCATION')) {
      const parts = Array.from(location.children)
        .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      for (const part of parts) {
        for (const l of wrap(part, innerW - 1)) line(l, C.muted);
        if (row >= limit) break;
      }
    }
  }

  _drawMissionStrip(t, C, x, y, w) {
    const mission = this.ui._missionStatus;
    if (!mission) return;
    let sx = x + 1;
    if (mission.meter && Number.isFinite(mission.meter.value)) {
      const bar = progressBar(mission.meter.value, 6, false);
      t.drawText(bar, sx, y, C.accent);
      sx += bar.length + 1;
      const days = mission.facts?.find(fact => fact.label === 'Days left')?.value;
      const time = days === '0' ? 'Final day' : days ? `${days}d left` : '';
      const text = [mission.meter.label, mission.meter.text, time].filter(Boolean).join(' ');
      t.drawText(text, sx, y, C.bright);
      sx += text.length + 1;
    }
    t.drawText(clip(mission.objective || mission.guidance || '', x + w - sx - 1), sx, y, C.muted);
  }

  _logStyles(C) {
    return {
      'term-header': C.bright,
      'term-dim': C.dim,
      'term-warning': C.warn,
      'term-danger': C.danger,
      'term-positive': C.ok,
      'term-divider': C.dim,
      'term-shortcut': C.warn,
      'term-stakes': C.bright
    };
  }

  _drawLog(t, C, x, y, w, h) {
    t.drawBox(x, y, w, h, C.borderStrong, 'FIELD LOG');
    const innerX = x + 2;
    const innerW = w - 4;
    const innerH = h - 2;
    const styles = this._logStyles(C);

    // Flatten the terminal DOM into styled, wrapped lines
    const lines = [];
    let anchorLine = -1;
    for (const node of this.ui.terminal?.children || []) {
      if (node === this.ui._scrollAnchor && node.isConnected) anchorLine = lines.length;
      const fg = [...node.classList].map((cls) => styles[cls]).find(Boolean) || C.text;
      const isPre = node.tagName === 'PRE' || node.classList.contains('term-box')
        || node.classList.contains('scene-canvas') || node.classList.contains('ascii-box');
      if (isPre) {
        for (const line of node.textContent.split('\n')) lines.push({ text: line.slice(0, innerW), fg: C.accent });
      } else {
        const text = node.textContent.replace(/\s+/g, ' ').trim();
        if (!text) { lines.push({ text: '', fg }); continue; }
        for (const line of wrap(text, innerW)) lines.push({ text: line, fg });
        if (node.classList.contains('term-header')) {
          lines.push({ text: '─'.repeat(Math.min(innerW, 40)), fg: C.border });
        }
      }
    }

    // New content snaps the view back to the bottom, or, while a card holds
    // an anchor (a shortcut's frame), to the top of the card when the whole
    // card does not fit.
    if (lines.length !== this._logLineCount) {
      this._logLineCount = lines.length;
      this._scrollOffset = anchorLine >= 0
        ? Math.max(0, lines.length - innerH - anchorLine)
        : 0;
    }
    this._logGeom = {
      x: innerX, y: y + 1, w: innerW, h: innerH, totalLines: lines.length,
      boxX: x, boxY: y, boxW: w, boxH: h
    };

    const start = Math.max(0, lines.length - innerH - this._scrollOffset);
    const visible = lines.slice(start, start + innerH);
    visible.forEach((line, r) => t.drawText(line.text, innerX, y + 1 + r, line.fg));

    if (this._scrollOffset > 0) {
      t.drawText(`↓ ${this._scrollOffset} more`, x + w - 12, y + h - 1, C.warn);
    }
  }

  _optionEntries() {
    return Array.from(this.ui.choices?.querySelectorAll('button') || []).map((btn) => ({
      element: btn,
      key: btn.querySelector('.choice-key')?.textContent.trim() || '',
      label: btn.querySelector('.choice-label')?.textContent.trim()
        || btn.textContent.replace(/\s+/g, ' ').trim(),
      hint: btn.querySelector('.choice-hint')?.textContent.trim() || '',
      tag: btn.querySelector('.choice-tag')?.textContent.trim() || '',
      focused: document.activeElement === btn,
      click: () => btn.click()
    })).map((entry) => ({
      ...entry,
      // An option that breaks a rule is never taken by one stray tap or
      // click: the first selects it and opens its whole detail, the second
      // (or Enter) takes it.
      guarded: /OFF-BOOK/.test(entry.tag),
    }));
  }

  /**
   * The focused option's detail as rows of its own, when its one-line form
   * would be clipped: at most three on a keyboard grid. A touch grid's rows
   * already spend their spare height on the detail, so it only expands an
   * off-book option, in full, with the line that says how to take it.
   * @returns {string[]}
   */
  _focusedDetailRows(entries, innerW) {
    const entry = entries.find((e) => e.focused);
    if (!entry || (this._touch && !entry.guarded)) return [];
    const confirm = entry.guarded
      ? [this._touch ? 'Tap again to take it.' : 'Enter or click again to take it.']
      : [];
    if (!entry.hint) return confirm;
    const tagText = entry.tag ? ` ‹${entry.tag}›` : '';
    const lead = entry.key ? `${entry.key} ` : '  ';
    const fits = `${lead}${entry.label} · ${entry.hint}`.length <= innerW - tagText.length - 3;
    if (fits && !entry.guarded) return [];
    const rows = wrap(entry.hint, innerW - 4);
    const max = entry.guarded ? 8 : 3;
    if (rows.length > max) rows.splice(max - 1, rows.length - max + 1, clip(rows.slice(max - 1).join(' '), innerW - 4));
    return [...rows, ...confirm];
  }

  _drawOptions(t, C, x, y, w, h, entries) {
    t.drawBox(x, y, w, h, C.borderStrong, 'RESPOND');
    const innerX = x + 2;
    const innerW = w - 4;
    // Keep touch targets large even when there are many choices. Paging owns
    // its own hit area; a clipped menu must never require a physical keyboard.
    const inner = h - 2;
    const step = this._touch ? Math.ceil(44 / this.renderer.cellH) : 1;
    // The focused row's full detail, on the rows under it.
    const focusDetail = this._focusedDetailRows(entries, innerW);
    const focusExtra = focusDetail.length ? Math.max(0, 1 + focusDetail.length - step) : 0;
    const paged = entries.length * step + focusExtra > inner;
    const capacity = Math.max(1, Math.floor((inner - focusExtra - (paged ? step : 0)) / step));
    const focusIndex = entries.findIndex((e) => e.focused);
    const focusElement = entries[focusIndex]?.element;
    if (this._optionMenu !== entries[0]?.element) {
      this._optionMenu = entries[0]?.element;
      this._optionStart = 0;
    }
    if (focusIndex >= 0 && focusElement !== this._optionFocus
      && (focusIndex < this._optionStart || focusIndex >= this._optionStart + capacity)) {
      this._optionStart = Math.floor(focusIndex / capacity) * capacity;
    }
    this._optionFocus = focusElement;
    this._optionStart = Math.min(this._optionStart, Math.floor((entries.length - 1) / capacity) * capacity);
    const visible = entries.slice(this._optionStart, this._optionStart + capacity);

    let rowY = y + 1;
    visible.forEach((entry) => {
      const tagText = entry.tag ? ` ‹${entry.tag}›` : '';
      const lead = entry.key ? `${entry.key} ` : '  ';
      const textW = innerW - tagText.length - 3;
      // Touch rows are 44px (two or three cells) tall: spend the spare rows on
      // the option's detail instead of cutting it off after one line. A
      // focused keyboard row whose detail does not fit gets rows of its own,
      // so a shortcut's odds and cost are never the part that is cut.
      const expanded = entry.focused && focusDetail.length ? focusDetail : null;
      const detailRows = step > 1 && entry.hint ? wrap(entry.hint, innerW - 3) : [];
      let text = `${lead}${entry.label}`;
      if (entry.hint && !detailRows.length && !expanded) text += ` · ${entry.hint}`;
      text = clip(text, textW);
      const extra = expanded || detailRows.slice(0, step - 1);
      if (!expanded && detailRows.length > extra.length) {
        extra[extra.length - 1] = clip(`${extra[extra.length - 1]} ${detailRows[extra.length]}`, innerW - 3);
      }
      const rowH = expanded ? Math.max(step, 1 + expanded.length) : step;

      if (entry.focused) {
        t.fillRect(x + 1, rowY, w - 2, rowH, C.accent);
        t.drawText(`> ${text}`, innerX, rowY, C.accentContrast, C.accent);
        if (entry.tag) t.drawText(tagText, x + w - 2 - tagText.length, rowY, C.accentContrast, C.accent);
        extra.forEach((l, i) => t.drawText(l, innerX + 2, rowY + 1 + i, C.accentContrast, C.accent));
      } else {
        t.drawText('  ' + text.slice(2), innerX, rowY, C.text);
        if (entry.key) t.drawText(entry.key, innerX, rowY, C.dim);
        if (entry.tag) {
          const tone = /SAFE/.test(entry.tag) ? C.ok : /RISKY|OFF-BOOK/.test(entry.tag) ? C.danger : C.warn;
          t.drawText(tagText, x + w - 2 - tagText.length, rowY, tone);
        }
        extra.forEach((l, i) => t.drawText(l, innerX + 2, rowY + 1 + i, C.muted));
      }
      const select = () => {
        entry.element.focus();
        this._scheduleDraw();
      };
      this._regions.push({
        x: x + 1, y: rowY, w: w - 2, h: rowH, label: entry.label, type: 'option',
        action: entry.guarded && !entry.focused ? select : entry.click,
      });
      rowY += rowH;
    });

    if (paged) {
      const pagerY = y + h - 1 - step;
      const half = Math.floor((w - 2) / 2);
      const addPage = (direction, label, col) => {
        t.drawText(label, col + 1, pagerY, C.warn);
        this._regions.push({ x: col, y: pagerY, w: half, h: step, type: 'option-page', label,
          action: () => { this._optionStart += direction * capacity; this._scheduleDraw(); } });
      };
      if (this._optionStart > 0) addPage(-1, '[Previous]', x + 1);
      if (this._optionStart + capacity < entries.length) addPage(1, '[Next]', x + 1 + half);
      t.drawText(`${this._optionStart + 1}-${this._optionStart + visible.length}/${entries.length}`, innerX, y + h - 1, C.dim);
    }
  }

  _drawInput(t, C, x, y, w, h) {
    t.drawBox(x, y, w, h, C.borderStrong, 'INPUT');
    const row = y + Math.floor(h / 2);
    const value = this.ui.textInput?.value || '';
    const placeholder = this.ui.textInput?.placeholder || '';
    const blink = Math.floor(Date.now() / 500) % 2 === 0;
    const shown = value || '';
    t.drawText('> ', x + 2, row, C.accent);
    if (shown) {
      t.drawText(shown.slice(-(w - 14)), x + 4, row, C.bright);
    } else {
      t.drawText(placeholder.slice(0, w - 14), x + 4, row, C.dim);
    }
    if (blink) t.drawText('█', x + 4 + Math.min(shown.length, w - 14), row, C.accent);
    const enter = '[ENTER]';
    t.drawText(enter, x + w - 2 - enter.length, row, C.muted);
    // Hit testing stops at the first match. Keep the field and submit
    // regions disjoint, including the padding around the touch label.
    const submitWidth = Math.max(enter.length + 2, this._touch ? Math.ceil(44 / t.cellW) : 0);
    this._regions.push({ type: 'text-input', x, y, w: w - submitWidth, h,
      action: () => this.ui.textInput?.focus() });
    this._regions.push({ type: 'submit', x: x + w - submitWidth, y, w: submitWidth, h,
      action: () => this.ui.submitBtn?.click() });
  }

  _drawFooter(t, C, y, cols) {
    if (!this._touch) {
      const hint = '↑↓ select · Enter confirm · 1–9 jump · S status · G glossary · ? help';
      t.drawText(hint.slice(0, cols - 2), 1, y, C.dim);
      return;
    }

    // Tap row: the only route to Status and Glossary on a narrow grid, so it
    // is drawn last and claims the spacer row above it for a fatter target.
    const buttons = this._actionButtons();
    const totalWidth = buttons.reduce((sum, btn) => sum + btn.label.length + 3, 0);
    if (totalWidth > cols - 1) {
      // Keep every action available even when the header also truncates.
      const remaining = [...buttons];
      buttons.length = 0;
      let space = cols - 1 - '[More] '.length;
      while (remaining.length && remaining[0].label.length + 3 <= space) {
        space -= remaining[0].label.length + 3;
        buttons.push(remaining.shift());
      }
      buttons.push({
        label: 'More',
        click: () => this.ui.showModal({
          title: 'Game menu',
          content: 'Choose a tool or return to your run.',
          actions: [
            ...remaining.map((btn) => ({ label: btn.label, onClick: btn.click })),
            { label: 'Close' }
          ]
        })
      });
    }
    let x = 1;
    for (const btn of buttons) {
      const width = btn.label.length + 2;
      if (x + width > cols - 1) break;
      t.drawText('[', x, y, C.dim);
      t.drawText(btn.label, x + 1, y, C.text);
      t.drawText(']', x + width - 1, y, C.dim);
      this._regions.push({ type: 'tool', label: btn.label, x, y: y - 1, w: width, h: 2, action: btn.click });
      x += width + 1;
    }
  }
}

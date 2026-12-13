/**
 * Terminal Output Module
 * Handles writing to the terminal display
 */

import { playFrames } from '../scene/player.js';
import { matchEventVignette } from '../scene/vignettes.js';
import { buildTravelFrames } from '../scene/travelStrip.js';

// Cap on retained terminal lines; old lines are evicted from the top.
// Nodes carrying .scene-keep (actively animating scenes) are never evicted.
const MAX_LINES = 400;

/**
 * Terminal output mixin - provides methods for writing to the terminal
 */
export const TerminalMixin = {
  /**
   * Write a line to the terminal
   * @param {string} text - Text to display
   * @param {string} className - Optional CSS class
   */
  write(text, className = '') {
    if (!this.terminal) return;

    const line = document.createElement('div');
    line.className = `term-line ${className}`.trim();
    line.textContent = text;
    const report = line.classList.contains('district-reward') && this.terminal.querySelector('.play-report');
    if (report) report.after(line);
    else this.terminal.appendChild(line);
    // A line written as an anchor (a shortcut card's frame) holds the view
    // at the top of the card until the decision is made.
    if (/\bterm-anchor\b/.test(className)) this._scrollAnchor = line;
    this._capLines();
    this._scrollToBottom();
  },

  // A short receipt replaces only the preceding work log on phones. The
  // menu retains the full lines, and any subsequent warnings stay in view.
  writeSummary(title, lines) {
    if (!this.mobile?.phone.matches || this.gridView?.enabled) return;
    const summary = document.createElement('section');
    summary.className = 'play-report';
    const heading = document.createElement('h2');
    heading.textContent = title;
    summary.append(heading);
    for (const text of lines) {
      const p = document.createElement('p');
      p.textContent = text;
      summary.append(p);
    }
    this.terminal.append(summary);
    this._scrollAnchor = summary;
  },

  /** Let the log follow new lines to the bottom again. */
  releaseScrollAnchor() {
    this._scrollAnchor = null;
    this._scrollToBottom();
  },

  /**
   * Write HTML content to the terminal
   * @param {string} html - HTML string
   */
  writeHTML(html) {
    if (!this.terminal) return;

    const div = document.createElement('div');
    div.className = 'term-line';
    div.innerHTML = html;
    this.terminal.appendChild(div);
    this._capLines();
    this._scrollToBottom();
  },

  /**
   * Write a header line
   * @param {string} text - Header text
   */
  writeHeader(text) {
    this.write(text, 'term-header');
  },

  /**
   * Write a divider
   * @param {string} label - Optional label
   */
  writeDivider(label = '') {
    if (!this.terminal) return;

    const div = document.createElement('div');
    div.className = 'term-divider';
    div.textContent = label || '─'.repeat(40);
    this.terminal.appendChild(div);
    this._capLines();
    this._scrollToBottom();
  },

  /**
   * Write a warning message
   * @param {string} text - Warning text
   */
  writeWarning(text) {
    this.write(`[!] ${text}`, 'term-warning');
  },

  /**
   * Write a danger/error message
   * @param {string} text - Error text
   */
  writeDanger(text) {
    this.write(`[x] ${text}`, 'term-danger');
  },

  /**
   * Write a positive/success message
   * @param {string} text - Success text
   */
  writePositive(text) {
    this.write(`[+] ${text}`, 'term-positive');
  },

  /**
   * Alias for writePositive
   * @param {string} text - Success text
   */
  writeSuccess(text) {
    this.writePositive(text);
  },

  /**
   * Write an informational message
   * @param {string} text - Info text
   */
  writeInfo(text) {
    this.write(text, 'term-dim');
  },

  /**
   * Write a pre-formatted ASCII box
   * @param {string} content - Pre-formatted content
   */
  writeBox(content) {
    if (!this.terminal) return;

    const div = document.createElement('div');
    div.className = 'term-box ascii-box';
    div.textContent = content;
    this.terminal.appendChild(div);
    this._capLines();
    this._scrollToBottom();
  },

  /**
   * Clear the terminal
   */
  clear() {
    if (this.terminal) {
      this.terminal.innerHTML = '';
      delete this.terminal.parentElement.dataset.season;
    }
    this._scrollAnchor = null;
    // A campaign sets a persistent banner (season + year meters) so the
    // campaign layer stays visible inside deployments, whose day headers
    // clear the screen every render.
    if (this.campaignBanner) {
      this.write(this.campaignBanner, 'term-dim campaign-banner');
    }
  },

  /**
   * Play a short animated vignette for an event, when art matches.
   * Non-blocking: the animation loops a few times beside the decision,
   * then freezes on its last frame.
   * @param {Object} event - Event definition
   */
  playEventVignette(event) {
    if (!this.terminal) return;
    const vignette = matchEventVignette(event);
    if (!vignette) return;
    playFrames(this.terminal, vignette.frames, {
      delay: vignette.delay,
      loops: 3,
      holdLastFrame: true,
    });
  },

  /**
   * Play the travel strip for a day's movement. Resolves when the animation
   * completes (tap or keypress skips ahead).
   * @param {Object} ctx - See buildTravelFrames
   * @returns {Promise<void>}
   */
  playTravelStrip(ctx) {
    if (!this.terminal) return Promise.resolve();
    // Trail View already shows the journey. Hiding that view is also a
    // request to hide travel art, not to spawn the old strip in the log.
    if (this.trailView?.state) {
      this.trailView.playAction('Travel');
      return Promise.resolve();
    }
    return playFrames(this.terminal, buildTravelFrames(ctx), {
      delay: 150,
      loops: 1,
      holdLastFrame: true,
    });
  },

  /**
   * Play any prebuilt frame deck as a scene. The general entry point for
   * set-piece animations (river crossings, camp beats, season morphs,
   * desk scenes) built by js/scene/ generators.
   * @param {string[]} frames - Frame deck
   * @param {Object} [opts] - playFrames options (delay, loops, holdLastFrame)
   * @returns {Promise<{skipped: boolean, frameIndex: number}|void>}
   */
  playScene(frames, opts = {}) {
    if (!this.terminal || !frames?.length) return Promise.resolve();
    if (opts.ambient && this.trailView?.state) {
      this.trailView.playAction(opts.ambient);
      return Promise.resolve({ skipped: false, frameIndex: frames.length - 1 });
    }
    return playFrames(this.terminal, frames, {
      delay: 130,
      loops: 1,
      holdLastFrame: true,
      ...opts,
    });
  },

  /**
   * Evict oldest lines past the cap, skipping live scene mounts
   * @private
   */
  _capLines() {
    if (!this.terminal) return;
    while (this.terminal.children.length > MAX_LINES) {
      let candidate = this.terminal.firstElementChild;
      while (candidate && candidate.classList.contains('scene-keep')) {
        candidate = candidate.nextElementSibling;
      }
      if (!candidate) return;
      candidate.remove();
    }
  },

  /**
   * Scroll terminal to bottom
   * @private
   */
  _scrollToBottom() {
    if (!this.terminal) return;
    // With an anchor, show from the anchor down; if all of that fits, the
    // bottom is the same view. A short pane (Modern under the Trail View, a
    // phone) otherwise opened the card on the tail of the pitch, with who was
    // asking scrolled away.
    const anchor = this._scrollAnchor;
    if (anchor?.isConnected) {
      const pane = this.terminal.getBoundingClientRect();
      const top = anchor.getBoundingClientRect().top - pane.top + this.terminal.scrollTop;
      const bottom = this.terminal.scrollHeight - this.terminal.clientHeight;
      this.terminal.scrollTop = Math.max(0, Math.min(bottom, top - 4));
      return;
    }
    this.terminal.scrollTop = this.terminal.scrollHeight;
  }
};

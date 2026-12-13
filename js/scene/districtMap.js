import { hash } from './textmode/grid.js';

// One map sheet shows up to six clearings. Draw at game resolution, leaving
// labels and hit targets to native buttons at the same coordinates.
const width = 216;
const height = 134;
const stops = [[35, 30], [106, 34], [179, 28], [36, 95], [108, 99], [180, 93]];

export function paintDistrict(canvas, sites, sheet) {
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const noise = n => hash(n + sheet * 9173);
  function rect(x, y, w, h, c) {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }
  function patch(x, y, rx, ry, c) {
    for (let dy = -ry; dy <= ry; dy++) {
      const span = Math.round(rx * Math.sqrt(1 - dy * dy / (ry * ry))) + noise(y + dy) % 3;
      rect(x - span, y + dy, span * 2, 1, c);
    }
  }
  function pine(x, y, bright) {
    rect(x - 1, y, 5, 1, '#234337');
    rect(x, y - 5, 1, 6, '#593e31');
    for (let k = 0; k <= 3; k++) {
      const top = y - 9 + k * 2;
      rect(x - k, top, k * 2 + 1, 2, bright ? '#255d3e' : '#133b35');
      rect(x - k, top, k + 1, 1, bright ? '#a4ce60' : '#549052');
      rect(x - k, top + 1, k, 1, bright ? '#64a649' : '#326c46');
    }
  }
  rect(0, 0, width, height, '#3a7046');
  for (let i = 0; i < 110; i++) {
    patch(noise(i) % width, noise(i + 215) % height, noise(i) % 14 + 4, 6, ['#416e47', '#305e41', '#5b894e'][i % 3]);
  }
  for (let i = 0; i < 520; i++) {
    const x = noise(i) % width;
    const y = noise(i + 805) % (height + 10);
    pine(x, y, noise(i + 941) % 7 === 0);
  }
  for (let x = 0; x < width; x++) {
    const y = 63 + 5 * Math.sin(x / 16) + 2 * Math.sin(x / 5);
    rect(x, y - 6, 1, 14, '#28483c');
    rect(x, y - 5, 1, 11, '#579893');
    rect(x, y - 3, 1, 7, '#367787');
    if (noise(x) % 4 === 0) rect(x, y + noise(x) % 7 - 4, 3, 1, '#9bdad4');
  }
  for (let row = 0; row < 2; row++) {
    for (let x = 0; x < width; x++) {
      const y = 31 + 65 * row + 6 * Math.sin(x / 14 + row);
      rect(x, y - 2, 1, 6, '#725736');
      rect(x, y - 1, 1, 4, '#dbac6a');
      if (noise(x) % 5 === 0) rect(x, y + 1, 2, 1, '#b68a50');
    }
  }
  rect(105, 30, 9, 70, '#563e2e');
  for (let y = 31; y < 100; y += 3) rect(106, y, 7, 2, '#e6bf82');

  return sites.map(({ style, progress, done, active }, i) => {
    const [x, y] = stops[i];
    if (style === 'fog') {
      patch(x, y, 31, 22, '#6d8180');
      patch(x, y - 3, 28, 18, '#91a399');
      for (let k = 0; k < 16; k++) rect(x - 26 + noise(k) % 42, y - 14 + k * 2, 7, 1, '#becac0');
    } else {
      patch(x, y, 28, 21, active ? '#f5d77f' : '#214a37');
      patch(x, y, 26, 19, done ? '#7fa954' : '#bc995b');
      patch(x, y - 2, 24, 16, done ? '#9fc665' : '#d2b372');
      for (let k = 0; k < 70; k++) rect(x - 21 + noise(k) % 42, y - 12 + noise(k + 313) % 25, 2, 1, '#88743c77');
      if (style === 'camp') {
        rect(x - 9, y - 9, 18, 12, '#f0ca84');
        for (let r = 0; r < 8; r++) rect(x - 6 - r, y - 17 + r, 14 + 2 * r, 1, '#a44732');
        rect(x - 6, y - 6, 5, 4, '#385056');
        rect(x + 2, y - 6, 4, 9, '#654434');
      } else {
        for (let k = 0; k < 15; k++) {
          const tx = x - 16 + (k % 5) * 8 + (k % 3);
          const ty = y - 6 + Math.floor(k / 5) * 7;
          if (k < Math.round(progress * 15)) pine(tx, ty, true);
          else rect(tx - 1, ty, 3, 2, '#896539');
        }
      }
      if (done || active) {
        rect(x + 16, y - 20, 1, 16, '#3c3824');
        rect(x + 17, y - 20, 7, 5, done ? '#ecffbf' : '#ff8047');
      }
    }
    return { left: x * 100 / width + '%', top: (y + 11) * 100 / height + '%' };
  });
}

// Paint at the native resolution of the valley. All motion is a function of
// the visual tick. Never draw from the simulation's random number stream.
export function drawPixelTrail(canvas, valley, state, tick, action) {
  const height = 96;
  const width = Math.max(184, Math.min(valley.naturalWidth,
    Math.round(canvas.clientWidth * height / canvas.clientHeight)));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const ctx = canvas.getContext('2d');
  const center = Math.round(width / 2);
  const moving = action === 'travel' && !state.desk && !state.obstruction;
  const camp = action === 'camp' && !state.desk;
  const snow = /snow|blizzard|frost|freez|ice/.test(state.weather);
  const rain = /rain|storm|drizzle|wet/.test(state.weather);
  const mist = /fog|mist/.test(state.weather);
  const ink = '#182d32';
  const wood = '#754331';
  const gold = '#ffb736';

  function rect(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), w, h);
  }
  function shadow(x, y, w) {
    rect(x, y, w, 2, '#44292170');
  }

  const offset = moving ? tick % 14 : 0;
  // Each row of the landscape sheet is a complete, loopable panorama.
  const season = snow ? 'winter' : String(state.season).toLowerCase();
  const frost = season === 'winter';
  const row = ({ spring: 1, fall: 2, autumn: 2, winter: 3 }[season] || 0) * height;
  const left = center - valley.naturalWidth / 2 - offset;
  ctx.drawImage(valley, 0, row, valley.naturalWidth, height, left, 0, valley.naturalWidth, height);
  const gap = width - (left + valley.naturalWidth);
  if (gap > 0) {
    ctx.drawImage(valley, 0, row, gap, height, width - gap, 0, gap, height);
  }
  if (camp) rect(0, 0, width, height, '#0b163fb0');
  else if (snow || rain) rect(0, 0, width, height, '#34516d61');
  else if (mist) rect(0, 0, width, height, '#d9f1ed78');

  // Small flock banking over the ridge.
  for (let i = 0; i < 3; ++i) {
    const x = ((tick + state.seed) % (width + 52)) - 24 + i * 9;
    const y = 6 + (i === 1 ? 3 : 0);
    const flap = (tick + i) % 4 < 2 ? -1 : 1;
    rect(x, y, 3, 1, ink);
    rect(x - 2, y + flap, 2, 1, ink);
    rect(x + 3, y + flap, 2, 1, ink);
  }

  function ranger(x, y, phase) {
    const step = moving ? (tick + phase) % 2 : 0;
    const reach = action === 'work' && tick % 4 < 2;
    const planting = state.role === 'silviculture' && phase === 0;
    const jacket = { planning: '#418172', permitting: '#b45150', manager: '#67789b' }[state.role];
    const skin = state.role === 'permitting' || phase === 2 ? '#bc7043' : '#ffca89';
    shadow(x - 3, y, 10);
    rect(x, y - 7, 4, 7, ink);
    rect(x - step, y - 1, 2, 2, ink);
    rect(x + 3 + step, y - 1, 2, 2, ink);
    rect(x - 2, y - 13, 7, 8, '#96462a');
    rect(x - 1, y - 13, 6, 6, jacket || (planting ? '#63964c' : phase % 2 ? '#c95325' : '#ef792f'));
    rect(x, y - 13, 1, 6, jacket ? ink : '#ffdb70');
    rect(x, y - 9, 5, 1, jacket ? '#b5ceb7' : '#ffdb70');
    rect(x + 5, y - (reach ? 12 : 9), 2, 2, skin);
    rect(x, y - 18, 5, 5, '#d19767');
    rect(x + 1, y - 18, 4, 4, skin);
    rect(x + 4, y - 17, 1, 1, ink);
    if (state.desk) {
      rect(x - 1, y - 20, 6, 3, state.role === 'manager' ? '#aaa28e' : ink);
      rect(x - 1, y - 18, 2, 4, ink);
      // Clipboard and pencil
      rect(x + 6, y - 14, 5, 7, wood);
      rect(x + 6, y - 13, 4, 5, '#fae6b4');
      rect(x + 5, y - (reach ? 12 : 10), 4, 1, gold);
    } else {
      rect(x - 1, y - 20, 6, 3, planting ? '#449369' : gold);
      rect(x - 2, y - 18, 9, 1, planting ? '#9cc765' : '#ffe081');
    }
    rect(x - 3, y - 12, 2, 6, '#474538');
  }

  function truck(x, y) {
    shadow(x - 2, y, 51);
    rect(x, y - 14, 47, 11, ink);
    rect(x + 18, y - 23, 15, 10, ink);
    rect(x + 17, y - 23, 16, 2, '#f7ce81');
    rect(x + 19, y - 21, 12, 7, '#8ebbb7');
    rect(x + 25, y - 21, 2, 7, ink);
    for (let i = 0; i < 8; ++i) rect(x + 32, y - 21 + i, i + 1, 1, '#4a696c');
    rect(x + 2, y - 14, 44, 9, '#d77930');
    rect(x + 1, y - 14, 45, 2, '#ffbe5d');
    rect(x + 1, y - 10, 45, 2, '#f6e2ae');
    rect(x + 44, y - 12, 3, 3, '#fff2b5');
    rect(x - 1, y - 12, 2, 3, '#cc3526');
    for (const dx of [6, 33]) {
      rect(x + dx, y - 8, 8, 9, ink);
      rect(x + dx - 1, y - 6, 10, 5, ink);
      rect(x + dx + 2, y - 6, 4, 5, '#82918a');
      rect(x + dx + 3, y - 4, 2, 2, ink);
    }
    if (frost && !moving) {
      rect(x + 17, y - 25, 16, 2, '#eefaff');
      rect(x + 1, y - 16, 16, 2, '#d3e5f8');
    }
    if (moving) {
      for (let i = 0; i < 7; i++) {
        rect(x - (tick * 3 + i * 8) % 33, y - i, 6, 2, '#f8d9a091');
      }
    }
  }

  function cabin(x) {
    shadow(x - 8, 72, 78);
    rect(x + 46, 27, 7, 20, wood);
    for (let i = 0; i < 9; i++) {
      const drift = (tick + i * 3) % 28;
      rect(x + 46 - Math.floor(drift / 2), 26 - drift, 5 + i % 5, 3, '#faf4de8c');
    }
    rect(x, 39, 62, 33, '#492d22');
    for (let i = 0; i < 9; ++i) rect(x + 1, 43 + i * 3, 60, 2, i % 2 ? wood : '#945a39');
    for (let i = 0; i < 15; ++i) {
      const tile = i % 3 ? '#843726' : '#bd5b38';
      rect(x + 5 - i, 29 + i, 50 + i * 2, 1, frost ? (i < 11 ? '#e7f8ff' : '#abcbec') : tile);
    }
    rect(x - 9, 44, 78, 2, ink);
    if (frost) {
      for (let i = 0; i < 16; i++) rect(x - 6 + i * 5, 44, 2, 1 + i * 3 % 5, '#c3def6');
    }
    rect(x + 25, 51, 12, 21, ink);
    rect(x + 27, 53, 8, 17, '#aa6233');
    rect(x + 33, 61, 2, 2, gold);
    for (const dx of [6, 43]) {
      rect(x + dx, 49, 14, 13, ink);
      rect(x + dx + 2, 51, 10, 9, '#ffd982');
      rect(x + dx + 6, 51, 1, 9, wood);
      rect(x + dx + 1, 55, 12, 1, wood);
    }
  }

  // The treeline persists across deployments in a campaign. The signs
  // and saplings below are tied to completed work, never to elapsed time.
  function fir(x, y, h) {
    shadow(x - 4, y, 10);
    rect(x, y - h, 2, h, wood);
    for (let i = 0; i < h - 2; i++) {
      const r = Math.floor(i * .37) + (i % 4 === 0 ? 1 : 0);
      rect(x - r, y - h + i, r + 1, 1, frost ? '#b5d7e3' : '#76ae58');
      rect(x + 1, y - h + i, r + 1, 1, frost ? '#5e96a5' : '#215e42');
      if (i % 4 === 0) rect(x - r, y - h + i, r + 1, 1, frost ? '#f6fafa' : '#c1df68');
    }
  }
  for (let i = 0; i < Math.min(10, state.regrowth); i++) {
    fir(center + (i % 2 ? 1 : -1) * (76 + Math.floor(i / 2) * 10), 74, 17 + i % 3 * 4);
  }
  // Restoration fills the roadside with wildflowers, then snow-covered
  // seed heads in winter. Keep their positions stable between shifts.
  for (let i = 0; i < Math.min(state.habitat, 36); i++) {
    const x = center + (i % 2 ? 1 : -1) * (38 + (i * 13) % 51);
    const y = 86 + (i * 7) % 10;
    rect(x, y - 4, 1, 4, frost ? '#7199ab' : '#94c151');
    rect(x - 1, y - 4, 3, 2, frost ? '#f1f6ea' : i % 3 ? '#ffdb74' : '#ed95b4');
  }
  if (state.desk) {
    cabin(center - 50);
    ranger(center - 15, 78, 0);
    truck(center + 19, 82);
  } else if (camp) {
    for (let i = 0; i < 26; i++) {
      rect(center - 39 - i, 46 + i, 30 + i * 2, 1, '#dc8b36');
      rect(center - 9 - i, 46 + i, i * 2 + 1, 1, '#ffba5b');
      rect(center - 9 - Math.floor(i / 2), 46 + i, i, 1, ink);
    }
    rect(center + 22, 78, 17, 3, wood);
    for (let i = 0; i < 4; i++) {
      rect(center + 23 + i * 3, 78, 4, -6 - (tick * 3 + i * 4) % 8, i % 2 ? gold : '#ed6322');
    }
    ranger(center + 46, 80, 0);
  } else {
    truck(center - 63, 81);
    for (let i = 0; i < Math.min(state.crew, 4); ++i) ranger(center - 6 + i * 12, 79 + i % 2 * 3, i);
    if (state.role === 'silviculture') {
      const progress = state.planted;
      for (let i = 0; i < Math.ceil(progress * 18); ++i) {
        const x = center - 84 + i * 10;
        fir(x, 90 + i % 2 * 4, 11 + Math.min(3, state.checked) + (i % 3));
      }
      for (let i = 0; i < Math.min(5, state.filled); i++) fir(center - 76 - i * 8, 77, 17);
      for (let i = 0; i < Math.ceil(state.released * 4); i++) fir(center + 51 + i * 9, 73, 19);
      for (let i = 0; i < Math.min(state.surveyed + state.checked, 6); i++) {
        rect(center + 44 + i * 8, 69, 1, 13, wood);
        rect(center + 44 + i * 8, 69, 6, 4, i < state.checked ? '#fff1a2' : '#ff867c');
      }
    } else if (state.visits > 0 && !state.obstruction) {
      rect(center + 59, 60, 3, 20, wood);
      rect(center + 51, 60, 20, 7, ink);
      for (let i = 0; i < 4; i++) rect(center + 69, 60 + i, 1 + i, 7 - 2 * i, ink);
      for (let i = 0; i < Math.min(state.visits, 6); i++) rect(center + 54 + i * 3, 62, 2, 3, gold);
    }
    if (state.obstruction) {
      rect(center + 50, 69, 3, 12, ink);
      rect(center + 72, 69, 3, 12, ink);
      rect(center + 48, 68, 29, 6, '#ffefd1');
      for (let i = 0; i < 4; i++) rect(center + 48 + i * 8, 68, 5, 6, '#da4d27');
    }
  }

  if (rain || snow) {
    for (let i = 0; i < width / 3; ++i) {
      const x = (i * 229 + tick) % width;
      const y = (i * 67 + tick * (rain ? 7 : 2)) % height;
      rect(x, y, snow ? 2 : 1, snow ? 2 : 5, '#d9edffa8');
    }
  }
}

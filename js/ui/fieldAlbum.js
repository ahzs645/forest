import { OPERATING_AREAS } from '../data/operatingAreas.js';

const KEY = 'bcft.album.v1';
const ids = new Set(OPERATING_AREAS.map(area => area.id));
const stamps = {
  'fort-st-john-plateau': ['Moose', 'In summer, moose wade into shallow wetlands to feed on aquatic plants.'],
  'muskwa-foothills': ['Grizzly bear', 'A grizzly’s shoulder hump is powerful muscle used to dig for roots and ground squirrels.'],
  'bulkley-valley': ['Red fox', 'A fox can pinpoint a vole underneath the snow by listening before it pounces.'],
  'fraser-plateau': ['Great horned owl', 'Those “horns” are tufts of feathers. The ears are hidden on the sides of the head.'],
  'skeena-nass': ['Great blue heron', 'A heron folds its neck into an S in flight. A crane flies with its neck extended.'],
  'tahltan-highland': ['Mountain goat', 'Soft pads inside each split hoof grip the rock on steep slopes.'],
  'vancouver-island-coast': ['Bald eagle', 'Young bald eagles spend several years in mottled brown plumage before their heads turn white.'],
  'kootenay-wetbelt': ['Red squirrel', 'A pile of cone scales near a stump often marks a squirrel’s food cache, called a midden.'],
  'okanagan-shuswap-drybelt': ['Mule deer', 'When startled, a mule deer can bound away with all four feet leaving the ground together.']
};

// Both sheets follow the order of the operating areas.
export function atlasPosition(id) {
  const index = OPERATING_AREAS.findIndex(area => area.id === id);
  return `${Math.max(0, index) / (ids.size - 1) * 100}%`;
}

function loadAlbum() {
  try {
    const entries = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(entries)) return new Set(entries.filter(id => ids.has(id)));
  } catch { /* Storage is optional. Keep a session album in memory. */ }
  return new Set();
}

export function postcard(id) {
  const scene = document.createElement('span');
  scene.className = 'postcard';
  scene.style.backgroundPositionY = atlasPosition(id);
  scene.setAttribute('aria-hidden', 'true');
  return scene;
}

function stampIcon(id) {
  const image = document.createElement('span');
  image.className = 'wildlife-stamp';
  image.setAttribute('aria-hidden', 'true');
  image.style.backgroundPositionX = atlasPosition(id);
  return image;
}

export function fieldNote(id, collected) {
  const note = document.createElement('div');
  note.className = 'field-note';
  if (!collected || !stamps[id]) {
    note.textContent = 'Start a job here to collect the postcard and its wildlife stamp.';
    return note;
  }
  const [animal, fact] = stamps[id];
  const text = document.createElement('div');
  const name = document.createElement('strong');
  name.textContent = animal;
  text.append(name, fact);
  note.append(stampIcon(id), text);
  return note;
}

export function createAlbum(ui, button, explore) {
  const visited = loadAlbum();
  let sessionOnly = false;
  const tally = () => { button.querySelector('span').textContent = `${visited.size}/${ids.size}`; };
  tally();

  function open(selectedId) {
    const content = document.createElement('div');
    const note = document.createElement('p');
    note.textContent = visited.size === ids.size
      ? 'Collection complete! You’ve worked in every operating area.'
      : 'Start a job to collect a postcard. Select a stamp to read its wildlife note.';
    if (sessionOnly) note.textContent += ' Storage is unavailable. New cards last until this tab reloads.';
    const grid = document.createElement('div');
    grid.className = 'postcard-grid';
    content.append(note, grid);
    let selected;
    for (const area of OPERATING_AREAS) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'album-card';
      const earned = visited.has(area.id);
      card.dataset.collected = String(earned);
      card.setAttribute('aria-label', `${area.name}, ${earned ? 'collected' : 'unvisited'}`);
      const picture = postcard(area.id);
      if (earned) picture.appendChild(stampIcon(area.id));
      card.append(picture, area.name);
      card.addEventListener('click', () => explore(area, () => open(area.id)));
      grid.appendChild(card);
      if (area.id === selectedId) selected = card;
    }
    ui.showModal({
      title: `Field album · ${visited.size} of ${ids.size}`,
      content,
      actions: [{ label: 'Close album' }]
    });
    selected?.focus();
  }

  button.addEventListener('click', () => open());
  return {
    has: id => visited.has(id),
    collect(id) {
      if (!ids.has(id) || visited.has(id)) return;
      // Merge visits from other tabs before saving. Browsing never writes.
      for (const other of loadAlbum()) visited.add(other);
      visited.add(id);
      tally();
      try {
        localStorage.setItem(KEY, JSON.stringify([...visited]));
      } catch { sessionOnly = true; }
    }
  };
}

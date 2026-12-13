import { displayMode } from '../displayMode.js';
import { OPERATING_AREAS } from '../data/operatingAreas.js';
import { atlasPosition, createAlbum, fieldNote, postcard } from './fieldAlbum.js';

function setupLookout(hub) {
  const seasons = ['Autumn', 'Winter', 'Spring', 'Summer'];
  const button = hub.querySelector('#scenery');
  let index = 0;
  function paint() {
    const name = seasons[index];
    hub.dataset.season = name.toLowerCase();
    button.querySelector('.scenery-name').textContent = name;
    button.setAttribute('aria-label', `${name} lookout. Preview ${seasons[(index + 1) % seasons.length]} scenery`);
  }
  button.addEventListener('click', () => {
    index = (index + 1) % seasons.length;
    paint();
  });
  paint();
}

export function setupDistrictHub(ui) {
  const hub = ui.landingScreen;
  setupLookout(hub);
  const layouts = hub.querySelectorAll('[data-layout]');
  const syncLayout = (mode) => {
    hub.querySelector('#display-name').textContent = {
      classic: 'Terminal', modern: 'Fieldbook', grid: 'ASCII Grid'
    }[mode];
    layouts.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.layout === mode)));
  };
  for (const btn of layouts) {
    btn.addEventListener('click', () => displayMode.setMode(btn.dataset.layout));
  }
  syncLayout(displayMode.mode);
  displayMode.onChange(syncLayout);

  const map = hub.querySelector('#atlas-map');
  const preview = hub.querySelector('#area-preview');
  const counter = hub.querySelector('#atlas-count');
  const count = OPERATING_AREAS.length;
  const digits = value => String(value).padStart(2, '0');
  let index = 0;

  function browse(delta) {
    index = (index + delta + count) % count;
    const area = OPERATING_AREAS[index];
    counter.textContent = `${digits(index + 1)} / ${digits(count)}`;
    map.style.backgroundPositionY = atlasPosition(area.id);
    map.setAttribute('aria-label', `Explore ${area.name}`);
    preview.querySelector('strong').textContent = area.name;
    preview.querySelector('span').textContent = area.dominantTrees.slice(0, 2).join(' · ');
  }
  function explore(area, backToAlbum) {
    const content = document.createElement('div');
    content.className = 'district-notes';
    const info = document.createElement('strong');
    info.textContent = [area.becCode, ...area.dominantTrees].join(' · ');
    const description = document.createElement('p');
    description.textContent = area.zoneSummary;
    content.append(postcard(area.id), info, description, fieldNote(area.id, ui.album.has(area.id)));
    ui.showModal({
      title: area.name,
      content,
      actions: [
        { label: 'Start expedition here', primary: true, onClick: () => {
          ui._preferredAreaId = area.id;
          ui.newGameBtn.click();
        } },
        backToAlbum ? { label: 'Back to album', onClick: backToAlbum } : { label: 'Back to atlas' },
      ]
    });
  }
  hub.querySelector('.atlas .prev').addEventListener('click', () => browse(-1));
  hub.querySelector('.atlas .next').addEventListener('click', () => browse(1));
  ui.album = createAlbum(ui, hub.querySelector('#field-album'), explore);
  const openArea = () => explore(OPERATING_AREAS[index]);
  map.addEventListener('click', openArea);
  preview.addEventListener('click', openArea);
  browse(0);
}

export function navigateMenu(event, hub) {
  const buttons = Array.from(hub.querySelectorAll('.landing-btn:not([hidden])'));
  const index = buttons.indexOf(document.activeElement);
  if (event.key === 'Enter' && document.activeElement === document.body) {
    event.preventDefault();
    buttons[0].click();
  } else if (['ArrowUp', 'ArrowDown'].includes(event.key)) {
    event.preventDefault();
    const start = index < 0 ? 0 : index;
    const direction = event.key === 'ArrowUp' ? -1 : 1;
    buttons[(start + direction + buttons.length) % buttons.length].focus();
  }
}

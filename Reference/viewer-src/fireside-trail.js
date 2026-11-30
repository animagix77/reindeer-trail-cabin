// Progress belongs to this visitor, even when other people share the cabin.
const storageKey = 'reindeer-trail.fireside.v1';
const steps = [
  { action: 'split', hint: 'Find the stump by the overturned boat at the end of the driveway. Pick up the axe and split a round.' },
  { action: 'fuel', hint: 'Take a piece of wood to the backyard. Toss it inside the stone fire ring.' },
  { action: 'sit', hint: 'Walk up to an Adirondack chair around the ring and choose “Sit by the fire”.' }
];
const finished = 'You’ve split the wood, stocked the fire ring and found your seat.';

export function installFiresideTrail(announce) {
  const guide = document.getElementById('tour-guide');
  const list = document.getElementById('trail-steps');
  const note = document.getElementById('trail-note');
  const action = document.getElementById('trail-action');
  const leave = document.getElementById('trail-leave');
  const canvas = document.getElementById('view');
  let progress = -1;
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (saved !== null && /^[0-3]$/.test(saved)) progress = Number(saved);
  } catch { /* Offline and private sessions can still play. */ }

  function refresh() {
    const complete = progress === steps.length;
    const active = progress >= 0 && !complete;
    note.textContent = active ? steps[progress].hint : complete ? finished :
      'Follow the firewood from the splitting stump to a seat in the backyard.';
    list.hidden = progress < 0;
    Array.from(list.children).forEach((item, index) => {
      item.toggleAttribute('data-done', index < progress);
      if (index === progress) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
    action.textContent = active ? 'Continue walking' : complete ? 'Walk it again' : 'Start trail';
    leave.hidden = !active;
  }
  function save(next) {
    progress = next;
    try {
      if (next < 0) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, String(next));
    } catch { /* Keep progress in memory. */ }
    refresh();
  }
  action.addEventListener('click', () => {
    if (progress < 0 || progress === steps.length) save(0);
    guide.close();
    canvas.focus({preventScroll: true});
    announce(steps[progress].hint);
  });
  leave.addEventListener('click', () => {
    save(-1);
    action.focus();
  });
  refresh();
  return {
    record(event) {
      if (steps[progress]?.action !== event) return;
      save(progress + 1);
      announce(progress === steps.length ? 'Fireside trail complete. '+finished :
        progress+' of '+steps.length+' complete. '+steps[progress].hint);
    }
  };
}

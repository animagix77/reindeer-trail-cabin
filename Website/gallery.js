(() => {
  const nav = document.querySelector('.mobile-nav');
  nav.addEventListener('click', event => {
    if (event.target.closest('a')) nav.open = false;
  });
  document.addEventListener('click', event => {
    if (nav.open && !nav.contains(event.target)) nav.open = false;
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.open) {
      nav.open = false;
      nav.querySelector('summary').focus();
    }
  });

  const photos = window.cabinPhotoGallery;
  if (!Array.isArray(photos) || !photos.length) return;

  const home = document.querySelector('#slide-home');
  const slides = home.querySelector('.cabin-slides');
  const image = slides.querySelector('#slide-image');
  const preview = slides.querySelector('.photo-preview');
  const nextImage = preview.querySelector('img');
  const caption = slides.querySelector('#slide-caption');
  const counter = slides.querySelector('#slide-count');
  const play = slides.querySelector('[data-play]');
  const expand = document.querySelector('.expand-slides');
  const dialog = document.querySelector('#lightbox');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let index = 0;
  let playing = !reduced.matches && 'IntersectionObserver' in window;
  let visible = false;
  let timer;

  let revision = 0;
  let decoding = false;
  async function show(next) {
    clearTimeout(timer);
    const request = ++revision;
    const direction = next < index ? -1 : 1;
    index = (next + photos.length) % photos.length;
    const photo = photos[index];
    const following = photos[(index + 1) % photos.length];
    if (request > 1) {
      decoding = true;
      // Keep the previous frame in place until its replacement is ready.
      const incoming = new Image();
      incoming.src = photo.src;
      try { await incoming.decode(); } catch { /* allow native fallback */ }
      if (request !== revision) return;
    }
    decoding = false;
    slides.classList.add('has-preview');
    slides.classList.toggle('portrait', photo.height > photo.width);
    image.alt = photo.alt;
    image.width = photo.width;
    image.height = photo.height;
    image.src = photo.src;
    nextImage.src = following.src;
    preview.hidden = false;
    preview.setAttribute('aria-label', 'Next photograph, ' + following.title);
    preview.querySelector('.next-note').textContent = following.note || '';
    if (request > 1 && !reduced.matches && image.animate) {
      for (const el of [image, nextImage]) {
        el.getAnimations().forEach(animation => animation.cancel());
        el.animate([
          {transform: 'translateX(' + direction * 2 + '%) scale(1.06)', opacity: .64},
          {transform: 'none', opacity: 1}
        ], {duration: 650, easing: 'cubic-bezier(.18,.72,.2,1)'});
      }
    }
    caption.textContent = photo.title;
    if (photo.note) {
      const note = document.createElement('small');
      note.textContent = photo.note;
      caption.append(' ', note);
    }
    counter.textContent = String(index + 1).padStart(2, '0') + ' / ' + photos.length;
    schedule();
  }

  function schedule() {
    clearTimeout(timer);
    if (playing && !decoding && !document.hidden && (visible || dialog.open) && image.complete) {
      timer = setTimeout(() => show(index + 1), 6500);
    }
  }

  function setPlaying(value) {
    playing = value;
    play.textContent = value ? 'Pause slideshow' : 'Play slideshow';
    caption.setAttribute('aria-live', value ? 'off' : 'polite');
    schedule();
  }

  function step(direction) {
    setPlaying(false);
    show(index + direction);
  }

  preview.addEventListener('click', () => step(1));
  slides.querySelector('[data-prev]').addEventListener('click', () => step(-1));
  slides.querySelector('[data-next]').addEventListener('click', () => step(1));
  play.addEventListener('click', () => setPlaying(!playing));
  function arrowKey(event) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      step(event.key === 'ArrowLeft' ? -1 : 1);
    }
  }
  home.addEventListener('keydown', arrowKey);
  slides.addEventListener('focusin', event => {
    if (event.target.matches(':focus-visible')) setPlaying(false);
  });

  let start, swiped = false;
  image.addEventListener('touchstart', event => {
    swiped = event.touches.length > 1;
    start = event.touches.length === 1 ? event.touches[0] : null;
  }, {passive:true});
  image.addEventListener('touchcancel', () => { start = null; });
  image.addEventListener('touchend', event => {
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.clientX;
    const dy = event.changedTouches[0].clientY - start.clientY;
    swiped = Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy);
    if (swiped) step(dx < 0 ? 1 : -1);
    start = null;
  }, {passive:true});

  if (dialog.showModal) {
    expand.hidden = false;
    function openSlideshow() {
      setPlaying(false);
      home.style.height = home.offsetHeight + 'px';
      dialog.querySelector('.viewer').append(slides);
      dialog.showModal();
      document.body.classList.add('viewing');
      dialog.querySelector('[data-close]').focus();
    }
    expand.addEventListener('click', openSlideshow);
    image.addEventListener('pointerdown', () => { swiped = false; });
    image.addEventListener('click', () => { if (!swiped && !dialog.open) openSlideshow(); });
    dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('keydown', arrowKey);
    dialog.addEventListener('close', () => {
      setPlaying(false);
      home.append(slides);
      home.style.removeProperty('height');
      document.body.classList.remove('viewing');
      expand.focus({preventScroll:true});
    });
  }

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= .35;
      schedule();
    }, {threshold: .35}).observe(home);
  } else {
    visible = true;
  }
  image.addEventListener('load', schedule);
  image.addEventListener('error', schedule);
  document.addEventListener('visibilitychange', schedule);
  reduced.addEventListener('change', () => {
    if (!reduced.matches) return;
    setPlaying(false);
    for (const el of [image, nextImage]) el.getAnimations?.().forEach(animation => animation.cancel());
  });
  slides.querySelector('.slide-controls').hidden = false;
  show(0);
  setPlaying(playing);
})();

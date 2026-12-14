(() => {
  const art = document.querySelector('.blueprint-art');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const print = matchMedia('print');
  const clamp = value => Math.max(0, Math.min(1, value));
  const between = (value, from, to) => clamp((value - from) / (to - from));
  const buildDuration = 3200;
  let drawing;
  let frame = 0;
  let startedAt;
  let lastProgress = -1;

  function prepareDrawing(svg) {
    const lines = ['survey', 'plan', 'frame'].map(name => {
      const group = svg.querySelector('.' + name);
      const paths = [...group.querySelectorAll('path')];
      for (const path of paths) path.style.strokeDasharray = '1 1';
      return {group, paths, previous: -1};
    });

    // Each material is painted from the footing up. Normalized clip coordinates
    // follow each layer's bounds, including the pitched roof and porch railings.
    const defs = svg.querySelector('defs');
    const coats = [...svg.querySelectorAll('.finish > [data-build], .finish > #woodland')].map(group => {
      const layer = group.dataset.build || group.id;
      const clip = svg.ownerDocument.createElementNS(svg.namespaceURI, 'clipPath');
      const edge = svg.ownerDocument.createElementNS(svg.namespaceURI, 'polygon');
      clip.id = 'build-reveal-' + layer;
      clip.setAttribute('clipPathUnits', 'objectBoundingBox');
      edge.setAttribute('points', '-.1,0 1.1,-.12 1.1,1.3 -.1,1.3');
      clip.append(edge);
      defs.append(clip);
      return {group, layer, edge, clip, previous: -1};
    });
    return {lines, coats};
  }

  function drawLines(layer, amount, opacity) {
    layer.group.style.opacity = opacity;
    if (amount === layer.previous) return;
    layer.previous = amount;
    layer.paths.forEach((path, index) => {
      const delay = .44 * index / Math.max(1, layer.paths.length - 1);
      const length = between(amount, delay, delay + .56);
      path.style.strokeDashoffset = 1 - length;
    });
  }

  function paint(coat, amount) {
    if (amount === coat.previous) return;
    coat.previous = amount;
    coat.group.style.opacity = Math.min(1, amount * 6);
    if (amount === 1) {
      coat.group.removeAttribute('clip-path');
    } else {
      coat.edge.setAttribute('transform', 'translate(0 ' + (1.2 - 1.26 * amount) + ')');
      coat.group.setAttribute('clip-path', 'url(#' + coat.clip.id + ')');
    }
  }

  function render(p) {
    if (p === lastProgress) return;
    lastProgress = p;
    const [survey, plan, studs] = drawing.lines;
    drawLines(survey, .45 + .55 * between(p, 0, .15), .8 * (1 - between(p, .58, .96)));
    drawLines(plan, .14 + .86 * between(p, 0, .29), 1 - between(p, .52, .81));
    drawLines(studs, between(p, .18, .59), 1 - between(p, .61, .92));
    const spans = {base: [.47, .65], walls: [.55, .81], roof: [.68, .89], woodland: [.80, .98], details: [.76, 1]};
    for (const coat of drawing.coats) paint(coat, between(p, ...spans[coat.layer]));
  }

  function animate(now) {
    const rect = art.getBoundingClientRect();
    // Let fast readers finish the drawing before it leaves the viewport.
    const progress = Math.max(lastProgress, clamp((now - startedAt) / buildDuration),
      between(rect.top + rect.height * .5, innerHeight * .59, innerHeight * .18));
    render(progress);
    frame = progress < 1 ? requestAnimationFrame(animate) : 0;
  }

  // Let the visitor see most of the sheet before drawing its first line.
  const readingMargin = '0px 0px -' + Math.round(Math.min(80, innerHeight * .1)) + 'px 0px';
  const artThresholds = [.35, .15, .05];
  const entryObserver = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    if (startedAt !== undefined || lastProgress === 1) return;
    if (!entries.some(entry => {
      const available = (entry.rootBounds?.height ?? innerHeight) / Math.max(1, entry.boundingClientRect.height);
      const threshold = artThresholds.find(ratio => ratio <= available) ?? .05;
      return entry.isIntersecting && entry.intersectionRatio >= threshold;
    })) return;
    entryObserver.disconnect();
    startedAt = performance.now();
    frame = requestAnimationFrame(animate);
  }, {threshold: artThresholds, rootMargin: readingMargin}) : null;

  function finish() {
    if (!drawing) return;
    entryObserver?.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    render(1);
  }

  function loadArt() {
    let svg;
    try { svg = art.contentDocument?.documentElement; } catch { return; }
    // For file previews and unavailable SVG scripting the object keeps its static finish.
    if (svg?.localName !== 'svg' || !svg.querySelector('.frame') || svg === drawing?.svg) return;
    drawing = {...prepareDrawing(svg), svg};
    const progress = Math.max(0, lastProgress);
    lastProgress = -1;
    if (motion.matches || print.matches || !entryObserver || progress === 1) {
      finish();
    } else {
      render(progress);
      if (startedAt === undefined) entryObserver.observe(art);
    }
  }

  art.addEventListener('load', loadArt);
  loadArt();
  motion.addEventListener('change', event => { if (event.matches) finish(); });
  print.addEventListener('change', event => { if (event.matches) finish(); });

  const hero = document.querySelector('.hero');
  const story = document.querySelector('.cabin-details');
  const landscape = story.querySelector('.story-landscape');
  const articles = [...story.querySelectorAll('article')];
  const photos = articles.map(article => article.querySelector('img'));
  const deck = document.querySelector('.tour-panel');
  const wide = matchMedia('(min-width: 48rem) and (min-height: 34rem)');
  const ease = t => t * t * (3 - 2 * t);
  let tracking = false;
  let scheduled = 0;

  // One layout read pass per scroll frame. The image curtain follows the
  // boundary between two paragraphs in either direction, with no scroll lock.
  function update() {
    scheduled = 0;
    const vh = innerHeight;
    const cover = hero.getBoundingClientRect();
    const walk = deck.getBoundingClientRect();
    const scenes = tracking ? articles.map(article => article.getBoundingClientRect()) : [];
    const exit = clamp(-cover.top / cover.height);
    const sweep = between(vh - walk.top, 0, vh + walk.height);
    hero.style.setProperty('--hero-shift', (exit * 24).toFixed(2) + '%');
    hero.style.setProperty('--hero-scale', 1 + exit * .088);
    hero.style.setProperty('--letter-shift', (exit * -5).toFixed(2) + '%');
    deck.style.setProperty('--inset', (8 * (1 - ease(between(walk.top, vh, vh * .34)))) + '%');
    deck.style.setProperty('--deck-shift', (sweep * 12 - 6) + '%');

    if (!tracking) return;
    for (const [i, scene] of scenes.entries()) {
      if (i) {
        const reveal = ease(between(scene.top, vh * .72, vh * .28));
        photos[i].style.clipPath = 'inset(' + (100 - reveal * 100) + '% 0 0)';
      }
      const progress = between(scene.top, vh, -scene.height);
      photos[i].style.transform = 'translateY(' + (progress * 9 - 4.5) + '%) scale(1.10)';
    }
  }

  function requestUpdate() {
    if (!scheduled) scheduled = requestAnimationFrame(update);
  }

  function configure() {
    cancelAnimationFrame(scheduled);
    scheduled = 0;
    const active = !motion.matches && !print.matches;
    tracking = active && wide.matches;
    story.classList.toggle('tracking', tracking);
    for (const [i, photo] of photos.entries()) {
      if (tracking) landscape.append(photo);
      else {
        articles[i].prepend(photo);
        photo.style.removeProperty('clip-path');
        photo.style.removeProperty('transform');
      }
    }
    window.removeEventListener('scroll', requestUpdate);
    window.removeEventListener('resize', requestUpdate);
    if (active) {
      window.addEventListener('scroll', requestUpdate, {passive:true});
      window.addEventListener('resize', requestUpdate);
      update();
    } else {
      for (const name of ['--hero-shift','--hero-scale','--letter-shift']) hero.style.removeProperty(name);
      for (const name of ['--inset','--deck-shift']) deck.style.removeProperty(name);
    }
  }
  for (const media of [wide, motion, print]) media.addEventListener('change', configure);
  configure();
  document.fonts?.ready.then(() => { if (!motion.matches && !print.matches) requestUpdate(); });

  // A short, one-time typesetting entrance. Copy remains readable even if
  // intersection events never arrive, including on a restored back scroll.
  if (!('IntersectionObserver' in window) || !Element.prototype.animate) return;
  const entrances = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      entrances.unobserve(target);
      if (motion.matches || print.matches) continue;
      const line = target.matches('.heading-line');
      const animation = target.animate([
        {opacity: line ? .42 : .72, transform: 'translateY(' + (line ? '.32em' : '16px') + ')'},
        {opacity: 1, transform: 'none'}
      ], {duration: line ? 950 : 720, delay: line && target.matches(':last-child') ? 105 : 0,
        easing:'cubic-bezier(.2,.72,.19,1)', fill:'backwards'});
      const cancel = () => animation.cancel();
      motion.addEventListener('change', cancel, {once:true});
      animation.finished.catch(() => {}).finally(() => motion.removeEventListener('change', cancel));
    }
  });
  document.querySelectorAll('.heading-line, .section-top h2, .facts li, .story-scenes h3, .reviews-score, #review-stays-title, .contact-intro h2')
    .forEach(item => entrances.observe(item));
})();

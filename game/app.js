/* Lullock — the tide-pool moon puzzle.
 * One slow session: 12 moon-glass tiles around a central moon, placed in
 * waxing order clockwise from the top. Every 3 correct tiles the scene dims
 * one step and the pad quiets a little. All 12 placed: a slow breathing cue.
 * No score, no timer, no fail state. No network, no libraries. */
(function () {
  'use strict';

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var moodEl = document.getElementById('mood');
  var hintEl = document.getElementById('hint');
  var breathEl = document.getElementById('breath');
  var breathCountEl = document.getElementById('breath-count');
  var endingEl = document.getElementById('ending');
  var againBtn = document.getElementById('again');
  var soundBtn = document.getElementById('sound');
  var statusEl = document.getElementById('status');

  var MOODS = ['dusk \u2026', 'evening \u2026', 'nightfall \u2026', 'deep night \u2026', 'almost asleep \u2026'];
  /* Sky palettes, one per dim step: indigo dusk down to near-black night. */
  var SKIES = [
    { top: '#2c3766', mid: '#232c52', bot: '#1a2340', star: 26, moon: 0.82 },
    { top: '#232c55', mid: '#1b2347', bot: '#141c36', star: 55, moon: 0.88 },
    { top: '#1a2247', mid: '#141b3a', bot: '#0f152c', star: 95, moon: 0.94 },
    { top: '#121832', mid: '#0e1428', bot: '#0a0f20', star: 140, moon: 0.98 },
    { top: '#0b0f22', mid: '#090d1c', bot: '#060913', star: 190, moon: 1.0 }
  ];
  var PENTATONIC = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

  var W = 1280, H = 720, DPR = 1;
  var tiles = [];
  var lockedCount = 0;
  var dimStep = 0;
  var dimValue = 0; /* smooth 0..4, eases toward dimStep over ~1.5s */
  var selected = null;
  var dragging = null;
  var dragX = 0, dragY = 0, dragMoved = 0;
  var breathing = false;
  var breathDone = false;
  var breathPhase = 'in';
  var breathT = 0; /* seconds into the current breath phase */
  var breathRound = 0; /* 0..2, three slow breaths */
  var halo = 0; /* 0..1, halo size for the breathing cue */
  var audio = null;
  var soundOn = true;
  var interacted = false;

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function slotPos(slot) {
    var cx = W / 2, cy = H * 0.46;
    var r = Math.min(W, H) * 0.30;
    var a = -Math.PI / 2 + slot * (Math.PI * 2 / 12);
    return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r };
  }

  function moonRadius() { return Math.min(W, H) * 0.155; }
  function tileRadius() { return Math.min(W, H) * 0.052; }

  function shuffle(arr, rand) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  /* Build a fresh ring: phases 0..11 shuffled around the 12 slots. */
  function buildRing(seed) {
    var rand = mulberry32(seed == null ? (Date.now() % 2147483647) : seed);
    var order = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], rand);
    tiles = order.map(function (phase, slot) {
      var p = slotPos(slot);
      return { phase: phase, slot: slot, locked: false, x: p.x, y: p.y, tx: p.x, ty: p.y, glow: 0 };
    });
    lockedCount = 0; dimStep = 0; dimValue = 0;
    selected = null; dragging = null;
    breathing = false; breathDone = false; breathRound = 0; halo = 0;
    breathEl.hidden = true; breathCountEl.hidden = true; endingEl.hidden = true;
    moodEl.hidden = false;
    hintEl.style.opacity = '1';
    updateMood();
  }

  function updateMood() {
    moodEl.textContent = MOODS[dimStep];
    statusEl.textContent = lockedCount + ' of 12 moon tiles placed. ' + MOODS[dimStep];
  }

  function dimStepFor(locked) {
    return Math.min(4, Math.floor(locked / 3));
  }

  /* --- audio: a soft pad that starts after the first touch, quiet chimes --- */
  function ensureAudio() {
    if (audio || !soundOn) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ac = new AC();
      var gain = ac.createGain();
      gain.gain.value = 0.0;
      var filter = ac.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 620; filter.Q.value = 0.4;
      filter.connect(gain); gain.connect(ac.destination);
      var o1 = ac.createOscillator(); o1.type = 'sine'; o1.frequency.value = 110;
      var o2 = ac.createOscillator(); o2.type = 'sine'; o2.frequency.value = 110 * 1.005;
      var o3 = ac.createOscillator(); o3.type = 'sine'; o3.frequency.value = 164.81;
      var g3 = ac.createGain(); g3.gain.value = 0.35;
      o1.connect(filter); o2.connect(filter); o3.connect(g3); g3.connect(filter);
      o1.start(); o2.start(); o3.start();
      gain.gain.linearRampToValueAtTime(padVolume(), ac.currentTime + 2.5);
      audio = { ac: ac, gain: gain };
    } catch (e) { audio = null; }
  }

  function padVolume() {
    return 0.045 * (1 - dimStep * 0.13);
  }

  function updatePadVolume() {
    if (!audio) return;
    audio.gain.gain.linearRampToValueAtTime(soundOn ? padVolume() : 0, audio.ac.currentTime + 1.5);
  }

  function softChime() {
    if (!audio || !soundOn) return;
    try {
      var ac = audio.ac;
      var note = PENTATONIC[Math.min(PENTATONIC.length - 1, lockedCount - 1)];
      var o = ac.createOscillator(); o.type = 'sine'; o.frequency.value = note;
      var g = ac.createGain();
      g.gain.setValueAtTime(0.0001, ac.currentTime);
      g.gain.exponentialRampToValueAtTime(0.09, ac.currentTime + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 2.2);
      o.connect(g); g.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + 2.3);
    } catch (e) { /* silence is fine; never break the game for audio */ }
  }

  /* --- placement --- */
  function tileAt(x, y) {
    var r = tileRadius() + 8;
    for (var i = tiles.length - 1; i >= 0; i--) {
      var t = tiles[i];
      var dx = x - t.x, dy = y - t.y;
      if (dx * dx + dy * dy <= r * r) return t;
    }
    return null;
  }

  function nearestSlot(x, y) {
    var best = -1, bestD = 78 * 78;
    for (var s = 0; s < 12; s++) {
      var p = slotPos(s);
      var dx = x - p.x, dy = y - p.y, d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = s; }
    }
    return best;
  }

  function occupant(slot) {
    for (var i = 0; i < tiles.length; i++) {
      if (tiles[i].slot === slot && !tiles[i].locked) return tiles[i];
    }
    return null;
  }

  function placeTile(tile, slot) {
    var home = slotPos(tile.slot);
    if (slot === tile.phase) {
      /* Correct slot: the tile sitting there (if any) slides into our old slot. */
      var sitting = occupant(slot);
      if (sitting && sitting !== tile) {
        sitting.slot = tile.slot;
        sitting.tx = home.x; sitting.ty = home.y;
      }
      /* Correct slot: lock it, glow, chime, dim one step per 3 tiles. */
      tile.slot = slot; tile.locked = true; tile.glow = 1;
      tile.tx = slotPos(slot).x; tile.ty = slotPos(slot).y;
      lockedCount++;
      dimStep = dimStepFor(lockedCount);
      updateMood(); updatePadVolume(); softChime();
      if (lockedCount === 12) setTimeout(startBreathing, 900);
      return true;
    }
    var other = occupant(slot);
    if (other && other !== tile) {
      /* Swap: the other tile slides gently into this tile's old slot. */
      other.slot = tile.slot;
      other.tx = home.x; other.ty = home.y;
    }
    tile.slot = slot;
    tile.tx = slotPos(slot).x; tile.ty = slotPos(slot).y;
    return false;
  }

  function startBreathing() {
    if (breathing) return;
    breathing = true;
    breathPhase = 'in'; breathT = 0; breathRound = 0;
    breathEl.hidden = false; breathCountEl.hidden = false;
    moodEl.hidden = true;
    breathEl.textContent = 'breathe in';
    hintEl.style.opacity = '0';
  }

  function finishBreathing() {
    breathing = false; breathDone = true;
    breathEl.hidden = true; breathCountEl.hidden = true;
    endingEl.hidden = false;
    statusEl.textContent = 'Goodnight. All twelve moon tiles placed.';
  }

  /* Breathing clock: in 4s, hold 2s, out 6s — about 12s a breath, three breaths. */
  function tickBreathing(dt) {
    if (!breathing) return;
    breathT += dt;
    var dur = breathPhase === 'in' ? 4 : breathPhase === 'hold' ? 2 : 6;
    if (breathPhase === 'in') halo = Math.min(1, breathT / 4);
    if (breathPhase === 'out') halo = Math.max(0, 1 - breathT / 6);
    if (breathT >= dur) {
      breathT = 0;
      if (breathPhase === 'in') { breathPhase = 'hold'; breathEl.textContent = 'hold'; }
      else if (breathPhase === 'hold') { breathPhase = 'out'; breathEl.textContent = 'breathe out'; }
      else {
        breathRound++;
        if (breathRound >= 3) { finishBreathing(); return; }
        breathPhase = 'in'; breathEl.textContent = 'breathe in';
      }
    }
    var total = breathPhase === 'in' ? 4 : breathPhase === 'hold' ? 2 : 6;
    var n = Math.max(1, Math.ceil(total - breathT));
    breathCountEl.textContent = breathPhase === 'hold' ? 'hold · · ·' : String(n);
  }

  /* --- drawing --- */
  function hexLerp(a, b, t) {
    var pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    var r = Math.round(((pa >> 16) & 255) + (((pb >> 16) & 255) - ((pa >> 16) & 255)) * t);
    var g = Math.round(((pa >> 8) & 255) + (((pb >> 8) & 255) - ((pa >> 8) & 255)) * t);
    var bl = Math.round((pa & 255) + ((pb & 255) - (pa & 255)) * t);
    return 'rgb(' + r + ',' + g + ',' + bl + ')';
  }

  function skyColor(key) {
    var i = Math.min(3, Math.floor(dimValue));
    var f = dimValue - i;
    var a = SKIES[i][key], b = SKIES[Math.min(4, i + 1)][key];
    return typeof a === 'string' ? hexLerp(a, b, f) : a + (b - a) * f;
  }

  function drawStars(rand) {
    var count = Math.round(skyColor('star'));
    ctx.save();
    for (var i = 0; i < count; i++) {
      var x = rand() * W, y = rand() * H * 0.85, r = 0.6 + rand() * 1.3;
      var tw = 0.35 + 0.65 * Math.abs(Math.sin(i * 1.7 + performance.now() / 2400));
      ctx.globalAlpha = tw * (0.35 + dimValue * 0.14);
      ctx.fillStyle = '#e8ecff';
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  /* Draw one moon phase disc: pale lit part, dark shadow part. */
  function drawMoon(ctx2, x, y, r, phase) {
    ctx2.save();
    ctx2.beginPath(); ctx2.arc(x, y, r, 0, Math.PI * 2); ctx2.clip();
    ctx2.fillStyle = '#f4ecd4'; ctx2.fillRect(x - r, y - r, r * 2, r * 2);
    /* phase 0 = new (dark), 5..6 = full, 11 = back to new. */
    var lit = phase <= 6 ? phase / 6 : (12 - phase) / 6;
    var darkW = r * 2 * (1 - lit);
    ctx2.fillStyle = 'rgba(24, 30, 58, 0.92)';
    if (phase <= 6) ctx2.fillRect(x + r - darkW, y - r, darkW, r * 2);
    else ctx2.fillRect(x - r, y - r, darkW, r * 2);
    ctx2.restore();
  }

  function drawTile(t) {
    var r = tileRadius();
    ctx.save();
    ctx.translate(t.x, t.y);
    if (t.locked) {
      ctx.shadowColor = 'rgba(244, 236, 212, 0.9)';
      ctx.shadowBlur = 18 + t.glow * 14;
    } else if (selected === t) {
      ctx.shadowColor = 'rgba(180, 200, 255, 0.9)';
      ctx.shadowBlur = 16;
    }
    var grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
    grad.addColorStop(0, 'rgba(148, 168, 214, 0.95)');
    grad.addColorStop(1, 'rgba(74, 88, 138, 0.95)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = t.locked ? 'rgba(244, 236, 212, 0.95)' : 'rgba(220, 226, 255, 0.55)';
    ctx.lineWidth = t.locked ? 2.5 : 1.5;
    ctx.stroke();
    drawMoon(ctx, 0, 0, r * 0.62, t.phase);
    ctx.restore();
  }

  function drawMoonFace(cx, cy, r) {
    var glow = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 2.1);
    var a = 0.16 + skyColor('moon') * 0.22;
    glow.addColorStop(0, 'rgba(244, 236, 212, ' + a.toFixed(3) + ')');
    glow.addColorStop(1, 'rgba(244, 236, 212, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, cy, r * 2.1, 0, Math.PI * 2); ctx.fill();
    drawMoon(ctx, cx, cy, r, 6);
    ctx.fillStyle = 'rgba(190, 180, 150, 0.35)';
    ctx.beginPath(); ctx.arc(cx - r * 0.3, cy - r * 0.15, r * 0.13, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + r * 0.25, cy + r * 0.3, r * 0.09, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(cx + r * 0.35, cy - r * 0.35, r * 0.06, 0, Math.PI * 2); ctx.fill();
  }

  function draw(dt) {
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, skyColor('top'));
    grad.addColorStop(0.55, skyColor('mid'));
    grad.addColorStop(1, skyColor('bot'));
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

    var starRand = mulberry32(42);
    drawStars(starRand);

    var cx = W / 2, cy = H * 0.52, mr = moonRadius();
    /* Breathing halo: a slow ring that grows on "in" and shrinks on "out". */
    if (breathing || breathDone) {
      var hr = mr * (1.35 + halo * 0.85);
      var haloGrad = ctx.createRadialGradient(cx, cy, mr * 0.9, cx, cy, hr);
      haloGrad.addColorStop(0, 'rgba(244, 236, 212, 0)');
      haloGrad.addColorStop(0.75, 'rgba(244, 236, 212, ' + (0.10 + halo * 0.22).toFixed(3) + ')');
      haloGrad.addColorStop(1, 'rgba(244, 236, 212, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath(); ctx.arc(cx, cy, hr, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(244, 236, 212, ' + (0.25 + halo * 0.45).toFixed(3) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, hr, 0, Math.PI * 2); ctx.stroke();
    }

    drawMoonFace(cx, cy, mr);

    /* Faint slot guides, so the ring reads even where a tile is being dragged. */
    ctx.save();
    ctx.strokeStyle = 'rgba(220, 226, 255, 0.20)';
    ctx.lineWidth = 1;
    for (var s = 0; s < 12; s++) {
      var p = slotPos(s);
      ctx.beginPath(); ctx.arc(p.x, p.y, tileRadius() + 4, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.restore();

    /* Tiles ease toward their targets; the dragged tile follows the pointer. */
    for (var i = 0; i < tiles.length; i++) {
      var t = tiles[i];
      if (breathing || breathDone) t.glow = Math.max(0, t.glow - dt * 0.4);
      else if (t.locked) t.glow = Math.max(0.35, t.glow - dt * 0.25);
      if (dragging === t) { t.x = dragX; t.y = dragY; continue; }
      var k = 1 - Math.pow(0.0015, dt); /* ~1.5s gentle slide */
      t.x += (t.tx - t.x) * k;
      t.y += (t.ty - t.y) * k;
    }
    var fade = (breathing || breathDone) ? 0 : 1;
    for (var j = 0; j < tiles.length; j++) {
      if (dragging === tiles[j]) continue;
      ctx.globalAlpha = fade;
      drawTile(tiles[j]);
    }
    ctx.globalAlpha = 1;
    if (dragging) drawTile(dragging);
  }

  /* --- input: drag, or click two tiles to swap --- */
  function pointerPos(e) {
    var rect = canvas.getBoundingClientRect();
    return { x: (e.clientX - rect.left) * (W / rect.width), y: (e.clientY - rect.top) * (H / rect.height) };
  }

  canvas.addEventListener('pointerdown', function (e) {
    if (breathing || breathDone) return;
    if (!interacted) { interacted = true; ensureAudio(); }
    else ensureAudio();
    var p = pointerPos(e);
    var t = tileAt(p.x, p.y);
    if (!t || t.locked) { selected = null; return; }
    dragging = t; dragX = p.x; dragY = p.y; dragMoved = 0;
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var p = pointerPos(e);
    dragMoved += Math.abs(p.x - dragX) + Math.abs(p.y - dragY);
    dragX = p.x; dragY = p.y;
  });

  canvas.addEventListener('pointerup', function (e) {
    if (!dragging) return;
    var t = dragging; dragging = null;
    var p = pointerPos(e);
    if (dragMoved < 8) {
      /* A tap: select, or swap with the already-selected tile. */
      if (selected && selected !== t && !selected.locked) {
        var aSlot = selected.slot, bSlot = t.slot;
        selected.slot = bSlot; t.slot = aSlot;
        var pa = slotPos(bSlot), pb = slotPos(aSlot);
        selected.tx = pa.x; selected.ty = pa.y;
        t.tx = pb.x; t.ty = pb.y;
        selected = null;
      } else {
        selected = t;
      }
      var home = slotPos(t.slot);
      t.tx = home.x; t.ty = home.y;
      return;
    }
    selected = null;
    var slot = nearestSlot(p.x, p.y);
    if (slot === -1 || slot === t.slot) {
      var h = slotPos(t.slot); t.tx = h.x; t.ty = h.y;
      return;
    }
    placeTile(t, slot);
  });

  canvas.addEventListener('pointercancel', function () {
    if (!dragging) return;
    var t = dragging; dragging = null;
    var h = slotPos(t.slot); t.tx = h.x; t.ty = h.y;
  });

  soundBtn.addEventListener('click', function () {
    soundOn = !soundOn;
    soundBtn.textContent = soundOn ? 'sound · on' : 'sound · off';
    if (soundOn) ensureAudio();
    updatePadVolume();
  });

  againBtn.addEventListener('click', function () { buildRing(); });

  /* --- staged screenshot states (?shot=start|play|night|breathing) --- */
  function applyShot(shot) {
    if (!shot) return;
    if (shot === 'start') { buildRing(7); return; }
    if (shot === 'play') {
      buildRing(7);
      for (var i = 0; i < 6; i++) placeTileSilent(i);
      dimStep = 2; dimValue = 2; updateMood();
      return;
    }
    if (shot === 'night') {
      buildRing(7);
      for (var k = 0; k < 12; k++) placeTileSilent(k);
      dimStep = 4; dimValue = 4; updateMood();
      return;
    }
    if (shot === 'breathing') {
      buildRing(7);
      for (var m = 0; m < 12; m++) placeTileSilent(m);
      dimStep = 4; dimValue = 4; updateMood();
      breathing = true; breathPhase = 'in'; breathT = 0.5; breathRound = 0; halo = 0.5;
      breathEl.hidden = false; breathCountEl.hidden = false;
      moodEl.hidden = true;
      breathEl.textContent = 'breathe in'; breathCountEl.textContent = '2';
      hintEl.style.opacity = '0';
    }
  }

  /* Lock a phase into its correct slot instantly (staged shots only). */
  function placeTileSilent(phase) {
    for (var i = 0; i < tiles.length; i++) {
      if (tiles[i].phase === phase) {
        var t = tiles[i];
        var sitting = occupant(phase);
        if (sitting && sitting !== t) {
          /* The tile sitting in this slot takes the locked tile's old slot. */
          sitting.slot = t.slot;
          var sp = slotPos(t.slot);
          sitting.x = sp.x; sitting.y = sp.y; sitting.tx = sp.x; sitting.ty = sp.y;
        }
        t.slot = phase; t.locked = true; t.glow = 0.7;
        var p = slotPos(phase);
        t.x = p.x; t.y = p.y; t.tx = p.x; t.ty = p.y;
        lockedCount++;
      }
    }
  }

  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = canvas.clientWidth || window.innerWidth;
    H = canvas.clientHeight || window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    /* Keep tiles on their slots after a resize. */
    for (var i = 0; i < tiles.length; i++) {
      var p = slotPos(tiles[i].slot);
      if (!dragging || dragging !== tiles[i]) { tiles[i].tx = p.x; tiles[i].ty = p.y; }
    }
  }

  window.addEventListener('resize', resize);

  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    /* Dim eases toward its step: about 1.5s per step, never a jump. */
    var target = dimStep;
    var diff = target - dimValue;
    if (Math.abs(diff) > 0.001) {
      var step = Math.sign(diff) * dt / 1.5;
      dimValue += Math.abs(step) >= Math.abs(diff) ? diff : step;
    }
    tickBreathing(dt);
    draw(dt);
    requestAnimationFrame(frame);
  }

  /* Boot: normal play shuffles; ?shot= renders a fixed staged state. */
  var params = new URLSearchParams(window.location.search);
  var shot = params.get('shot');
  buildRing(shot ? 7 : undefined);
  applyShot(shot);
  resize();
  requestAnimationFrame(frame);

  window.__lullock = {
    state: function () {
      return { locked: lockedCount, dim: dimStep, breathing: breathing, done: breathDone, halo: halo };
    },
    placeTile: placeTile,
    startBreathing: startBreathing,
    tiles: tiles
  };
})();

/* Deterministic timeline renderer. No requestAnimationFrame and no wall-clock randomness. */
(() => {
  'use strict';

  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d', { alpha: false });
  const errorEl = document.getElementById('boot-error');
  const DESIGN_W = 1440;
  const DESIGN_H = 1080;
  const TAU = Math.PI * 2;

  let timeline = null;
  let copy = null;
  let scale = 1;
  let images = new Map();
  let videos = new Map();
  let videoElements = [];
  let grainCanvas = null;
  let currentSegmentId = null;

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const smooth = p => { p = clamp(p); return p * p * (3 - 2 * p); };
  const easeOut = p => 1 - Math.pow(1 - clamp(p), 3);
  const easeInOut = p => p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  const local = (t, item) => t - item.start;
  const active = (t, item) => t >= item.start && t < item.end;

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function showError(err) {
    errorEl.style.display = 'block';
    errorEl.textContent = String(err && err.stack || err);
    window.__ready = false;
  }

  function assetUrl(src) {
    const clean = src.replace(/^\.\//, '').replace(/^assets\//, '');
    return new URL('../assets/' + clean, window.location.href).href;
  }

  function loadImage(src) {
    if (images.has(src)) return images.get(src);
    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Cannot load image: ' + src));
      img.src = assetUrl(src);
    });
    images.set(src, promise);
    promise.then(img => images.set(src, img)).catch(() => {});
    return promise;
  }

  async function loadAllMedia() {
    const jobs = [];
    for (const seg of timeline.segments) {
      if (seg.type !== 'video') jobs.push(loadImage(seg.src));
    }
    for (const photo of timeline.photos?.items || []) jobs.push(loadImage(photo.src));
    await Promise.all(jobs);

    for (const seg of timeline.segments) {
      if (seg.type !== 'video') continue;
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.src = assetUrl(seg.src);
      video.style.display = 'none';
      document.body.appendChild(video);
      videos.set(seg.id, video);
      videoElements.push(video);
      await new Promise((resolve, reject) => {
        video.addEventListener('loadeddata', resolve, { once: true });
        video.addEventListener('error', () => reject(new Error('Cannot load video: ' + seg.src)), { once: true });
        video.load();
      });
    }
  }

  async function boot(config) {
    try {
      timeline = config.timeline;
      copy = config.copy;
      const params = new URLSearchParams(location.search);
      const renderW = Number(params.get('w')) || timeline.output.width;
      const renderH = Number(params.get('h')) || timeline.output.height;
      canvas.width = renderW;
      canvas.height = renderH;
      canvas.style.width = renderW + 'px';
      canvas.style.height = renderH + 'px';
      scale = renderW / DESIGN_W;
      await Promise.all([
        document.fonts.load('900 240px "Noto Serif CJK SC"'),
        document.fonts.load('700 52px "Noto Serif CJK SC"'),
        document.fonts.load('500 46px "Noto Serif CJK SC"')
      ]);
      await document.fonts.ready;
      makeGrain();
      await loadAllMedia();
      window.__timeline = timeline;
      window.__ready = true;
      const initial = Number(params.get('t')) || 0;
      await seek(initial);
    } catch (err) {
      showError(err);
      throw err;
    }
  }

  function makeGrain() {
    grainCanvas = document.createElement('canvas');
    grainCanvas.width = 192;
    grainCanvas.height = 192;
    const g = grainCanvas.getContext('2d');
    const image = g.createImageData(192, 192);
    const rnd = mulberry32(918273);
    for (let i = 0; i < image.data.length; i += 4) {
      const v = Math.floor(rnd() * 255);
      image.data[i] = v;
      image.data[i + 1] = v;
      image.data[i + 2] = v;
      image.data[i + 3] = 42;
    }
    g.putImageData(image, 0, 0);
  }

  function setDesignTransform(c) {
    c.setTransform(scale, 0, 0, scale, 0, 0);
  }

  function roundRect(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  function drawBackground(c, segment, t) {
    const bg = segment?.background || (segment?.id === 'opening' ? 'warm' : 'blue');
    if (bg === 'warm') {
      const g = c.createLinearGradient(0, 0, DESIGN_W, DESIGN_H);
      g.addColorStop(0, '#8e918a');
      g.addColorStop(0.45, '#b5b4aa');
      g.addColorStop(1, '#969990');
      c.fillStyle = g;
      c.fillRect(0, 0, DESIGN_W, DESIGN_H);
      // Soft vertical glass/architecture lines, inspired by the reference's clean backdrop.
      c.save();
      c.globalAlpha = 0.18;
      for (const x of [90, 410, 690, 760, 1190, 1325]) {
        c.fillStyle = x === 690 || x === 760 ? '#e7e5dc' : '#4d5855';
        c.fillRect(x, 0, x === 690 || x === 760 ? 34 : 9, DESIGN_H);
      }
      c.globalAlpha = 0.13;
      c.fillStyle = '#ffffff';
      c.fillRect(650, 0, 170, DESIGN_H);
      c.restore();
    } else {
      const g = c.createRadialGradient(760, 390, 80, 720, 520, 940);
      g.addColorStop(0, '#173b83');
      g.addColorStop(0.48, '#0b245e');
      g.addColorStop(1, '#030b25');
      c.fillStyle = g;
      c.fillRect(0, 0, DESIGN_W, DESIGN_H);
      const halo = c.createRadialGradient(770, 350, 20, 770, 350, 420);
      halo.addColorStop(0, 'rgba(255,238,205,0.18)');
      halo.addColorStop(1, 'rgba(255,238,205,0)');
      c.fillStyle = halo;
      c.fillRect(0, 0, DESIGN_W, DESIGN_H);
    }
  }

  function computeCamera(segment, t, i) {
    const dur = Math.max(0.001, segment.end - segment.start);
    const p = easeInOut(clamp((t - segment.start) / dur));
    const cam = segment.camera || {};
    const z = lerp(cam.zoomFrom ?? 1, cam.zoomTo ?? 1.04, p);
    return {
      z,
      fx: cam.focusX ?? DESIGN_W / 2,
      fy: cam.focusY ?? DESIGN_H / 2,
      x: cam.x ?? 0,
      y: cam.y ?? 0
    };
  }

  function drawMediaWithCamera(c, segment, t) {
    const mediaPromise = segment.type === 'video' ? videos.get(segment.id) : images.get(segment.src);
    if (!mediaPromise) return;
    if (segment.type !== 'video' && mediaPromise instanceof Promise) return;
    const media = mediaPromise;
    const i = timeline.segments.indexOf(segment);
    const cam = computeCamera(segment, t, i);
    const isCutout = segment.type === 'cutout';
    const mw = media.videoWidth || media.naturalWidth;
    const mh = media.videoHeight || media.naturalHeight;
    if (!mw || !mh) return;

    let dw, dh, dx, dy;
    if (isCutout) {
      dh = DESIGN_H * 1.015;
      dw = dh * mw / mh;
      dx = (DESIGN_W - dw) / 2;
      dy = DESIGN_H - dh + 12;
    } else {
      const cover = Math.max(DESIGN_W / mw, DESIGN_H / mh);
      dw = mw * cover;
      dh = mh * cover;
      dx = (DESIGN_W - dw) / 2;
      dy = (DESIGN_H - dh) / 2;
    }

    c.save();
    c.translate(cam.fx + cam.x, cam.fy + cam.y);
    c.scale(cam.z, cam.z);
    c.translate(-cam.fx, -cam.fy);
    if (timeline.grade) c.filter = `contrast(${timeline.grade.contrast ?? 1}) saturate(${timeline.grade.saturation ?? 1})`;
    c.drawImage(media, dx, dy, dw, dh);
    c.restore();
  }

  function photoSeedData(photo, index) {
    const rnd = mulberry32(photo.seed || index * 997 + 17);
    return {
      angle: rnd() * TAU,
      radiusX: 480 + rnd() * 390,
      radiusY: 300 + rnd() * 270,
      z: rnd() * 1800 - 250,
      speed: 55 + rnd() * 105,
      size: 190 + rnd() * 105,
      rot: -24 + rnd() * 48,
      spin: -10 + rnd() * 20,
      drift: rnd() * TAU,
      phase: rnd() * TAU
    };
  }

  function drawPhotoCard(c, img, x, y, w, h, rotation, opts = {}) {
    if (!img) return;
    const border = opts.border ?? Math.max(8, w * 0.045);
    c.save();
    c.translate(x, y);
    c.rotate(rotation);
    if (opts.alpha !== undefined) c.globalAlpha = opts.alpha;
    if (opts.blur) c.filter = `blur(${opts.blur.toFixed(2)}px)`;
    c.shadowColor = 'rgba(0,0,10,0.35)';
    c.shadowBlur = opts.shadow === false ? 0 : 22;
    c.shadowOffsetY = 10;
    c.fillStyle = '#f4f1e8';
    roundRect(c, -w / 2, -h / 2, w, h, 3);
    c.fill();
    c.shadowColor = 'transparent';
    const iw = w - border * 2;
    const ih = h - border * 2 - border * 0.65;
    const ix = -iw / 2;
    const iy = -h / 2 + border;
    // Cover-crop each memory into the card's image area.
    const scaleImg = Math.max(iw / img.naturalWidth, ih / img.naturalHeight);
    const sw = iw / scaleImg;
    const sh = ih / scaleImg;
    const sx = (img.naturalWidth - sw) / 2;
    const sy = (img.naturalHeight - sh) / 2;
    c.beginPath();
    c.rect(ix, iy, iw, ih);
    c.clip();
    c.drawImage(img, sx, sy, sw, sh, ix, iy, iw, ih);
    c.restore();
  }

  function cloudItems(t) {
    const items = timeline.photos?.items || [];
    const expectedCount = timeline.photos?.count;
    if (expectedCount !== undefined && items.length !== expectedCount) {
      console.warn(`Photo count mismatch: expected ${expectedCount}, got ${items.length}`);
    }
    const motion = timeline.photos?.motion || {};
    const baseSpeed = motion.speedPulse ?? 1.9;
    const speedPulse = 1 + baseSpeed * smooth((t - (motion.accelAt ?? 14.1)) / 0.5) * (1 - smooth((t - (motion.settleAt ?? 15.8)) / 0.6));
    return items.map((photo, index) => {
      const d = photoSeedData(photo, index);
      const elapsed = Math.max(0, t - (timeline.photos?.motionStart ?? 6.55));
      const zRange = 2050;
      let z = ((d.z + elapsed * d.speed * speedPulse) % zRange) - 450;
      const perspective = 850 / (850 + z);
      const a = d.angle + Math.sin(elapsed * 0.16 + d.drift) * 0.16 + elapsed * 0.025;
      const rx = d.radiusX * perspective;
      const ry = d.radiusY * perspective;
      const x = DESIGN_W / 2 + Math.cos(a) * rx + Math.sin(elapsed * 0.5 + d.phase) * 30 * perspective;
      const y = 500 + Math.sin(a) * ry + Math.cos(elapsed * 0.4 + d.phase) * 24 * perspective;
      const w = d.size * perspective;
      const h = w * 0.74;
      const rotation = (d.rot + Math.sin(elapsed * 0.35 + d.phase) * 10 + elapsed * d.spin * 0.12) * Math.PI / 180;
      const edgeFade = clamp((DESIGN_W + 500 - Math.abs(x - DESIGN_W / 2)) / 350);
      const nearFade = clamp((z + 450) / 220) * clamp((1600 - z) / 350);
      let alpha = clamp(0.22 + perspective * 0.72) * nearFade;
      const finalSettle = 1 - smooth((t - (timeline.photos?.settleStart ?? 15.75)) / 0.75);
      alpha *= finalSettle;
      const blur = clamp(z / 1500, 0, 1) * 10 + (speedPulse > 1.5 ? 2.4 : 0);
      return { photo, index, x, y, w, h, z, rotation, alpha, blur, perspective };
    });
  }

  function drawCloud(c, t, layer) {
    if (t < (timeline.photos?.cloudStart ?? 6.45) || t > (timeline.photos?.cloudEnd ?? 16.65)) return;
    const items = cloudItems(t)
      .filter(item => layer === 'far' ? item.z > 120 : item.z <= 120)
      .sort((a, b) => layer === 'far' ? b.z - a.z : a.z - b.z);
    for (const item of items) {
      if (item.alpha <= 0.01 || item.w < 12) continue;
      const img = images.get(item.photo.src);
      drawPhotoCard(c, img, item.x, item.y, item.w, item.h, item.rotation, {
        alpha: item.alpha,
        blur: item.blur,
        shadow: item.z < 600
      });
    }
  }

  function drawFinalPhotos(c, t) {
    const config = timeline.finalPhotos || {};
    const finalStart = config.start ?? timeline.photos?.finalStart ?? 15.95;
    if (t < finalStart) return;
    const p = smooth((t - finalStart) / (config.duration ?? 0.85));
    const all = timeline.photos?.items || [];
    const importantIds = new Set(timeline.photos?.important || []);
    const important = (importantIds.size ? all.filter(p => importantIds.has(p.id)) : all.filter(p => p.important)).slice(0, 4);
    const positions = [
      { x: 260, y: 285, w: 300, r: -0.13 },
      { x: 1170, y: 275, w: 285, r: 0.12 },
      { x: 210, y: 665, w: 235, r: 0.08 },
      { x: 1225, y: 650, w: 245, r: -0.09 }
    ];
    important.forEach((photo, i) => {
      const pos = positions[i];
      if (!pos) return;
      const q = easeOut(clamp((t - (config.firstCardStart ?? 16.05) - i * (config.stagger ?? 0.12)) / (config.cardDuration ?? 0.7)));
      const img = images.get(photo.src);
      drawPhotoCard(
        c, img,
        lerp(DESIGN_W / 2, pos.x, q),
        lerp(510, pos.y, q),
        pos.w * (0.7 + 0.3 * q),
        pos.w * 0.74 * (0.7 + 0.3 * q),
        pos.r * q,
        { alpha: p * q, blur: 0 }
      );
    });
  }

  function fitFont(c, text, maxWidth, startSize, weight = 900, family = '"Noto Serif CJK SC"') {
    let size = startSize;
    while (size > 24) {
      c.font = `${weight} ${size}px ${family}`;
      if (c.measureText(text).width <= maxWidth) break;
      size -= 4;
    }
    return size;
  }

  function titleAlpha(t, item, fadeIn = 0.18, fadeOut = 0.28) {
    const a = easeOut(clamp((t - item.start) / fadeIn));
    const b = 1 - smooth((t - (item.end - fadeOut)) / fadeOut);
    return clamp(a * b);
  }

  function drawFormula(c, t, item, data) {
    const p = clamp((t - item.start) / (item.end - item.start));
    const exit = smooth((t - item.end + 0.34) / 0.34);
    c.save();
    c.globalAlpha = titleAlpha(t, item);
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    const topP = easeOut(clamp((t - item.start - 0.05) / 0.36));
    c.globalAlpha *= topP;
    c.font = '900 98px "Noto Serif CJK SC"';
    c.fillStyle = timeline.palette.white;
    c.shadowColor = 'rgba(0,0,0,0.18)';
    c.shadowBlur = 8;
    c.fillText(data.top, 54, lerp(40, 154, topP));
    c.shadowColor = 'transparent';

    const groups = [
      { text: data.mainLeft || '逆转', x: 34, align: 'left', delay: 0.16 },
      { text: data.mainRight || '时间', x: 1406, align: 'right', delay: 0.31 }
    ];
    const size = 286;
    const baseline = 594 + exit * -34;
    groups.forEach((group, groupIndex) => {
      const cp = easeOut(clamp((t - item.start - group.delay) / 0.42));
      c.save();
      c.globalAlpha *= cp;
      c.fillStyle = timeline.palette.blue;
      c.textAlign = group.align;
      c.font = `900 ${size}px "Noto Serif CJK SC"`;
      c.translate(group.x, baseline);
      c.scale(0.94 + 0.06 * cp, 0.94 + 0.06 * cp);
      c.fillText(group.text, 0, lerp(68, 0, cp));
      c.restore();
    });

    const subP = easeOut(clamp((t - item.start - 0.5) / 0.4));
    c.save();
    c.globalAlpha *= subP;
    c.textAlign = 'right';
    const subSize = fitFont(c, data.sub, 600, 112, 900);
    c.font = `900 ${subSize}px "Noto Serif CJK SC"`;
    c.fillStyle = timeline.palette.white;
    c.shadowColor = 'rgba(0,0,0,0.2)';
    c.shadowBlur = 10;
    c.fillText(data.sub, 1390, lerp(930, 824, subP) + exit * 24);
    c.restore();
    c.restore();
  }

  function drawReturn(c, t, item, data) {
    const enter = easeOut(clamp((t - item.start) / 0.34));
    const exit = smooth((t - item.end - 0.05) / 0.55);
    c.save();
    c.globalAlpha = titleAlpha(t, item, 0.16, 0.22);
    c.textAlign = 'left';
    c.font = '900 104px "Noto Serif CJK SC"';
    c.fillStyle = timeline.palette.white;
    c.shadowColor = 'rgba(0,0,0,0.2)';
    c.shadowBlur = 10;
    c.fillText(data.top, 52, lerp(70, 202, enter) - exit * 60);
    const groups = [
      { text: data.mainLeft || '你', x: 42, align: 'left', size: 270, delay: 0.12, color: timeline.palette.blue },
      { text: data.mainRight || '身边', x: 1398, align: 'right', size: 258, delay: 0.24, color: timeline.palette.white }
    ];
    groups.forEach((group, index) => {
      const p = easeOut(clamp((t - item.start - group.delay) / 0.36));
      c.save();
      c.globalAlpha *= p;
      c.textAlign = group.align;
      c.font = `900 ${group.size}px "Noto Serif CJK SC"`;
      c.fillStyle = group.color;
      c.translate(group.x, lerp(800, 640, p) + exit * 70);
      c.scale(0.94 + p * 0.06, 0.94 + p * 0.06);
      c.fillText(group.text, 0, 0);
      c.restore();
    });
    c.restore();
  }

  function drawScatter(c, t, item, data) {
    const p = clamp((t - item.start) / (item.end - item.start));
    const chars = data.chars || [];
    const xs = [170, 445, 735, 1010, 1280];
    const dirs = [-1, -0.4, 0.1, 0.55, 1];
    c.save();
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    chars.forEach((ch, i) => {
      const cp = smooth((p - i * 0.035) / 0.28);
      const out = smooth((p - 0.48 - i * 0.025) / 0.48);
      const size = 238 + (i % 2) * 26;
      c.save();
      c.globalAlpha = cp * (1 - out * 0.9);
      c.font = `900 ${size}px "Noto Serif CJK SC"`;
      c.fillStyle = i === 0 || i === 3 ? timeline.palette.white : timeline.palette.blue;
      c.translate(xs[i] ?? (150 + i * 280), 470 + dirs[i] * out * 210);
      c.rotate(dirs[i] * out * 0.24);
      c.scale(1 + out * 0.35, 1 + out * 0.35);
      if (out > 0.25) c.filter = `blur(${(out * 9).toFixed(1)}px)`;
      c.fillText(ch, 0, 0);
      c.restore();
    });
    c.restore();
  }

  function drawTitles(c, t) {
    for (const item of timeline.titles || []) {
      if (t < item.start - 0.1 || t > item.end + 0.25) continue;
      const data = copy[item.copy] || {};
      if (item.layout === 'formula') drawFormula(c, t, item, data);
      else if (item.layout === 'return') drawReturn(c, t, item, data);
      else if (item.layout === 'scatter') drawScatter(c, t, item, data);
    }
  }

  function drawHeroCard(c, t) {
    const hero = timeline.heroCard || {};
    if (!hero.enabled) return;
    const start = hero.start ?? 2.75;
    const end = hero.end ?? 6.7;
    const outAt = hero.outAt ?? 6.25;
    if (t < start || t > end) return;
    const p = easeOut(clamp((t - start) / 0.35));
    const out = smooth((t - outAt) / Math.max(0.05, end - outAt));
    const photo = timeline.photos.items.find(p => p.id === hero.photo) || timeline.photos.items[0];
    if (!photo) return;
    const img = images.get(photo.src);
    drawPhotoCard(c, img, lerp(610, 535, p), lerp(690, 660, p) - out * 90, 210 * p, 154 * p, (-0.13 + out * 0.35), {
      alpha: p * (1 - out),
      blur: out * 5
    });
  }

  function drawCaptions(c, t) {
    for (const item of timeline.captions || []) {
      if (t < item.start || t > item.end + 0.18) continue;
      const enter = smooth((t - item.start) / 0.18);
      const exit = 1 - smooth((t - item.end) / 0.18);
      const alpha = enter * exit;
      const text = copy.captions?.[item.copy] || copy[item.copy] || '';
      c.save();
      c.globalAlpha = alpha;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      const size = fitFont(c, text, 1120, 48, 700);
      c.font = `700 ${size}px "Noto Serif CJK SC"`;
      c.shadowColor = 'rgba(0,0,0,0.72)';
      c.shadowBlur = 12;
      c.lineWidth = 7;
      c.strokeStyle = 'rgba(0,0,0,0.28)';
      c.strokeText(text, DESIGN_W / 2, 966);
      c.fillStyle = '#fffdf5';
      c.fillText(text, DESIGN_W / 2, 966);
      c.restore();
    }
  }

  function drawGrade(c, t) {
    const grade = timeline.grade || {};
    c.save();
    c.globalCompositeOperation = 'soft-light';
    c.fillStyle = `rgba(10,45,130,${grade.blueShadow ?? 0.04})`;
    c.fillRect(0, 0, DESIGN_W, DESIGN_H);
    c.globalCompositeOperation = 'screen';
    const warm = c.createRadialGradient(760, 300, 40, 760, 300, 850);
    warm.addColorStop(0, `rgba(255,224,180,${grade.warmHighlight ?? 0.03})`);
    warm.addColorStop(1, 'rgba(255,224,180,0)');
    c.fillStyle = warm;
    c.fillRect(0, 0, DESIGN_W, DESIGN_H);
    c.restore();

    if (grade.vignette) {
      const v = c.createRadialGradient(DESIGN_W / 2, DESIGN_H / 2, DESIGN_H * 0.32, DESIGN_W / 2, DESIGN_H / 2, DESIGN_W * 0.72);
      v.addColorStop(0, 'rgba(0,0,0,0)');
      v.addColorStop(1, `rgba(0,0,8,${grade.vignette})`);
      c.fillStyle = v;
      c.fillRect(0, 0, DESIGN_W, DESIGN_H);
    }

    if (grade.grain && grainCanvas) {
      const frame = Math.floor(t * timeline.output.fps);
      const ox = (frame * 37) % grainCanvas.width;
      const oy = (frame * 61) % grainCanvas.height;
      c.save();
      c.globalAlpha = grade.grain * 2.4;
      c.globalCompositeOperation = 'overlay';
      const pattern = c.createPattern(grainCanvas, 'repeat');
      c.translate(-ox, -oy);
      c.fillStyle = pattern;
      c.fillRect(ox, oy, DESIGN_W, DESIGN_H);
      c.restore();
    }
  }

  function drawPlaceholderBadge(c) {
    if (!timeline.placeholderBadge) return;
    c.save();
    c.font = '500 22px "Noto Sans CJK SC", sans-serif';
    c.textAlign = 'right';
    c.fillStyle = 'rgba(255,255,255,0.72)';
    c.shadowColor = 'rgba(0,0,0,0.6)';
    c.shadowBlur = 6;
    c.fillText('占位样片 · PLACEHOLDER', 1390, 42);
    c.restore();
  }

  const sceneCanvas = document.createElement('canvas');
  const sceneCtx = sceneCanvas.getContext('2d');

  async function seekVideo(video, target) {
    if (Math.abs(video.currentTime - target) < 1 / 240 && video.readyState >= 2) return;
    await new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => finish(new Error(`Video seek timed out at ${target.toFixed(3)}s`)), 8000);
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener('seeked', onSeeked);
        video.removeEventListener('error', onError);
      };
      const finish = err => {
        if (done) return;
        done = true;
        cleanup();
        if (err) reject(err);
        else resolve();
      };
      const onSeeked = () => finish();
      const onError = () => finish(new Error(`Video decode error while seeking to ${target.toFixed(3)}s`));
      video.addEventListener('seeked', onSeeked, { once: true });
      video.addEventListener('error', onError, { once: true });
      video.currentTime = Math.max(0, target);
    });
    if (Math.abs(video.currentTime - target) > 0.08) {
      throw new Error(`Video seek landed at ${video.currentTime.toFixed(3)}s instead of ${target.toFixed(3)}s`);
    }
  }

  async function renderScene(t) {
    sceneCanvas.width = DESIGN_W;
    sceneCanvas.height = DESIGN_H;
    const c = sceneCtx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.filter = 'none';
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(0, 0, DESIGN_W, DESIGN_H);

    const segment = timeline.segments.find(s => t >= s.start && t < s.end) || timeline.segments[timeline.segments.length - 1];
    if (segment.type === 'video') {
      const speed = segment.speed || 1;
      const target = (segment.sourceStart || 0) + (t - segment.start) * speed;
      await seekVideo(videos.get(segment.id), target);
      for (const [id, video] of videos) {
        if (id !== segment.id) video.pause();
      }
    }
    currentSegmentId = segment.id;

    drawBackground(c, segment, t);
    drawCloud(c, t, 'far');
    const titlesBehindSubject = segment.type === 'cutout';
    if (titlesBehindSubject) drawTitles(c, t);
    drawMediaWithCamera(c, segment, t);
    drawCloud(c, t, 'near');
    drawFinalPhotos(c, t);
    drawHeroCard(c, t);
    if (!titlesBehindSubject) drawTitles(c, t);
    drawGrade(c, t);
    drawCaptions(c, t);
    drawPlaceholderBadge(c);

    const endingConfig = timeline.ending || {};
    const ending = smooth((t - (endingConfig.fadeStart ?? 18.35)) / (endingConfig.fadeDuration ?? 0.85));
    if (ending > 0) {
      c.fillStyle = `rgba(0,3,12,${ending * 0.92})`;
      c.fillRect(0, 0, DESIGN_W, DESIGN_H);
    }
  }

  function present(t) {
    setDesignTransform(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const transition = (timeline.transitions || []).find(tr => t >= tr.at && t <= tr.at + tr.duration);
    if (!transition) {
      ctx.drawImage(sceneCanvas, 0, 0, canvas.width, canvas.height);
      return;
    }
    const p = clamp((t - transition.at) / transition.duration);
    if (transition.type === 'whip_flash') {
      const intensity = Math.sin(p * Math.PI);
      ctx.save();
      ctx.filter = `blur(${(5 + intensity * 22) * scale}px)`;
      const dx = (p - 0.5) * 180 * scale;
      ctx.globalAlpha = 0.34;
      for (let k = -2; k <= 2; k++) {
        ctx.drawImage(sceneCanvas, dx * k * 0.35, 0, canvas.width, canvas.height);
      }
      ctx.restore();
      ctx.drawImage(sceneCanvas, 0, 0, canvas.width, canvas.height);
      ctx.fillStyle = `rgba(255,248,235,${Math.pow(intensity, 1.7) * 0.88})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      ctx.drawImage(sceneCanvas, 0, 0, canvas.width, canvas.height);
      const a = Math.sin(p * Math.PI) * (transition.strength ?? 0.5);
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
  }

  async function seek(t) {
    if (!timeline) return;
    const clamped = clamp(Number(t) || 0, 0, timeline.output.duration);
    await renderScene(clamped);
    present(clamped);
    return { t: clamped, segment: currentSegmentId };
  }

  window.__seek = seek;
  window.__ready = false;
  window.__boot = boot;

  // Standalone preview works when launched with --allow-file-access-from-files.
  if (!window.__DISABLE_AUTOBOOT__) {
    (async () => {
      try {
        const [timelineRes, copyRes] = await Promise.all([
          fetch('../config/timeline.json'),
          fetch('../config/copy.json')
        ]);
        if (!timelineRes.ok || !copyRes.ok) throw new Error('Cannot load timeline/copy JSON');
        await boot({ timeline: await timelineRes.json(), copy: await copyRes.json() });
      } catch (err) {
        showError(err);
      }
    })();
  }
})();

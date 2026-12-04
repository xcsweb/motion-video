/* Deterministic timeline renderer. No wall-clock randomness or rAF. */
(() => {
  'use strict';

  const DESIGN_W = 1440;
  const DESIGN_H = 1080;
  const TAU = Math.PI * 2;
  const canvas = document.getElementById('stage');
  const ctx = canvas.getContext('2d', { alpha: false });
  const errorEl = document.getElementById('boot-error');
  const scene = document.createElement('canvas');
  let sceneScale = 1;
  scene.width = DESIGN_W;
  scene.height = DESIGN_H;
  const c = scene.getContext('2d');

  let timeline, copy, scale = 1;
  const images = new Map();
  const videos = new Map();
  const sequences = new Map();
  let grain;

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const smooth = p => { p = clamp(p); return p * p * (3 - 2 * p); };
  const easeOut = p => 1 - Math.pow(1 - clamp(p), 3);
  const easeInOut = p => p < 0.5 ? 4*p*p*p : 1 - Math.pow(-2*p+2, 3)/2;

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function fail(err) {
    errorEl.style.display = 'block';
    errorEl.textContent = String(err?.stack || err);
    window.__ready = false;
  }

  function assetUrl(src) {
    const clean = src.replace(/^\.\//, '').replace(/^assets\//, '');
    return new URL('../assets/' + clean, location.href).href;
  }

  function loadImage(src) {
    if (images.has(src)) return images.get(src);
    const promise = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => { images.set(src, img); resolve(img); };
      img.onerror = () => reject(new Error('Cannot load image: ' + src));
      img.src = assetUrl(src);
    });
    images.set(src, promise);
    return promise;
  }

  async function loadSequence(seg) {
    if (!seg.framePattern) throw new Error(`sequence ${seg.id} needs framePattern`);
    // The first frame is enough for readiness; later frames are decoded on demand.
    const first = seg.firstFrame ?? 0;
    const src = seg.framePattern.replace('%05d', String(first).padStart(5,'0'));
    await loadImage(src);
    sequences.set(seg.id, new Map([[first, images.get(src)]]));
  }

  async function sequenceFrame(seg, t) {
    const fps = seg.sequenceFps ?? 30;
    const rawIndex = (seg.firstFrame ?? 0)+Math.floor(((seg.sourceStart ?? 0)+(t-seg.start)*(seg.speed ?? 1))*fps);
    const index = Math.min(rawIndex,(seg.lastFrame ?? rawIndex));
    if (rawIndex>index && !seg.lastFrame) throw new Error(`Missing lastFrame for sequence ${seg.id}; requested ${rawIndex}`);
    const cache = sequences.get(seg.id);
    if (cache.has(index)) return cache.get(index);
    const src = seg.framePattern.replace('%05d', String(index).padStart(5,'0'));
    const img = await loadImage(src);
    cache.set(index,img);
    if (cache.size>90) cache.delete(cache.keys().next().value);
    return img;
  }

  async function loadVideo(seg) {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = assetUrl(seg.src);
    video.style.display = 'none';
    document.body.appendChild(video);
    videos.set(seg.id, video);
    await new Promise((resolve, reject) => {
      video.addEventListener('loadeddata', resolve, { once: true });
      video.addEventListener('error', () => reject(new Error('Cannot load video: ' + seg.src)), { once: true });
      video.load();
    });
  }

  function makeGrain() {
    grain = document.createElement('canvas');
    grain.width = grain.height = 192;
    const g = grain.getContext('2d');
    const data = g.createImageData(192, 192);
    const random = rng(918273);
    for (let i = 0; i < data.data.length; i += 4) {
      const v = Math.floor(random() * 255);
      data.data[i] = data.data[i+1] = data.data[i+2] = v;
      data.data[i+3] = 42;
    }
    g.putImageData(data, 0, 0);
  }

  function roundRect(x, y, w, h, r) {
    r = Math.min(r, w/2, h/2);
    c.beginPath();
    c.moveTo(x+r, y);
    c.arcTo(x+w, y, x+w, y+h, r);
    c.arcTo(x+w, y+h, x, y+h, r);
    c.arcTo(x, y+h, x, y, r);
    c.arcTo(x, y, x+w, y, r);
    c.closePath();
  }

  function background(seg) {
    const warm = seg?.background === 'warm' || (!seg?.background && seg?.id === 'opening');
    if (warm) {
      const g = c.createLinearGradient(0, 0, DESIGN_W, DESIGN_H);
      g.addColorStop(0, '#8e918a'); g.addColorStop(.45, '#b5b4aa'); g.addColorStop(1, '#969990');
      c.fillStyle = g; c.fillRect(0, 0, DESIGN_W, DESIGN_H);
      c.save(); c.globalAlpha = .16;
      for (const x of [90, 410, 690, 760, 1190, 1325]) {
        c.fillStyle = x === 690 || x === 760 ? '#e7e5dc' : '#4d5855';
        c.fillRect(x, 0, x === 690 || x === 760 ? 34 : 9, DESIGN_H);
      }
      c.restore();
    } else {
      const g = c.createRadialGradient(760, 390, 80, 720, 520, 940);
      g.addColorStop(0, '#173b83'); g.addColorStop(.48, '#0b245e'); g.addColorStop(1, '#030b25');
      c.fillStyle = g; c.fillRect(0, 0, DESIGN_W, DESIGN_H);
      const halo = c.createRadialGradient(770, 350, 20, 770, 350, 420);
      halo.addColorStop(0, 'rgba(255,238,205,.18)'); halo.addColorStop(1, 'rgba(255,238,205,0)');
      c.fillStyle = halo; c.fillRect(0, 0, DESIGN_W, DESIGN_H);
    }
  }

  function drawSegment(seg, t, sequenceImage) {
    if (!seg) return;
    const media = seg.type === 'sequence' ? sequenceImage : seg.type === 'video' ? videos.get(seg.id) : images.get(seg.src);
    if (!media || media instanceof Promise) return;
    const mw = media.videoWidth || media.naturalWidth;
    const mh = media.videoHeight || media.naturalHeight;
    if (!mw || !mh) return;
    const p = easeInOut(clamp((t-seg.start)/(seg.end-seg.start)));
    const cam = seg.camera || {};
    const z = lerp(cam.zoomFrom ?? 1, cam.zoomTo ?? 1.04, p);
    const fx = cam.focusX ?? DESIGN_W/2, fy = cam.focusY ?? DESIGN_H/2;
    let dw, dh, dx, dy;
    if (seg.type === 'cutout' || seg.transparent) {
      const fit = seg.fit || 'height';
      const scaleFactor = seg.bodyScale ?? 1.015;
      dh = fit === 'contain' ? DESIGN_H*(seg.frameScale ?? 1) : DESIGN_H*scaleFactor;
      dw = dh * mw / mh;
      if (fit === 'cover' && dw < DESIGN_W) { dw = DESIGN_W; dh = dw*mh/mw; }
      dx = (DESIGN_W-dw)/2+(seg.offsetX||0);
      dy = fit === 'contain' ? (DESIGN_H-dh)/2+(seg.offsetY||0) : DESIGN_H-dh+12+(seg.offsetY||0);
    } else {
      const cover = Math.max(DESIGN_W/mw, DESIGN_H/mh);
      dw = mw*cover; dh = mh*cover;
      dx = (DESIGN_W-dw)/2; dy = (DESIGN_H-dh)/2;
    }
    c.save();
    c.translate(fx+(cam.x||0), fy+(cam.y||0)); c.scale(z,z); c.translate(-fx,-fy);
    const grade = timeline.grade || {};
    c.filter = `contrast(${grade.contrast ?? 1}) saturate(${grade.saturation ?? 1})`;
    c.drawImage(media, dx, dy, dw, dh);
    c.restore();
  }

  function photoData(photo, i) {
    const random = rng(photo.seed || i*997+17);
    return {
      angle: random()*TAU, rx: 480+random()*390, ry: 300+random()*270,
      z: random()*1800-250, speed: 55+random()*105, size: 190+random()*105,
      rot: -24+random()*48, spin: -10+random()*20, drift: random()*TAU, phase: random()*TAU
    };
  }

  function orbitPhotoData(photo, i) {
    const random = rng(((photo.seed || 17) * 1000003 + i * 7919) >>> 0);
    return {
      phase: random() * TAU,
      radius: .72 + random() * .52,
      vertical: random() * 2 - 1,
      depth: .74 + random() * .5,
      size: .76 + random() * .56,
      ratio: .69 + random() * .12,
      tilt: -22 + random() * 44,
      bank: -7 + random() * 14,
      rate: .92 + random() * .16,
      drift: random() * TAU,
      opacity: .84 + random() * .16,
      centerX: (random() * 2 - 1) * 155,
      centerY: (random() * 2 - 1) * 82
    };
  }

  function card(img, x, y, w, h, rotation, opts = {}) {
    if (!img || img instanceof Promise) return;
    const border = opts.border ?? Math.max(8, w*.045);
    c.save();
    c.translate(x,y); c.rotate(rotation);
    if (opts.alpha != null) c.globalAlpha = opts.alpha;
    if (opts.blur) c.filter = `blur(${opts.blur.toFixed(2)}px)`;
    c.shadowColor = 'rgba(0,0,10,.35)'; c.shadowBlur = opts.shadow === false ? 0 : 22;
    c.shadowOffsetY = 10; c.fillStyle = '#f4f1e8';
    roundRect(-w/2,-h/2,w,h,3); c.fill();
    c.shadowColor = 'transparent';
    const iw = w-border*2, ih = h-border*2-border*.65;
    const scale = Math.max(iw/img.naturalWidth, ih/img.naturalHeight);
    const sw = iw/scale, sh = ih/scale;
    const sx = (img.naturalWidth-sw)/2, sy = (img.naturalHeight-sh)/2;
    c.beginPath(); c.rect(-iw/2,-h/2+border,iw,ih); c.clip();
    c.drawImage(img,sx,sy,sw,sh,-iw/2,-h/2+border,iw,ih);
    c.restore();
  }

  function orbitTravel(t, start, keys) {
    if (!keys?.length) return Math.max(0,t-start);
    if (t<=keys[0][0]) return 0;
    let travel = 0;
    for (let i=0;i<keys.length-1;i++) {
      const [t0,v0]=keys[i], [t1,v1]=keys[i+1], dt=t1-t0;
      if (t<=t0) break;
      if (t>=t1) {
        travel += dt*(v0+v1)*.5;
      } else {
        const q=(t-t0)/dt;
        travel += dt*(v0*q+(v1-v0)*(q*q*q-q*q*q*q*.5));
        return travel;
      }
    }
    const last=keys[keys.length-1];
    if (t>last[0]) travel+=(t-last[0])*last[1];
    return travel;
  }

  function cloudItems(t) {
    const photos = timeline.photos || {};
    const items = photos.items || [];
    const expected = photos.count;
    if (expected != null && expected !== items.length) console.warn(`Photo count ${items.length} != ${expected}`);
    const motion = photos.motion || {};
    const elapsed = Math.max(0,t-(photos.motionStart ?? 6.62));
    let pulse = 1+(motion.speedPulse ?? 1.45)*smooth((t-(motion.accelAt ?? 13.8))/.45)*(1-smooth((t-(motion.settleAt ?? 15.55))/.55));
    if (photos.mode === 'orbital' && photos.orbit?.speedKeys?.length) {
      const keys = photos.orbit.speedKeys;
      let k = 0;
      while (k < keys.length-2 && t > keys[k+1][0]) k++;
      const [t0,v0] = keys[k], [t1,v1] = keys[k+1];
      pulse = lerp(v0,v1,smooth((t-t0)/Math.max(.001,t1-t0)));
    }
    const settle = photos.mode === 'orbital'
      ? 1-smooth((t-15.65)/.8)
      : 1-smooth((t-(photos.settleStart ?? 15.75))/.75);
    if (photos.mode === 'orbital') {
      const o = photos.orbit || {};
      const direction = o.direction ?? -1;
      const speed = o.angularSpeed ?? 2.65;
      const rx = o.radiusX ?? 790, ry = o.radiusY ?? 355;
      const cx = o.centerX ?? DESIGN_W/2, cy = o.centerY ?? 535;
      const depthRange = o.depth ?? 520, focal = o.perspective ?? 1100;
      const count = Math.max(items.length, photos.instances ?? items.length);
      const travel = orbitTravel(t,photos.motionStart ?? 6.62,o.speedKeys);
      const speedNow = Math.max(0,pulse);
      const calm = 1-smooth((t-(o.readabilityStart ?? 15.15))/(o.readabilityDuration ?? 1.1));
      const envelope = smooth((t-(photos.cloudStart ?? 6.62))/.22)*(1-smooth((t-(photos.cloudEnd ?? 16.65)-.18)/.18));
      return Array.from({length:count},(_,i) => {
        const photo = items[i%items.length];
        const d = orbitPhotoData(photo,i);
        // Independent phases and lanes avoid the evenly-spaced "carousel" look.
        const phase = d.phase;
        const a = phase + direction*speed*travel*d.rate;
        const depth = Math.sin(a);
        const cameraZ = depth*depthRange*d.depth;
        const perspective = focal/(focal-cameraZ);
        const lane = d.vertical*(o.heightSpread ?? 650);
        const radiusJitter = d.radius*(1+.075*Math.sin(a*2.1+d.drift));
        const organic = smooth((t-6.62)/1.2);
        const unstableX = Math.sin(t*.43+d.drift)*d.centerX*organic;
        const unstableY = Math.cos(t*.37+d.drift*1.3)*d.centerY*organic;
        const x = cx + d.centerX*.35*organic + unstableX
          + Math.cos(a)*rx*radiusJitter*perspective;
        const y = cy + lane*(.8+.2*perspective) + depth*ry*perspective
          + Math.sin(a*1.35+d.drift)*23*perspective + unstableY;
        const baseW = (132+d.size*66)*(o.photoScale ?? .95);
        const w = baseW*perspective;
        const h = w*d.ratio;
        const far = (1-depth)*.5;
        const edgeFade = smooth((Math.abs(x-cx)-160)/280);
        const faceDistance = Math.sqrt(((x-720)/250)**2+((y-345)/285)**2);
        const faceKeep = depth > .05 ? lerp(.24,1,smooth((faceDistance-.65)/.75)) : 1;
        const alpha = (.24+.52*((depth+1)/2))*d.opacity*settle*envelope*faceKeep
          * (.78+.22*edgeFade)*(depth>=-.12 ? .68 : .88);
        const velocityX = -Math.sin(a)*rx*radiusJitter*direction*speed*speedNow*d.rate*perspective;
        const speedPx = Math.abs(velocityX);
        const directionX = Math.sign(velocityX) || direction;
        const focus = clamp((speedNow-.28)/1.5)*calm;
        const depthBlur = far*(o.depthBlur ?? 2.4)*(1-.45*calm);
        const motionBlur = clamp(speedPx/210,0,o.maxBlur ?? 9)*focus;
        const blur = depthBlur+motionBlur;
        const streak = clamp(speedPx/1050,0,1)*focus*.7;
        const rotation = (d.tilt*.58 + Math.cos(a)*9 + d.bank*Math.sin(a*.7+d.drift)
          + direction*travel*3.2*d.rate)*Math.PI/180;
        return {photo,z:cameraZ,depth,a,x,y,w,h,alpha,blur,streak,rotation,speedPx,perspective,directionX};
      });
    }
    return items.map((photo,i) => {
      const d = photoData(photo,i);
      const z = ((d.z+elapsed*d.speed*pulse)%2050)-450;
      const perspective = 850/(850+z);
      const a = d.angle+Math.sin(elapsed*.16+d.drift)*.16+elapsed*.025;
      const x = DESIGN_W/2+Math.cos(a)*(d.rx*perspective)+Math.sin(elapsed*.5+d.phase)*30*perspective;
      const y = 500+Math.sin(a)*(d.ry*perspective)+Math.cos(elapsed*.4+d.phase)*24*perspective;
      const w = d.size*perspective;
      const alpha = clamp(.22+perspective*.72)*clamp((z+450)/220)*clamp((1600-z)/350);
      return { photo,z,x,y,w,h:w*.74,alpha:alpha*settle,blur:clamp(z/1500)*10+(pulse>1.5?2.4:0),
        rotation:(d.rot+Math.sin(elapsed*.35+d.phase)*10+elapsed*d.spin*.12)*Math.PI/180 };
    });
  }

  function motionCard(item) {
    const img = images.get(item.photo.src);
    const streak = item.streak || 0;
    const ghosts = streak > .08 ? 4 : 1;
    for (let k=ghosts-1;k>=0;k--) {
      const offset = ghosts === 1 ? 0 : -k*Math.min(58,item.speedPx*.035)*(item.directionX ?? 1);
      card(img,item.x+offset,item.y+offset*.055,item.w,item.h,item.rotation,
        {alpha:item.alpha*(ghosts===1?1:.18),blur:item.blur,shadow:item.z<100});
    }
  }

  function cloud(t, near) {
    const p = timeline.photos || {};
    if (t < (p.cloudStart ?? 6.62) || t > (p.cloudEnd ?? 16.65)) return;
    let list = cloudItems(t);
    if (p.mode === 'orbital') {
      // Painter's order: far half behind the actor, near half in front.
      list = list.filter(i => near ? i.depth >= -.12 : i.depth < -.12)
        .sort((a,b) => near ? a.depth-b.depth : b.depth-a.depth);
    } else {
      list = list.filter(i => near ? i.z <= 120 : i.z > 120).sort((a,b) => near ? a.z-b.z : b.z-a.z);
    }
    for (const item of list) {
      if (item.alpha <= .01 || item.w < 12) continue;
      motionCard(item);
    }
  }

  function finalPhotos(t) {
    const cfg = timeline.finalPhotos || {};
    const start = cfg.start ?? 15.95;
    if (t < start) return;
    const p = smooth((t-start)/(cfg.duration ?? .85))
      * (1-smooth((t-(cfg.outStart ?? 17.35))/(cfg.outDuration ?? .75)));
    const all = timeline.photos?.items || [];
    const ids = new Set(timeline.photos?.important || []);
    const important = (ids.size ? all.filter(x => ids.has(x.id)) : all.filter(x => x.important)).slice(0,4);
    const positions = [
      {x:405,y:720,w:315,r:-.17},
      {x:1375,y:770,w:235,r:.11}
    ];
    important.slice(0,positions.length).forEach((photo,i) => {
      const pos = positions[i]; if (!pos) return;
      const q = easeOut((t-(cfg.firstCardStart ?? 16.05)-i*(cfg.stagger ?? .12))/(cfg.cardDuration ?? .7));
      card(images.get(photo.src),lerp(720,pos.x,q),lerp(510,pos.y,q),pos.w*(.7+.3*q),pos.w*.74*(.7+.3*q),pos.r*q,{alpha:p*q});
    });
  }

  function titleAlpha(t,item,fadeIn=.18,fadeOut=.28) {
    return easeOut((t-item.start)/fadeIn)*(1-smooth((t-item.end-fadeOut)/fadeOut));
  }

  function formula(t,item,data) {
    const exit = smooth((t-item.end+.34)/.34);
    c.save(); c.globalAlpha = titleAlpha(t,item); c.textBaseline = 'alphabetic';
    c.textAlign = 'left'; c.font = '900 98px "Noto Serif CJK SC"'; c.fillStyle = timeline.palette.white;
    c.shadowColor = 'rgba(0,0,0,.18)'; c.shadowBlur = 8;
    c.fillText(data.top,54,lerp(40,154,easeOut((t-item.start-.05)/.36)));
    c.shadowColor = 'transparent';
    const groups = [
      {text:data.mainLeft,x:34,align:'left',delay:.16},
      {text:data.mainRight,x:1406,align:'right',delay:.31}
    ];
    for (const g of groups) {
      const p = easeOut((t-item.start-g.delay)/.42);
      c.save(); c.globalAlpha *= p; c.fillStyle = timeline.palette.blue;
      c.textAlign = g.align; c.font = '900 286px "Noto Serif CJK SC"';
      c.translate(g.x,594-exit*34); c.scale(.94+.06*p,.94+.06*p);
      c.fillText(g.text,0,lerp(68,0,p)); c.restore();
    }
    const sp = easeOut((t-item.start-.5)/.4);
    c.save(); c.globalAlpha *= sp; c.textAlign = 'right'; c.font = '900 112px "Noto Serif CJK SC"';
    c.fillStyle = timeline.palette.white; c.shadowColor = 'rgba(0,0,0,.2)'; c.shadowBlur = 10;
    c.fillText(data.sub,1390,lerp(930,824,sp)+exit*24); c.restore(); c.restore();
  }

  function returnTitle(t,item,data) {
    const enter = easeOut((t-item.start)/.34), exit = smooth((t-item.end-.05)/.55);
    c.save(); c.globalAlpha = titleAlpha(t,item,.16,.22);
    c.textAlign = 'left'; c.font = '900 104px "Noto Serif CJK SC"'; c.fillStyle = timeline.palette.white;
    c.shadowColor = 'rgba(0,0,0,.2)'; c.shadowBlur = 10;
    c.fillText(data.top,52,lerp(70,202,enter)-exit*60);
    const groups = [
      {text:data.mainLeft,x:42,align:'left',size:270,delay:.12,color:timeline.palette.blue},
      {text:data.mainRight,x:1398,align:'right',size:258,delay:.24,color:timeline.palette.white}
    ];
    for (const g of groups) {
      const p = easeOut((t-item.start-g.delay)/.36);
      c.save(); c.globalAlpha *= p; c.textAlign = g.align; c.font = `900 ${g.size}px "Noto Serif CJK SC"`;
      c.fillStyle = g.color; c.translate(g.x,lerp(800,640,p)+exit*70); c.scale(.94+.06*p,.94+.06*p);
      c.fillText(g.text,0,0); c.restore();
    }
    c.restore();
  }

  function scatter(t,item,data) {
    const p = clamp((t-item.start)/(item.end-item.start));
    const xs = [170,445,735,1010,1280], dirs = [-1,-.4,.1,.55,1];
    c.save(); c.textAlign = 'center'; c.textBaseline = 'middle';
    (data.chars||[]).forEach((ch,i) => {
      const enter = smooth((p-i*.035)/.28), out = smooth((p-.48-i*.025)/.48);
      c.save(); c.globalAlpha = enter*(1-out*.9); c.font = `900 ${238+(i%2)*26}px "Noto Serif CJK SC"`;
      c.fillStyle = i===0||i===3 ? timeline.palette.white : timeline.palette.blue;
      c.translate(xs[i]||(150+i*280),470+dirs[i]*out*210); c.rotate(dirs[i]*out*.24); c.scale(1+out*.35,1+out*.35);
      if (out>.25) c.filter = `blur(${out*9}px)`;
      c.fillText(ch,0,0); c.restore();
    });
    c.restore();
  }

  function titles(t) {
    for (const item of timeline.titles || []) {
      if (t < item.start-.1 || t > item.end+.25) continue;
      const data = copy[item.copy] || {};
      if (item.layout === 'formula') formula(t,item,data);
      else if (item.layout === 'return') returnTitle(t,item,data);
      else if (item.layout === 'scatter') scatter(t,item,data);
    }
  }

  function hero(t) {
    const h = timeline.heroCard || {};
    if (!h.enabled) return;
    const start = h.start ?? 2.75, end = h.end ?? 6.7, outAt = h.outAt ?? 6.25;
    if (t < start || t > end) return;
    const p = easeOut((t-start)/.35), out = smooth((t-outAt)/Math.max(.05,end-outAt));
    const photo = (timeline.photos?.items||[]).find(x => x.id===h.photo) || timeline.photos?.items?.[0];
    if (!photo) return;
    card(images.get(photo.src),lerp(610,535,p),lerp(690,660,p)-out*90,210*p,154*p,-.13+out*.35,
      {alpha:p*(1-out),blur:out*5});
  }

  function fitFont(text,maxWidth,startSize,weight=700) {
    let size = startSize;
    while (size>24) {
      c.font = `${weight} ${size}px "Noto Serif CJK SC"`;
      if (c.measureText(text).width <= maxWidth) break;
      size -= 4;
    }
    return size;
  }

  function captions(t) {
    for (const item of timeline.captions || []) {
      if (t < item.start || t > item.end+.18) continue;
      const alpha = smooth((t-item.start)/.18)*(1-smooth((t-item.end)/.18));
      const text = copy.captions?.[item.copy] || '';
      c.save(); c.globalAlpha = alpha; c.textAlign = 'center'; c.textBaseline = 'middle';
      const size = fitFont(text,1120,48); c.font = `700 ${size}px "Noto Serif CJK SC"`;
      c.shadowColor = 'rgba(0,0,0,.72)'; c.shadowBlur = 12; c.lineWidth = 7;
      c.strokeStyle = 'rgba(0,0,0,.35)'; c.strokeText(text,720,966);
      c.fillStyle = '#fffdf5'; c.fillText(text,720,966); c.restore();
    }
  }

  function grade(t) {
    const g = timeline.grade || {};
    c.save(); c.globalCompositeOperation = 'soft-light'; c.fillStyle = `rgba(10,45,130,${g.blueShadow ?? .04})`;
    c.fillRect(0,0,DESIGN_W,DESIGN_H);
    c.globalCompositeOperation = 'screen';
    const warm = c.createRadialGradient(760,300,40,760,300,850);
    warm.addColorStop(0,`rgba(255,224,180,${g.warmHighlight ?? .03})`); warm.addColorStop(1,'rgba(255,224,180,0)');
    c.fillStyle = warm; c.fillRect(0,0,DESIGN_W,DESIGN_H); c.restore();
    if (g.vignette) {
      const v = c.createRadialGradient(720,540,345,720,540,1040);
      v.addColorStop(0,'rgba(0,0,0,0)'); v.addColorStop(1,`rgba(0,0,8,${g.vignette})`);
      c.fillStyle = v; c.fillRect(0,0,DESIGN_W,DESIGN_H);
    }
    if (g.grain && grain) {
      const frame = Math.floor(t*timeline.output.fps), ox = frame*37%192, oy = frame*61%192;
      c.save(); c.globalAlpha = g.grain*2.4; c.globalCompositeOperation = 'overlay';
      const pattern = c.createPattern(grain,'repeat'); c.translate(-ox,-oy); c.fillStyle = pattern;
      c.fillRect(ox,oy,DESIGN_W,DESIGN_H); c.restore();
    }
  }

  function badge() {
    if (!timeline.placeholderBadge) return;
    c.save(); c.font = '500 22px "Noto Sans CJK SC", sans-serif'; c.textAlign = 'right';
    c.fillStyle = 'rgba(255,255,255,.72)'; c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 6;
    c.fillText('占位样片 · PLACEHOLDER',1390,42); c.restore();
  }

  async function seekVideo(video,target) {
    target = Math.max(0,target);
    if (Math.abs(video.currentTime-target)<1/240 && video.readyState>=2) return;
    await new Promise((resolve,reject) => {
      let done = false;
      const cleanup = () => { clearTimeout(timer); video.removeEventListener('seeked',seeked); video.removeEventListener('error',error); };
      const finish = err => { if (done) return; done = true; cleanup(); err ? reject(err) : resolve(); };
      const seeked = () => finish();
      const error = () => finish(new Error(`Video decode error at ${target}`));
      const timer = setTimeout(() => finish(new Error(`Video seek timed out at ${target}`)),8000);
      video.addEventListener('seeked',seeked,{once:true}); video.addEventListener('error',error,{once:true});
      video.currentTime = target;
    });
    if (Math.abs(video.currentTime-target)>.08) throw new Error(`Seek landed at ${video.currentTime}, expected ${target}`);
  }

  async function render(t) {
    c.setTransform(sceneScale,0,0,sceneScale,0,0); c.filter = 'none'; c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over'; c.clearRect(0,0,DESIGN_W,DESIGN_H);
    const segments = timeline.segments || [];
    const seg = segments.find(s => t>=s.start && t<s.end) || segments[segments.length-1];
    if (seg?.type === 'video') {
      await seekVideo(videos.get(seg.id),(seg.sourceStart||0)+(t-seg.start)*(seg.speed||1));
    }
    const sequenceImage = seg?.type === 'sequence' ? await sequenceFrame(seg,t) : null;
    background(seg);
    cloud(t,false);
    if (seg?.type === 'cutout' || seg?.layer === 'title-behind') titles(t);
    drawSegment(seg,t,sequenceImage);
    cloud(t,true); finalPhotos(t); hero(t);
    if (seg?.type !== 'cutout') titles(t);
    grade(t); captions(t); badge();
    const ending = timeline.ending || {};
    const dark = smooth((t-(ending.fadeStart ?? 18.35))/(ending.fadeDuration ?? .85));
    if (dark>0) { c.fillStyle = `rgba(0,3,12,${dark*.92})`; c.fillRect(0,0,DESIGN_W,DESIGN_H); }
  }

  function present(t) {
    ctx.setTransform(1,0,0,1,0,0); ctx.clearRect(0,0,canvas.width,canvas.height);
    const tr = (timeline.transitions||[]).find(x => t>=x.at && t<=x.at+x.duration);
    if (!tr) { ctx.drawImage(scene,0,0,canvas.width,canvas.height); return; }
    const p = clamp((t-tr.at)/tr.duration), intensity = Math.sin(p*Math.PI);
    ctx.save(); ctx.filter = `blur(${(5+intensity*22)*scale}px)`; ctx.globalAlpha = .34;
    for (let k=-2;k<=2;k++) ctx.drawImage(scene,(p-.5)*180*scale*k*.35,0,canvas.width,canvas.height);
    ctx.restore();
    ctx.drawImage(scene,0,0,canvas.width,canvas.height);
    ctx.fillStyle = `rgba(255,248,235,${Math.pow(intensity,1.7)*.88})`;
    ctx.fillRect(0,0,canvas.width,canvas.height);
  }

  window.__seek = async t => {
    if (!timeline) return;
    t = clamp(Number(t)||0,0,timeline.output.duration);
    await render(t); present(t);
    return {t};
  };

  async function boot(config) {
    try {
      timeline = config.timeline; copy = config.copy;
      const params = new URLSearchParams(location.search);
      const w = Number(params.get('w')) || timeline.output.width;
      const h = Number(params.get('h')) || timeline.output.height;
      canvas.width = w; canvas.height = h; canvas.style.width = w+'px'; canvas.style.height = h+'px';
      scene.width = w; scene.height = h; sceneScale = w/DESIGN_W;
      scale = sceneScale;
      await Promise.all([
        document.fonts.load('900 286px "Noto Serif CJK SC"'),
        document.fonts.load('700 48px "Noto Serif CJK SC"'),
        document.fonts.load('500 22px "Noto Sans CJK SC"')
      ]);
      await document.fonts.ready;
      makeGrain();
      const jobs = [];
      for (const seg of timeline.segments||[]) {
        if (seg.type === 'video') jobs.push(loadVideo(seg));
        else if (seg.type === 'sequence') jobs.push(loadSequence(seg));
        else jobs.push(loadImage(seg.src));
      }
      for (const p of timeline.photos?.items||[]) jobs.push(loadImage(p.src));
      await Promise.all(jobs);
      window.__timeline = timeline; window.__ready = true;
      await window.__seek(Number(params.get('t'))||0);
    } catch (err) { fail(err); throw err; }
  }

  window.__ready = false;
  (async () => {
    try {
      const [t,cp] = await Promise.all([fetch('../config/timeline.json'),fetch('../config/copy.json')]);
      if (!t.ok || !cp.ok) throw new Error('Cannot load timeline/copy JSON');
      await boot({timeline:await t.json(),copy:await cp.json()});
    } catch (err) { fail(err); }
  })();
})();

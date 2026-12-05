(function () {
  'use strict';

  const stage = document.getElementById('stage');
  const canvas3d = document.getElementById('game3d');
  const fxCanvas = document.getElementById('fx');
  const ctx = fxCanvas.getContext('2d');
  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best');
  const scoreNowEl = document.getElementById('scoreNow');
  const winTargetEl = document.getElementById('winTarget');
  const progressFill = document.getElementById('progressFill');
  const comboEl = document.getElementById('combo');
  const bombEl = document.getElementById('bombCount');
  const overlay = document.getElementById('overlay');
  const titleEl = overlay.querySelector('h1');
  const subtitleEl = overlay.querySelector('.subtitle');
  const diffBtns = overlay.querySelectorAll('.diff-btn');
  const backBtn = document.getElementById('backBtn');
  const modeEl = document.getElementById('mode');
  const endBtn = document.getElementById('endBtn');
  const flashEl = document.getElementById('flash');

  let W = 0, H = 0, DPR = 1, viewH = 13, viewW = 20;
  const APEX_MARGIN = 1.0; // 水果最高点距屏幕顶部留白

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 0, 14);
  const renderer = new THREE.WebGLRenderer({ canvas: canvas3d, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  scene.add(new THREE.AmbientLight(0xffffff, 0.72));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
  keyLight.position.set(-5, 8, 12);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x9b7bff, 0.55);
  rimLight.position.set(6, -4, 6);
  scene.add(rimLight);

  const TYPES = {
    watermelon: { skin: ['#2fbf5f', '#0b7a35'], flesh: '#ff5d7a', name: '西瓜', score: 10 },
    orange:     { skin: ['#ffb43c', '#e96a12'], flesh: '#ffd98a', name: '橙子', score: 10 },
    apple:      { skin: ['#ff5a68', '#b30f27'], flesh: '#fff0c4', name: '苹果', score: 10 },
    kiwi:       { skin: ['#b58a5a', '#6d4a24'], flesh: '#9bd94a', name: '猕猴桃', score: 10 },
    lemon:      { skin: ['#ffe36b', '#e0a91b'], flesh: '#fff3a8', name: '柠檬', score: 10 },
    bomb:       { skin: ['#3b3f4d', '#0c0d12'], flesh: '#ff6b3d', name: '炸弹', score: 0 }
  };
  const FRUIT_KEYS = ['watermelon', 'orange', 'apple', 'kiwi', 'lemon'];
  const DIFFICULTIES = {
    rookie: { name: '新手', grav: 7.5, gravAccel: 0.012, maxGravBoost: 2.0, win: 10000 },
    easy:   { name: '简单', grav: 9.2, gravAccel: 0.020, maxGravBoost: 3.0, win: 20000 },
    hard:   { name: '困难', grav: 11.5, gravAccel: 0.034, maxGravBoost: 4.5, win: 50000 },
    god:    { name: '神',   grav: 14.0, gravAccel: 0.050, maxGravBoost: 6.0, win: 100000 }
  };
  const TARGET_FRUITS = 5;
  const BOMB_CHANCE = 0.14;
  const BOMB_PENALTY = 50;
  const BOMB_DEATH = 5;
  const COMBO_WINDOW = 5;
  const DEPTH_LANES = [-2, -1, 0, 1, 2];

  let state = 'menu';
  let score = 0, best = 0, bombHits = 0;
  let elapsed = 0, spawnCooldown = 0, comboCount = 0, comboTimer = 0;
  let difficulty = DIFFICULTIES.rookie;
  let shake = 0, clock = 0;
  const fruits = [], halves = [], juices = [], texts = [];
  let trail = [];
  let audioCtx = null;
  let lastPointer = null, pointerDown = false;

  try {
    best = parseInt(localStorage.getItem('fruitSlashBest') || '0', 10) || 0;
    localStorage.removeItem('cutFruitHistory_v1');
  } catch (e) { best = 0; }
  bestEl.textContent = best;
  updateHud();
  updateBombHud();

  /* ---------- 工具 ---------- */
  function rand(a, b) { return a + Math.random() * (b - a); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // 固定最高点，用重力控制快慢：越难重力越大，上升/下落都更快
  function gravityNow() {
    const d = state === 'playing' ? difficulty : DIFFICULTIES.rookie;
    const boost = state === 'playing' ? Math.min(elapsed * d.gravAccel, d.maxGravBoost) : 0;
    return d.grav + boost;
  }

  // 每个水果占用独立深度平面，避免多个水果处在同一平面
  function freeLane() {
    const used = {};
    fruits.forEach(function (f) { if (!f.cut && typeof f.lane === 'number') used[f.lane] = true; });
    for (let i = 0; i < DEPTH_LANES.length; i++) {
      if (!used[i]) return i;
    }
    return Math.floor(Math.random() * DEPTH_LANES.length);
  }

  function updateBombHud() {
    if (bombEl) bombEl.textContent = '炸弹 ' + bombHits + '/' + BOMB_DEATH;
  }

  function updateHud() {
    scoreEl.textContent = score;
    scoreNowEl.textContent = score;
    winTargetEl.textContent = difficulty.win;
    progressFill.style.width = clamp(score / difficulty.win * 100, 0, 100) + '%';
  }

  function checkWin() {
    if (state === 'playing' && score >= difficulty.win) finishGame('win');
  }

  function resize() {
    W = stage.clientWidth;
    H = stage.clientHeight;
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    viewH = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
    viewW = viewH * camera.aspect;
    renderer.setSize(W, H, false);
    fxCanvas.width = Math.round(W * DPR);
    fxCanvas.height = Math.round(H * DPR);
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  function sound(freq, dur, type, gain) {
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, audioCtx.currentTime);
      o.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.55), audioCtx.currentTime + dur);
      g.gain.setValueAtTime(gain || 0.08, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* 音频不可用时静默 */ }
  }

  function flash(cls) {
    flashEl.className = 'flash';
    void flashEl.offsetWidth;
    flashEl.className = 'flash ' + cls;
  }

  /* ---------- 程序化纹理 ---------- */
  function fruitTexture(type) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const cfg = TYPES[type];
    const grad = g.createRadialGradient(90, 80, 20, 128, 128, 150);
    grad.addColorStop(0, cfg.skin[0]);
    grad.addColorStop(1, cfg.skin[1]);
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);

    if (type === 'watermelon') {
      g.strokeStyle = 'rgba(8,80,30,.75)';
      g.lineWidth = 18;
      for (let x = -40; x < 300; x += 48) {
        g.beginPath();
        g.moveTo(x, 0);
        g.bezierCurveTo(x + 26, 80, x - 26, 170, x + 10, 256);
        g.stroke();
      }
    } else if (type === 'orange' || type === 'lemon') {
      g.fillStyle = 'rgba(255,255,255,.13)';
      for (let i = 0; i < 500; i++) {
        g.beginPath();
        g.arc(Math.random() * 256, Math.random() * 256, Math.random() * 1.8 + .4, 0, 6.283);
        g.fill();
      }
    } else if (type === 'kiwi') {
      g.strokeStyle = 'rgba(80,50,25,.35)';
      g.lineWidth = 1;
      for (let i = 0; i < 700; i++) {
        const x = Math.random() * 256, y = Math.random() * 256;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + rand(-3, 3), y + rand(-3, 3)); g.stroke();
      }
    } else if (type === 'bomb') {
      g.fillStyle = 'rgba(255,255,255,.12)';
      g.beginPath(); g.ellipse(86, 74, 30, 48, -0.5, 0, 6.283); g.fill();
      g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 10;
      g.beginPath(); g.moveTo(0, 180); g.lineTo(256, 180); g.stroke();
      g.fillStyle = '#ffd76e';
      g.font = 'bold 110px sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('✕', 128, 128);
    }
    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace && 'colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    else if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    return tex;
  }
  // 切面/果核纹理：切开后能看见籽、果核和果肉纹理
  function cutTexture(type) {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    const flesh = TYPES[type].flesh;
    const grad = g.createRadialGradient(128, 128, 8, 128, 128, 124);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.28, flesh);
    grad.addColorStop(1, flesh);
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = 'rgba(255,255,255,.78)';
    g.lineWidth = 10;
    g.beginPath(); g.arc(128, 128, 118, 0, 6.283); g.stroke();

    if (type === 'watermelon') {
      g.fillStyle = '#2b1a10';
      for (let i = 0; i < 15; i++) {
        const a = rand(0, 6.283), r = rand(22, 98);
        g.save();
        g.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r);
        g.rotate(a);
        g.beginPath(); g.ellipse(0, 0, 4, 7, 0, 0, 6.283); g.fill();
        g.restore();
      }
    } else if (type === 'orange' || type === 'lemon') {
      g.strokeStyle = 'rgba(255,255,255,.82)';
      g.lineWidth = 5;
      for (let i = 0; i < 10; i++) {
        const a = i * 6.283 / 10;
        g.beginPath(); g.moveTo(128, 128);
        g.lineTo(128 + Math.cos(a) * 112, 128 + Math.sin(a) * 112); g.stroke();
      }
      g.fillStyle = 'rgba(255,255,255,.42)';
      g.beginPath(); g.arc(128, 128, 12, 0, 6.283); g.fill();
    } else if (type === 'apple') {
      g.strokeStyle = 'rgba(150,105,55,.65)';
      g.lineWidth = 4;
      g.beginPath(); g.moveTo(128, 76); g.quadraticCurveTo(152, 128, 128, 180); g.stroke();
      g.beginPath(); g.moveTo(128, 76); g.quadraticCurveTo(104, 128, 128, 180); g.stroke();
      g.fillStyle = '#5b3a1a';
      [[128, 98], [111, 133], [145, 133], [128, 158]].forEach(p => {
        g.beginPath(); g.ellipse(p[0], p[1], 4, 7, 0, 0, 6.283); g.fill();
      });
    } else if (type === 'kiwi') {
      g.fillStyle = '#f4ffd6';
      g.beginPath(); g.arc(128, 128, 22, 0, 6.283); g.fill();
      g.fillStyle = '#1f2a12';
      for (let i = 0; i < 18; i++) {
        const a = i * 6.283 / 18;
        g.beginPath();
        g.ellipse(128 + Math.cos(a) * 58, 128 + Math.sin(a) * 58, 3, 5, a, 0, 6.283);
        g.fill();
      }
    }
    const tex = new THREE.CanvasTexture(c);
    if (THREE.SRGBColorSpace && 'colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    else if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    return tex;
  }
  const textureCache = {};
  const cutTextureCache = {};

  /* ---------- 水果对象 ---------- */
  function makeFruit(type, x) {
    const cfg = TYPES[type];
    if (!textureCache[type]) textureCache[type] = fruitTexture(type);
    const radius = type === 'bomb' ? 0.95 : rand(0.82, 1.08);
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 28, 20),
      new THREE.MeshPhongMaterial({ map: textureCache[type], shininess: type === 'bomb' ? 60 : 28, specular: 0x444444 })
    );
    const group = new THREE.Group();
    group.add(mesh);
    if (type !== 'bomb' && Math.random() > 0.45) {
      const leaf = new THREE.Mesh(
        new THREE.SphereGeometry(radius * 0.28, 10, 8),
        new THREE.MeshPhongMaterial({ color: 0x4fbf5a, shininess: 20 })
      );
      leaf.scale.set(1.5, 0.25, 0.7);
      leaf.position.set(radius * 0.28, radius * 0.95, 0);
      leaf.rotation.z = -0.5;
      group.add(leaf);
    }
    if (type === 'bomb') {
      const fuse = new THREE.Mesh(
        new THREE.CylinderGeometry(0.05, 0.05, 0.45, 8),
        new THREE.MeshBasicMaterial({ color: 0x553311 })
      );
      fuse.position.y = radius + 0.18;
      fuse.rotation.z = 0.35;
      group.add(fuse);
      const spark = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xffdd55 })
      );
      spark.position.set(-0.08, radius + 0.42, 0);
      group.add(spark);
    }
    const lane = freeLane();
    group.position.set(x, -viewH / 2 - 1.6 + rand(-0.35, 0), DEPTH_LANES[lane]);
    group.rotation.set(rand(0, 6), rand(0, 6), rand(0, 6));
    group.userData.radius = radius;
    scene.add(group);

    const g = gravityNow();
    const apexY = viewH / 2 - APEX_MARGIN;
    const rise = Math.max(4, apexY - group.position.y);
    const speedY = Math.sqrt(2 * g * rise) + rand(-0.25, 0.45);
    const targetX = rand(-viewW * 0.3, viewW * 0.3);
    const speedX = (targetX - x) / (2 * speedY / g);
    return {
      obj: group, type: type, radius: radius, cfg: cfg, cut: false, grav: g, lane: lane,
      vel: new THREE.Vector3(clamp(speedX, -5.5, 5.5), speedY, 0),
      spin: new THREE.Vector3(rand(-2.4, 2.4), rand(-2.4, 2.4), rand(-1.8, 1.8))
    };
  }

  function spawnOne() {
    const type = Math.random() < BOMB_CHANCE ? 'bomb' : FRUIT_KEYS[(Math.random() * FRUIT_KEYS.length) | 0];
    const x = rand(-viewW / 2 + 1.2, viewW / 2 - 1.2);
    fruits.push(makeFruit(type, x));
  }

  // 始终保持同屏水果数量恒定；难度只影响速度，不影响数量
  function maintainFruits(dt) {
    spawnCooldown -= dt;
    if (fruits.length < TARGET_FRUITS && spawnCooldown <= 0) {
      spawnOne();
      spawnCooldown = 0.16;
    }
  }

  function removeFruit(f) {
    scene.remove(f.obj);
    f.obj.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  }

  /* ---------- 切开 ---------- */
  function makeHalf(f, phiStart) {
    const group = new THREE.Group();
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(f.radius, 22, 16, phiStart, Math.PI),
      new THREE.MeshPhongMaterial({ map: textureCache[f.type], shininess: 30, side: THREE.DoubleSide })
    );
    if (!cutTextureCache[f.type]) cutTextureCache[f.type] = cutTexture(f.type);
    const flesh = new THREE.Mesh(
      new THREE.CircleGeometry(f.radius, 22),
      new THREE.MeshPhongMaterial({ map: cutTextureCache[f.type], shininess: 12, side: THREE.DoubleSide })
    );
    if (phiStart === 0) flesh.rotation.y = Math.PI;
    group.add(shell, flesh);
    group.position.copy(f.obj.position);
    group.rotation.copy(f.obj.rotation);
    scene.add(group);
    return group;
  }

  function project(obj) {
    const rad = obj.userData.radius || 1;
    const p = obj.position.clone().project(camera);
    const r = obj.position.clone().add(new THREE.Vector3(rad, 0, 0)).project(camera);
    return {
      x: (p.x * 0.5 + 0.5) * W,
      y: (-p.y * 0.5 + 0.5) * H,
      radius: Math.max(12, Math.abs(r.x - p.x) * 0.5 * W)
    };
  }

  function distToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / l2;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function spawnJuice(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, 6.283), s = rand(80, 340);
      juices.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: rand(.45, .9), max: .9, color, size: rand(3, 9) });
    }
  }

  function addText(x, y, text, color) {
    texts.push({ x, y, text, color, life: .9 });
  }

  function cutFruit(f, dirX, dirY) {
    if (f.cut) return;
    f.cut = true;
    const sp = project(f.obj);
    const len = Math.hypot(dirX, dirY) || 1;
    const nx = dirX / len, ny = dirY / len;
    const px = -ny, py = nx;
    const wx = px, wy = -py;

    if (f.type === 'bomb') {
      sound(90, .6, 'sawtooth', .16);
      spawnJuice(sp.x, sp.y, '#ff7a3d', 70);
      spawnJuice(sp.x, sp.y, '#ffe066', 30);
      shake = 14;
      flash('red');
      score = Math.max(0, score - BOMB_PENALTY);
      updateHud();
      addText(sp.x, sp.y - 20, '-' + BOMB_PENALTY, '#ff6b6b');
      comboCount = 0;
      comboTimer = 0;
      comboEl.classList.remove('show');
      bombHits++;
      updateBombHud();
      removeFruit(f);
      fruits.splice(fruits.indexOf(f), 1);
      if (bombHits >= BOMB_DEATH) finishGame('bomb');
      return;
    }

    sound(rand(520, 760), .16, 'triangle', .09);
    spawnJuice(sp.x, sp.y, f.cfg.flesh, 34);
    spawnJuice(sp.x, sp.y, '#ffffff', 10);
    scene.remove(f.obj);

    const a = makeHalf(f, 0), b = makeHalf(f, Math.PI);
    const sep = 3.2;
    halves.push({ obj: a, grav: f.grav, vel: new THREE.Vector3(f.vel.x * .4 + wx * sep, f.vel.y * .5 + wy * sep + 1.2, 0), spin: new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-4, 4)), life: 1.8 });
    halves.push({ obj: b, grav: f.grav, vel: new THREE.Vector3(f.vel.x * .4 - wx * sep, f.vel.y * .5 - wy * sep + 1.2, 0), spin: new THREE.Vector3(rand(-6, 6), rand(-6, 6), rand(-4, 4)), life: 1.8 });
    f.obj.traverse(o => { if (o.geometry) o.geometry.dispose(); });
    fruits.splice(fruits.indexOf(f), 1);

    comboCount++;
    comboTimer = COMBO_WINDOW;
    const gain = f.cfg.score + Math.max(0, comboCount - 1) * 5;
    score += gain;
    updateHud();
    addText(sp.x, sp.y - 15, '+' + gain, comboCount > 1 ? '#7dffcf' : '#ffd76e');
    if (comboCount > 1) {
      comboEl.textContent = comboCount + ' 连切!';
      comboEl.classList.add('show');
    }
    checkWin();
  }

  function miss(f) {
    // 漏掉水果：不扣分、不失败，也不影响连击
  }

  /* ---------- 状态 ---------- */
  function clearScene() {
    [...fruits].forEach(removeFruit);
    fruits.length = 0;
    halves.forEach(h => scene.remove(h.obj));
    halves.length = 0;
    juices.length = 0; texts.length = 0; trail.length = 0;
  }

  function showMenu() {
    state = 'menu';
    overlay.classList.remove('over');
    titleEl.textContent = '切水果';
    subtitleEl.textContent = '选择难度，滑动切开飞起的 3D 水果';
    modeEl.textContent = '';
    clearScene();
    updateHud();
    overlay.classList.add('show');
  }

  function startGame(key) {
    difficulty = DIFFICULTIES[key] || DIFFICULTIES.rookie;
    state = 'playing';
    score = 0; elapsed = 0; spawnCooldown = 0; comboCount = 0; comboTimer = 0;
    bombHits = 0;
    modeEl.textContent = '难度 · ' + difficulty.name;
    comboEl.classList.remove('show');
    overlay.classList.remove('show', 'over');
    clearScene();
    updateHud();
    updateBombHud();
    sound(660, .18, 'triangle', .07);
  }

  function finishGame(reason) {
    if (state !== 'playing') return;
    const finalScore = score;
    if (finalScore > best) {
      best = finalScore;
      try { localStorage.setItem('fruitSlashBest', String(best)); } catch (e) {}
      bestEl.textContent = best;
    }
    score = 0;
    updateHud();
    state = reason === 'win' ? 'win' : 'over';
    titleEl.textContent = reason === 'win' ? '恭喜通关！' : (reason === 'bomb' ? '炸弹切太多啦！' : '本局结束');
    subtitleEl.textContent = reason === 'win'
      ? '达成 ' + difficulty.name + ' 目标 ' + difficulty.win + ' 分！'
      : (reason === 'bomb'
        ? '切到 ' + BOMB_DEATH + ' 个炸弹 · 本局 ' + finalScore + ' 分'
        : '本局 ' + finalScore + ' 分 · 最高 ' + best + ' 分');
    overlay.classList.add('over');
    setTimeout(() => overlay.classList.add('show'), reason === 'win' ? 300 : 200);
  }

  diffBtns.forEach(btn => btn.addEventListener('click', () => startGame(btn.dataset.diff)));
  backBtn.addEventListener('click', showMenu);
  endBtn.addEventListener('pointerdown', e => e.stopPropagation());
  endBtn.addEventListener('click', () => finishGame('end'));

  /* ---------- 输入 ---------- */
  function point(e) {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() };
  }

  function onDown(e) {
    if (state !== 'playing') return;
    pointerDown = true;
    lastPointer = point(e);
    trail.push({ x: lastPointer.x, y: lastPointer.y, t: lastPointer.t });
  }

  function onMove(e) {
    if (!pointerDown || state !== 'playing') return;
    if (e.cancelable) e.preventDefault();
    const p = point(e);
    const dx = p.x - lastPointer.x, dy = p.y - lastPointer.y;
    if (Math.hypot(dx, dy) < 5) return;
    trail.push({ x: p.x, y: p.y, t: p.t });
    if (trail.length > 40) trail.shift();
    if (Math.hypot(dx, dy) > 8) {
      for (let i = fruits.length - 1; i >= 0; i--) {
        const f = fruits[i];
        const sp = project(f.obj);
        if (distToSeg(sp.x, sp.y, lastPointer.x, lastPointer.y, p.x, p.y) < sp.radius * 0.95) {
          cutFruit(f, dx, dy);
        }
      }
    }
    lastPointer = p;
  }

  function onUp() { pointerDown = false; lastPointer = null; }

  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  overlay.addEventListener('pointerdown', e => e.stopPropagation());

  /* ---------- 主循环 ---------- */
  let prev = performance.now();
  function loop(now) {
    requestAnimationFrame(loop);
    const dt = Math.min((now - prev) / 1000, 0.05);
    prev = now;
    clock += dt;

    if (state === 'playing') {
      elapsed += dt;
      maintainFruits(dt);
      comboTimer -= dt;
      if (comboTimer <= 0 && comboCount) {
        comboCount = 0;
        comboEl.classList.remove('show');
      }
    } else if (state === 'menu' && Math.random() < dt * 0.8) {
      const f = makeFruit(FRUIT_KEYS[(Math.random() * FRUIT_KEYS.length) | 0], rand(-viewW / 3, viewW / 3));
      fruits.push(f);
    }

    // 水果物理
    for (let i = fruits.length - 1; i >= 0; i--) {
      const f = fruits[i];
      f.vel.y -= f.grav * dt;
      f.obj.position.addScaledVector(f.vel, dt);
      f.obj.rotation.x += f.spin.x * dt;
      f.obj.rotation.y += f.spin.y * dt;
      f.obj.rotation.z += f.spin.z * dt;
      if (f.obj.position.y < -viewH / 2 - 2.5) {
        if (state === 'playing' && !f.cut && f.type !== 'bomb') miss(f);
        removeFruit(f);
        fruits.splice(i, 1);
      }
    }

    // 切开的半块
    for (let i = halves.length - 1; i >= 0; i--) {
      const h = halves[i];
      h.vel.y -= h.grav * dt;
      h.obj.position.addScaledVector(h.vel, dt);
      h.obj.rotation.x += h.spin.x * dt;
      h.obj.rotation.y += h.spin.y * dt;
      h.life -= dt;
      if (h.life <= 0 || h.obj.position.y < -viewH / 2 - 3) {
        scene.remove(h.obj);
        h.obj.traverse(o => { if (o.geometry) o.geometry.dispose(); });
        halves.splice(i, 1);
      }
    }

    // 镜头震动
    const sx = shake ? rand(-shake, shake) : 0, sy = shake ? rand(-shake, shake) : 0;
    camera.position.x = sx * 0.03;
    camera.position.y = sy * 0.03;
    shake *= Math.pow(0.02, dt);
    if (shake < 0.2) shake = 0;

    renderer.render(scene, camera);
    drawFx(dt);
  }

  function drawFx(dt) {
    ctx.clearRect(0, 0, W, H);

    // 刀痕
    const t = performance.now();
    trail = trail.filter(p => t - p.t < 260);
    if (trail.length > 1) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.shadowColor = '#7df9ff';
      ctx.shadowBlur = 18;
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1], b = trail[i];
        const alpha = clamp(1 - (t - b.t) / 260, 0, 1);
        const width = 2 + alpha * 16;
        ctx.strokeStyle = 'rgba(125,249,255,' + (alpha * .55) + ')';
        ctx.lineWidth = width;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255,255,255,' + (alpha * .9) + ')';
        ctx.lineWidth = width * .32;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      ctx.restore();
    }

    // 果汁
    for (let i = juices.length - 1; i >= 0; i--) {
      const p = juices[i];
      p.life -= dt;
      if (p.life <= 0) { juices.splice(i, 1); continue; }
      p.vy += 520 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, 6.283); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 飘分
    for (let i = texts.length - 1; i >= 0; i--) {
      const tx = texts[i];
      tx.life -= dt;
      if (tx.life <= 0) { texts.splice(i, 1); continue; }
      tx.y -= 42 * dt;
      ctx.globalAlpha = clamp(tx.life / .9, 0, 1);
      ctx.fillStyle = tx.color;
      ctx.font = 'bold 24px "PingFang SC","Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 8;
      ctx.fillText(tx.text, tx.x, tx.y);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }


  var aboutBtn = document.getElementById('aboutBtn');
  var aboutOverlay = document.getElementById('aboutOverlay');
  var aboutClose = document.getElementById('aboutClose');
  if (aboutBtn && aboutOverlay && aboutClose) {
    aboutBtn.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    aboutBtn.addEventListener('click', function () { aboutOverlay.classList.add('show'); });
    aboutClose.addEventListener('click', function () { aboutOverlay.classList.remove('show'); });
    aboutOverlay.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    aboutOverlay.addEventListener('click', function (e) { if (e.target === aboutOverlay) aboutOverlay.classList.remove('show'); });
  }

  requestAnimationFrame(loop);
})();

// Interactive demos. Each one is drawn on a canvas and starts only when it is on screen.
const AMBER = "#f2b765", BLUE = "#7f97d8", WHITE = "#ffffff", SOFT = "#cdd6ec", GREEN = "#6fdc8c", RED = "#ff6b5e";
const stillness = matchMedia("(prefers-reduced-motion: reduce)").matches;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function slider(label, min, max, value, step, show, change) {
  const out = el("output");
  const input = el("input", { type: "range", min, max, step, value });
  input.setAttribute("aria-label", label);
  const update = () => { out.textContent = show(+input.value); };
  input.addEventListener("input", () => { update(); change(+input.value); });
  update();
  return el("label", { className: "slide" }, el("span", {}, label, out), input);
}

function choices(label, options, pick) {
  const group = el("div", { className: "choices" });
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", label);
  options.forEach(([name, value], i) => {
    const b = el("button", { type: "button", textContent: name });
    b.setAttribute("aria-pressed", String(i === 0));
    b.addEventListener("click", () => {
      for (const c of group.children) c.setAttribute("aria-pressed", String(c === b));
      pick(value);
    });
    group.append(b);
  });
  return group;
}

// Canvas that stays sharp on every screen, with a loop that rests when nobody can see it.
function stage(height, name) {
  const canvas = el("canvas");
  canvas.style.height = height;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", name);
  const pen = canvas.getContext("2d");
  const size = () => {
    const k = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) {
      canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
    }
    pen.setTransform(k, 0, 0, k, 0, 0);
    pen.clearRect(0, 0, w, h);
    return [w, h];
  };
  const loop = (frame) => {
    let seen = false, last = 0;
    const tick = (now) => {
      if (!seen) return;
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (canvas.clientWidth) frame(dt);
      requestAnimationFrame(tick);
    };
    new IntersectionObserver(([e]) => {
      const was = seen;
      seen = e.isIntersecting;
      if (seen && !was) { last = performance.now(); requestAnimationFrame(tick); }
    }).observe(canvas);
  };
  return { canvas, pen, size, loop };
}

function layout(root, title, text, controls, ...view) {
  root.replaceChildren(
    el("div", { className: "side" }, el("h3", { textContent: title }), el("p", { textContent: text }), ...controls),
    el("div", { className: "view" }, ...view));
}

/* 1. A heart that you can listen to */
function heartDemo(root) {
  const RATE = 2000, SPAN = 4.5, N = RATE * SPAN;
  const raw = new Float32Array(N), clean = new Float32Array(N);
  let head = 0, time = 0, bpm = 72, noise = 0.5, kind = "normal", split = 0.55, running = !stillness;
  let beats = [], count = 0;

  function plan(until) {
    let last = beats.length ? beats[beats.length - 1] : { t: -0.4, gap: 0.5 };
    while (last.t < until) {
      const T = 60 / bpm;
      count++;
      const early = kind === "extra" && count % 4 === 0;       // the next beat comes too soon
      const pause = kind === "extra" && count % 4 === 1;       // and is followed by a pause
      const beat = { t: last.t + last.gap, gap: early ? T * 0.6 : pause ? T * 1.4 : T, sys: Math.min(0.3, T * 0.38), murmur: kind === "murmur" };
      beats.push(beat);
      last = beat;
    }
    beats = beats.filter((b) => b.t > until - SPAN - 3);
  }

  // Sound of the heart at time t. The pitch can be raised for small speakers.
  function heart(t, list, pitch) {
    let v = 0;
    for (const b of list) {
      const x = t - b.t;
      if (x < -0.12 || x > 0.6) continue;
      const w1 = x / 0.03, w2 = (x - b.sys) / 0.022;
      v += 1.25 * Math.exp(-w1 * w1) * Math.sin(2 * Math.PI * 45 * pitch * x);
      v += 0.6 * Math.exp(-w2 * w2) * Math.sin(2 * Math.PI * 60 * pitch * (x - b.sys));
      if (b.murmur && x > 0.03 && x < b.sys - 0.02) {
        const shape = Math.sin(Math.PI * (x - 0.03) / (b.sys - 0.05));
        v += 0.17 * shape * (Math.sin(815 * pitch * t) + Math.sin(1021 * pitch * t + 1) + Math.sin(1190 * pitch * t + 2));
      }
    }
    return v;
  }

  // Butterworth filters that work on one sample at a time, as they do in a real device.
  function filter(cutoff, low) {
    const w = 2 * Math.PI * cutoff / RATE, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a0 = 1 + al;
    const b0 = (low ? 1 - c : 1 + c) / 2 / a0, b1 = (low ? 1 - c : -1 - c) / a0, a1 = -2 * c / a0, a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return (x) => {
      const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      return y;
    };
  }
  const high = filter(25, false), low1 = filter(210, true), low2 = filter(210, true);

  // Beat finder: follows the loudness of the filtered signal and looks for strong peaks.
  let level = 0, top = 0.3, before = 0, rising = false, found = [];
  function find(v, t) {
    level += (Math.abs(v) - level) * 0.03;
    top = Math.max(level, top * 0.9998, 0.05);
    if (level > before) rising = true;
    else if (rising) {
      rising = false;
      const gap = t - (found.length ? found[found.length - 1] : -1);
      if (before > top * 0.66 && gap > 0.27) found.push(t);
    }
    before = level;
    if (found.length > 12) found.shift();
  }

  function advance(seconds) {
    const n = Math.round(seconds * RATE);
    plan(time + seconds + 2);
    for (let i = 0; i < n; i++) {
      time += 1 / RATE;
      const drift = noise * (0.6 * Math.sin(3.4 * time) + 0.3 * Math.sin(8.2 * time + 1));
      const x = heart(time, beats, 1) + drift + (Math.random() - 0.5) * 2 * noise;
      const y = low2(low1(high(x)));
      raw[head] = x; clean[head] = y;
      head = (head + 1) % N;
      find(y, time);
    }
  }

  const readout = el("p", { className: "readout" });
  readout.setAttribute("aria-live", "off");
  const { canvas, pen, size, loop } = stage("clamp(230px, 40vw, 400px)", "A heart sound moving across the screen, noisy on the right and filtered on the left");

  function trace(data, x0, x1, w, h, color, thick) {
    pen.save(); pen.beginPath(); pen.rect(x0, 0, x1 - x0, h); pen.clip(); pen.beginPath();
    const step = Math.max(1, Math.floor(N / w / 5));
    for (let i = 0; i < N; i += step) pen.lineTo(i / N * w, h * (0.53 - data[(head + i) % N] * 0.27));
    pen.strokeStyle = color; pen.lineWidth = thick; pen.lineJoin = "round"; pen.stroke(); pen.restore();
  }

  function draw() {
    const [w, h] = size(), x = split * w;
    trace(clean, 0, x, w, h, AMBER, 2.5);
    trace(raw, x, w, w, h, BLUE, 1);
    pen.fillStyle = AMBER;
    for (const t of found) {
      const px = (1 - (time - t) / SPAN) * w;
      if (px > 0 && px < x) { pen.beginPath(); pen.arc(px, 16, 6, 0, 7); pen.fill(); }
    }
    pen.fillStyle = WHITE; pen.fillRect(x - 1, 0, 2, h);
    pen.beginPath(); pen.arc(x, h / 2, 17, 0, 7); pen.fill();
    pen.strokeStyle = "#13234a"; pen.lineWidth = 2.5; pen.beginPath();
    for (const s of [-1, 1]) { pen.moveTo(x + 4 * s, h / 2 - 6); pen.lineTo(x + 10 * s, h / 2); pen.lineTo(x + 4 * s, h / 2 + 6); }
    pen.stroke();
    const gaps = found.slice(1).map((t, i) => t - found[i]).slice(-7);
    if (gaps.length < 3) { readout.textContent = "Looking for beats..."; return; }
    const mean = gaps.reduce((a, b) => a + b) / gaps.length;
    const uneven = Math.max(...gaps) > Math.min(...gaps) * 1.45;
    readout.textContent = `Heart rate found: ${Math.round(60 / mean)} beats per minute${uneven ? ", with an uneven rhythm" : ""}`;
  }

  const move = (e) => {
    const r = canvas.getBoundingClientRect();
    split = Math.min(0.96, Math.max(0.04, (e.clientX - r.left) / r.width));
    if (!running) draw();
  };
  canvas.style.cursor = "ew-resize";
  canvas.style.touchAction = "pan-y";
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); move(e); });
  canvas.addEventListener("pointermove", (e) => { if (e.buttons) move(e); });

  // Sound
  let audio = null, playing = "off", soundTime = 0, timer = 0;
  const RATE2 = 8000;
  function sound(mode) {
    playing = mode;
    clearInterval(timer);
    if (audio) { audio.close(); audio = null; }
    if (mode === "off") return;
    audio = new AudioContext();
    const gain = audio.createGain();
    gain.gain.value = 0.5;
    let input = gain;
    if (mode === "clean") {
      for (const [type, f] of [["lowpass", 520], ["highpass", 80]]) {
        const b = audio.createBiquadFilter(); b.type = type; b.frequency.value = f; b.connect(input); input = b;
      }
    }
    gain.connect(audio.destination);
    let at = audio.currentTime + 0.08;
    soundTime = time + 0.08;
    const fill = () => {
      while (audio && at < audio.currentTime + 0.5) {
        const n = RATE2 / 5, buffer = audio.createBuffer(1, n, RATE2), d = buffer.getChannelData(0);
        plan(soundTime + 1);
        for (let i = 0; i < n; i++) d[i] = 0.55 * heart(soundTime + i / RATE2, beats, 2.6) + (Math.random() - 0.5) * noise * 0.7;
        const s = audio.createBufferSource(); s.buffer = buffer; s.connect(input); s.start(at);
        at += 0.2; soundTime += 0.2;
      }
    };
    fill();
    timer = setInterval(fill, 100);
  }
  root.addEventListener("leave", () => sound("off"));
  document.addEventListener("visibilitychange", () => { if (document.hidden && playing !== "off") quiet(); });

  const pauseButton = el("button", { type: "button", className: "plain", textContent: running ? "Pause" : "Start" });
  pauseButton.addEventListener("click", () => {
    running = !running;
    pauseButton.textContent = running ? "Pause" : "Start";
    if (!running) quiet();
  });
  const listen = choices("Sound", [["No sound", "off"], ["Hear it noisy", "noisy"], ["Hear it filtered", "clean"]], sound);
  function quiet() { listen.firstChild.click(); }
  const restart = () => { beats = beats.filter((b) => b.t < time + 0.1); found = []; };

  layout(root, "Listen to a heart",
    "Drag the white line to clean up the sound. The program finds the beats by itself and marks each one with a dot. My digital stethoscope also filters the sound before it estimates the heart rate.",
    [choices("Type of heart sound", [["Normal", "normal"], ["Murmur", "murmur"], ["Extra beat", "extra"]], (v) => { kind = v; count = 0; restart(); }),
     slider("Heart rate", 50, 130, bpm, 1, (v) => `${v} per minute`, (v) => { bpm = v; restart(); }),
     slider("Noise", 0, 1, noise, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => { noise = v; }),
     listen],
    canvas, el("div", { className: "under" }, readout, pauseButton),
    el("p", { className: "small", textContent: "This heart is simulated. The pitch is raised when you listen, so that small speakers can play it." }));

  advance(SPAN + 1);
  loop((dt) => { if (running) advance(dt); draw(); });
}

/* 2. A robotic arm that sorts fruit */
function armDemo(root) {
  const { canvas, pen, size, loop } = stage("clamp(300px, 44vw, 440px)", "A robotic arm above a table with an orange, a banana and an apple, and one basket for each");
  const readout = el("p", { className: "readout" });
  // Positions use the length of one arm segment as the unit, with the shoulder at (0, 0.55).
  const home = { x: -0.35, y: 1.25 };
  const start = () => [
    { name: "orange", x: -1.62, bin: 0.72 }, { name: "banana", x: -1.17, bin: 1.17 }, { name: "apple", x: -0.72, bin: 1.62 },
  ].map((f) => ({ ...f, x0: f.x, y: 0.1, done: false }));
  let fruit = start(), hand = { ...home }, goal = { ...home }, open = 1, queue = [], held = null, angles = [0, 0];

  function solve(x, y) {                       // inverse kinematics for two equal segments
    const dx = x, dy = y - 0.55, d = Math.min(Math.hypot(dx, dy), 1.98);
    const a = Math.atan2(dy, dx), bend = Math.acos(d / 2);
    const side = dx < 0 ? -1 : 1;              // keep the elbow up on both sides
    const s = a + side * bend, e = s - side * 2 * bend;
    return [s, e];
  }
  function sort(name) {
    const f = fruit.find((q) => q.name === name);
    if (!f || f.done || queue.length) return;
    queue = [
      { x: f.x, y: 0.75 }, { x: f.x, y: 0.4 }, { close: f }, { x: f.x, y: 1.0 }, { x: 0, y: 1.75 },
      { x: f.bin, y: 1.0 }, { x: f.bin, y: 0.62 }, { release: f }, { x: f.bin, y: 1.05 }, { ...home },
    ];
  }
  function step(dt) {
    const task = queue[0];
    if (task) {
      if (task.close) { open = Math.max(0, open - dt * 4); if (!open) { held = task.close; queue.shift(); } }
      else if (task.release) {
        held = null; open = Math.min(1, open + dt * 4); task.release.done = true;
        if (open === 1) queue.shift();
      } else goal = task;
    }
    const dx = goal.x - hand.x, dy = goal.y - hand.y, d = Math.hypot(dx, dy), v = Math.min(d, dt * (stillness ? 1.2 : 2.1));
    if (d > 0.001) { hand.x += dx / d * v; hand.y += dy / d * v; }
    if (task && !task.close && !task.release && d < 0.02) queue.shift();
    if (held) { held.x = hand.x; held.y = hand.y - 0.3; }
    for (const f of fruit) if (f.done && f !== held && f.y > 0.12) f.y = Math.max(0.12, f.y - dt * 1.8);
  }
  const FRUITS = {
    orange(r) { pen.fillStyle = "#f39a2d"; pen.beginPath(); pen.arc(0, 0, r, 0, 7); pen.fill(); },
    apple(r) {
      pen.fillStyle = "#d8413a"; pen.beginPath(); pen.arc(-r * 0.32, 0, r * 0.82, 0, 7); pen.arc(r * 0.32, 0, r * 0.82, 0, 7); pen.fill();
      pen.strokeStyle = "#8a5a33"; pen.lineWidth = r * 0.18; pen.beginPath(); pen.moveTo(0, -r * 0.6); pen.lineTo(r * 0.2, -r * 1.2); pen.stroke();
    },
    banana(r) { pen.strokeStyle = "#f6d34a"; pen.lineWidth = r * 0.72; pen.lineCap = "round"; pen.beginPath(); pen.arc(0, -r * 0.95, r * 1.25, 0.45, 2.69); pen.stroke(); },
  };
  let place = (x, y) => [0, 0], unit = 1;
  function draw() {
    const [w, h] = size();
    unit = Math.min(w / 4.15, h / 2.5);
    const base = h - unit * 0.42;
    place = (x, y) => [w / 2 + x * unit, base - y * unit];
    pen.fillStyle = "#24386b"; pen.fillRect(0, base, w, h - base);
    pen.font = `600 ${Math.max(10.5, unit * 0.105)}px "Atkinson Hyperlegible Next", sans-serif`; pen.textAlign = "center";
    for (const f of start()) {
      const [x, y] = place(f.bin, 0);
      pen.strokeStyle = SOFT; pen.lineWidth = 3; pen.lineJoin = "round"; pen.beginPath();
      pen.moveTo(x - unit * 0.2, y - unit * 0.26); pen.lineTo(x - unit * 0.15, y); pen.lineTo(x + unit * 0.15, y); pen.lineTo(x + unit * 0.2, y - unit * 0.26); pen.stroke();
      pen.fillStyle = WHITE; pen.fillText(f.name[0].toUpperCase() + f.name.slice(1), x, y + unit * 0.24);
    }
    for (const f of fruit) { pen.save(); pen.translate(...place(f.x, f.y)); FRUITS[f.name](unit * 0.1); pen.restore(); }
    const [s, e] = solve(hand.x, hand.y);
    const elbow = [Math.cos(s), 0.55 + Math.sin(s)], wrist = [elbow[0] + Math.cos(e), elbow[1] + Math.sin(e)];
    angles = [s * 180 / Math.PI, (e - s) * 180 / Math.PI];
    const P0 = place(0, 0), P1 = place(0, 0.55), P2 = place(...elbow), P3 = place(...wrist);
    const bar = (a, b, width, color) => { pen.strokeStyle = color; pen.lineWidth = width; pen.lineCap = "round"; pen.beginPath(); pen.moveTo(...a); pen.lineTo(...b); pen.stroke(); };
    pen.fillStyle = "#8fa3c9"; pen.fillRect(P0[0] - unit * 0.24, P0[1] - unit * 0.12, unit * 0.48, unit * 0.12);
    bar(P0, P1, unit * 0.2, "#8fa3c9"); bar(P1, P2, unit * 0.15, "#d7dfef"); bar(P2, P3, unit * 0.12, "#d7dfef");
    const tip = unit * 0.3, spread = unit * (0.09 + open * 0.07);
    for (const k of [-1, 1]) {
      pen.strokeStyle = AMBER; pen.lineWidth = unit * 0.045; pen.beginPath(); pen.moveTo(...P3);
      pen.lineTo(P3[0] + k * spread, P3[1] + tip * 0.45); pen.lineTo(P3[0] + k * spread * 0.85, P3[1] + tip); pen.stroke();
    }
    for (const p of [P1, P2, P3]) { pen.fillStyle = AMBER; pen.beginPath(); pen.arc(p[0], p[1], unit * 0.065, 0, 7); pen.fill(); }
    readout.textContent = `Shoulder ${Math.round(angles[0])}°, elbow ${Math.round(angles[1])}°`;
  }
  const at = (e) => {
    const r = canvas.getBoundingClientRect(), [x0, y0] = place(0, 0);
    return [(e.clientX - r.left - x0) / unit, (y0 - (e.clientY - r.top)) / unit];
  };
  canvas.addEventListener("pointermove", (e) => {
    if (queue.length) return;
    const [x, y] = at(e);
    goal = { x: Math.max(-1.75, Math.min(1.75, x)), y: Math.max(0.45, Math.min(2.2, y + 0.3)) };
    canvas.style.cursor = fruit.some((f) => !f.done && Math.hypot(f.x - x, f.y - y) < 0.25) ? "pointer" : "crosshair";
  });
  canvas.addEventListener("click", (e) => {
    const [x, y] = at(e), f = fruit.find((q) => !q.done && Math.hypot(q.x - x, q.y - y) < 0.28);
    if (f) sort(f.name);
  });
  const buttons = el("div", { className: "choices" });
  for (const f of fruit) {
    const b = el("button", { type: "button", textContent: `Sort the ${f.name}` });
    b.addEventListener("click", () => sort(f.name));
    buttons.append(b);
  }
  const back = el("button", { type: "button", className: "plain", textContent: "Put the fruit back" });
  back.addEventListener("click", () => { fruit = start(); queue = []; held = null; open = 1; goal = { ...home }; });
  layout(root, "Move a robotic arm",
    "Move your pointer and the arm follows it. Click a fruit and the arm will put it in the right basket. The program works out both joint angles at every moment, and my fruit-sorting robot reaches for fruit in the same way.",
    [buttons], canvas, el("div", { className: "under" }, readout, back));
  loop((dt) => { step(dt); draw(); });
}

/* 3. A controller that you can tune */
function tuneDemo(root) {
  const { canvas, pen, size } = stage("clamp(260px, 40vw, 400px)", "The position of a motor over time, compared with its target");
  const readout = el("p", { className: "readout" }), advice = el("p", { className: "advice" });
  advice.setAttribute("aria-live", "polite");
  const gain = { p: 12, i: 0, d: 0 }, T = 5, DT = 0.002;
  let past = null;
  function run({ p, i, d }) {                   // a motor that also has to hold up a weight
    const y = []; let x = 0, v = 0, sum = 0;
    for (let k = 0; k < T / DT; k++) {
      const e = 1 - x;
      const u = p * e + i * sum - d * v, limited = Math.max(-14, Math.min(14, u));
      if (u === limited) sum += e * DT;         // stop adding up the error when the motor is at its limit
      v += (-2 * v + 2 * limited - 2.4) * DT;
      x += v * DT;
      y.push(x);
    }
    const over = Math.max(0, Math.max(...y) - 1) * 100;
    let settled = y.length;
    while (settled > 0 && Math.abs(y[settled - 1] - 1) < 0.05) settled--;
    return { y, over, settled: settled * DT, miss: (1 - y[y.length - 1]) * 100, never: settled > y.length - 200 };
  }
  const isGood = (r) => r.over < 10 && !r.never && r.settled < 1.2;
  const cost = (r) => r.y.reduce((sum, v, k) => k % 10 ? sum : sum + k * DT * Math.abs(v - 1), 0) / 50 + r.over / 40 + r.settled / 4;
  const LIMIT = { p: 30, i: 30, d: 8 }, STEP = { p: 1, i: 1, d: 0.3 };
  function suggest() {                          // try small changes first, then bigger ones, and name the one that helps most
    const before = run(gain), now = cost(before);
    // the usual advice for each problem comes first, and any other change only if that doesn't help
    const usual = before.over >= 10 ? [["d", 1], ["i", -1], ["p", -1]] : before.miss > 4 ? [["i", 1], ["p", 1]] : [["p", 1], ["i", 1], ["d", -1], ["d", 1]];
    const all = [["p", 1], ["p", -1], ["i", 1], ["i", -1], ["d", 1], ["d", -1]];
    for (const [size, moves] of [[2, usual], [5, usual], [2, all], [5, all], [12, all]]) {
      let best = null, least = now * 0.98;
      for (const [k, way] of moves) {
        const next = Math.max(0, Math.min(LIMIT[k], gain[k] + way * size * STEP[k]));
        if (next === gain[k]) continue;
        const r = run({ ...gain, [k]: next }), c = isGood(r) ? -1 / (1 + r.settled) : cost(r);
        if (c < least) { least = c; best = [k, way]; }
      }
      if (best) return best;
    }
    return null;
  }
  function judge(r) {
    if (isGood(r)) return ["Well tuned. The motor reaches the target quickly and stays there.", true];
    const what = r.over > 25 ? "It swings too far past the target." : r.over >= 10 ? "It goes a little too far past the target."
      : r.miss > 4 ? "It stops short of the target because of the weight." : "It gets there, but slowly.";
    const next = suggest();
    return [next ? `${what} Try ${next[1] > 0 ? "raising" : "lowering"} ${next[0].toUpperCase()}.` : what, false];
  }
  function draw() {
    const [w, h] = size(), r = run(gain), X = (t) => 14 + t / T * (w - 28), Y = (v) => h - 24 - v * (h - 48) / 1.85;
    if (!w) return;
    pen.strokeStyle = "#3b4f85"; pen.lineWidth = 1;
    for (let s = 0; s <= T; s++) { pen.beginPath(); pen.moveTo(X(s), 8); pen.lineTo(X(s), h - 24); pen.stroke(); }
    pen.fillStyle = SOFT; pen.font = '16px "Atkinson Hyperlegible Next", sans-serif'; pen.textAlign = "center";
    for (let s = 1; s < T; s++) pen.fillText(`${s} s`, X(s), h - 4);
    pen.strokeStyle = WHITE; pen.lineWidth = 2; pen.setLineDash([9, 9]); pen.beginPath(); pen.moveTo(X(0), Y(1)); pen.lineTo(X(T), Y(1)); pen.stroke(); pen.setLineDash([]);
    pen.textAlign = "right"; pen.fillStyle = WHITE; pen.fillText("Target", X(T), Y(1) - 10);
    const line = (y, color, thick) => {
      pen.strokeStyle = color; pen.lineWidth = thick; pen.lineJoin = "round"; pen.beginPath();
      for (let k = 0; k < y.length; k += 5) pen.lineTo(X(k * DT), Y(Math.max(-0.05, Math.min(1.9, y[k]))));
      pen.stroke();
    };
    if (past) line(past, "#55699f", 2);
    const [text, good] = judge(r);
    line(r.y, good ? GREEN : AMBER, 3.5);
    advice.textContent = text;
    advice.classList.toggle("good", good);
    readout.textContent = `Overshoot ${Math.round(r.over)}%, ${r.never ? "not settled after 5 seconds" : `settles in ${r.settled.toFixed(1)} seconds`}`;
  }
  const set = (k) => { let hold = 0; return (v) => { if (Date.now() - hold > 600) past = run(gain).y; hold = Date.now(); gain[k] = v; draw(); }; };
  const show = (v) => v.toFixed(1);
  layout(root, "Tune a controller",
    "This controller moves a motor that is holding up a weight. Change P, I and D until the line turns green, which means the motor reaches the target quickly without swinging.",
    [slider("P, reacts to the error now", 0, 30, gain.p, 0.5, show, set("p")),
     slider("I, reacts to past error", 0, 30, gain.i, 0.5, show, set("i")),
     slider("D, slows the motor down", 0, 8, gain.d, 0.1, show, set("d")), advice],
    canvas, el("div", { className: "under" }, readout),
    el("p", { className: "small", textContent: "The faint line shows your last attempt." }));
  new ResizeObserver(draw).observe(canvas);
  document.fonts.ready.then(draw);
  root.solve = run;
  root.tune = { gain, run, isGood, suggest, judge };
}

/* 4. Real results from the maize and weed detector */
function weedDemo(root) {
  const PLANTS = [["m",212,0,405,150],["m",240,35,410,302],["w",454,292,506,338],["w",473,38,510,69],["w",81,140,109,169],["m",185,183,411,338],["w",164,31,180,51],["w",607,230,632,247],["w",462,269,489,292],["w",0,74,61,230],["w",407,155,428,178],["w",575,220,601,250],["w",162,62,182,93],["w",467,2,486,13],["w",612,60,632,82],["w",516,155,542,181],["w",540,239,567,271],["w",302,240,324,258],["w",613,276,631,289],["w",613,160,628,174],["w",114,290,125,301],["w",631,32,640,62],["w",528,80,578,121],["w",475,132,486,144],["w",509,176,528,191],["w",121,310,130,321],["w",239,226,251,234],["w",298,0,316,15],["w",213,131,220,140],["w",317,139,331,150],["w",613,84,627,95],["w",532,330,541,338],["w",126,172,133,179],["w",511,155,542,188]];
  const W = 640, H = 338;
  const { canvas, pen, size } = stage("auto", "A maize row seen from above, with maize marked in green and weeds in red or orange");
  canvas.style.aspectRatio = `${W} / ${H}`;
  const photo = el("img", { src: (root.dataset.base || "") + "media/maize-row.jpg", alt: "" });
  const readout = el("p", { className: "readout" });
  readout.setAttribute("aria-live", "polite");
  const maize = PLANTS.filter((p) => p[0] === "m"), weeds = PLANTS.filter((p) => p[0] === "w");
  let zone = 0.15, gone = false;
  const zones = () => maize.map(([, a, b, c, d]) => [a - zone * (c - a), b - zone * (d - b), c + zone * (c - a), d + zone * (d - b)]);
  const touches = (w, z) => w[1] < z[2] && w[3] > z[0] && w[2] < z[3] && w[4] > z[1];
  function draw() {
    const [w, h] = size(), k = w / W;
    if (!w) return;
    pen.drawImage(photo, 0, 0, w, h);
    const Z = zones(), safe = weeds.filter((q) => !Z.some((z) => touches(q, z)));
    pen.fillStyle = "rgba(60, 210, 100, .2)";
    pen.beginPath();
    for (const [a, b, c, d] of Z) pen.rect(a * k, b * k, (c - a) * k, (d - b) * k);
    pen.fill();
    const box = ([, a, b, c, d], color, thick) => { pen.strokeStyle = color; pen.lineWidth = thick; pen.strokeRect(a * k, b * k, (c - a) * k, (d - b) * k); };
    for (const m of maize) box(m, GREEN, 3);
    for (const q of weeds) {
      if (!safe.includes(q)) { box(q, "#ffb02e", 2.5); continue; }
      if (!gone) { box(q, RED, 2.5); continue; }
      const x = (q[1] + q[3]) / 2 * k, y = (q[2] + q[4]) / 2 * k, r = Math.max(6, 7 * k);
      pen.strokeStyle = RED; pen.lineWidth = 3.5; pen.beginPath();
      pen.moveTo(x - r, y - r); pen.lineTo(x + r, y + r); pen.moveTo(x + r, y - r); pen.lineTo(x - r, y + r); pen.stroke();
    }
    const left = weeds.length - safe.length;
    readout.textContent = gone ? `${safe.length} weeds removed and ${left} left alone to protect the maize`
      : `${safe.length} weeds can be removed and ${left} are too close to the maize`;
    approve.textContent = gone ? "Start again" : "Approve the plan";
  }
  const approve = el("button", { type: "button", className: "strong", textContent: "Approve the plan" });
  approve.addEventListener("click", () => { gone = !gone; draw(); });
  layout(root, "Protect the maize",
    "My detector found these plants in a real field photo. Maize is green, and any weed that touches the green zone is left alone. Change the size of the zone, then approve the plan as the farmer would.",
    [slider("Safety zone around the maize", 0, 0.6, zone, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => { zone = v; gone = false; draw(); }), approve],
    canvas, el("div", { className: "under" }, readout),
    el("p", { className: "small", textContent: "Photo from the ACRE Crop-Weed dataset, CC BY 4.0. The removal is simulated." }));
  photo.decode().then(draw, draw);
  new ResizeObserver(draw).observe(canvas);
}

/* 5. A water tank whose controller learns the tank */
function tankDemo(root) {
  const { canvas, pen, size, loop } = stage("clamp(280px, 40vw, 420px)", "A water tank with a target level, next to a chart of the water level over time");
  const readout = el("p", { className: "readout" }), advice = el("p", { className: "advice" });
  const TS = 5, SPEED = 30, POLE = 0.86, KEEP = 160;
  // What both controllers know at the start: a narrow tank with a small outlet.
  const START = [0.966925, 0.09834, 1.4998];   // effect of the level, effect of the inflow, and the level at rest
  let area = 0.5, outlet = 0.00186, target = 1.8, clock = 0, running = !stillness;
  const make = (learns) => ({ learns, h: 1.5, u: 1.009, m: [...START], P: [[0.01, 0, 0], [0, 0.01, 0], [0, 0, 0.05]], past: [] });
  const learner = make(true), fixed = make(false);
  const goals = [];

  function control(c) {                              // runs once in every five seconds of tank time
    const y = c.h + (Math.random() - 0.5) * 0.006;
    if (c.learns && c.x) {                           // recursive least squares
      const { x, P, m } = c, Px = P.map((r) => r[0] * x[0] + r[1] * x[1] + r[2] * x[2]);
      const s = 0.95 + x[0] * Px[0] + x[1] * Px[1] + x[2] * Px[2];
      const e = y - (m[0] * x[0] + m[1] * x[1] + m[2] * x[2]);
      if (Math.abs(e) > 0.004) {                     // learn only when there is something to learn
        for (let i = 0; i < 3; i++) m[i] += Px[i] / s * e;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) P[i][j] = (P[i][j] - Px[i] * Px[j] / s) / 0.95;
        const size = P[0][0] + P[1][1] + P[2][2];
        if (size > 0.2) for (const r of P) for (let j = 0; j < 3; j++) r[j] *= 0.2 / size;
      }
      m[2] += 0.05 * e;                              // always correct the resting level a little
      m[0] = Math.min(0.985, Math.max(0.94, m[0]));
      m[1] = Math.min(0.15, Math.max(0.055, m[1]));
    }
    const wish = y + (1 - POLE) * (target - y);      // where the level should be five seconds from now
    c.u = Math.min(3.2, Math.max(0, 1 + (wish - c.m[2] - c.m[0] * (y - 1.5)) / c.m[1]));
    c.x = [y - 1.5, c.u - 1, 1];
    c.past.push(c.h);
    if (c.past.length > KEEP) c.past.shift();
  }
  function advance(seconds) {
    const n = Math.round(seconds / 0.5);
    for (let i = 0; i < n; i++) {
      if (clock++ % (TS / 0.5) === 0) {
        control(learner); control(fixed);
        goals.push(target);
        if (goals.length > KEEP) goals.shift();
      }
      for (const c of [learner, fixed]) c.h = Math.max(0.01, c.h + 0.5 * (c.u / 100 - outlet * Math.sqrt(19.62 * c.h)) / area);
    }
  }

  const TOP = 2.6;
  let tankWidth = 0;
  function draw() {
    const [w, h] = size(), split = w * (w < 520 ? 0.36 : 0.32), Y = (v) => h - 26 - v / TOP * (h - 40);
    const wide = split * (area > 0.6 ? 0.8 : 0.5);
    tankWidth += (wide - tankWidth) * (tankWidth ? 0.12 : 1);
    const x0 = split / 2 - tankWidth / 2, x1 = x0 + tankWidth;
    pen.fillStyle = "#4f86e8"; pen.fillRect(x0, Y(learner.h), tankWidth, Y(0) - Y(learner.h));
    pen.fillStyle = "#4f86e8"; pen.fillRect(split / 2 - 3, 0, 2 + learner.u * 3, Y(learner.h));
    const hole = outlet > 0.0022 ? 22 : 12;
    pen.fillRect(x1, Y(0) - 8 - hole, 16, hole);
    pen.strokeStyle = SOFT; pen.lineWidth = 4; pen.lineJoin = "round"; pen.beginPath();
    pen.moveTo(x0, Y(TOP)); pen.lineTo(x0, Y(0)); pen.lineTo(x1, Y(0)); pen.lineTo(x1, Y(0) - 8);
    pen.moveTo(x1, Y(0) - 8 - hole); pen.lineTo(x1, Y(TOP)); pen.stroke();
    const left = split + 20, X = (i) => left + i / (KEEP - 1) * (w - left - 4);
    pen.strokeStyle = "#3b4f85"; pen.lineWidth = 1; pen.fillStyle = SOFT; pen.font = '15px "Atkinson Hyperlegible Next", sans-serif'; pen.textAlign = "left";
    for (const v of [0.5, 1, 1.5, 2, 2.5]) { pen.beginPath(); pen.moveTo(left, Y(v)); pen.lineTo(w, Y(v)); pen.stroke(); pen.fillText(`${v} m`, left + 4, Y(v) - 5); }
    const line = (data, color, thick, dash = []) => {
      pen.strokeStyle = color; pen.lineWidth = thick; pen.setLineDash(dash); pen.beginPath();
      data.forEach((v, i) => pen.lineTo(X(KEEP - data.length + i), Y(v)));
      pen.stroke(); pen.setLineDash([]);
    };
    line(goals, WHITE, 2, [8, 8]);
    line(fixed.past, BLUE, 2.5);
    line(learner.past, AMBER, 3.5);
    pen.strokeStyle = WHITE; pen.lineWidth = 2; pen.setLineDash([8, 8]); pen.beginPath(); pen.moveTo(x0 - 14, Y(target)); pen.lineTo(x1 + 14, Y(target)); pen.stroke(); pen.setLineDash([]);
    pen.fillStyle = WHITE; pen.beginPath(); pen.arc(x0 - 14, Y(target), 10, 0, 7); pen.fill();
    readout.textContent = `Target ${target.toFixed(2)} m, self-tuning ${learner.h.toFixed(2)} m, fixed ${fixed.h.toFixed(2)} m`;
  }
  const move = (e) => {
    const r = canvas.getBoundingClientRect(), h = r.height;
    target = Math.min(2.3, Math.max(0.6, (h - 26 - (e.clientY - r.top)) / (h - 40) * TOP));
    if (!running) draw();
  };
  canvas.style.touchAction = "pan-x";
  canvas.style.cursor = "ns-resize";
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); move(e); });
  canvas.addEventListener("pointermove", (e) => { if (e.buttons) move(e); });

  advice.textContent = "Open the outlet and watch both lines. The fixed controller stays below the target, but the self-tuning one works out what changed and comes back.";
  const pauseButton = el("button", { type: "button", className: "plain", textContent: running ? "Pause" : "Start" });
  pauseButton.addEventListener("click", () => { running = !running; pauseButton.textContent = running ? "Pause" : "Start"; });
  const key = el("p", { className: "small" });
  key.append(el("strong", { textContent: "Orange", style: "color:#f2b765" }), " is the self-tuning controller, ", el("strong", { textContent: "blue", style: "color:#9db2ea" }), " is the fixed one, and the dashed line is the target. The tank is simulated and runs 30 times faster than real time.");
  layout(root, "Control a water tank",
    "Drag the white dot to choose the water level, then change the tank while it is running. One controller keeps its first settings. The other learns how the tank behaves and retunes itself.",
    [choices("Tank", [["Narrow tank", 0.5], ["Wide tank", 0.8]], (v) => { area = v; }),
     choices("Outlet", [["Small outlet", 0.00186], ["Open it wider", 0.00265]], (v) => { outlet = v; }), advice],
    canvas, el("div", { className: "under" }, readout, pauseButton), key);
  root.sim = { learner, fixed, advance, set: (o) => { if (o.area) area = o.area; if (o.outlet) outlet = o.outlet; if (o.target) target = o.target; } };
  advance(300);
  loop((dt) => { if (running) advance(Math.max(0.5, dt * SPEED)); draw(); });
}

const DEMOS = { heart: heartDemo, arm: armDemo, tune: tuneDemo, weeds: weedDemo, tank: tankDemo };
for (const root of document.querySelectorAll("[data-demo]")) {
  if (!root.hidden) { DEMOS[root.dataset.demo](root); root.ready = true; }
}

// Tabs on the front page
const tabs = [...document.querySelectorAll('[role="tab"]')];
function openTab(tab, focus) {
  for (const t of tabs) {
    const panel = document.getElementById(t.getAttribute("aria-controls")), on = t === tab;
    t.setAttribute("aria-selected", String(on));
    t.tabIndex = on ? 0 : -1;
    if (!on && !panel.hidden) panel.dispatchEvent(new Event("leave"));
    panel.hidden = !on;
    if (on && !panel.ready) { DEMOS[panel.dataset.demo](panel); panel.ready = true; }
  }
  if (focus) tab.focus();
}
tabs.forEach((tab, i) => {
  tab.addEventListener("click", () => openTab(tab));
  tab.addEventListener("keydown", (e) => {
    const go = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (go) openTab(tabs[(i + go + tabs.length) % tabs.length], true);
  });
});
for (const link of document.querySelectorAll("[data-open]")) {
  link.addEventListener("click", () => openTab(document.getElementById(link.dataset.open)));
}

(function () {
'use strict';
var ID = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now();
var R = 26, REST = 0.96, DRAG = 0.12, MAX_V = 3000;
var HEARTBEAT_MS = 400, TIMEOUT_MS = 1500, GAP_TOL = 60;
var $ = function (i) { return document.getElementById(i); };
var canvas = $('c'), ctx = canvas.getContext('2d');
var W = 0, H = 0;
var ball = { x: 0, y: 0, vx: 0, vy: 0, active: false };
var peers = new Map();          // id -> { b: bounds, seen: performance.now() at receipt }
var seenHandoffs = new Set();   // dedupe ids already applied
var ghost = null;               // translucent echo of the ball half-way through a portal
var dragging = false, samples = [];
var raf = 0, hb = 0, last = 0, lastGeo = '', closed = false;
var channel = null;
try { channel = new BroadcastChannel('portaltab-sync'); } catch (e) { channel = null; }

$('hudId').textContent = 'WINDOW ' + ID.slice(0, 8);

/* ---- geometry ---- */
function getWindowBounds(id) {
  var chromeOffsetY = window.outerHeight - window.innerHeight;   // toolbar/tab strip height
  return { id: id, x: window.screenX, y: window.screenY + chromeOffsetY, width: window.innerWidth, height: window.innerHeight, timestamp: Date.now() };
}
function resize() {
  var dpr = window.devicePixelRatio || 1;
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ball.x = Math.min(Math.max(ball.x, R), W - R); ball.y = Math.min(Math.max(ball.y, R), H - R);
  sendBounds();
}

/* ---- messaging ---- */
function send(m) { if (channel && !closed) { try { channel.postMessage(m); } catch (e) {} } }
function sendBounds() { send({ type: 'bounds', id: ID, hasBall: ball.active, bounds: getWindowBounds(ID) }); }
if (channel) channel.onmessage = function (e) {
  var m = e.data; if (!m || m.id === ID) return;
  if (m.type === 'bounds') {
    var fresh = !peers.has(m.id);
    peers.set(m.id, { b: m.bounds, seen: performance.now(), hasBall: !!m.hasBall });
    if (m.hasBall && ball.active && ID > m.id) ball.active = false;   // two balls after a simultaneous start: higher id yields
    if (fresh) sendBounds();                                  // answer new peers immediately
  } else if (m.type === 'bye') { peers.delete(m.id); }
  else if (m.type === 'handoff') { receiveHandoff(m); }
  else if (m.type === 'ghost') { var me = getWindowBounds(ID); ghost = { x: m.gx - me.x, y: m.gy - me.y, until: performance.now() + 120 }; }
  else if (m.type === 'reset') { ball.active = false; }
};

/* ---- peers / portals ---- */
function prune() {
  var now = performance.now();
  peers.forEach(function (p, id) { if (now - p.seen > TIMEOUT_MS) peers.delete(id); });   // heartbeat timeout
}
function portals() {
  prune();
  var me = getWindowBounds(ID), res = { me: me, left: null, right: null };
  peers.forEach(function (p, id) {
    var b = p.b, top = Math.max(me.y, b.y), bottom = Math.min(me.y + me.height, b.y + b.height);
    if (bottom - top < R * 2) return;
    var c = { id: id, b: b, top: top, bottom: bottom };
    if (Math.abs(b.x - (me.x + me.width)) <= GAP_TOL && (!res.right || bottom - top > res.right.bottom - res.right.top)) res.right = c;
    if (Math.abs((b.x + b.width) - me.x) <= GAP_TOL && (!res.left || bottom - top > res.left.bottom - res.left.top)) res.left = c;
  });
  return res;
}
function inRange(c, me) { var gy = me.y + ball.y; return gy >= c.top && gy <= c.bottom; }

/* ---- handoff ---- */
function handoff(side, P) {
  var c = P[side], me = P.me;
  var gx = me.x + ball.x, gy = me.y + ball.y;                 // shared screen space
  var localX = gx - c.b.x, localY = gy - c.b.y;               // y is re-based on the peer's own top (handles vertical offset)
  localX = side === 'right' ? Math.max(localX, 0) : Math.min(localX, c.b.width);
  var msg = { type: 'handoff', handoffId: (crypto.randomUUID ? crypto.randomUUID() : ID + Date.now()), id: ID, to: c.id, side: side,
    ball: { x: localX, y: localY, vx: ball.vx, vy: ball.vy, speed: Math.hypot(ball.vx, ball.vy), angle: Math.atan2(ball.vy, ball.vx) } };
  ball.active = false;                                        // sender stops owning the ball in the same frame
  send(msg);
}
function receiveHandoff(m) {
  if (m.to !== ID || seenHandoffs.has(m.handoffId)) return;   // not for me / already applied
  seenHandoffs.add(m.handoffId);
  if (seenHandoffs.size > 50) seenHandoffs.delete(seenHandoffs.values().next().value);
  ball.x = m.ball.x; ball.y = Math.min(Math.max(m.ball.y, R), H - R);
  ball.vx = m.ball.vx; ball.vy = m.ball.vy; ball.active = true;
}

/* ---- physics ---- */
function step(dt) {
  var P = portals(), me = P.me;
  updateEdges(P);
  if (!ball.active) return P;
  if (!dragging) {
    ball.x += ball.vx * dt; ball.y += ball.vy * dt;
    var k = Math.exp(-DRAG * dt); ball.vx *= k; ball.vy *= k;
  }
  if (ball.y - R < 0) { ball.y = R; ball.vy = Math.abs(ball.vy) * REST; }
  if (ball.y + R > H) { ball.y = H - R; ball.vy = -Math.abs(ball.vy) * REST; }
  if (dragging) { ball.x = Math.min(Math.max(ball.x, R), W - R); return P; }
  if (ball.vx > 0) {
    if (P.right && inRange(P.right, me)) { if (ball.x >= W) { handoff('right', P); return P; } else if (ball.x + R > W) sendGhost(me); }
    else if (ball.x + R > W) { ball.x = W - R; ball.vx = -Math.abs(ball.vx) * REST; }
  } else if (ball.vx < 0) {
    if (P.left && inRange(P.left, me)) { if (ball.x <= 0) { handoff('left', P); return P; } else if (ball.x - R < 0) sendGhost(me); }
    else if (ball.x - R < 0) { ball.x = R; ball.vx = Math.abs(ball.vx) * REST; }
  }
  return P;
}
function sendGhost(me) { send({ type: 'ghost', id: ID, gx: me.x + ball.x, gy: me.y + ball.y }); }

/* ---- visuals ---- */
function updateEdges(P) {
  [['left', 'edgeL'], ['right', 'edgeR']].forEach(function (s) {
    var el = $(s[1]), c = P[s[0]];
    if (c) { el.style.top = (c.top - P.me.y) + 'px'; el.style.height = (c.bottom - c.top) + 'px'; }
    el.classList.toggle('on', !!c);
  });
  $('hudPortals').textContent = 'PORTALS L ' + (P.left ? '●' : '✕') + ' · R ' + (P.right ? '●' : '✕');
  var n = peers.size;
  $('hudStatus').textContent = n ? 'CONNECTED · ' + n + (n > 1 ? ' PEERS' : ' PEER') : 'SEARCHING…';
}
function drawBall(x, y, a) {
  ctx.globalAlpha = a;
  ctx.fillStyle = '#dc0a3c'; ctx.beginPath(); ctx.arc(x, y, R, 0, 6.2832); ctx.fill();
  ctx.strokeStyle = '#f2ebe1'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x, y, R * 0.62, 0, 6.2832); ctx.stroke();
  ctx.fillStyle = '#f2ebe1'; ctx.beginPath(); ctx.arc(x, y, R * 0.2, 0, 6.2832); ctx.fill();
  ctx.globalAlpha = 1;
}
function render() {
  ctx.clearRect(0, 0, W, H);
  if (ghost && ghost.until > performance.now() && !ball.active) drawBall(ghost.x, ghost.y, 0.85);
  if (ball.active) drawBall(ball.x, ball.y, 1);
}

/* ---- loop ---- */
function frame(t) {
  if (closed) return;
  var dt = Math.min((t - (last || t)) / 1000, 0.05); last = t;     // delta time, clamped for tab-switch spikes
  var geo = [window.screenX, window.screenY, window.innerWidth, window.innerHeight, window.outerHeight].join();
  if (geo !== lastGeo) { lastGeo = geo; if (window.innerWidth !== W || window.innerHeight !== H) resize(); else sendBounds(); }
  step(dt); render();
  raf = requestAnimationFrame(frame);
}

/* ---- click & flick ---- */
canvas.addEventListener('pointerdown', function (e) {
  if (!ball.active || Math.hypot(e.clientX - ball.x, e.clientY - ball.y) > R * 2.4) return;
  dragging = true; samples = []; ball.vx = ball.vy = 0;
  try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  canvas.style.cursor = 'grabbing';
});
canvas.addEventListener('pointermove', function (e) {
  if (!dragging) return;
  ball.x = e.clientX; ball.y = Math.min(Math.max(e.clientY, R), H - R);
  var n = performance.now(); samples.push({ x: e.clientX, y: e.clientY, t: n });
  while (samples.length > 2 && n - samples[0].t > 100) samples.shift();
});
function release() {
  if (!dragging) return;
  dragging = false; canvas.style.cursor = 'grab';
  var a = samples[0], b = samples[samples.length - 1], now = performance.now();
  if (a && b && b !== a && now - b.t < 80) {
    var s = (b.t - a.t) / 1000;
    if (s > 0.005) {
      var vx = (b.x - a.x) / s, vy = (b.y - a.y) / s, sp = Math.hypot(vx, vy);
      if (sp > MAX_V) { vx *= MAX_V / sp; vy *= MAX_V / sp; }
      ball.vx = vx; ball.vy = vy;
    }
  }
}
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);

/* ---- reset / spawn ---- */
function spawn() {
  var ang = Math.random() * 6.2832, sp = 500;
  ball.x = W / 2; ball.y = H / 2; ball.vx = Math.cos(ang) * sp; ball.vy = Math.sin(ang) * sp; ball.active = true;
}
$('reset').addEventListener('click', function () { send({ type: 'reset', id: ID }); spawn(); });

/* ---- lifecycle ---- */
function teardown() {
  if (closed) return;
  send({ type: 'bye', id: ID });
  closed = true;
  cancelAnimationFrame(raf); clearInterval(hb);
  window.removeEventListener('resize', resize);
  if (channel) { channel.onmessage = null; channel.close(); }
}
window.addEventListener('beforeunload', teardown);
window.addEventListener('pagehide', teardown);
window.addEventListener('resize', resize);

resize();
hb = setInterval(sendBounds, HEARTBEAT_MS);
setTimeout(function () {                                   // first window (lowest id if several start together) owns the ball
  if (closed || ball.active) return;
  var someoneHasBall = false, lowest = true;
  peers.forEach(function (p, id) { if (p.hasBall) someoneHasBall = true; if (id < ID) lowest = false; });
  if (!someoneHasBall && lowest) spawn();
}, 600);
raf = requestAnimationFrame(frame);
window.__portal = { get ball() { return ball; }, get peers() { return peers; }, portals: portals };
})();

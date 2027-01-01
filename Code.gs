// Cover Your Assets scorekeeper: shared game storage (Google Apps Script web app)
var VALUES = [5000, 10000, 15000, 20000, 25000, 50000];
var GOAL = 1000000, MAX_PLAYERS = 8, MAX_AGE = 24 * 60 * 60 * 1000;

function doPost(e) {
  var out, lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    out = handle(JSON.parse(e.postData.contents));
  } catch (err) {
    out = { error: err.userMessage || 'Something went wrong. Try again.' };
  } finally {
    lock.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function fail(msg) { var e = new Error(msg); e.userMessage = msg; throw e; }
function store() { return PropertiesService.getScriptProperties(); }
function load(code) {
  var raw = store().getProperty('g' + code);
  if (!raw) fail('No game with that code.');
  return JSON.parse(raw);
}
function save(g) { g.updated = Date.now(); store().setProperty('g' + g.code, JSON.stringify(g)); }
function cleanup() {
  var all = store().getProperties();
  for (var k in all) if (Date.now() - JSON.parse(all[k]).updated > MAX_AGE) store().deleteProperty(k);
}
function cleanName(g, name) {
  var n = String(name || '').trim().slice(0, 16);
  if (!n) fail('Enter a name.');
  if (g.players.some(function (p) { return p.name.toLowerCase() === n.toLowerCase(); })) fail('That name is taken.');
  return n;
}
function addPlayer(g, name, token) {
  if (g.players.length >= MAX_PLAYERS) fail('This game is full.');
  var p = { id: g.nextId++, name: cleanName(g, name), token: token || '', joined: g.round };
  g.players.push(p);
  return p;
}
function totals(g) {
  var t = {};
  g.players.forEach(function (p) {
    t[p.id] = g.rounds.reduce(function (s, r) {
      return s + (r[p.id] || []).reduce(function (a, n, i) { return a + n * VALUES[i]; }, 0);
    }, 0);
  });
  return t;
}
// A round ends when every player has saved; then check for a winner.
function settle(g) {
  var cur = g.rounds[g.round] || {};
  if (g.players.length && g.players.every(function (p) { return cur[p.id]; })) g.round++;
  var t = totals(g), best = 0, lead = [];
  var midRound = g.rounds[g.round] && Object.keys(g.rounds[g.round]).length;
  g.players.forEach(function (p) {
    if (t[p.id] > best) { best = t[p.id]; lead = [p.id]; } else if (t[p.id] === best) lead.push(p.id);
  });
  g.winner = (!midRound && g.round > 0 && best >= GOAL && lead.length === 1) ? lead[0] : null;
}
function view(g, token) {
  var me = g.players.filter(function (p) { return p.token && p.token === token; })[0];
  var t = totals(g);
  return {
    code: g.code, mode: g.mode, round: g.round, winner: g.winner, isHost: token === g.host,
    me: me ? me.id : null, rounds: g.rounds,
    players: g.players.map(function (p) { return { id: p.id, name: p.name, total: t[p.id] }; })
  };
}

function handle(q) {
  var token = String(q.token || '');
  if (token.length < 16) fail('Please reload the app.');
  if (q.action === 'create') {
    cleanup();
    var code;
    do { code = String(Math.floor(10000 + Math.random() * 90000)); } while (store().getProperty('g' + code));
    var g = { code: code, host: token, mode: q.mode === 'host' ? 'host' : 'own', players: [], rounds: [], round: 0, nextId: 1, winner: null };
    addPlayer(g, q.name, token);
    save(g);
    return view(g, token);
  }
  var game = load(String(q.code || '').replace(/\D/g, ''));
  var isHost = token === game.host;
  var mine = game.players.filter(function (p) { return p.token === token; })[0];

  if (q.action === 'get') return view(game, token);
  if (q.action === 'join') {
    if (!mine && game.mode === 'own') addPlayer(game, q.name, token);
  } else if (q.action === 'add') {
    if (!isHost) fail('Only the host can add players.');
    addPlayer(game, q.name, '');
    settle(game);
  } else if (q.action === 'remove') {
    if (!isHost) fail('Only the host can remove players.');
    var target = game.players.filter(function (p) { return p.id === q.player; })[0];
    if (!target || target.token === game.host) fail('That player cannot be removed.');
    game.players = game.players.filter(function (p) { return p !== target; });
    game.rounds.forEach(function (r) { delete r[target.id]; });
    settle(game);
  } else if (q.action === 'hand') {
    var player = game.players.filter(function (p) { return p.id === q.player; })[0];
    if (!player) fail('That player is not in this game.');
    if (!isHost && !(game.mode === 'own' && mine && mine.id === player.id)) fail('You cannot change this score.');
    var round = Number(q.round);
    if (!(round >= 0 && round <= game.round && Math.floor(round) === round)) fail('That hand is not open.');
    if (!Array.isArray(q.counts) || q.counts.length !== VALUES.length) fail('Bad card counts.');
    while (game.rounds.length <= round) game.rounds.push({});
    game.rounds[round][player.id] = q.counts.map(function (n) { return Math.max(0, Math.min(20, Math.floor(Number(n) || 0))); });
    settle(game);
  } else if (q.action === 'end') {
    if (!isHost) fail('Only the host can end the game.');
    store().deleteProperty('g' + game.code);
    return { ended: true };
  } else fail('Unknown request.');
  save(game);
  return view(game, token);
}

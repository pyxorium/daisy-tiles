// Daisy's saved state (Dec 2026, DS1 to DS14): a match against the bot saved between turns, checked, and picked up by
// two fresh houses with fresh dice; the finished record still checks from end to end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { savedMatch, canSaveMatch, checkSaved, resumeSaved, checkSnapshot, resumeFrom, viewOf, step } from '../house/referee.js';
import { verifyMatch, verifyUnfinished } from '../house/verify.js';
import { recordFor, checkRecord } from '../page/record.js';
import { botMove } from '../house/bot.js';
import { makeSim, randomPlayer, playOut, ACCOUNTS, BOT } from './table-sim.mjs';

const json = (x) => JSON.parse(JSON.stringify(x));
const you = (sim) => randomPlayer(sim, { bankAt: 6 });
const bot = (view) => botMove(view, { bankAt: 8 });
// Plays until it's the start of seat 1's turn with at least `turns` turns behind it (or the match is over).
function playTo(sim, turns) {
  for (let k = 0; k < 5000; k++) {
    sim.flush();
    if (sim.shared(0).phase === 'over') return false;
    if (canSaveMatch(sim.houses[0]) && sim.shared(0).play.turns.length >= turns) return true;
    for (const [i, s] of [[0, you(sim)], [1, bot]]) { const m = s(sim.view(i)); if (m) { sim.act(i, m); break; } }
    sim.now += 50;
  }
  throw new Error('never got there');
}
function botTable(seed, opts = {}) {
  const sim = makeSim({ seed, players: [ACCOUNTS[0], BOT], ...opts });
  sim.seat(); sim.flush();
  sim.act(0, { kind: 'pick', glaze: 'jade' }); sim.flush();
  return sim;
}
// The first seed from `from` whose match reaches a save after `turns` turns.
function savedAt(turns, from = 1, opts) {
  for (let seed = from; seed < from + 200; seed++) { const sim = botTable(seed, opts); if (playTo(sim, turns)) return { sim, seed, data: json(savedMatch(sim.houses[0])) }; }
  throw new Error('no such match');
}
// Two fresh houses with the file, on another computer (other random numbers).
function pickUp(data, seed, opts = {}) {
  const sim = makeSim({ seed, players: [ACCOUNTS[0], BOT], ...opts });
  for (const me of [1, 2]) {
    const r = resumeSaved(json(data), { me, ...(opts.chainLength ? { chainLength: opts.chainLength } : {}) });
    assert.ok(r.state, r.problem);
    sim.houses[me - 1] = r.state;
  }
  for (const i of [0, 1]) sim.deliver(i, { from: 'page', kind: 'reconnected' });
  sim.flush();
  return sim;
}

test('saving is only between turns, against the bot: not before the coin, mid-turn, on the bot\'s turn, after the end, or with a person', () => {
  const sim = makeSim({ seed: 5, players: [ACCOUNTS[0], BOT] });
  assert.equal(savedMatch(sim.houses[0]), null);
  sim.seat(); sim.flush();
  assert.equal(savedMatch(sim.houses[0]), null, 'choosing glazes');
  const s = savedAt(2).sim;
  assert.ok(savedMatch(s.houses[0]));
  assert.equal(savedMatch(s.houses[1]), null, 'the bot\'s house saves nothing');
  s.act(0, { kind: 'roll' });
  assert.equal(savedMatch(s.houses[0]), null, 'a roll under way');
  s.flush();
  assert.equal(savedMatch(s.houses[0]), null, 'mid-turn, or the bot\'s turn after a 1');
  playOut(s, [you(s), bot]);
  assert.equal(savedMatch(s.houses[0]), null, 'over');
  const people = makeSim({ seed: 9 });
  people.seat(); people.flush();
  people.act(0, { kind: 'pick', glaze: 'jade' }); people.act(1, { kind: 'pick', glaze: 'glow' }); people.flush();
  assert.equal(savedMatch(people.houses[0]), null); assert.equal(savedMatch(people.houses[1]), null);
});

test('the saved match holds no secret: neither house\'s seed, nor any link that hasn\'t been revealed', () => {
  const { sim, data } = savedAt(4);
  const text = JSON.stringify(data);
  for (const h of sim.houses) for (const seed of h.local.seeds) assert.ok(!text.includes(seed));
  assert.deepEqual(Object.keys(data).sort(), ['game', 'match', 'seat', 'v']);
  for (const k of ['winner', 'ending', 'seeds', 'local']) assert.ok(!(k in data.match), k);
  assert.ok(text.length < 20000);
  assert.ok(verifyUnfinished(data.match).ok);
  assert.equal(verifyMatch(data.match).ok, false, 'an unfinished match is not a finished one');
});

test('picked up: the same table, fresh commitments, both houses agree, and the finished record checks end to end', () => {
  for (const turns of [0, 1, 3, 6]) {
    const { sim, data } = savedAt(turns, 1 + turns * 300);
    const back = pickUp(data, 9000 + turns);
    assert.deepEqual(back.shared(0), back.shared(1));
    assert.deepEqual(back.shared(0).play, sim.shared(0).play);
    assert.equal(back.shared(0).matchId, sim.shared(0).matchId);
    assert.ok(back.ignored.flat().every((x) => x.why === 'already had it'), 'nothing refused but a repeat');
    const fresh = back.shared(0).chains.at(-1);
    assert.equal(fresh.fromRoll, sim.shared(0).history.filter((h) => h.type === 'roll').length + 1);
    assert.ok(fresh.commitments.every((c) => c && !JSON.stringify(sim.shared(0).chains).includes(c)), 'new chains');
    const v = viewOf(back.houses[0]);
    assert.equal(v.canRoll, true); assert.equal(v.coin.at, 0, 'no second coin toss on screen');
    playOut(back, [you(back), bot]);
    assert.deepEqual(back.shared(0), back.shared(1));
    const result = back.result(0);
    assert.equal(result.resumed, 1);
    assert.equal(result.rechains.length, 1);
    assert.ok(verifyMatch(result).ok, verifyMatch(result).problem);
    assert.equal(checkRecord(recordFor(result, 1, null)), null);
    assert.deepEqual(result.turns.slice(0, data.match.turns.length), data.match.turns, 'the turns before the save stand');
  }
});

test('the dice after picking up are new: the same file picked up on two computers rolls differently', () => {
  const { data } = savedAt(1, 700);
  const seen = new Set();
  for (let k = 0; k < 6; k++) { const s = pickUp(data, 500 + k); playOut(s, [you(s), bot]); seen.add(JSON.stringify(s.result(0).turns)); }
  assert.ok(seen.size >= 5);
});

test('saved and picked up again and again: straight away (no roll between: the unused chain is replaced), and later', () => {
  const { data } = savedAt(1, 40);
  let s = pickUp(data, 41);
  const again = json(savedMatch(s.houses[0]));
  assert.equal(again.match.resumed, 1);
  assert.equal(again.match.rechains, undefined, 'a chain no roll used isn\'t kept');
  s = pickUp(again, 42);
  assert.deepEqual(s.shared(0), s.shared(1));
  let n = 2;
  for (let k = 0; k < 4 && playTo(s, s.shared(0).play.turns.length + 1); k++) { s = pickUp(json(savedMatch(s.houses[0])), 60 + k); n++; }
  playOut(s, [you(s), bot]);
  const r = s.result(0);
  assert.equal(r.resumed, n);
  assert.ok(verifyMatch(r).ok, verifyMatch(r).problem);
  assert.equal(checkRecord(recordFor(r, 1, null)), null);
});

test('with short chains: a chain that runs out after picking up still rechains', () => {
  let tried = 0, long = 0;
  for (let seed = 1; seed < 60; seed++) {
    const sim = botTable(seed, { chainLength: 5 });
    if (!playTo(sim, 2)) continue;
    const s = pickUp(json(savedMatch(sim.houses[0])), seed + 1000, { chainLength: 5 });
    playOut(s, [you(s), bot]);
    assert.deepEqual(s.shared(0), s.shared(1));
    assert.ok(verifyMatch(s.result(0)).ok, verifyMatch(s.result(0)).problem);
    tried++; if (s.result(0).rechains.length > 2) long++;
  }
  assert.ok(tried > 20 && long > 5, `${tried} ${long}`);
});

test('a changed file is refused: rolls, scores, order, reveals, commitments, the coin, seats, extra or missing parts', () => {
  const { data } = savedAt(5, 900);
  assert.ok(checkSaved(data).ok);
  const t = (why, change) => { const d = json(data); change(d.match, d); const r = checkSaved(d); assert.equal(r.ok, false, why); assert.ok(typeof r.problem === 'string'); assert.ok(resumeSaved(d, { me: 1 }).problem, why); };
  t('a roll', (m) => { const r = m.turns.find((x) => x.rolls.length).rolls; r[0] = r[0] === 6 ? 5 : r[0] + 1; });
  t('a bust called a bank', (m) => { const b = m.turns.find((x) => x.end === 'bust'); if (b) b.end = 'bank'; else m.turns[0].end = 'bust'; });
  t('a turn given to the other seat', (m) => { m.turns[0].player = 3 - m.turns[0].player; });
  t('a turn cut off the end', (m) => { m.turns.pop(); });
  t('a turn added', (m) => { m.turns.push({ player: 1, rolls: [6], end: 'bank' }); });
  t('an empty turn', (m) => { m.turns.push({ player: 1, rolls: [], end: 'bank' }, { player: 2, rolls: [], end: 'bank' }); });
  t('a reveal', (m) => { m.lastReveals[0] = 'ab'.repeat(32); });
  t('swapped reveals', (m) => { m.lastReveals.reverse(); });
  t('a commitment', (m) => { m.commitments[1] = 'cd'.repeat(32); });
  t('the coin', (m) => { m.firstPlayer = 3 - m.firstPlayer; });
  t('another match id', (m) => { m.matchId = '3my4x2bvovy2r'; });
  t('the target', (m) => { m.target = 100; });
  t('a winner', (m) => { m.winner = 1; });
  t('the bot turned person', (m) => { delete m.players[1].bot; });
  t('both seats bots', (m) => { m.players[0].bot = true; });
  t('the same glaze', (m) => { m.players[1].glaze = m.players[0].glaze; });
  t('the bot\'s seat as the saver', (m, d) => { d.seat = 2; });
  t('another version', (m, d) => { d.v = 2; });
  t('resumed', (m) => { m.resumed = -1; });
  for (const junk of [null, 7, 'x', [], {}, { game: 'daisy', v: 1, seat: 1 }, { game: 'daisy', v: 1, seat: 1, match: { target: 25, players: [{}, {}] } }]) assert.equal(checkSaved(junk).ok, false);
  const odd = json(data); odd.match.turns = [null, 3, { player: 1, rolls: 'x', end: 'bank' }];
  assert.equal(checkSaved(odd).ok, false);
  const chains = json(data); chains.match.rechains = [null];
  assert.equal(checkSaved(chains).ok, false);
});

test('what the file can\'t show by itself: whole turns cut off the end with their reveals wound back still pass (the checkpoint closes that)', async () => {
  const { link } = await import('../shared/dice.js').then((d) => ({ link: d.revealsFrom }));
  const { data } = savedAt(6, 1500);
  const d = json(data);
  const m = d.match;
  const cut = m.turns.splice(m.turns.length - 2);
  const gone = cut.reduce((n, t) => n + t.rolls.length, 0);
  m.lastReveals = [0, 1].map((s) => link(data.match.lastReveals[s], m.commitments[s]).at(-1 - gone));
  assert.equal(checkSaved(d).ok, true);
});

test('a page that restarts the house after picking up keeps the match (its snapshot has no seed for the closed chains)', () => {
  const { data } = savedAt(3, 2000);
  const s = pickUp(data, 77);
  s.act(0, { kind: 'roll' }); s.flush();
  const kept = json(s.houses[0]);
  assert.equal(checkSnapshot(kept), null);
  s.houses[0] = resumeFrom(kept).state;
  s.deliver(0, { from: 'page', kind: 'reconnected' }); s.flush();
  playOut(s, [you(s), bot]);
  assert.ok(verifyMatch(s.result(0)).ok);
  const bad = json(kept); bad.local.seeds[bad.shared.chains.length - 1] = 'ab'.repeat(32);
  assert.equal(checkSnapshot(bad), 'a seed doesn\'t match its commitment');
});

test('a rematch after a picked-up match starts clean: no "resumed" mark, chain numbers from 0', () => {
  const { data } = savedAt(2, 2500);
  const s = pickUp(data, 78);
  playOut(s, [you(s), bot]);
  s.act(0, { kind: 'rematch' }); s.flush(); s.act(1, { kind: 'rematch' }); s.flush();
  assert.equal(s.shared(0).phase, 'playing');
  playOut(s, [you(s), bot]);
  const r = s.result(0);
  assert.equal(r.resumed, undefined); assert.equal(r.rechains, undefined);
  assert.ok(verifyMatch(r).ok);
  assert.equal(checkSnapshot(json(s.houses[0])), null);
});

test('the lexicons: the match gains only optional fields; the checkpoint holds the match, the file, the time and the mark, nothing about the play', () => {
  const read = (id) => JSON.parse(readFileSync(new URL(`../lexicons/${id}.json`, import.meta.url), 'utf8')).defs.main;
  const match = read('cafe.thunderbird.daisy.match').record;
  assert.ok(match.properties.resumed && !match.required.includes('resumed'));
  const c = read('cafe.thunderbird.daisy.checkpoint');
  assert.equal(c.key, 'tid');
  assert.deepEqual(Object.keys(c.record.properties), ['matchId', 'file', 'savedAt', 'pickedUpAt']);
  assert.deepEqual(c.record.required, ['matchId', 'file', 'savedAt']);
});

/* ルールの自動テスト（11章）。実行: node --test test/ */
const test = require('node:test');
const assert = require('node:assert/strict');
const Deck = require('../js/deck.js');
const Game = require('../js/game.js');

const c = Deck.parse;
const cards = (s) => s.split(' ').map(c);

/** 配札順：席 first から1枚ずつ2周。hands[i] は席 i の2枚 */
function deckFor(hands, rest, first = 0) {
  const n = hands.length;
  const d = [];
  for (let k = 0; k < 2; k++) for (let i = 0; i < n; i++) d.push(c(hands[(first + i) % n][k]));
  return d.concat(cards(rest || '2C 3C 4C 5C 6C 7C 8C 9C'));
}

function newGame(hands, rest, rounds = 5) {
  return Game.createGame({ names: hands.map((_, i) => 'P' + i), rounds, deck: deckFor(hands, rest) });
}

function act(s, a) {
  const n = Game.apply(s, a);
  assert.notEqual(n, s, '操作が受け付けられること: ' + JSON.stringify(a));
  return n;
}

/** シャッフル一式：from が to の札 toIdx を取り、to が from の札 fromIdx を取る */
function doShuffle(s, from, to, toIdx, fromIdx) {
  s = act(s, { type: 'shuffleStart', player: from, target: to, index: toIdx });
  s = act(s, { type: 'shufflePick', player: to, index: fromIdx });
  s = act(s, { type: 'ackShuffle', player: to });
  s = act(s, { type: 'ackShuffle', player: from });
  return s;
}

test('A を含む点数計算', () => {
  assert.equal(Deck.handValue(cards('AS AH 9C')).total, 21);
  assert.equal(Deck.handValue(cards('AS KD')).total, 21);
  assert.equal(Deck.isNatural(cards('AS KD')), true);
  assert.equal(Deck.isNatural(cards('AS 5D 5C')), false);
  assert.equal(Deck.handValue(cards('AS 5D KC')).total, 16);
  assert.equal(Deck.handValue(cards('AS AD')).total, 12);
});

test('山札は52枚・重複なし、切り混ぜても52枚', () => {
  const d = Deck.shuffle(Deck.createDeck());
  assert.equal(d.length, 52);
  assert.equal(new Set(d.map(Deck.label)).size, 52);
});

test('配札と手番：2枚ずつ、座席順、1手番1アクション', () => {
  let s = newGame([['2S', '3S'], ['4S', '5S'], ['6S', '7S'], ['8S', '9S']]);
  assert.equal(s.current, 0);
  s.players.forEach((p) => assert.equal(p.hand.length, 2));
  s = act(s, { type: 'hit', player: 0 });
  assert.equal(s.players[0].hand.length, 3);
  assert.equal(s.current, 1);
  s = act(s, { type: 'stand', player: 1 });
  assert.equal(s.players[1].status, 'stand');
  assert.equal(s.current, 2);
  s = act(s, { type: 'hit', player: 2 });
  s = act(s, { type: 'hit', player: 3 });
  assert.equal(s.current, 0);
  s = act(s, { type: 'hit', player: 0 });
  assert.equal(s.current, 2, 'スタンドの人は飛ばす');
});

test('21 ちょうどでも自動スタンドしない', () => {
  let s = newGame([['KS', '9S'], ['4S', '5S']], '2C 3C');
  s = act(s, { type: 'hit', player: 0 });
  assert.equal(Game.total(s.players[0]), 21);
  assert.equal(s.players[0].status, 'playing');
});

test('ヒットで 22 以上：他の人にはプレイ中に見え、手番は来るがヒット不可。スタンドでバースト確定', () => {
  let s = newGame([['KS', '9S'], ['4S', '5S'], ['2H', '3H']], '5C 2C 2D');
  s = act(s, { type: 'hit', player: 0 });
  assert.equal(Game.total(s.players[0]), 24);
  assert.equal(Game.publicStatusLabel(s.players[0]), 'プレイ中');
  assert.ok(!s.log.some((t) => t.includes('バースト')), 'ログにバーストが出ない');
  s = act(s, { type: 'hit', player: 1 });
  s = act(s, { type: 'hit', player: 2 });
  assert.equal(s.current, 0, '22以上でも手番は来る');
  assert.equal(Game.availableActions(s).hit, false);
  assert.equal(Game.availableActions(s).shuffle, true);
  s = act(s, { type: 'stand', player: 0 });
  assert.equal(s.players[0].status, 'bust');
  assert.equal(Game.publicStatusLabel(s.players[0]), 'スタンド', '公開表示はスタンド');
  assert.equal(s.log[s.log.length - 1], 'P0さんがスタンド');
});

test('最初の手番はラウンドごとに1席ずつずれる', () => {
  let s = newGame([['KS', '9S'], ['KH', '9H'], ['KD', '9D'], ['KC', '9C']], '', 3);
  for (let i = 0; i < 4; i++) s = act(s, { type: 'stand', player: s.current });
  assert.equal(s.phase, 'roundEnd');
  s = act(s, { type: 'nextRound' });
  assert.equal(s.current, 1);
  assert.equal(s.round, 2);
});

test('スタンド中の人を指名：21以下なら復活、手番順どおり回ってくる', () => {
  // P0: 10 9 / P1: 10 7 / P2: 2 3
  let s = newGame([['KS', '9S'], ['KH', '7H'], ['2D', '3D']]);
  s = act(s, { type: 'stand', player: 0 }); // P0 スタンド
  s = act(s, { type: 'stand', player: 1 }); // P1 スタンド
  assert.equal(s.current, 2);
  // P2 が P0 を指名。P2 は P0 の 9S(index1) を取り、P0 は P2 の 2D(index0) を取る
  s = act(s, { type: 'shuffleStart', player: 2, target: 0, index: 1 });
  assert.equal(s.phase, 'shuffleOpp');
  assert.equal(Game.holder(s), 0);
  s = act(s, { type: 'shufflePick', player: 0, index: 0 });
  assert.equal(s.players[0].status, 'playing', '復活');
  assert.equal(s.shuffle.result.revived, true);
  assert.equal(Game.total(s.players[0]), 12);
  assert.equal(Game.total(s.players[2]), 12);
  assert.equal(s.players[0].hand.length, 2, '枚数は変わらない');
  s = act(s, { type: 'ackShuffle', player: 0 });
  assert.equal(Game.holder(s), 2, '仕掛け人に戻す');
  s = act(s, { type: 'ackShuffle', player: 2 });
  assert.equal(s.phase, 'turn');
  assert.equal(s.current, 0, '復活した P0 に手番が回る（P1 はスタンドで飛ばす）');
  assert.equal(s.players[2].shufflesLeft, 0);
});

test('バースト中の人を指名：22以上のままならプレイ中だがヒット不可、権利なしならスタンドのみ', () => {
  // P0: K 9, ヒットで K → バースト。P1: 5 4
  let s = newGame([['KS', '9S'], ['5H', '4H']], 'KC 2C 2D');
  s = act(s, { type: 'hit', player: 0 });
  s = act(s, { type: 'stand', player: 1 }); // P1 スタンド
  s = act(s, { type: 'stand', player: 0 }); // P0 22以上でスタンド → バースト確定
  assert.equal(s.players[0].status, 'bust');
  assert.equal(s.phase, 'roundEnd');
  // 別の展開：P0 がバーストのまま待っている間に P1 が P0 を指名
  s = newGame([['KS', '9S'], ['5H', '4H']], 'KC 2C 2D');
  s = act(s, { type: 'hit', player: 0 });
  // P1 が P0 を指名。P1 は P0 の KC(index2) を取り、P0 は P1 の 4H(index1) を取る → P0 = K 9 4 = 23
  s = doShuffle(s, 1, 0, 2, 1);
  assert.equal(s.players[0].status, 'playing');
  assert.equal(Game.total(s.players[0]), 23);
  assert.equal(s.current, 0);
  let a = Game.availableActions(s);
  assert.equal(a.hit, false);
  assert.equal(a.stand, true);
  assert.equal(a.shuffle, true, 'P0 はまだ権利がある');
  assert.equal(Game.apply(s, { type: 'hit', player: 0 }), s, 'ヒットは無視');
  s = act(s, { type: 'stand', player: 0 });
  assert.equal(s.players[0].status, 'bust');
});

test('プレイ中の人を指名：仕掛け人は交換後 22 以上でもプレイ中（次はスタンドのみ）', () => {
  // P0: K 9 (19), P1: K Q (20)
  let s = newGame([['KS', '9S'], ['KH', 'QH']], '2C 3C');
  // P0 が P1 の QH(index1) を取り、P1 は P0 の 9S(index1) を取る → P0 = K Q = 20, P1 = K 9 = 19
  s = doShuffle(s, 0, 1, 1, 1);
  assert.equal(s.players[0].status, 'playing');
  assert.equal(s.players[1].status, 'playing');
  assert.equal(s.current, 1, '仕掛け人の手番は終わる');

  // 仕掛け人がバーストするケース
  let t = newGame([['KS', '9S', 'KD'], ['KH', 'QH']].map((h) => h.slice(0, 2)), 'AC 3C');
  t = act(t, { type: 'hit', player: 0 }); // P0 K 9 A = 20
  t = act(t, { type: 'stand', player: 1 });
  // P0 が P1 の KH を取り、P1 は P0 の A を取る → P0 = K 9 K = 29
  t = doShuffle(t, 0, 1, 0, 2);
  assert.equal(Game.total(t.players[0]), 29);
  assert.equal(t.players[0].status, 'playing', '公開上はプレイ中のまま');
  assert.equal(t.players[1].status, 'playing', 'スタンドから復活');
  assert.equal(t.current, 1);
  t = act(t, { type: 'stand', player: 1 });
  assert.equal(t.current, 0);
  assert.deepEqual(Game.availableActions(t), { hit: false, stand: true, shuffle: false }, 'スタンドのみ');
});

test('シャッフル権は1ラウンド1回。復活しても回復せず、次のラウンドで戻る', () => {
  let s = newGame([['2S', '3S'], ['2H', '3H']], '2C 3C 4C 5C', 2);
  s = doShuffle(s, 0, 1, 0, 0);
  assert.equal(s.players[0].shufflesLeft, 0);
  s = doShuffle(s, 1, 0, 0, 0); // P1 が P0 を指名
  assert.equal(s.players[0].shufflesLeft, 0, '指名されても回復しない');
  assert.equal(Game.apply(s, { type: 'shuffleStart', player: 0, target: 1, index: 0 }), s);
  s = act(s, { type: 'stand', player: 0 });
  s = act(s, { type: 'stand', player: 1 });
  s = act(s, { type: 'nextRound' });
  assert.equal(s.players[0].shufflesLeft, 1);
  assert.equal(s.players[1].shufflesLeft, 1);
});

test('最後のプレイ中の人がいなくなったら即結果、復活が起きたら続く', () => {
  let s = newGame([['KS', '9S'], ['KH', '8H']], '2C 3C');
  s = act(s, { type: 'stand', player: 0 });
  // P1 が最後のプレイ中。P0 を指名して復活させる
  s = doShuffle(s, 1, 0, 0, 0);
  assert.equal(s.phase, 'turn');
  assert.equal(s.current, 0, 'P0 が復活して続く');
  s = act(s, { type: 'stand', player: 0 });
  assert.equal(s.current, 1);
  s = act(s, { type: 'stand', player: 1 });
  assert.equal(s.phase, 'roundEnd', '即結果');
});

test('同点・ナチュラル同士の同点・ボーナス', () => {
  // P0: A K (ナチュラル), P1: A Q (ナチュラル), P2: K 5 6 (21), P3: K 9 (19)
  let s = newGame([['AS', 'KS'], ['AH', 'QH'], ['KD', '5D'], ['KC', '9C']], '6C 2C');
  s = act(s, { type: 'stand', player: 0 });
  s = act(s, { type: 'stand', player: 1 });
  s = act(s, { type: 'hit', player: 2 });
  s = act(s, { type: 'stand', player: 3 });
  s = act(s, { type: 'stand', player: 2 });
  assert.equal(s.phase, 'roundEnd');
  const e = s.result.entries;
  assert.deepEqual(e.map((x) => x.rank), [1, 1, 3, 4]);
  assert.deepEqual(e.map((x) => x.points), [4, 4, 1, 0], '1位3点+ナチュラル1点、同順位は同じ点');
  assert.deepEqual(s.result.winners, [0, 1]);
  assert.deepEqual(s.players.map((p) => p.score), [4, 4, 1, 0]);
});

test('通常の同点は同順位、バーストは0点', () => {
  let s = newGame([['KS', '9S'], ['KH', '9H'], ['KD', '5D'], ['KC', '2C']], 'QC 2D');
  s = act(s, { type: 'stand', player: 0 });
  s = act(s, { type: 'stand', player: 1 });
  s = act(s, { type: 'hit', player: 2 }); // K5Q = 25
  s = act(s, { type: 'stand', player: 3 });
  s = act(s, { type: 'stand', player: 2 }); // バースト確定
  assert.equal(s.phase, 'roundEnd');
  const e = s.result.entries;
  assert.deepEqual(e.map((x) => x.rank), [1, 1, null, 3]);
  assert.deepEqual(e.map((x) => x.points), [3, 3, 0, 1]);
});

test('全員バーストなら勝者なし', () => {
  let s = newGame([['KS', '9S'], ['KH', '9H']], 'KC KD');
  s = act(s, { type: 'hit', player: 0 });
  s = act(s, { type: 'hit', player: 1 });
  assert.equal(s.phase, 'turn', '22以上でもすぐには終わらない');
  s = act(s, { type: 'stand', player: 0 });
  s = act(s, { type: 'stand', player: 1 });
  assert.equal(s.phase, 'roundEnd');
  assert.equal(s.result.allBust, true);
  assert.deepEqual(s.result.winners, []);
  assert.deepEqual(s.players.map((p) => p.score), [0, 0]);
});

test('山札が尽きたらヒットできない', () => {
  let s = newGame([['2S', '3S'], ['2H', '3H']], '4C');
  s = act(s, { type: 'hit', player: 0 });
  assert.equal(s.deck.length, 0);
  assert.equal(Game.availableActions(s).hit, false);
  assert.equal(Game.apply(s, { type: 'hit', player: 1 }), s);
});

test('保存した状態から復元しても、続きの結果が変わらない', () => {
  let s = newGame([['2S', '3S'], ['2H', '3H'], ['4D', '5D']], '6C 7C 8C 9C');
  s = act(s, { type: 'hit', player: 0 });
  s = act(s, { type: 'shuffleStart', player: 1, target: 2, index: 0 });
  const restored = JSON.parse(JSON.stringify(s));
  assert.equal(Game.isValidState(restored), true);
  const run = (x) => {
    x = act(x, { type: 'shufflePick', player: 2, index: 1 });
    x = act(x, { type: 'ackShuffle', player: 2 });
    x = act(x, { type: 'ackShuffle', player: 1 });
    x = act(x, { type: 'hit', player: 2 });
    return x;
  };
  assert.deepEqual(run(restored), run(s));
});

test('手番でない人の操作、自分への指名、連打が無視される', () => {
  let s = newGame([['2S', '3S'], ['2H', '3H']], '4C 5C 6C');
  assert.equal(Game.apply(s, { type: 'hit', player: 1 }), s, '手番でない');
  assert.equal(Game.apply(s, { type: 'stand', player: 1 }), s);
  assert.equal(Game.apply(s, { type: 'shuffleStart', player: 0, target: 0, index: 0 }), s, '自分を指名');
  assert.equal(Game.apply(s, { type: 'shuffleStart', player: 0, target: 9, index: 0 }), s);
  assert.equal(Game.apply(s, { type: 'nextRound' }), s, 'ラウンド中は次へ進めない');
  const s1 = act(s, { type: 'hit', player: 0 });
  assert.equal(Game.apply(s1, { type: 'hit', player: 0 }), s1, '連打の2回目は無視');
  // シャッフル中は他の人の操作を止める（S-12）
  let t = act(s1, { type: 'shuffleStart', player: 1, target: 0, index: 0 });
  assert.equal(Game.apply(t, { type: 'hit', player: 1 }), t);
  assert.equal(Game.apply(t, { type: 'shufflePick', player: 1, index: 0 }), t, '仕掛け人は相手側の選択をできない');
  assert.equal(Game.apply(t, { type: 'ackShuffle', player: 1 }), t);
  assert.equal(Game.apply(t, { type: 'shufflePick', player: 0, index: 2 }), t, '範囲外の札');
  t = act(t, { type: 'shufflePick', player: 0, index: 0 });
  assert.equal(Game.apply(t, { type: 'shufflePick', player: 0, index: 1 }), t, '2回目の選択は無視');
});

test('マッチ：規定ラウンドで終了し、同じメンバーで再戦すると得点0', () => {
  let s = newGame([['KS', '9S'], ['KH', '8H']], '', 2);
  s = act(s, { type: 'stand', player: 0 });
  s = act(s, { type: 'stand', player: 1 });
  s = act(s, { type: 'nextRound' });
  s = act(s, { type: 'stand', player: s.current });
  s = act(s, { type: 'stand', player: s.current });
  s = act(s, { type: 'nextRound' });
  assert.equal(s.phase, 'matchEnd');
  assert.ok(Game.matchWinners(s).length >= 1);
  s = act(s, { type: 'rematch' });
  assert.equal(s.round, 1);
  assert.deepEqual(s.players.map((p) => p.score), [0, 0]);
  assert.deepEqual(s.players.map((p) => p.name), ['P0', 'P1']);
});

test('ランダムに遊んでもラウンドは必ず終わり、カードは52枚のまま', () => {
  for (let g = 0; g < 300; g++) {
    let s = Game.createGame({ names: ['a', 'b', 'c', 'd'], rounds: 1 });
    let steps = 0;
    while (s.phase !== 'roundEnd') {
      assert.ok(++steps < 500, '無限ループしない');
      const h = Game.holder(s);
      let a;
      if (s.phase === 'turn') {
        const av = Game.availableActions(s);
        const r = Deck.randomInt(3);
        if (r === 0 && av.shuffle) {
          let target = Deck.randomInt(4);
          if (target === h) target = (h + 1) % 4;
          a = { type: 'shuffleStart', player: h, target, index: Deck.randomInt(s.players[target].hand.length) };
        } else if (r === 1 && av.hit) a = { type: 'hit', player: h };
        else a = { type: 'stand', player: h };
      } else if (s.phase === 'shuffleOpp') {
        a = { type: 'shufflePick', player: h, index: Deck.randomInt(s.players[s.shuffle.from].hand.length) };
      } else a = { type: 'ackShuffle', player: h };
      s = act(s, a);
      const count = s.deck.length + s.players.reduce((n, p) => n + p.hand.length, 0);
      assert.equal(count, 52);
      if (s.phase !== 'roundEnd') {
        // ラウンド中、公開情報（ログ・状態表示）にバーストや22以上が漏れない
        assert.ok(!s.log.some((t) => /バースト|22/.test(t)), 'ログに漏れない: ' + s.log.join(' / '));
        for (const p of s.players) assert.ok(['プレイ中', 'スタンド'].includes(Game.publicStatusLabel(p)));
      }
    }
    for (const p of s.players) {
      if (Game.total(p) > 21) assert.equal(p.status, 'bust');
    }
  }
});

/* ---------- シャッフル回数の設定 ---------- */

test('シャッフル回数は 1〜5 回で設定でき、毎ラウンドその回数に戻る', () => {
  const g = (k) => Game.createGame({ names: ['a', 'b'], shufflesPerRound: k });
  assert.equal(g(3).players[0].shufflesLeft, 3);
  assert.equal(g(0).shufflesPerRound, 1, '下限 1');
  assert.equal(g(9).shufflesPerRound, 5, '上限 5');
  let s = Game.createGame({ names: ['P0', 'P1'], shufflesPerRound: 2, rounds: 2, deck: deckFor([['2S', '3S'], ['2H', '3H']], '4C 5C 6C') });
  s = doShuffle(s, 0, 1, 0, 0);
  s = doShuffle(s, 1, 0, 0, 0);
  s = doShuffle(s, 0, 1, 0, 0);
  assert.equal(s.players[0].shufflesLeft, 0);
  assert.equal(s.players[1].shufflesLeft, 1);
  s = act(s, { type: 'stand', player: 1 });
  assert.equal(s.current, 0);
  assert.equal(Game.availableActions(s).shuffle, false, '0 回の人は 3 回目ができない');
  assert.equal(Game.apply(s, { type: 'shuffleStart', player: 0, target: 1, index: 0 }), s);
  s = act(s, { type: 'stand', player: 0 });
  s = act(s, { type: 'nextRound' });
  assert.deepEqual(s.players.map((p) => p.shufflesLeft), [2, 2]);
});

/* ---------- チップ制 ---------- */

/** dealer：ディーラーの2枚（1枚目が公開札）。省略時は17で、引かずに止まる */
function chipGame(hands, rest, opts = {}) {
  const dealt = deckFor(hands, rest);
  dealt.splice(hands.length * 2, 0, ...cards(opts.dealer || '10C 7C'));
  return Game.createGame(Object.assign({ names: hands.map((_, i) => 'P' + i), rounds: 5, mode: 'chips', deck: dealt }, opts));
}

function betAll(s, amounts) {
  for (const a of amounts) s = act(s, { type: 'bet', player: s.current, amount: a });
  return s;
}

const coinsOf = (s) => s.players.map((p) => p.coins);
const allCoins = (s) => s.players.reduce((n, p) => n + p.coins + p.bet, 0);

test('チップ制：100コインで開始し、ラウンド開始時に全員がベットする（額は全員が終わるまで伏せる）', () => {
  let s = chipGame([['KS', '9S'], ['KH', '7H'], ['2D', '3D']]);
  assert.deepEqual(coinsOf(s), [100, 100, 100]);
  assert.equal(s.phase, 'bet');
  assert.equal(Game.holder(s), 0);
  assert.equal(Game.apply(s, { type: 'hit', player: 0 }), s, 'ベット前はヒットできない');
  assert.equal(Game.apply(s, { type: 'bet', player: 0, amount: 0 }), s, '最低 1 枚');
  assert.equal(Game.apply(s, { type: 'bet', player: 0, amount: 101 }), s, '手持ちを超えられない');
  s = act(s, { type: 'bet', player: 0, amount: 10 });
  assert.ok(!s.log.some((t) => t.includes('10枚')), 'ベット中は額を出さない');
  assert.equal(Game.apply(s, { type: 'bet', player: 0, amount: 5 }), s, '2 回ベットできない');
  s = betAll(s, [30, 5]);
  assert.equal(s.phase, 'turn');
  assert.equal(s.level, 30, '最高額が今の賭け額');
  assert.equal(Game.pot(s), 45);
  assert.deepEqual(coinsOf(s), [90, 70, 95]);
  assert.ok(s.log[s.log.length - 1].includes('P0 10枚'), 'ベット完了で公開');
});

test('チップ制：コールは今の賭け額まで払い、レイズは上げる。ヒット・スタンド・シャッフルと一緒に行う', () => {
  let s = betAll(chipGame([['KS', '9S'], ['KH', '7H'], ['2D', '3D']], '2C 3C 4C 5C'), [10, 30, 5]);
  let a = Game.availableActions(s);
  assert.equal(a.callCost, 20);
  assert.equal(a.raiseMin, 31);
  s = act(s, { type: 'stand', player: 0 }); // コールしてスタンド
  assert.equal(s.players[0].bet, 30);
  assert.equal(s.players[0].coins, 70);
  assert.ok(s.log[s.log.length - 1].includes('コール（+20枚）してスタンド'));
  assert.equal(Game.apply(s, { type: 'hit', player: 1, raiseTo: 30 }), s, '同額はレイズではない');
  s = act(s, { type: 'hit', player: 1, raiseTo: 50 });
  assert.equal(s.level, 50);
  assert.equal(s.players[1].coins, 50);
  s = act(s, { type: 'shuffleStart', player: 2, target: 1, index: 0 }); // コールしてシャッフル
  assert.equal(s.players[2].bet, 50);
  s = act(s, { type: 'shufflePick', player: 1, index: 0 });
  s = act(s, { type: 'ackShuffle', player: 1 });
  s = act(s, { type: 'ackShuffle', player: 2 });
  // P0 はスタンド済みだがレイズされたので、コールかドロップの手番が来る
  assert.equal(s.current, 0);
  assert.equal(Game.isBetOnlyTurn(s), true);
  a = Game.availableActions(s);
  assert.equal(a.hit, false);
  assert.equal(a.callCost, 20);
  assert.equal(Game.apply(s, { type: 'stand', player: 0 }), s, 'ベットだけの手番ではスタンドできない');
  s = act(s, { type: 'call', player: 0 });
  assert.equal(s.players[0].bet, 50);
  assert.equal(s.players[0].status, 'stand');
  assert.equal(s.current, 1);
  assert.equal(allCoins(s), 300, 'コインの合計は変わらない');
});

test('チップ制：レイズの上限は、降りていない人のうち一番少ない手持ち＋賭け額', () => {
  let s = chipGame([['KS', '9S'], ['KH', '7H']], '2C 3C', { rounds: 3 });
  s.players[1].coins = 40; // P1 だけ少ない
  s = betAll(s, [10, 10]);
  assert.equal(Game.betCap(s), 40);
  assert.equal(Game.apply(s, { type: 'stand', player: 0, raiseTo: 41 }), s);
  s = act(s, { type: 'stand', player: 0, raiseTo: 40 });
  assert.equal(Game.availableActions(s).raise, false, '上限に達したらレイズ不可');
  s = act(s, { type: 'stand', player: 1 });
  assert.equal(s.players[1].coins, 0, '全額コール');
  assert.equal(s.phase, 'roundEnd');
});

test('チップ制：ドロップで他の全員が降りたら、残った 1 人が場を取る（バーストしていても）', () => {
  let s = betAll(chipGame([['KS', '9S'], ['KH', '7H'], ['2D', '3D']], 'QC 3C'), [10, 10, 10]);
  s = act(s, { type: 'hit', player: 0 }); // P0 = 29
  s = act(s, { type: 'drop', player: 1 });
  assert.equal(Game.publicStatusLabel(s.players[1]), 'ドロップ');
  assert.equal(s.current, 2);
  assert.ok(!Game.shuffleTargets(s, 2).includes(1), '降りた人は指名できない');
  s = act(s, { type: 'drop', player: 2 });
  assert.equal(s.phase, 'roundEnd');
  assert.deepEqual(s.result.winners, [0]);
  assert.equal(s.result.byDrop, true);
  assert.deepEqual(coinsOf(s), [120, 90, 90]);
});

test('チップ制：勝者が場を取り、同点は山分け。全員バーストならベットを返す', () => {
  let s = betAll(chipGame([['KS', '9S'], ['KH', '9H'], ['2D', '3D']], '2C'), [10, 10, 10]);
  for (let i = 0; i < 3; i++) s = act(s, { type: 'stand', player: s.current });
  assert.deepEqual(s.result.winners, [0, 1]);
  assert.deepEqual(s.result.entries.map((e) => e.payout), [28, 28, 0], '場30×1.2=36を2人で＋ディーラーから10枚');
  assert.deepEqual(coinsOf(s), [118, 118, 90]);

  // 割り切れない場は、ラウンドの最初の席に近い勝者から 1 枚ずつ
  let u = betAll(chipGame([['KS', '9S'], ['KH', '9H'], ['2D', '3D']], '2C'), [5, 5, 5]);
  u = act(u, { type: 'stand', player: 0, raiseTo: 6 });
  u = act(u, { type: 'stand', player: 1 });
  u = act(u, { type: 'drop', player: 2 });
  assert.deepEqual(u.result.entries.map((e) => e.payout), [17, 16, 0], '場17×1.2=20.4→21枚を2人で（11と10）＋ディーラーから6枚ずつ');

  let t = betAll(chipGame([['KS', '9S'], ['KH', '9H']], 'KC KD'), [20, 5]);
  t = act(t, { type: 'hit', player: 0 });
  t = act(t, { type: 'hit', player: 1 });
  t = act(t, { type: 'stand', player: 0 });
  t = act(t, { type: 'stand', player: 1 });
  assert.equal(t.result.refunded, true);
  assert.deepEqual(coinsOf(t), [100, 100]);
});

test('チップ制：コインがなくなった人は脱落し、1 人になったらマッチ終了。再戦で 100 枚に戻る', () => {
  let s = betAll(chipGame([['KS', '9S'], ['KH', '7H'], ['2D', '3D']], '2C 3C', { rounds: 10 }), [100, 100, 100]);
  for (let i = 0; i < 3; i++) s = act(s, { type: 'stand', player: s.current });
  assert.deepEqual(coinsOf(s), [460, 0, 0], '場300×1.2＋ディーラーから100');
  assert.equal(Game.isMatchOver(s), true);
  s = act(s, { type: 'nextRound' });
  assert.equal(s.phase, 'matchEnd');
  assert.deepEqual(Game.matchWinners(s), [0]);
  s = act(s, { type: 'rematch' });
  assert.deepEqual(coinsOf(s), [100, 100, 100]);
  assert.equal(s.phase, 'bet');

  let t = betAll(chipGame([['KS', '9S'], ['KH', '7H'], ['2D', '3D']], '2C 3C', { rounds: 10 }), [10, 100, 10]);
  t = act(t, { type: 'stand', player: 0 }); // 100 枚までコール
  t = act(t, { type: 'stand', player: 1 });
  t = act(t, { type: 'drop', player: 2 });
  assert.deepEqual(coinsOf(t), [352, 0, 90], '場210×1.2＋ディーラーから100');
  t = act(t, { type: 'nextRound' });
  assert.equal(t.players[1].status, 'out', 'P1 は脱落');
  assert.equal(t.players[1].hand.length, 0, '札は配られない');
  assert.equal(Game.publicStatusLabel(t.players[1]), '脱落');
  assert.equal(Game.holder(t), 2, '脱落した人は飛ばしてベット');
});

test('古い保存データ（version 1）を読み込める', () => {
  const v1 = { version: 1, rounds: 5, round: 1, players: [{ name: 'a', hand: [], status: 'playing', shuffleAvail: true, score: 3 }, { name: 'b', hand: [], status: 'stand', shuffleAvail: false, score: 0 }], deck: [], current: 0, phase: 'turn', shuffle: null, history: [], log: [], result: null };
  const s = Game.migrate(v1);
  assert.equal(Game.isValidState(s), true);
  assert.equal(s.mode, 'points');
  assert.deepEqual(s.players.map((p) => p.shufflesLeft), [1, 0]);
});

test('チップ制：ランダムに遊んでもラウンドは終わり、コインの増減はディーラーとの分だけ、バーストと伏せ札は漏れない', () => {
  for (let g = 0; g < 300; g++) {
    let s = Game.createGame({ names: ['a', 'b', 'c', 'd'], rounds: 3, mode: 'chips', shufflesPerRound: 1 + Deck.randomInt(5) });
    let steps = 0;
    let expected = 400;
    while (s.phase !== 'matchEnd') {
      assert.ok(++steps < 3000, '無限ループしない');
      const h = Game.holder(s);
      let a;
      if (s.phase === 'roundEnd') a = { type: 'nextRound' };
      else if (s.phase === 'bet') a = { type: 'bet', player: h, amount: 1 + Deck.randomInt(Game.betCap(s)) };
      else if (s.phase === 'turn') {
        const av = Game.availableActions(s);
        const raiseTo = av.raise && Deck.randomInt(4) === 0 ? av.raiseMin + Deck.randomInt(av.raiseMax - av.raiseMin + 1) : undefined;
        const r = Deck.randomInt(8);
        if (av.betOnly) a = r === 0 ? { type: 'drop', player: h } : { type: 'call', player: h };
        else if (r === 0) a = { type: 'drop', player: h };
        else if (r <= 2 && av.shuffle) {
          const ts = Game.shuffleTargets(s, h);
          const target = ts[Deck.randomInt(ts.length)];
          a = { type: 'shuffleStart', player: h, target, index: Deck.randomInt(s.players[target].hand.length), raiseTo };
        } else if (r <= 5 && av.hit) a = { type: 'hit', player: h, raiseTo };
        else a = { type: 'stand', player: h, raiseTo };
      } else if (s.phase === 'shuffleOpp') {
        a = { type: 'shufflePick', player: h, index: Deck.randomInt(s.players[s.shuffle.from].hand.length) };
      } else a = { type: 'ackShuffle', player: h };
      s = act(s, a);
      if (s.phase === 'roundEnd') {
        const r = s.result;
        expected += r.entries.reduce((n, e) => n + e.payout, 0) - r.pot;
        if (r.byDrop) assert.equal(s.dealer.hand.length, 2, 'ショーダウンなしなら引かない');
        else assert.ok(Game.total(s.dealer) >= 17);
      } else if (s.phase !== 'matchEnd') assert.equal(s.dealer.hand.length, 2, 'ラウンド中は引かない');
      assert.equal(allCoins(s), expected, '増減はディーラーとの分だけ');
      assert.equal(s.deck.length + s.dealer.hand.length + s.players.reduce((n, p) => n + p.hand.length, 0), 52);
      assert.ok(s.players.every((p) => p.coins >= 0), 'マイナスにならない');
      if (s.phase === 'turn' || s.phase === 'bet' || s.phase.startsWith('shuffle')) {
        const start = s.log.map((t) => t.startsWith(`ラウンド${s.round}開始`)).lastIndexOf(true);
        assert.ok(!s.log.slice(start).some((t) => /バースト|22以上/.test(t)), 'ラウンド中のログに漏れない');
        assert.ok(!s.log.slice(start).some((t) => t.includes(Deck.label(s.dealer.hand[1]))), 'ディーラーの伏せ札がログに漏れない');
      }
    }
  }
});

test('チップ制：チェックは今の賭け額まで払い済みのときだけ。追加で払わずに続けられる', () => {
  let s = betAll(chipGame([['KS', '9S'], ['KH', '7H']], '2C 3C 4C'), [20, 10]);
  let a = Game.availableActions(s);
  assert.equal(a.check, true, '最高額をベットした P0 はチェックできる');
  assert.equal(a.call, false);
  s = act(s, { type: 'hit', player: 0 });
  assert.equal(s.players[0].bet, 20);
  assert.equal(s.players[0].coins, 80, '追加なし');
  assert.equal(s.log[s.log.length - 1], 'P0さんがチェックしてヒット（3枚）');
  a = Game.availableActions(s);
  assert.equal(a.check, false, '10枚足りない P1 はチェックできない');
  assert.equal(a.call, true);
  assert.equal(a.callCost, 10);
  s = act(s, { type: 'stand', player: 1 });
  assert.equal(s.players[1].bet, 20, 'コールで差額を払う');
  assert.equal(Game.availableActions(s).check, true, '全員そろったら P0 もまたチェックできる');
});

/* ---------- ディーラー（チップ制） ---------- */

/** 全員がそのままスタンドした結果 */
function standAll(hands, dealer, rest, bets) {
  let s = betAll(chipGame(hands, rest, { dealer }), bets || hands.map(() => 10));
  while (s.phase === 'turn') s = act(s, { type: 'stand', player: s.current });
  return s;
}
const vs = (s) => s.result.entries.map((e) => e.vsDealer);

test('ディーラー：1枚だけ公開し、手番もシャッフルもない。全員の手番の後に17以上まで引く', () => {
  let s = betAll(chipGame([['KS', '9S'], ['KH', '8H']], '4C 3D 9D', { dealer: '6C 5C' }), [10, 10]);
  assert.deepEqual(Game.dealerUpcard(s), c('6C'));
  assert.ok(s.log.some((t) => t.includes('♣6')));
  assert.deepEqual(Game.shuffleTargets(s, 0), [1], 'ディーラーは指名できない');
  s = act(s, { type: 'stand', player: 0 });
  assert.equal(s.current, 1);
  assert.equal(s.dealer.hand.length, 2);
  s = act(s, { type: 'stand', player: 1 });
  assert.equal(s.phase, 'roundEnd');
  assert.deepEqual(s.dealer.hand.map(Deck.label), ['♣6', '♣5', '♣4', '♦3'], '11→15→18 で止まる');
  assert.deepEqual(vs(s), ['win', 'push']);
});

test('ディーラー：ポイント制にはいない', () => {
  assert.equal(newGame([['KS', '9S'], ['KH', '8H']]).dealer, null);
});

test('ディーラー：2位でも勝てば賭けた額をもらえる。負けた人は失うだけ', () => {
  const s = standAll([['KS', 'QS'], ['KH', '9H'], ['KD', '7D']], '10C 8C');
  assert.deepEqual(vs(s), ['win', 'win', 'lose']);
  assert.deepEqual(coinsOf(s), [136, 100, 90], '1位は場30×1.2＋10、2位は±0');
});

test('ディーラー：引き分けの1位は場だけ取る。1位が負けなら場の半分', () => {
  const push = standAll([['KS', '8S'], ['KH', '7H']], '10C 8C');
  assert.deepEqual(vs(push), ['push', 'lose']);
  assert.deepEqual(coinsOf(push), [110, 90]);
  const lose = standAll([['KS', '8S'], ['KH', '7H']], '10C 9C');
  assert.deepEqual(lose.result.winners, [0]);
  assert.deepEqual(coinsOf(lose), [100, 90], '場20の半分');
  let d = betAll(chipGame([['KS', '8S'], ['KH', '7H'], ['KD', '6D']], '', { dealer: '10C 9C' }), [10, 10, 10]);
  d = act(d, { type: 'drop', player: 0 });
  while (d.phase === 'turn') d = act(d, { type: 'stand', player: d.current });
  assert.deepEqual(coinsOf(d), [90, 105, 90], '場30の半分');
  const half = standAll([['KS', '8S'], ['KH', '7H'], ['KD', '6D']], '10C 9C', '', [5, 5, 5]);
  assert.deepEqual(coinsOf(half), [103, 95, 95], '場15の半分7.5は切り上げて8');
  const up = standAll([['KS', '8S'], ['KH', '7H']], '10C 7C', '', [7, 7]);
  assert.deepEqual(coinsOf(up), [117, 93], '場14×1.2=16.8は切り上げて17＋ディーラーから7');
});

test('ディーラー：バーストしたら残った全員の勝ち。ナチュラルは3枚の21より強い', () => {
  const bust = standAll([['KS', '2S'], ['KH', '3H']], '10C 6C', 'KC');
  assert.equal(bust.result.dealer.bust, true);
  assert.deepEqual(vs(bust), ['win', 'win']);
  assert.deepEqual(vs(standAll([['AS', 'KS'], ['KH', '9H']], '10C 6C', '5C')), ['win', 'lose']);
  assert.deepEqual(vs(standAll([['AS', 'KS'], ['KH', '9H']], 'AC KC')), ['push', 'lose']);
  let s = betAll(chipGame([['KS', '5S'], ['KH', '9H']], '6C', { dealer: 'AC KC' }), [10, 10]);
  s = act(s, { type: 'hit', player: 0 });
  while (s.phase === 'turn') s = act(s, { type: 'stand', player: s.current });
  assert.deepEqual(vs(s), ['lose', 'lose']);
});

test('ディーラー追加前（version 2）のチップ制の途中データを続けられる', () => {
  const old = JSON.parse(JSON.stringify(betAll(chipGame([['KS', '9S'], ['KH', '8H']], '10D 8D 2C'), [10, 10])));
  old.version = 2;
  delete old.dealer;
  let s = Game.migrate(old);
  assert.equal(Game.isValidState(s), true);
  assert.deepEqual(s.dealer.hand.map(Deck.label), ['♦10', '♦8']);
  while (s.phase === 'turn') s = act(s, { type: 'stand', player: s.current });
  assert.deepEqual(vs(s), ['win', 'push']);
});

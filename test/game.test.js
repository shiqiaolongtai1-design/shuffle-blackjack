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
  assert.equal(s.players[2].shuffleAvail, false);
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
  assert.equal(s.players[0].shuffleAvail, false);
  s = doShuffle(s, 1, 0, 0, 0); // P1 が P0 を指名
  assert.equal(s.players[0].shuffleAvail, false, '指名されても回復しない');
  assert.equal(Game.apply(s, { type: 'shuffleStart', player: 0, target: 1, index: 0 }), s);
  s = act(s, { type: 'stand', player: 0 });
  s = act(s, { type: 'stand', player: 1 });
  s = act(s, { type: 'nextRound' });
  assert.equal(s.players[0].shuffleAvail, true);
  assert.equal(s.players[1].shuffleAvail, true);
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

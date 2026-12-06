/*
 * ルール処理。画面から切り離した純粋な関数の集まり。
 * apply(state, action) は新しい state を返す。無効な操作は「同じ state オブジェクト」を返す（＝無視）。
 */
(function (root, factory) {
  const isNode = typeof module === 'object' && module.exports;
  const Deck = isNode ? require('./deck.js') : root.Deck;
  const api = factory(Deck);
  if (isNode) module.exports = api;
  else root.Game = api;
})(typeof self !== 'undefined' ? self : this, function (Deck) {
  'use strict';

  const PLAYING = 'playing';
  const STAND = 'stand';
  const BUST = 'bust';
  const POINTS = [3, 2, 1]; // J-05
  const LOG_MAX = 60;
  const MIN_PLAYERS = 2;
  const MAX_PLAYERS = 4;

  function clone(s) {
    return JSON.parse(JSON.stringify(s));
  }

  function total(p) {
    return Deck.handValue(p.hand).total;
  }

  function addLog(s, text) {
    s.log.push(text);
    if (s.log.length > LOG_MAX) s.log.splice(0, s.log.length - LOG_MAX);
  }

  /* ---------- ゲーム作成とラウンド開始 ---------- */

  function createGame(opts, rng) {
    const names = (opts.names || []).map((n, i) => {
      const t = String(n == null ? '' : n).trim().slice(0, 10);
      return t || 'プレイヤー' + (i + 1);
    });
    if (names.length < MIN_PLAYERS || names.length > MAX_PLAYERS) {
      throw new Error('人数は' + MIN_PLAYERS + '〜' + MAX_PLAYERS + '人です');
    }
    const rounds = Math.max(1, Math.min(20, Math.floor(Number(opts.rounds) || 5)));
    const s = {
      version: 1,
      rounds,
      round: 0,
      players: names.map((name) => ({ name, hand: [], status: PLAYING, shuffleAvail: true, score: 0 })),
      deck: [],
      current: 0,
      phase: 'turn',
      shuffle: null,
      history: [],
      log: [],
      result: null,
    };
    return startRound(s, rng, opts.deck);
  }

  /** R-01, R-03, R-06：切り直し、2枚ずつ配る、最初の手番を1席ずつずらす */
  function startRound(state, rng, presetDeck) {
    const s = clone(state);
    s.round += 1;
    s.deck = presetDeck ? clone(presetDeck) : Deck.shuffle(Deck.createDeck(), rng);
    const n = s.players.length;
    const first = (s.round - 1) % n;
    for (const p of s.players) {
      p.hand = [];
      p.status = PLAYING;
      p.shuffleAvail = true; // S-01：次のラウンドでは元に戻る
    }
    for (let k = 0; k < 2; k++) {
      for (let i = 0; i < n; i++) s.players[(first + i) % n].hand.push(s.deck.shift());
    }
    s.current = first;
    s.phase = 'turn';
    s.shuffle = null;
    s.history = [];
    s.result = null;
    addLog(s, `ラウンド${s.round}開始。最初は${s.players[first].name}さん`);
    return s;
  }

  /* ---------- 手番の進行 ---------- */

  /** fromIdx の次の席から、プレイ中の人を探す（R-06）。いなければラウンド終了（6章） */
  function advance(s, fromIdx) {
    const n = s.players.length;
    for (let k = 1; k <= n; k++) {
      const idx = (fromIdx + k) % n;
      if (s.players[idx].status === PLAYING) {
        s.current = idx;
        s.phase = 'turn';
        return;
      }
    }
    endRound(s);
  }

  /** 今その端末を持つべき人 */
  function holder(s) {
    if (s.phase === 'turn') return s.current;
    if (s.phase === 'shuffleOpp' || s.phase === 'shuffleOppResult') return s.shuffle.to;
    if (s.phase === 'shuffleInitResult') return s.shuffle.from;
    return null;
  }

  /** 手番の人ができること（R-07, R-12, S-09） */
  function availableActions(s) {
    if (s.phase !== 'turn') return { hit: false, stand: false, shuffle: false };
    const p = s.players[s.current];
    const over = total(p) > 21;
    return {
      hit: !over && s.deck.length > 0,
      stand: true,
      shuffle: p.shuffleAvail,
    };
  }

  /* ---------- 勝敗（J-01〜J-05） ---------- */

  function computeResult(s) {
    const entries = s.players.map((p, i) => {
      const t = total(p);
      const bust = p.status === BUST || t > 21;
      return { player: i, total: t, bust, natural: !bust && Deck.isNatural(p.hand), rank: null, points: 0, bonus: 0 };
    });
    const better = (a, b) => a.total > b.total || (a.total === b.total && a.natural && !b.natural);
    const alive = entries.filter((e) => !e.bust);
    for (const e of alive) {
      e.rank = 1 + alive.filter((o) => o !== e && better(o, e)).length;
      e.points = e.rank <= POINTS.length ? POINTS[e.rank - 1] : 0;
      if (e.rank === 1 && e.natural) e.bonus = 1;
      e.points += e.bonus;
    }
    const winners = alive.filter((e) => e.rank === 1).map((e) => e.player);
    return { entries, winners, allBust: alive.length === 0 };
  }

  function endRound(s) {
    s.phase = 'roundEnd';
    s.current = null;
    const result = computeResult(s);
    for (const e of result.entries) s.players[e.player].score += e.points;
    s.result = result;
    if (result.allBust) addLog(s, `ラウンド${s.round}終了：全員バーストで勝者なし`);
    else addLog(s, `ラウンド${s.round}終了：1位 ${result.winners.map((i) => s.players[i].name).join('・')}さん`);
  }

  function matchWinners(s) {
    const best = Math.max(...s.players.map((p) => p.score));
    return s.players.map((p, i) => (p.score === best ? i : -1)).filter((i) => i >= 0);
  }

  /* ---------- 操作 ---------- */

  function isIndex(i, len) {
    return Number.isInteger(i) && i >= 0 && i < len;
  }

  function apply(state, action, rng) {
    if (!state || !action) return state;
    const s = state;
    switch (action.type) {
      case 'hit': {
        if (s.phase !== 'turn' || action.player !== s.current) return state;
        if (!availableActions(s).hit) return state;
        const n = clone(s);
        const p = n.players[n.current];
        p.hand.push(n.deck.shift());
        // 22以上になってもプレイ中のまま（他の人にバーストを悟らせない）。
        // 次の手番ではヒットできず、シャッフルかスタンドのみ。勝敗はラウンドの最後に決める（R-09）
        addLog(n, `${p.name}さんがヒット（${p.hand.length}枚）`);
        advance(n, n.current); // R-08
        return n;
      }
      case 'stand': {
        if (s.phase !== 'turn' || action.player !== s.current) return state;
        const n = clone(s);
        const p = n.players[n.current];
        // 22以上でスタンドした人はバーストで確定。ただし公開表示は「スタンド」のまま
        p.status = total(p) > 21 ? BUST : STAND;
        addLog(n, `${p.name}さんがスタンド`);
        advance(n, n.current);
        return n;
      }
      case 'shuffleStart': {
        // S-02〜S-04：仕掛け人が相手を選び、相手の伏せ札から1枚選ぶ
        if (s.phase !== 'turn' || action.player !== s.current) return state;
        const from = s.current;
        const to = action.target;
        if (!s.players[from].shuffleAvail) return state;
        if (!isIndex(to, s.players.length) || to === from) return state;
        if (!isIndex(action.index, s.players[to].hand.length)) return state;
        const n = clone(s);
        n.players[from].shuffleAvail = false;
        n.phase = 'shuffleOpp';
        n.shuffle = { from, to, takeFromTo: action.index, takeFromFrom: null, result: null };
        addLog(n, `${n.players[from].name}さんが${n.players[to].name}さんを指名してシャッフル`);
        return n;
      }
      case 'shufflePick': {
        // S-05：指名相手が仕掛け人の「交換前の手札」から1枚選ぶ → 同時に入れ替え
        if (s.phase !== 'shuffleOpp' || action.player !== s.shuffle.to) return state;
        const { from, to, takeFromTo } = s.shuffle;
        if (!isIndex(action.index, s.players[from].hand.length)) return state;
        const n = clone(s);
        const pf = n.players[from];
        const pt = n.players[to];
        const fromGave = pf.hand[action.index]; // 仕掛け人 → 指名相手
        const toGave = pt.hand[takeFromTo]; // 指名相手 → 仕掛け人
        pf.hand[action.index] = toGave;
        pt.hand[takeFromTo] = fromGave;
        const prevFrom = pf.status;
        const prevTo = pt.status;
        // S-09：指名相手は必ずプレイ中（22以上でもプレイ中。次の手番はシャッフルかスタンドのみ）
        pt.status = PLAYING;
        // S-10：仕掛け人もプレイ中のまま。22以上なら次の手番はスタンドのみ（シャッフル権は使用済み）
        pf.status = PLAYING;
        const rec = {
          from, to, fromGave, toGave,
          prevFrom, prevTo,
          fromTotal: total(pf), toTotal: total(pt),
          revived: prevTo !== PLAYING,
        };
        n.shuffle.takeFromFrom = action.index;
        n.shuffle.result = rec;
        n.history.push(rec);
        n.phase = 'shuffleOppResult';
        addLog(n, `シャッフル完了${rec.revived ? ` → ${pt.name}さんがプレイ中に復活` : ''}`);
        return n;
      }
      case 'ackShuffle': {
        if (s.phase === 'shuffleOppResult' && action.player === s.shuffle.to) {
          const n = clone(s);
          n.phase = 'shuffleInitResult';
          return n;
        }
        if (s.phase === 'shuffleInitResult' && action.player === s.shuffle.from) {
          const n = clone(s);
          const from = n.shuffle.from;
          n.shuffle = null;
          advance(n, from); // S-10：確認後、手番を終える
          return n;
        }
        return state;
      }
      case 'nextRound': {
        if (s.phase !== 'roundEnd') return state;
        if (s.round >= s.rounds) {
          const n = clone(s);
          n.phase = 'matchEnd';
          addLog(n, 'マッチ終了');
          return n;
        }
        return startRound(s, rng, action.deck);
      }
      case 'rematch': {
        // F-09：同じメンバー・同じ席順、得点は0に戻す
        if (s.phase !== 'matchEnd') return state;
        const n = clone(s);
        n.round = 0;
        n.log = [];
        for (const p of n.players) p.score = 0;
        return startRound(n, rng, action.deck);
      }
      default:
        return state;
    }
  }

  /** 本人だけが見る状態 */
  function statusLabel(p) {
    if (p.status === PLAYING) return total(p) > 21 ? 'プレイ中（22以上）' : 'プレイ中';
    if (p.status === STAND) return 'スタンド';
    return 'バースト';
  }

  /** 全員が見てよい状態。バーストは「スタンド」、22以上のプレイ中は「プレイ中」と区別しない */
  function publicStatus(p) {
    return p.status === PLAYING ? PLAYING : STAND;
  }

  function publicStatusLabel(p) {
    return publicStatus(p) === PLAYING ? 'プレイ中' : 'スタンド';
  }

  /** localStorage から読んだ状態の最低限の検査 */
  function isValidState(s) {
    return !!(s && s.version === 1 && Array.isArray(s.players) && s.players.length >= MIN_PLAYERS &&
      Array.isArray(s.deck) && typeof s.phase === 'string' && Array.isArray(s.log));
  }

  return {
    PLAYING, STAND, BUST, MIN_PLAYERS, MAX_PLAYERS,
    createGame, startRound, apply, holder, availableActions,
    computeResult, matchWinners, statusLabel, publicStatus, publicStatusLabel, total, isValidState,
  };
});

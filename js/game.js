/*
 * ルール処理。画面から切り離した純粋な関数の集まり。
 * apply(state, action) は新しい state を返す。無効な操作は「同じ state オブジェクト」を返す（＝無視）。
 *
 * 得点方式は2つ：
 *   points … 順位点（J-05）
 *   chips  … 全員100コインから。ラウンド開始時に各自ベットし、手番ごとにチェック／コール／レイズ／ドロップを選ぶ。
 *            プレイヤー同士で場を取り合い、さらに各自がディーラーとも勝負する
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
  const DROPPED = 'dropped'; // チップ制：降りた
  const OUT = 'out'; // チップ制：コインがなくなりマッチから脱落
  const POINTS = [3, 2, 1]; // J-05
  const START_COINS = 100;
  const LOG_MAX = 60;
  const MIN_PLAYERS = 2;
  const MAX_PLAYERS = 4;
  const POT_RATE = { win: 1.2, push: 1, lose: 0.5 }; // チップ制：1位が受け取る場の倍率（ディーラーとの勝敗で）
  const DEALER_STAND = 17; // チップ制：ディーラーは17以上になるまで引く
  const VERSION = 3;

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

  function clampInt(v, lo, hi, dflt) {
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n)) return dflt;
    return Math.max(lo, Math.min(hi, n));
  }

  const isChips = (s) => s.mode === 'chips';

  /* ---------- ゲーム作成とラウンド開始 ---------- */

  function createGame(opts, rng) {
    const names = (opts.names || []).map((n, i) => {
      const t = String(n == null ? '' : n).trim().slice(0, 10);
      return t || 'プレイヤー' + (i + 1);
    });
    if (names.length < MIN_PLAYERS || names.length > MAX_PLAYERS) {
      throw new Error('人数は' + MIN_PLAYERS + '〜' + MAX_PLAYERS + '人です');
    }
    const mode = opts.mode === 'chips' ? 'chips' : 'points';
    const s = {
      version: VERSION,
      mode,
      shufflesPerRound: clampInt(opts.shufflesPerRound, 1, 5, 1),
      rounds: clampInt(opts.rounds, 1, 20, 5),
      round: 0,
      players: names.map((name) => ({
        name, hand: [], status: PLAYING, shufflesLeft: 0, score: 0,
        coins: mode === 'chips' ? START_COINS : 0, bet: 0,
      })),
      deck: [],
      current: 0,
      phase: 'turn',
      level: 0, // チップ制：今の賭け額（全員がここまで払う）
      dealer: null, // チップ制：{ hand }。hand[0] だけが公開札。ポイント制では null
      shuffle: null,
      history: [],
      log: [],
      result: null,
    };
    return startRound(s, rng, opts.deck);
  }

  /** ラウンドの最初の席から並べた、参加中（脱落していない）の席 */
  function seatsFromFirst(s) {
    const n = s.players.length;
    const first = (s.round - 1) % n;
    const out = [];
    for (let k = 0; k < n; k++) {
      const i = (first + k) % n;
      if (s.players[i].status !== OUT) out.push(i);
    }
    return out;
  }

  /** R-01, R-03, R-06：切り直し、2枚ずつ配る、最初の手番を1席ずつずらす */
  function startRound(state, rng, presetDeck) {
    const s = clone(state);
    s.round += 1;
    s.deck = presetDeck ? clone(presetDeck) : Deck.shuffle(Deck.createDeck(), rng);
    for (const p of s.players) {
      p.hand = [];
      p.bet = 0;
      p.shufflesLeft = s.shufflesPerRound; // S-01：毎ラウンド元に戻る
      p.status = isChips(s) && p.coins <= 0 ? OUT : PLAYING;
    }
    const seats = seatsFromFirst(s);
    for (let k = 0; k < 2; k++) for (const i of seats) s.players[i].hand.push(s.deck.shift());
    s.dealer = isChips(s) ? { hand: [s.deck.shift(), s.deck.shift()] } : null;
    s.current = seats[0];
    s.level = 0;
    s.shuffle = null;
    s.history = [];
    s.result = null;
    if (isChips(s)) {
      s.phase = 'bet';
      addLog(s, `ラウンド${s.round}開始。全員ベットしてください（最初は${s.players[s.current].name}さん）`);
      addLog(s, `ディーラーの公開札は ${Deck.label(dealerUpcard(s))}`);
    } else {
      s.phase = 'turn';
      addLog(s, `ラウンド${s.round}開始。最初は${s.players[s.current].name}さん`);
    }
    return s;
  }

  /* ---------- チップ ---------- */

  /** 降りていない参加者 */
  function contenders(s) {
    return s.players.map((p, i) => i).filter((i) => s.players[i].status !== OUT && s.players[i].status !== DROPPED);
  }

  /** 賭け額の上限：降りていない人のうち、いちばん少ない「手持ち＋賭けた額」。誰でも必ずコールできる */
  function betCap(s) {
    const c = contenders(s);
    if (!c.length) return 0;
    return Math.min(...c.map((i) => s.players[i].coins + s.players[i].bet));
  }

  function pot(s) {
    return s.players.reduce((n, p) => n + p.bet, 0);
  }

  /**
   * 手番のベット部分。raiseTo を省くとコール（払う額が0ならチェック）。
   * 戻り値：ログ用の文字列（チェック／コール／レイズの説明）、無効なら null
   */
  function applyBet(n, p, raiseTo) {
    if (!isChips(n)) return raiseTo == null ? '' : null;
    let target = n.level;
    if (raiseTo != null) {
      if (!Number.isInteger(raiseTo) || raiseTo <= n.level || raiseTo > betCap(n)) return null;
      target = raiseTo;
    }
    const pay = target - p.bet;
    if (pay < 0 || pay > p.coins) return null;
    p.coins -= pay;
    p.bet = target;
    n.level = target;
    if (raiseTo != null) return `${target}枚にレイズ`;
    return pay > 0 ? `コール（+${pay}枚）` : 'チェック';
  }

  /* ---------- ディーラー（チップ制） ---------- */

  /** 全員に見せてよいディーラーの札（1枚目だけ） */
  function dealerUpcard(s) {
    return s.dealer ? s.dealer.hand[0] : null;
  }

  /** 全員の手番が終わった後、17以上になるまで引く */
  function playDealer(s) {
    while (total(s.dealer) < DEALER_STAND && s.deck.length > 0) s.dealer.hand.push(s.deck.shift());
  }

  /* ---------- 手番の進行 ---------- */

  /** その人に手番が回るか */
  function needsTurn(s, i) {
    const p = s.players[i];
    if (p.status === PLAYING) return true;
    // チップ制：スタンドした後でもレイズで賭け額が上がったら、コールかドロップを選ぶ手番が来る
    return isChips(s) && (p.status === STAND || p.status === BUST) && p.bet < s.level;
  }

  /** fromIdx の次の席から、手番が回る人を探す（R-06）。いなければラウンド終了（6章） */
  function advance(s, fromIdx) {
    if (isChips(s) && contenders(s).length <= 1) {
      endRound(s);
      return;
    }
    const n = s.players.length;
    for (let k = 1; k <= n; k++) {
      const idx = (fromIdx + k) % n;
      if (needsTurn(s, idx)) {
        s.current = idx;
        s.phase = 'turn';
        return;
      }
    }
    endRound(s);
  }

  /** 今その端末を持つべき人 */
  function holder(s) {
    if (s.phase === 'turn' || s.phase === 'bet') return s.current;
    if (s.phase === 'shuffleOpp' || s.phase === 'shuffleOppResult') return s.shuffle.to;
    if (s.phase === 'shuffleInitResult') return s.shuffle.from;
    return null;
  }

  /** シャッフルで指名できる人（降りた人・脱落した人は除く） */
  function shuffleTargets(s, from) {
    return s.players.map((p, i) => i).filter((i) => i !== from && s.players[i].status !== OUT && s.players[i].status !== DROPPED);
  }

  /** 今の手番が「コールかドロップだけ」の手番か（チップ制、スタンド後にレイズされた人） */
  function isBetOnlyTurn(s) {
    return s.phase === 'turn' && isChips(s) && s.players[s.current].status !== PLAYING;
  }

  /** 手番の人ができること（R-07, R-12, S-09） */
  function availableActions(s) {
    if (s.phase !== 'turn') return { hit: false, stand: false, shuffle: false };
    const p = s.players[s.current];
    if (isBetOnlyTurn(s)) {
      return { hit: false, stand: false, shuffle: false, betOnly: true, call: true, callCost: s.level - p.bet, raise: false, drop: true };
    }
    const over = total(p) > 21;
    const a = {
      hit: !over && s.deck.length > 0,
      stand: true,
      shuffle: p.shufflesLeft > 0 && shuffleTargets(s, s.current).length > 0,
    };
    if (isChips(s)) {
      const cap = betCap(s);
      // チェック：今の賭け額まで払い済みなら、追加なしで続けられる
      Object.assign(a, { betOnly: false, check: s.level === p.bet, call: s.level > p.bet, callCost: s.level - p.bet, raise: cap > s.level, raiseMin: s.level + 1, raiseMax: cap, drop: true });
    }
    return a;
  }

  /* ---------- 勝敗（J-01〜J-05） ---------- */

  /** a が b より強いか。同じ合計なら2枚で21（ナチュラル）が上（J-02） */
  function better(a, b) {
    return a.total > b.total || (a.total === b.total && a.natural && !b.natural);
  }

  /** 降りずに残っているのが1人だけか（ディーラーとの勝負はしない） */
  function wonByDrop(s) {
    return isChips(s) && contenders(s).length === 1;
  }

  function computeResult(s) {
    const entries = s.players.map((p, i) => {
      const t = total(p);
      const out = p.status === OUT;
      const dropped = p.status === DROPPED;
      const bust = !out && !dropped && (p.status === BUST || t > 21);
      return {
        player: i, total: t, out, dropped, bust,
        natural: !out && !dropped && !bust && Deck.isNatural(p.hand),
        rank: null, points: 0, bonus: 0, bet: p.bet,
        payout: 0, // 受け取る合計（場の取り分＋ディーラーからの分）
        dealerPay: 0, // うちディーラーからの分
        vsDealer: null, // 'win' | 'push' | 'lose'
      };
    });
    const alive = entries.filter((e) => !e.out && !e.dropped && !e.bust);
    for (const e of alive) {
      e.rank = 1 + alive.filter((o) => o !== e && better(o, e)).length;
      if (!isChips(s)) {
        e.points = e.rank <= POINTS.length ? POINTS[e.rank - 1] : 0;
        if (e.rank === 1 && e.natural) e.bonus = 1;
        e.points += e.bonus;
      }
    }
    let winners = alive.filter((e) => e.rank === 1).map((e) => e.player);
    const thePot = pot(s);
    const byDrop = wonByDrop(s);
    let dealer = null;
    if (byDrop) {
      // 他の全員が降りたら、残った1人が場を取る（バーストしていても）。ディーラーとは勝負しない
      winners = contenders(s);
    } else if (isChips(s)) {
      const t = total(s.dealer);
      dealer = { total: t, bust: t > 21, natural: Deck.isNatural(s.dealer.hand) };
      for (const e of entries) {
        if (e.out || e.dropped) continue;
        if (e.bust) e.vsDealer = 'lose'; // ディーラーもバーストしていても、バーストした人は負け
        else if (dealer.bust || better(e, dealer)) e.vsDealer = 'win';
        else e.vsDealer = better(dealer, e) ? 'lose' : 'push';
        if (e.vsDealer === 'win') e.dealerPay = e.bet;
        e.payout += e.dealerPay;
      }
    }
    // 1位が受け取る場：ディーラーに勝ち 1.2倍、引き分け そのまま、負け 半分（端数は切り上げ）。
    // 同点の1位は合計もナチュラルかどうかも同じなので、ディーラーとの勝敗もそろう
    let potRate = 1;
    if (dealer && winners.length > 0) potRate = POT_RATE[entries[winners[0]].vsDealer];
    const potWon = Math.ceil(thePot * potRate - 1e-9) // 1e-9：小数の誤差で1枚多くならないように;
    if (isChips(s) && winners.length > 0) {
      // 山分け。割り切れない分はラウンドの最初の席に近い勝者から1枚ずつ
      const order = seatsFromFirst(s).filter((i) => winners.includes(i));
      const share = Math.floor(potWon / winners.length);
      let rest = potWon - share * winners.length;
      for (const i of order) {
        entries[i].payout += share + (rest > 0 ? 1 : 0);
        if (rest > 0) rest--;
      }
    }
    // 全員バースト：降りなかった人には賭けた額を返す（降りた人の分は戻らない）
    const refunded = isChips(s) && winners.length === 0;
    if (refunded) for (const e of entries) if (!e.out && !e.dropped) e.payout = e.bet;
    return { entries, winners, allBust: alive.length === 0, byDrop, dealer, refunded, pot: thePot, potRate, potWon };
  }

  function endRound(s) {
    s.phase = 'roundEnd';
    s.current = null;
    if (isChips(s) && !wonByDrop(s)) playDealer(s);
    const result = computeResult(s);
    for (const e of result.entries) {
      const p = s.players[e.player];
      if (isChips(s)) {
        p.coins += e.payout;
        p.bet = 0; // 場は払い出し済み（賭けた額は result.entries[].bet に残る）
      } else p.score += e.points;
    }
    s.level = 0;
    s.result = result;
    const names = result.winners.map((i) => s.players[i].name).join('・');
    if (isChips(s)) {
      if (result.refunded) addLog(s, `ラウンド${s.round}終了：全員バースト。降りなかった人にベットを返却`);
      else addLog(s, `ラウンド${s.round}終了：${names}さんが場${result.pot}枚から${result.potWon}枚を獲得${result.byDrop ? '（他の全員がドロップ）' : ''}`);
    } else if (result.allBust) addLog(s, `ラウンド${s.round}終了：全員バーストで勝者なし`);
    else addLog(s, `ラウンド${s.round}終了：1位 ${names}さん`);
  }

  /** マッチが終わる条件：規定ラウンドに達した、またはチップ制でコインが残っている人が1人以下 */
  function isMatchOver(s) {
    if (s.round >= s.rounds) return true;
    return isChips(s) && s.players.filter((p) => p.coins > 0).length <= 1;
  }

  function matchValue(s, p) {
    return isChips(s) ? p.coins : p.score;
  }

  function matchWinners(s) {
    const best = Math.max(...s.players.map((p) => matchValue(s, p)));
    return s.players.map((p, i) => (matchValue(s, p) === best ? i : -1)).filter((i) => i >= 0);
  }

  /* ---------- 操作 ---------- */

  function isIndex(i, len) {
    return Number.isInteger(i) && i >= 0 && i < len;
  }

  /** 手番の操作の前提：手番中で、本人で、ベットだけの手番ではない */
  function canPlayTurn(s, action) {
    return s.phase === 'turn' && action.player === s.current && !isBetOnlyTurn(s);
  }

  function withBet(text, verb) {
    return text ? `${text}して${verb}` : verb;
  }

  function apply(state, action, rng) {
    if (!state || !action) return state;
    const s = state;
    switch (action.type) {
      case 'bet': {
        // チップ制：ラウンド開始時のベット（金額は全員がベットし終えるまで伏せる）
        if (s.phase !== 'bet' || action.player !== s.current) return state;
        const p0 = s.players[s.current];
        if (!Number.isInteger(action.amount) || action.amount < 1 || action.amount > betCap(s) || p0.bet > 0) return state;
        const n = clone(s);
        const p = n.players[n.current];
        p.bet = action.amount;
        p.coins -= action.amount;
        addLog(n, `${p.name}さんがベットしました`);
        const next = seatsFromFirst(n).find((i) => n.players[i].bet === 0);
        if (next != null) {
          n.current = next;
        } else {
          n.level = Math.max(...n.players.map((q) => q.bet));
          n.phase = 'turn';
          n.current = seatsFromFirst(n)[0];
          addLog(n, 'ベット：' + seatsFromFirst(n).map((i) => `${n.players[i].name} ${n.players[i].bet}枚`).join('、') + `（場 ${pot(n)}枚）`);
        }
        return n;
      }
      case 'hit': {
        if (!canPlayTurn(s, action) || !availableActions(s).hit) return state;
        const n = clone(s);
        const p = n.players[n.current];
        const bet = applyBet(n, p, action.raiseTo);
        if (bet == null) return state;
        p.hand.push(n.deck.shift());
        // 22以上になってもプレイ中のまま（他の人にバーストを悟らせない）。
        // 次の手番ではヒットできず、シャッフルかスタンドのみ。勝敗はラウンドの最後に決める（R-09）
        addLog(n, `${p.name}さんが${withBet(bet, `ヒット（${p.hand.length}枚）`)}`);
        advance(n, n.current); // R-08
        return n;
      }
      case 'stand': {
        if (!canPlayTurn(s, action)) return state;
        const n = clone(s);
        const p = n.players[n.current];
        const bet = applyBet(n, p, action.raiseTo);
        if (bet == null) return state;
        // 22以上でスタンドした人はバーストで確定。ただし公開表示は「スタンド」のまま
        p.status = total(p) > 21 ? BUST : STAND;
        addLog(n, `${p.name}さんが${withBet(bet, 'スタンド')}`);
        advance(n, n.current);
        return n;
      }
      case 'call': {
        // チップ制：スタンド後にレイズされた人のコール
        if (s.phase !== 'turn' || action.player !== s.current || !isBetOnlyTurn(s)) return state;
        const n = clone(s);
        const p = n.players[n.current];
        const bet = applyBet(n, p, null);
        if (bet == null) return state;
        addLog(n, `${p.name}さんが${bet || 'コール'}`);
        advance(n, n.current);
        return n;
      }
      case 'drop': {
        if (!isChips(s) || s.phase !== 'turn' || action.player !== s.current) return state;
        const n = clone(s);
        const p = n.players[n.current];
        p.status = DROPPED;
        addLog(n, `${p.name}さんがドロップ（${p.bet}枚を放棄）`);
        advance(n, n.current);
        return n;
      }
      case 'shuffleStart': {
        // S-02〜S-04：仕掛け人が相手を選び、相手の伏せ札から1枚選ぶ
        if (!canPlayTurn(s, action)) return state;
        const from = s.current;
        const to = action.target;
        if (s.players[from].shufflesLeft <= 0) return state;
        if (!shuffleTargets(s, from).includes(to)) return state;
        if (!isIndex(action.index, s.players[to].hand.length)) return state;
        const n = clone(s);
        const bet = applyBet(n, n.players[from], action.raiseTo);
        if (bet == null) return state;
        n.players[from].shufflesLeft -= 1;
        n.phase = 'shuffleOpp';
        n.shuffle = { from, to, takeFromTo: action.index, takeFromFrom: null, result: null };
        addLog(n, `${n.players[from].name}さんが${withBet(bet, `${n.players[to].name}さんを指名してシャッフル`)}`);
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
        // S-10：仕掛け人もプレイ中のまま。22以上なら次の手番はシャッフル（残りがあれば）かスタンドのみ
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
        if (isMatchOver(s)) {
          const n = clone(s);
          n.phase = 'matchEnd';
          addLog(n, 'マッチ終了');
          return n;
        }
        return startRound(s, rng, action.deck);
      }
      case 'rematch': {
        // F-09：同じメンバー・同じ席順・同じ設定。得点（コイン）は最初に戻す
        if (s.phase !== 'matchEnd') return state;
        const n = clone(s);
        n.round = 0;
        n.log = [];
        for (const p of n.players) {
          p.score = 0;
          p.coins = isChips(n) ? START_COINS : 0;
          p.status = PLAYING;
        }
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
    if (p.status === DROPPED) return 'ドロップ';
    if (p.status === OUT) return '脱落';
    return 'バースト';
  }

  /** 全員が見てよい状態。バーストは「スタンド」、22以上のプレイ中は「プレイ中」と区別しない */
  function publicStatus(p) {
    if (p.status === PLAYING || p.status === DROPPED || p.status === OUT) return p.status;
    return STAND;
  }

  function publicStatusLabel(p) {
    return { playing: 'プレイ中', stand: 'スタンド', dropped: 'ドロップ', out: '脱落' }[publicStatus(p)];
  }

  /** 古い版の保存データを今の形に直す */
  function migrate(s) {
    if (!s || typeof s !== 'object') return s;
    if (s.version === 1) {
      s.version = 2;
      s.mode = 'points';
      s.shufflesPerRound = 1;
      s.level = 0;
      for (const p of s.players || []) {
        p.shufflesLeft = p.shuffleAvail ? 1 : 0;
        delete p.shuffleAvail;
        p.coins = 0;
        p.bet = 0;
      }
    }
    if (s.version === 2) {
      // ディーラー追加前。チップ制のラウンド途中なら、残りの山札からディーラーに配る
      s.version = VERSION;
      const inRound = s.phase !== 'roundEnd' && s.phase !== 'matchEnd';
      s.dealer = s.mode === 'chips' && inRound && s.deck.length >= 2 ? { hand: [s.deck.shift(), s.deck.shift()] } : null;
      if (s.mode === 'chips' && inRound && !s.dealer) return null;
    }
    return s;
  }

  /** localStorage から読んだ状態の最低限の検査 */
  function isValidState(s) {
    return !!(s && s.version === VERSION && (s.mode === 'points' || s.mode === 'chips') &&
      Array.isArray(s.players) && s.players.length >= MIN_PLAYERS &&
      Array.isArray(s.deck) && typeof s.phase === 'string' && Array.isArray(s.log));
  }

  return {
    PLAYING, STAND, BUST, DROPPED, OUT, START_COINS, MIN_PLAYERS, MAX_PLAYERS,
    createGame, startRound, apply, holder, availableActions, isBetOnlyTurn, shuffleTargets,
    dealerUpcard, betCap, pot, computeResult, isMatchOver, matchWinners, matchValue,
    statusLabel, publicStatus, publicStatusLabel, total, migrate, isValidState,
  };
});

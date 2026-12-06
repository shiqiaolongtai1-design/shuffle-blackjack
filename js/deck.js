/* 山札と点数計算（R-01, R-02） */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Deck = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SUITS = ['S', 'H', 'D', 'C'];
  const SUIT_SYMBOL = { S: '♠', H: '♥', D: '♦', C: '♣' };
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

  function getCrypto() {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) {
      return globalThis.crypto;
    }
    return require('crypto').webcrypto;
  }

  /** 0 以上 n 未満の一様な整数（crypto.getRandomValues、偏りなし） */
  function randomInt(n) {
    if (n <= 1) return 0;
    const c = getCrypto();
    const buf = new Uint32Array(1);
    const limit = Math.floor(0x100000000 / n) * n;
    let x;
    do {
      c.getRandomValues(buf);
      x = buf[0];
    } while (x >= limit);
    return x % n;
  }

  function createDeck() {
    const deck = [];
    for (const s of SUITS) for (const r of RANKS) deck.push({ r, s });
    return deck;
  }

  /** Fisher–Yates。rng(n) は 0..n-1 を返す関数 */
  function shuffle(arr, rng) {
    const rand = rng || randomInt;
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      const t = a[i];
      a[i] = a[j];
      a[j] = t;
    }
    return a;
  }

  /** 0..n-1 を並べ替えた配列（伏せ札の並べ替え用） */
  function permutation(n, rng) {
    return shuffle(Array.from({ length: n }, (_, i) => i), rng);
  }

  function rankValue(r) {
    if (r === 'A') return 1;
    if (r === 'J' || r === 'Q' || r === 'K') return 10;
    return Number(r);
  }

  /** 合計。A はバーストしない範囲で 11 を採用 */
  function handValue(cards) {
    let total = 0;
    let aces = 0;
    for (const c of cards) {
      total += rankValue(c.r);
      if (c.r === 'A') aces++;
    }
    let soft = false;
    if (aces > 0 && total + 10 <= 21) {
      total += 10;
      soft = true;
    }
    return { total, soft };
  }

  function isNatural(cards) {
    return cards.length === 2 && handValue(cards).total === 21;
  }

  function isRed(card) {
    return card.s === 'H' || card.s === 'D';
  }

  function label(card) {
    return SUIT_SYMBOL[card.s] + card.r;
  }

  /** テスト用：'AS' '10H' 'KD' → カード */
  function parse(str) {
    return { r: str.slice(0, -1), s: str.slice(-1) };
  }

  return {
    SUITS, RANKS, SUIT_SYMBOL,
    randomInt, createDeck, shuffle, permutation,
    rankValue, handValue, isNatural, isRed, label, parse,
  };
});

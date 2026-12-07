/* 途中保存（localStorage）。端末の中だけに保存し、外部には送らない（N-10） */
(function (root) {
  'use strict';
  const KEY = 'shuffle-blackjack:game:v1';

  function save(state) {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      return false;
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return null;
      const s = root.Game.migrate(JSON.parse(raw));
      return root.Game.isValidState(s) ? s : null;
    } catch (e) {
      return null;
    }
  }

  function clear() {
    try {
      localStorage.removeItem(KEY);
    } catch (e) { /* 何もしない */ }
  }

  root.Storage = { save, load, clear };
})(self);

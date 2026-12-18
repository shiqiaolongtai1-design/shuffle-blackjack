/* 画面の切り替えと目隠し（7章） */
(function () {
  'use strict';

  const Game = self.Game;
  const Deck = self.Deck;
  const Storage = self.Storage;
  const app = document.getElementById('app');

  const IDLE_MS = 30000; // 個人画面で30秒操作がなければ目隠しへ
  const HOLD_MS = 1000; // 目隠し解除の長押し
  const FLASH_MS = 1800; // ヒットした札を見せる時間

  let G = Storage.load();
  const ui = {
    screen: 'title', // title | create | rules | game
    revealed: false, // 個人画面を表示中か（保存しない＝再開は必ず目隠しから）
    sub: null, // 手番中の小画面：null | 'target' | 'pick'
    target: null,
    perm: null, // 伏せ札の並べ替え（表示位置 → 手札の位置）
    flash: null,
    lockUntil: 0,
    rulesBack: 'title',
  };
  let idleTimer = null;
  let flashTimer = null;

  /* ---------- 小道具 ---------- */

  function el(tag, props, children) {
    const e = document.createElement(tag);
    if (props) {
      for (const k in props) {
        const v = props[k];
        if (v == null || v === false) continue;
        if (k === 'text') e.textContent = v;
        else if (k === 'class') e.className = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of [].concat(children || [])) {
      if (c == null || c === false) continue;
      e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return e;
  }

  function button(label, onClick, cls, disabled) {
    return el('button', { class: 'btn ' + (cls || ''), type: 'button', disabled: !!disabled, onclick: onClick }, label);
  }

  function cardEl(card, extra) {
    return el('div', { class: 'card' + (Deck.isRed(card) ? ' red' : '') + (extra ? ' ' + extra : ''), 'aria-label': Deck.label(card) }, [
      el('span', { class: 'rank', text: card.r }),
      el('span', { class: 'suit', text: Deck.SUIT_SYMBOL[card.s] }),
    ]);
  }

  function backEl(extra) {
    return el('div', { class: 'card back' + (extra ? ' ' + extra : ''), 'aria-label': '伏せ札' });
  }

  function handEl(cards) {
    return el('div', { class: 'hand' }, cards.map((c) => cardEl(c)));
  }

  function totalText(cards) {
    const v = Deck.handValue(cards);
    return String(v.total) + (v.soft ? '（Aを11）' : '');
  }

  /** 他の人にも見える状態。バーストかどうかは出さない（プレイ中／スタンドのみ） */
  function statusChip(p) {
    return el('span', { class: 'chip ' + Game.publicStatus(p), text: Game.publicStatusLabel(p) });
  }

  function shuffleChip(p) {
    const n = p.shufflesLeft;
    return el('span', { class: 'chip ' + (n > 0 ? 'sh-on' : 'sh-off'), text: n > 0 ? 'シャッフル残り' + n : 'シャッフル済' });
  }

  const chips = () => G && G.mode === 'chips';

  /** マッチの得点表示：ポイント制は点、チップ制は手持ちコイン */
  function valueText(p) {
    if (!chips()) return p.score + '点';
    // ベット中は額を伏せるため、ベット前の手持ちを出す
    return (G.phase === 'bet' ? p.coins + p.bet : p.coins) + '枚';
  }

  /** チップ制：賭けている額（ラウンド開始のベット中は、終わるまで額を伏せる） */
  function betChip(p) {
    if (!chips() || p.status === Game.OUT) return null;
    if (G.phase === 'bet') return el('span', { class: 'chip bet', text: p.bet > 0 ? 'ベット済' : 'ベット待ち' });
    if (G.phase === 'roundEnd' || G.phase === 'matchEnd') return null;
    return el('span', { class: 'chip bet', text: '賭け ' + p.bet + '枚' });
  }

  /** チップ制：場と今の賭け額 */
  function potBar() {
    if (!chips() || G.phase === 'roundEnd' || G.phase === 'matchEnd') return null;
    if (G.phase === 'bet') return el('p', { class: 'potbar', text: 'ベット中（額は全員がベットし終えると公開）' });
    return el('p', { class: 'potbar' }, ['場 ', el('b', { text: Game.pot(G) + '枚' }), '　今の賭け額 ', el('b', { text: G.level + '枚' })]);
  }

  /** チップ制：ディーラーの札。ラウンド中は1枚目だけ表、もう1枚は伏せる */
  function dealerBar() {
    if (!chips() || !G.dealer) return null;
    return el('section', { class: 'dealerbar' }, [
      el('div', { class: 'dealer-text' }, [
        el('b', { text: 'ディーラー' }),
        el('small', { text: 'もう1枚は全員の手番の後に公開' }),
      ]),
      el('div', { class: 'hand' }, [cardEl(Game.dealerUpcard(G)), backEl()]),
    ]);
  }

  function miniBacks(n) {
    const wrap = el('span', { class: 'mini-backs', 'aria-label': n + '枚' });
    for (let i = 0; i < n; i++) wrap.appendChild(el('span', { class: 'mini-back' }));
    wrap.appendChild(el('span', { class: 'mini-count', text: n + '枚' }));
    return wrap;
  }

  /** 全員の枚数・状態・シャッフル権（R-04, R-05） */
  function playersTable(opts) {
    const o = opts || {};
    const rows = G.players.map((p, i) => {
      if (o.exclude === i) return null;
      return el('li', { class: 'prow' + (o.highlight === i ? ' hl' : '') }, [
        el('div', { class: 'pname' }, [el('span', { class: 'seat', text: String(i + 1) }), p.name]),
        el('div', { class: 'pinfo' }, [miniBacks(p.hand.length), statusChip(p), p.status === Game.OUT ? null : shuffleChip(p), betChip(p)]),
        o.scores ? el('div', { class: 'pscore', text: valueText(p) }) : null,
      ]);
    });
    return el('ul', { class: 'ptable' }, rows);
  }

  function holderIdx() {
    return Game.holder(G);
  }

  function holderName() {
    const h = holderIdx();
    return h == null ? '' : G.players[h].name;
  }

  /* ---------- 状態の更新 ---------- */

  /** 操作をルール処理に渡す。無効・連打は無視（N-06） */
  function act(action) {
    const now = Date.now();
    if (now < ui.lockUntil) return false;
    const next = Game.apply(G, action);
    if (next === G) return false;
    ui.lockUntil = now + 350;
    G = next;
    Storage.save(G);
    return true;
  }

  /** 目隠し画面へ（個人画面の情報は全部捨てる） */
  function conceal() {
    clearTimeout(flashTimer);
    ui.revealed = false;
    ui.sub = null;
    ui.target = null;
    ui.perm = null;
    ui.flash = null;
    ui.raiseTo = null;
    render();
  }

  function resetIdle() {
    clearTimeout(idleTimer);
    if (isPersonalView()) idleTimer = setTimeout(conceal, IDLE_MS);
  }

  function isPersonalView() {
    if (ui.screen !== 'game' || !G || !ui.revealed) return false;
    return G.phase !== 'roundEnd' && G.phase !== 'matchEnd';
  }

  /* ---------- 長押しボタン ---------- */

  function holdButton(label, onDone) {
    const b = el('button', { class: 'btn primary hold', type: 'button' }, [
      el('span', { class: 'hold-fill' }),
      el('span', { class: 'hold-label', text: label }),
      el('span', { class: 'hold-hint', text: '1秒長押し' }),
    ]);
    let t = null;
    const start = (e) => {
      if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      if (t) return;
      b.classList.add('holding');
      t = setTimeout(() => {
        t = null;
        b.classList.remove('holding');
        onDone();
      }, HOLD_MS);
    };
    const cancel = () => {
      if (t) {
        clearTimeout(t);
        t = null;
      }
      b.classList.remove('holding');
    };
    b.addEventListener('pointerdown', start);
    b.addEventListener('keydown', start);
    ['pointerup', 'pointerleave', 'pointercancel', 'keyup', 'blur'].forEach((ev) => b.addEventListener(ev, cancel));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    return b;
  }

  /* ---------- 共有画面 ---------- */

  function renderTitle() {
    const saved = G;
    const children = [
      el('div', { class: 'logo' }, [
        el('div', { class: 'logo-cards' }, [cardEl({ r: 'A', s: 'S' }, 'tilt-l'), cardEl({ r: 'K', s: 'H' }, 'tilt-r')]),
        el('h1', { text: 'シャッフル・ブラックジャック' }),
        el('p', { class: 'muted', text: '端末1台を回して遊ぶ、2〜4人対戦' }),
      ]),
    ];
    if (saved) {
      const phaseText = (saved.mode === 'chips' ? 'チップ制・' : 'ポイント制・') + (saved.phase === 'matchEnd' ? 'マッチ終了' : `ラウンド ${saved.round} / ${saved.rounds}`);
      children.push(
        el('section', { class: 'panel' }, [
          el('h2', { text: '途中のゲーム' }),
          el('p', { class: 'muted', text: phaseText }),
          el('ul', { class: 'summary' }, saved.players.map((p) => el('li', null, [el('span', { text: p.name }), el('b', { text: saved.mode === 'chips' ? p.coins + '枚' : p.score + '点' })]))),
          button('続きから', () => {
            ui.screen = 'game';
            conceal();
            WakeLock.on();
          }, 'primary'),
        ])
      );
    }
    children.push(
      el('div', { class: 'stack' }, [
        button('新しいゲーム', () => {
          const go = () => { ui.screen = 'create'; render(); };
          if (G) confirmDialog('途中のゲームは消えます。新しいゲームを始めますか？', '始める', go);
          else go();
        }, saved ? '' : 'primary'),
        button('ルール説明', () => {
          ui.rulesBack = 'title';
          ui.screen = 'rules';
          render();
        }, 'ghost'),
      ]),
      el('p', { class: 'offline', id: 'offline-status', text: OfflineStatus.text() })
    );
    return el('main', { class: 'screen shared' }, children);
  }

  function renderCreate() {
    const form = el('form', { class: 'panel form' });
    const countSel = el('select', { id: 'count' }, [2, 3, 4].map((n) => el('option', { value: n, selected: n === 4, text: n + '人' })));
    const namesBox = el('div', { class: 'names' });
    const prev = (G && G.players.map((p) => p.name)) || [];
    const drawNames = () => {
      const keep = Array.from(namesBox.querySelectorAll('input')).map((i) => i.value);
      namesBox.textContent = '';
      const n = Number(countSel.value);
      for (let i = 0; i < n; i++) {
        namesBox.appendChild(
          el('label', { class: 'name-row' }, [
            el('span', { class: 'seat', text: String(i + 1) }),
            el('input', { type: 'text', maxlength: 10, placeholder: 'プレイヤー' + (i + 1), value: keep[i] != null ? keep[i] : prev[i] || '', autocomplete: 'off' }),
          ])
        );
      }
    };
    countSel.addEventListener('change', drawNames);
    drawNames();
    const roundsInput = el('input', { type: 'number', id: 'rounds', min: 1, max: 20, value: (G && G.rounds) || 5, inputmode: 'numeric' });
    const prevMode = (G && G.mode) || 'points';
    const modeBox = el('div', { class: 'seg', role: 'radiogroup' }, [
      ['points', 'ポイント制', '順位で 3・2・1 点'],
      ['chips', 'チップ制', `${Game.START_COINS}枚で賭け、ディーラーとも勝負`],
    ].map(([v, label, sub]) => el('label', { class: 'seg-opt' }, [
      el('input', { type: 'radio', name: 'mode', value: v, checked: v === prevMode }),
      el('span', { class: 'seg-label' }, [el('b', { text: label }), el('small', { text: sub })]),
    ])));
    const shufflesSel = el('select', { id: 'shuffles' }, [1, 2, 3, 4, 5].map((n) => el('option', { value: n, selected: n === ((G && G.shufflesPerRound) || 1), text: n + '回' })));
    form.append(
      el('label', { class: 'field' }, [el('span', { text: '人数' }), countSel]),
      el('div', { class: 'field' }, [el('span', { text: '名前（入力順＝席順）' }), namesBox]),
      el('div', { class: 'field' }, [el('span', { text: '得点方式' }), modeBox]),
      el('label', { class: 'field' }, [el('span', { text: '1ラウンドにシャッフルできる回数（1人あたり）' }), shufflesSel]),
      el('label', { class: 'field' }, [el('span', { text: 'ラウンド数' }), roundsInput]),
      button('開始', null, 'primary submit')
    );
    form.querySelector('.submit').type = 'submit';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const names = Array.from(namesBox.querySelectorAll('input')).map((i) => i.value);
      const mode = (form.querySelector('input[name=mode]:checked') || {}).value;
      G = Game.createGame({ names, rounds: roundsInput.value, mode, shufflesPerRound: shufflesSel.value });
      Storage.save(G);
      ui.screen = 'game';
      conceal();
      WakeLock.on();
    });
    return el('main', { class: 'screen shared' }, [
      el('header', { class: 'bar' }, [button('← 戻る', () => { ui.screen = 'title'; render(); }, 'link'), el('h1', { text: 'ゲーム作成' })]),
      form,
    ]);
  }

  function renderRules() {
    const p = (t) => el('p', { text: t });
    const li = (t) => el('li', { text: t });
    return el('main', { class: 'screen shared rules' }, [
      el('header', { class: 'bar' }, [button('← 戻る', () => { ui.screen = ui.rulesBack; render(); }, 'link'), el('h1', { text: 'ルール説明' })]),
      el('section', { class: 'panel' }, [
        el('h2', { text: '目的' }),
        p('21以下で最も高い合計の人が勝ち（ポイント制にディーラーはいません。チップ制は下のとおりディーラーとも勝負します）。2〜10は数字どおり、J・Q・Kは10、Aは1か11（自動）。'),
        el('h2', { text: '手番' }),
        el('ul', null, [
          li('全員に2枚ずつ配り、席順に1人1アクションずつ動きます。'),
          li('ヒット：1枚引いて次の人へ。22以上になってもその場では負けにならず、手番も回ってきます（ヒットはできず、シャッフルかスタンドのみ）。'),
          li('スタンド：もう引かない。以後、手番は来ません。22以上でスタンドするとバーストで確定します。'),
          li('他の人に見えるのは「プレイ中」か「スタンド」かだけ。バーストしているかどうかはラウンドの結果まで分かりません。'),
          li('21ちょうどでも自動ではスタンドしません。'),
        ]),
        el('h2', { text: 'シャッフル（1ラウンドの回数は作成時に1〜5回で設定）' }),
        el('ul', null, [
          li('手番中に、自分以外の誰か1人を指名します（スタンド中の人も指名できる）。'),
          li('お互いに相手の伏せた札から1枚ずつ選び、同時に交換します。'),
          li('指名された人は必ず「プレイ中」に戻ります（復活）。22以上のままなら、次の手番はシャッフルかスタンドしか選べません。'),
          li('仕掛けた人は結果を確認して手番を終えます。22以上になっても、次の手番でスタンドするまでプレイ中のままです。'),
        ]),
        el('h2', { text: '受け渡し' }),
        p('手番が替わるたびに目隠し画面になります。自分の名前のボタンを1秒長押しすると手札が出ます。他の人の画面は見ないでください。'),
        el('h2', { text: '得点（ポイント制）' }),
        p('プレイ中の人がいなくなったらラウンド終了。1位3点・2位2点・3位1点・それ以外とバーストは0点。同順位は同じ点。2枚で21（ナチュラル）は同点の21より上で、ナチュラルで1位なら+1点。規定ラウンドの合計点で優勝を決めます。'),
        el('h2', { text: 'チップ制' }),
        el('ul', null, [
          li(`全員${Game.START_COINS}枚のコインで始めます。ラウンドの最初に、自分の手札を見てから好きな枚数をベットします（最低1枚）。額は全員がベットし終えるまで伏せられます。`),
          li('いちばん高いベットが「今の賭け額」。手番では、ヒット・スタンド・シャッフルと一緒に賭け方を選びます。'),
          li('チェック：追加で払わずに続ける。今の賭け額まで払い済みのときだけ選べます。'),
          li('コール：今の賭け額との差を払う。レイズ：賭け額を上げる。'),
          li('ドロップ：そのラウンドを降ります。賭けたコインは戻りません。'),
          li('スタンドした後でもレイズで賭け額が上がったら、コールかドロップを選ぶ手番が回ってきます。'),
          li('賭け額の上限は、降りていない人のうち一番少ない「手持ち＋賭けた額」。誰でも必ずコールできます。'),
          li('ディーラー：最初の2枚のうち1枚だけ公開します。手番もシャッフルもなく、指名もできません。全員の手番が終わったら残りを公開し、17以上になるまで引き続けます。'),
          li('降りなかった人は、それぞれディーラーとも勝負します。勝てば、賭けた額と同じ枚数をディーラーからもらえます（2位以下でももらえます）。バーストした人は、ディーラーがバーストしても負けです。'),
          li('場のコインは1位が取ります（同点は山分け）。1位がディーラーに勝てば場の1.2倍、引き分けならそのまま、負けたら半分です（端数は切り上げ）。全員バーストなら、降りなかった人には賭けた額が戻ります（ドロップした人の分は戻りません）。'),
          li('他の全員がドロップしたら、残った1人が場を取ります。このときディーラーとの勝負はありません。'),
          li('コインがなくなった人は脱落。規定ラウンドが終わるか、コインが残っている人が1人になったらマッチ終了。コインが一番多い人が優勝です。'),
        ]),
      ]),
    ]);
  }

  /** 目隠し画面：次に端末を持つ人の名前と、全員が見てよい情報だけ */
  function renderBlind() {
    const h = holderIdx();
    const name = holderName();
    let headline;
    let sub = null;
    if (G.phase === 'bet') {
      headline = `${name} さんのベットです`;
      sub = '端末を渡してください';
    } else if (G.phase === 'turn') {
      headline = `${name} さんの番です`;
      sub = Game.isBetOnlyTurn(G) ? 'レイズがありました。コールかドロップを選んでください' : '端末を渡してください';
    } else if (G.phase === 'shuffleOpp') {
      const from = G.players[G.shuffle.from].name;
      headline = `${name} さんに渡してください`;
      sub = `${from} さんが ${name} さんを指名してシャッフル中`;
    } else if (G.phase === 'shuffleOppResult') {
      headline = `${name} さんに渡してください`;
      sub = 'シャッフルの結果を確認してください';
    } else if (G.phase === 'shuffleInitResult') {
      headline = `${name} さんに戻してください`;
      sub = 'シャッフルの結果を確認して手番を終えます';
    }
    return el('main', { class: 'screen shared blind' }, [
      el('header', { class: 'bar' }, [
        el('span', { class: 'round', text: `ラウンド ${G.round} / ${G.rounds}` }),
        button('メニュー', openMenu, 'link small'),
      ]),
      el('section', { class: 'handoff' }, [
        el('div', { class: 'handoff-icon', 'aria-hidden': 'true', text: '🂠' }),
        el('h1', { text: headline }),
        sub ? el('p', { class: 'muted', text: sub }) : null,
        holdButton(`${name} です`, () => {
          ui.revealed = true;
          ui.sub = null;
          render();
        }),
      ]),
      dealerBar(),
      potBar(),
      playersTable({ highlight: h, scores: true }),
      logPanel(),
    ]);
  }

  function logPanel() {
    const items = G.log.slice(-5).reverse();
    return el('section', { class: 'log' }, [
      el('h2', { text: '直近の出来事' }),
      el('ol', null, items.map((t) => el('li', { text: t }))),
    ]);
  }

  function openMenu() {
    const dlg = el('div', { class: 'modal', role: 'dialog' });
    const close = () => dlg.remove();
    dlg.appendChild(
      el('div', { class: 'modal-box' }, [
        el('h2', { text: 'メニュー' }),
        button('ルール説明', () => { close(); ui.rulesBack = 'game'; ui.screen = 'rules'; render(); }, ''),
        button('タイトルへ（保存されます）', () => { close(); ui.screen = 'title'; WakeLock.off(); render(); }, ''),
        button('閉じる', close, 'ghost'),
      ])
    );
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
    document.body.appendChild(dlg);
  }

  /** confirm() が使えない環境でも動く確認ダイアログ */
  function confirmDialog(message, okLabel, onOk) {
    const dlg = el('div', { class: 'modal', role: 'dialog' });
    const close = () => dlg.remove();
    dlg.appendChild(
      el('div', { class: 'modal-box' }, [
        el('p', { text: message }),
        button(okLabel, () => { close(); onOk(); }, 'primary'),
        button('やめる', close, 'ghost'),
      ])
    );
    dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
    document.body.appendChild(dlg);
  }

  function renderRoundBlind() {
    return el('main', { class: 'screen shared blind' }, [
      el('header', { class: 'bar' }, [el('span', { class: 'round', text: `ラウンド ${G.round} / ${G.rounds}` })]),
      el('section', { class: 'handoff' }, [
        el('h1', { text: 'ラウンド終了' }),
        el('p', { class: 'muted', text: G.result && G.result.byDrop ? '他の全員がドロップしました。全員で結果を見ましょう。' : 'プレイ中の人がいなくなりました。全員で結果を見ましょう。' }),
        button('結果を見る', () => { ui.revealed = true; render(); }, 'primary'),
      ]),
      playersTable({ scores: true }),
    ]);
  }

  function resultBadge(e) {
    if (e.out) return '脱落';
    if (e.dropped) return 'ドロップ';
    if (e.bust) return 'バースト';
    return e.rank + '位';
  }

  const VS_LABEL = { win: 'ディーラーに勝ち', push: '引き分け', lose: 'ディーラーに負け' };

  /** チップ制：ショーダウン後のディーラーの手札 */
  function dealerResult(r) {
    if (!r.dealer || !G.dealer) return null;
    return el('section', { class: 'res dealer-res' }, [
      el('div', { class: 'res-head' }, [
        el('b', { text: 'ディーラー' }),
        el('span', { class: 'res-total', text: '合計 ' + r.dealer.total + (r.dealer.bust ? '（バースト）' : r.dealer.natural ? '（ナチュラル）' : '') }),
      ]),
      handEl(G.dealer.hand),
    ]);
  }

  function renderRoundEnd() {
    const r = G.result;
    const weight = (e) => (e.out ? 3 : e.dropped ? 2 : e.bust ? 1 : 0);
    const order = r.entries.slice().sort((a, b) => weight(a) - weight(b) || (a.rank || 99) - (b.rank || 99) || a.player - b.player);
    const last = Game.isMatchOver(G);
    let banner = null;
    if (chips()) {
      if (r.refunded) banner = r.dealer ? '全員バースト：降りなかった人に賭けた額を返しました' : `勝者なし：場の ${r.pot}枚 は全員に返しました`;
      else if (r.potRate != null && r.potRate !== 1) banner = `場 ${r.pot}枚 ×${r.potRate} = ${r.potWon}枚 → ${r.winners.map((i) => G.players[i].name).join('・')} さん`;
      else banner = `場 ${r.pot}枚 → ${r.winners.map((i) => G.players[i].name).join('・')} さん${r.byDrop ? '（他の全員がドロップ）' : ''}`;
    } else if (r.allBust) banner = '全員バースト：勝者なし';
    return el('main', { class: 'screen shared result' }, [
      el('header', { class: 'bar' }, [el('h1', { text: `ラウンド ${G.round} の結果` })]),
      banner ? el('p', { class: 'banner', text: banner }) : null,
      dealerResult(r),
      el('ul', { class: 'results' }, order.filter((e) => !e.out).map((e) => {
        const p = G.players[e.player];
        const win = r.winners.includes(e.player);
        let gain;
        if (chips()) {
          const net = e.payout - e.bet;
          const fromPot = e.payout - (e.dealerPay || 0);
          gain = [
            el('b', { text: net > 0 ? `+${net}枚` : net === 0 ? '±0枚' : `−${-net}枚` }),
            el('small', { class: 'muted', text: ` 賭け−${e.bet}` + (fromPot ? `・${r.refunded ? '返却' : '場'}+${fromPot}` : '') + (e.dealerPay ? `・ディーラー+${e.dealerPay}` : '') }),
          ];
        } else gain = '+' + e.points + '点' + (e.bonus ? '（ナチュラル+1含む）' : '');
        return el('li', { class: 'res' + (win ? ' win' : '') + (e.bust || e.dropped ? ' bust' : '') }, [
          el('div', { class: 'res-head' }, [
            el('span', { class: 'rank-badge', text: resultBadge(e) }),
            el('b', { text: p.name }),
            e.vsDealer ? el('span', { class: 'chip vs-' + e.vsDealer, text: VS_LABEL[e.vsDealer] }) : null,
            el('span', { class: 'res-total', text: '合計 ' + e.total + (e.natural ? '（ナチュラル）' : '') }),
          ]),
          handEl(p.hand),
          el('div', { class: 'res-points' }, [
            el('span', null, gain),
            el('span', { class: 'muted', text: (chips() ? '手持ち ' : '累計 ') + valueText(p) }),
          ]),
        ]);
      })),
      el('section', { class: 'panel' }, [
        el('h2', { text: 'シャッフル履歴' }),
        G.history.length === 0
          ? el('p', { class: 'muted', text: 'このラウンドはシャッフルなし' })
          : el('ol', { class: 'history' }, G.history.map((h) => el('li', null, [
            `${G.players[h.from].name} → ${G.players[h.to].name}：`,
            el('span', { class: 'inline-card' + (Deck.isRed(h.fromGave) ? ' red' : ''), text: Deck.label(h.fromGave) }),
            ' と ',
            el('span', { class: 'inline-card' + (Deck.isRed(h.toGave) ? ' red' : ''), text: Deck.label(h.toGave) }),
            ' を交換' + (h.revived ? '（' + G.players[h.to].name + '復活）' : ''),
          ]))),
      ]),
      button(last ? 'マッチ結果へ' : '次のラウンドへ', () => {
        if (act({ type: 'nextRound' })) conceal();
      }, 'primary'),
    ]);
  }

  function renderMatchEnd() {
    const winners = Game.matchWinners(G);
    const ranked = G.players.map((p, i) => ({ p, i })).sort((a, b) => Game.matchValue(G, b.p) - Game.matchValue(G, a.p) || a.i - b.i);
    return el('main', { class: 'screen shared result' }, [
      el('header', { class: 'bar' }, [el('h1', { text: 'マッチ結果' })]),
      el('section', { class: 'champion' }, [
        el('div', { class: 'trophy', 'aria-hidden': 'true', text: '🏆' }),
        el('h2', { text: '優勝 ' + winners.map((i) => G.players[i].name).join('・') + ' さん' }),
        chips() ? el('p', { class: 'muted', text: `${G.round}ラウンドで終了` }) : null,
      ]),
      el('ul', { class: 'summary big' }, ranked.map(({ p, i }) => el('li', { class: winners.includes(i) ? 'win' : '' }, [el('span', { text: p.name }), el('b', { text: valueText(p) })]))),
      el('div', { class: 'stack' }, [
        button('同じメンバーでもう一度', () => { if (act({ type: 'rematch' })) conceal(); }, 'primary'),
        button('終了', () => {
          Storage.clear();
          G = null;
          ui.screen = 'title';
          WakeLock.off();
          render();
        }, 'ghost'),
      ]),
    ]);
  }

  /* ---------- 個人画面 ---------- */

  function personalHeader(title) {
    return el('header', { class: 'bar personal-bar' }, [
      el('span', { class: 'secret', text: '🔒 ' + holderName() + ' さん専用' }),
      button('隠す', conceal, 'link small'),
      title ? el('h1', { text: title }) : null,
    ]);
  }

  /** 枚数を選ぶつまみ。画面全体を描き直さずに値だけ更新する */
  function stepper(initial, min, max, onChange) {
    let v = Math.max(min, Math.min(max, initial));
    const out = el('output', { class: 'step-value', text: v + '枚' });
    const set = (x) => {
      v = Math.max(min, Math.min(max, x));
      out.textContent = v + '枚';
      onChange(v);
    };
    const b = (label, fn) => el('button', { class: 'step-btn', type: 'button', onclick: fn }, label);
    const wrap = el('div', { class: 'stepper' }, [
      b('−10', () => set(v - 10)), b('−1', () => set(v - 1)), out, b('+1', () => set(v + 1)), b('+10', () => set(v + 10)),
    ]);
    const row = el('div', { class: 'step-row' }, [wrap, el('div', { class: 'step-quick' }, [
      b('最低 ' + min, () => set(min)), b('上限 ' + max, () => set(max)),
    ])]);
    onChange(v);
    return row;
  }

  function myHandSection(p, note, compact) {
    const over = Game.total(p) > 21;
    return el('section', { class: 'mine' + (compact ? ' compact' : '') }, [
      handEl(p.hand),
      el('div', { class: 'total' + (over ? ' over' : '') }, ['合計 ', el('b', { text: totalText(p.hand) })]),
      note ? el('p', { class: 'note', text: note }) : null,
    ]);
  }

  function walletLine(p) {
    return el('p', { class: 'wallet' }, ['手持ち ', el('b', { text: p.coins + '枚' }), '　賭けている額 ', el('b', { text: p.bet + '枚' })]);
  }

  /** チップ制：ラウンド開始時のベット */
  function renderBet() {
    const me = G.current;
    const p = G.players[me];
    const cap = Game.betCap(G);
    let amount = 1;
    const go = button('', () => {
      if (act({ type: 'bet', player: me, amount })) conceal();
    }, 'primary');
    const pick = stepper(Math.min(10, cap), 1, cap, (v) => { amount = v; go.textContent = v + '枚ベットする'; });
    return el('main', { class: 'screen personal' }, [
      personalHeader('ベットする'),
      dealerBar(),
      myHandSection(p, null),
      walletLine(p),
      el('p', { class: 'muted', text: `好きな枚数を賭けてください（1〜${cap}枚）。上限は、一番コインが少ない人の手持ちです。額は全員がベットし終えるまで他の人には見えません。` }),
      pick,
      go,
      el('h2', { class: 'section-title', text: '他のプレイヤー' }),
      playersTable({ exclude: me, scores: true }),
    ]);
  }

  /** チップ制：手番の賭け方（チェックかコール／レイズ）。選んだ内容は ui.raiseTo に入る（null＝チェックかコール） */
  function betPanel(av) {
    if (!chips()) return null;
    const callLabel = callOrCheck(av.callCost);
    const summary = el('p', { class: 'bet-summary' });
    const show = () => {
      summary.textContent = ui.raiseTo == null ? `選択中：${callLabel}` : `選択中：${ui.raiseTo}枚にレイズ（+${ui.raiseTo - G.players[G.current].bet}枚）`;
    };
    const raiseBox = el('div', { class: 'raise-box' + (ui.raiseTo == null ? ' hidden' : '') });
    let stepVal = ui.raiseTo || av.raiseMin;
    const callBtn = el('button', { class: 'seg-btn' + (ui.raiseTo == null ? ' on' : ''), type: 'button' }, callLabel);
    const raiseBtn = el('button', { class: 'seg-btn' + (ui.raiseTo != null ? ' on' : ''), type: 'button', disabled: !av.raise }, av.raise ? 'レイズ' : 'レイズ（上限）');
    callBtn.addEventListener('click', () => {
      ui.raiseTo = null; callBtn.classList.add('on'); raiseBtn.classList.remove('on'); raiseBox.classList.add('hidden'); show();
    });
    raiseBtn.addEventListener('click', () => {
      ui.raiseTo = stepVal; raiseBtn.classList.add('on'); callBtn.classList.remove('on'); raiseBox.classList.remove('hidden'); show();
    });
    if (av.raise) {
      raiseBox.appendChild(el('p', { class: 'muted small', text: `賭け額を ${av.raiseMin}〜${av.raiseMax}枚 に上げます` }));
      raiseBox.appendChild(stepper(stepVal, av.raiseMin, av.raiseMax, (v) => { stepVal = v; if (ui.raiseTo != null) { ui.raiseTo = v; show(); } }));
    }
    show();
    return el('section', { class: 'betpanel' }, [
      el('p', { class: 'potbar' }, ['場 ', el('b', { text: Game.pot(G) + '枚' }), '　今の賭け額 ', el('b', { text: G.level + '枚' })]),
      walletLine(G.players[G.current]),
      el('div', { class: 'seg2' }, [callBtn, raiseBtn]),
      raiseBox,
      summary,
      el('p', { class: 'muted small', text: '賭け方を選んでから、下のヒット・スタンド・シャッフルを押してください。' }),
    ]);
  }

  function dropButton() {
    const me = G.current;
    const p = G.players[me];
    return button('ドロップ（降りる）', () => {
      confirmDialog(`このラウンドを降ります。賭けた ${p.bet}枚 は戻りません。よろしいですか？`, 'ドロップする', () => {
        if (act({ type: 'drop', player: me })) conceal();
      });
    }, 'danger');
  }

  function renderTurn() {
    const me = G.current;
    const p = G.players[me];
    const av = Game.availableActions(G);
    if (av.betOnly) return renderBetOnly(av);
    const over = Game.total(p) > 21;
    let note = null;
    if (over) note = av.shuffle ? '合計が22以上です。シャッフルで立て直すか、スタンド（バーストで確定）を選んでください。' : '合計が22以上で、シャッフルも残っていません。スタンドしか選べません（バーストで確定）。';
    else if (G.deck.length === 0) note = '山札がなくなりました。スタンドかシャッフルのみです。';
    return el('main', { class: 'screen personal' }, [
      personalHeader('あなたの手番'),
      dealerBar(),
      myHandSection(p, note),
      betPanel(av),
      el('div', { class: 'actions' }, [
        button('ヒット', onHit, 'primary', !av.hit),
        button('スタンド', onStand, '', !av.stand),
        button(p.shufflesLeft > 0 ? `シャッフル（残り${p.shufflesLeft}回）` : 'シャッフル（使用済み）', () => { ui.sub = 'target'; render(); }, 'accent', !av.shuffle),
      ]),
      chips() ? dropButton() : null,
      el('h2', { class: 'section-title', text: '他のプレイヤー' }),
      playersTable({ exclude: me, scores: chips() }),
    ]);
  }

  /** チップ制：スタンドした後にレイズされた人の手番 */
  function renderBetOnly(av) {
    const me = G.current;
    const p = G.players[me];
    return el('main', { class: 'screen personal' }, [
      personalHeader('レイズへの対応'),
      dealerBar(),
      myHandSection(p, null, true),
      el('p', { class: 'lead', text: `スタンドした後にレイズがあり、賭け額が ${G.level}枚 になりました。コールして勝負を続けるか、ドロップして降りるかを選んでください。` }),
      el('p', { class: 'potbar' }, ['場 ', el('b', { text: Game.pot(G) + '枚' })]),
      walletLine(p),
      button(`コール（+${av.callCost}枚）`, () => { if (act({ type: 'call', player: me })) conceal(); }, 'primary'),
      dropButton(),
      el('h2', { class: 'section-title', text: '他のプレイヤー' }),
      playersTable({ exclude: me, scores: true }),
    ]);
  }

  /** 払う額がなければチェック、あればコール */
  function callOrCheck(cost) {
    return cost > 0 ? `コール（+${cost}枚）` : 'チェック（追加なし）';
  }

  function withRaise(action) {
    if (chips() && ui.raiseTo != null) action.raiseTo = ui.raiseTo;
    return action;
  }

  function onHit() {
    const me = G.current;
    if (!act(withRaise({ type: 'hit', player: me }))) return;
    ui.raiseTo = null;
    const p = G.players[me];
    ui.flash = { name: p.name, card: p.hand[p.hand.length - 1], hand: p.hand.slice(), bust: Game.total(p) > 21, shufflesLeft: p.shufflesLeft };
    render();
    clearTimeout(flashTimer);
    flashTimer = setTimeout(conceal, FLASH_MS);
  }

  function onStand() {
    if (act(withRaise({ type: 'stand', player: G.current }))) conceal();
  }

  function renderFlash() {
    const f = ui.flash;
    return el('main', { class: 'screen personal flash', onclick: conceal }, [
      el('header', { class: 'bar personal-bar' }, [el('span', { class: 'secret', text: '🔒 ' + f.name + ' さん専用' })]),
      el('section', { class: 'mine center' }, [
        el('p', { class: 'muted', text: '引いた札' }),
        cardEl(f.card, 'big'),
        handEl(f.hand),
        el('div', { class: 'total' + (f.bust ? ' over' : '') }, ['合計 ', el('b', { text: totalText(f.hand) })]),
        f.bust ? el('p', { class: 'note', text: '22以上です（他の人には見えません）。次の手番では' + (f.shufflesLeft > 0 ? 'シャッフルかスタンドを選べます。' : 'スタンドしか選べません。') }) : null,
        el('p', { class: 'muted small', text: 'まもなく目隠し画面に切り替わります（タップで今すぐ）' }),
      ]),
    ]);
  }

  function renderTarget() {
    const me = G.current;
    const targets = Game.shuffleTargets(G, me);
    const list = targets.map((i) => {
      const p = G.players[i];
      return el('li', null, [
        el('button', { class: 'target', type: 'button', onclick: () => {
          ui.target = i;
          ui.perm = Deck.permutation(p.hand.length);
          ui.sub = 'pick';
          render();
        } }, [
          el('span', { class: 'pname' }, [el('span', { class: 'seat', text: String(i + 1) }), p.name]),
          el('span', { class: 'pinfo' }, [miniBacks(p.hand.length), statusChip(p)]),
        ]),
      ]);
    });
    const raiseNote = chips() ? el('p', { class: 'bet-summary', text: ui.raiseTo == null ? `賭け方：${callOrCheck(G.level - G.players[me].bet)}` : `賭け方：${ui.raiseTo}枚にレイズ` }) : null;
    return el('main', { class: 'screen personal' }, [
      personalHeader('シャッフル：相手を選ぶ'),
      myHandSection(G.players[me], null, true),
      raiseNote,
      el('p', { class: 'muted', text: '交換する相手を1人選んでください。スタンド中の人も選べます' + (chips() ? '（ドロップした人は選べません）。' : '。') }),
      el('ul', { class: 'targets' }, list),
      button('やめる', () => { ui.sub = null; render(); }, 'ghost'),
    ]);
  }

  function faceDownPicker(count, perm, onPick) {
    const row = el('div', { class: 'pick-row' });
    perm = perm && perm.length === count ? perm : Deck.permutation(count);
    perm.forEach((handIdx, pos) => {
      row.appendChild(el('button', { class: 'pick', type: 'button', 'aria-label': (pos + 1) + '枚目の伏せ札', onclick: () => onPick(handIdx) }, [backEl()]));
    });
    return row;
  }

  function renderPickInit() {
    const me = G.current;
    const t = G.players[ui.target];
    return el('main', { class: 'screen personal' }, [
      personalHeader(`${t.name} さんの札から1枚選ぶ`),
      el('p', { class: 'muted', text: `${t.name} さんの手札を並べ替えて伏せています。1枚タップしてください。選んだあと、${t.name} さんもあなたの札から1枚選び、同時に交換します。` }),
      faceDownPicker(t.hand.length, ui.perm, (idx) => {
        if (act(withRaise({ type: 'shuffleStart', player: me, target: ui.target, index: idx }))) conceal();
      }),
      el('section', { class: 'mine compact' }, [el('p', { class: 'muted small', text: 'あなたの手札' }), handEl(G.players[me].hand)]),
      button('← 相手を選び直す', () => { ui.sub = 'target'; render(); }, 'ghost'),
    ]);
  }

  function renderPickOpp() {
    const sh = G.shuffle;
    const from = G.players[sh.from];
    const me = G.players[sh.to];
    if (!ui.perm || ui.perm.length !== from.hand.length) ui.perm = Deck.permutation(from.hand.length);
    return el('main', { class: 'screen personal' }, [
      personalHeader('シャッフルされました'),
      el('p', { class: 'lead', text: `${from.name} さんがあなたを指名しました。${from.name} さんの札から1枚選んでください。` }),
      el('p', { class: 'muted small', text: `${from.name} さんはすでにあなたの札から1枚選んでいます。2人の選んだ札が同時に入れ替わります。` }),
      faceDownPicker(from.hand.length, ui.perm, (idx) => {
        if (act({ type: 'shufflePick', player: sh.to, index: idx })) {
          ui.perm = null;
          render();
        }
      }),
      el('section', { class: 'mine compact' }, [el('p', { class: 'muted small', text: 'あなたの今の手札' }), handEl(me.hand)]),
    ]);
  }

  function renderShuffleResult(role) {
    const r = G.shuffle.result;
    const meIdx = role === 'to' ? r.to : r.from;
    const otherIdx = role === 'to' ? r.from : r.to;
    const me = G.players[meIdx];
    const gave = role === 'to' ? r.toGave : r.fromGave;
    const got = role === 'to' ? r.fromGave : r.toGave;
    const t = Game.total(me);
    let verdict;
    let cls;
    if (t > 21) { verdict = 'プレイ中（22以上）'; cls = 'over'; }
    else if (role === 'to' && r.revived) { verdict = '復活！ プレイ中に戻りました'; cls = 'revive'; }
    else { verdict = 'プレイ中'; cls = 'ok'; }
    let note = null;
    if (t > 21) note = '22以上は他の人には見えません。' + (me.shufflesLeft > 0 ? '次の手番では、シャッフルかスタンドを選べます（ヒットはできません）。' : '次の手番では、スタンドしか選べません。');
    return el('main', { class: 'screen personal' }, [
      personalHeader('シャッフルの結果'),
      el('p', { class: 'muted', text: `${G.players[otherIdx].name} さんとの交換` }),
      el('div', { class: 'swap' }, [
        el('figure', null, [el('figcaption', { text: '渡した札' }), cardEl(gave, 'big dim')]),
        el('div', { class: 'swap-arrow', 'aria-hidden': 'true', text: '⇄' }),
        el('figure', null, [el('figcaption', { text: '受け取った札' }), cardEl(got, 'big')]),
      ]),
      el('section', { class: 'mine' }, [
        handEl(me.hand),
        el('div', { class: 'total' + (t > 21 ? ' over' : '') }, ['新しい合計 ', el('b', { text: totalText(me.hand) })]),
        el('p', { class: 'verdict ' + cls, text: verdict }),
        note ? el('p', { class: 'note', text: note }) : null,
      ]),
      button(role === 'to' ? '確認して隠す' : '確認して手番を終える', () => {
        if (act({ type: 'ackShuffle', player: meIdx })) conceal();
      }, 'primary'),
    ]);
  }

  /* ---------- 描画 ---------- */

  function render() {
    clearTimeout(idleTimer);
    document.querySelectorAll('.modal').forEach((m) => m.remove());
    let view;
    if (ui.screen === 'game' && !G) ui.screen = 'title';
    if (ui.screen === 'title') view = renderTitle();
    else if (ui.screen === 'create') view = renderCreate();
    else if (ui.screen === 'rules') view = renderRules();
    else if (ui.flash) view = renderFlash();
    else if (G.phase === 'roundEnd') view = ui.revealed ? renderRoundEnd() : renderRoundBlind();
    else if (G.phase === 'matchEnd') view = renderMatchEnd();
    else if (!ui.revealed) view = renderBlind();
    else if (G.phase === 'bet') view = renderBet();
    else if (G.phase === 'turn') view = ui.sub === 'target' ? renderTarget() : ui.sub === 'pick' ? renderPickInit() : renderTurn();
    else if (G.phase === 'shuffleOpp') view = renderPickOpp();
    else if (G.phase === 'shuffleOppResult') view = renderShuffleResult('to');
    else if (G.phase === 'shuffleInitResult') view = renderShuffleResult('from');
    else view = renderBlind();
    app.replaceChildren(view);
    const personal = isPersonalView() || !!ui.flash;
    document.body.classList.toggle('is-personal', personal);
    window.scrollTo(0, 0);
    resetIdle();
  }

  /* ---------- 手札を守る仕組み（N-05, 7章 共通の決まり） ---------- */

  // アプリが裏に回ったら即座に目隠し
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (ui.revealed || ui.flash) conceal();
    } else if (ui.screen === 'game') {
      WakeLock.on();
    }
  });
  window.addEventListener('pagehide', () => {
    if (ui.revealed || ui.flash) conceal();
  });

  // ブラウザの「戻る」で手札が出ないよう、戻る操作は目隠しに変える
  const pushTop = () => { try { history.pushState({ sbj: 'top' }, ''); } catch (e) { /* 埋め込み表示などでは使えない */ } };
  try { history.replaceState({ sbj: 'base' }, ''); } catch (e) { /* 同上 */ }
  pushTop();
  window.addEventListener('popstate', () => {
    if (ui.revealed || ui.flash) conceal();
    else if (ui.screen === 'create' || ui.screen === 'rules') {
      ui.screen = ui.screen === 'rules' ? ui.rulesBack : 'title';
      render();
    }
    pushTop();
  });

  // 個人画面の操作でアイドル時間をリセット
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { if (isPersonalView()) resetIdle(); }, true));

  /* ---------- 画面のスリープ防止（N-07） ---------- */

  const WakeLock = {
    lock: null,
    async on() {
      try {
        if (!('wakeLock' in navigator) || document.hidden) return;
        if (this.lock && !this.lock.released) return;
        this.lock = await navigator.wakeLock.request('screen');
      } catch (e) { /* 非対応・拒否は無視 */ }
    },
    off() {
      try { if (this.lock) this.lock.release(); } catch (e) { /* 無視 */ }
      this.lock = null;
    },
  };

  /* ---------- オフライン（F-07） ---------- */

  const OfflineStatus = {
    state: 'checking',
    text() {
      if (this.state === 'ready') return '✓ オフラインで使えます';
      if (this.state === 'unsupported') return 'オフライン保存は https で開いたときに有効になります';
      return 'オフライン用に保存しています…';
    },
    set(s) {
      this.state = s;
      const node = document.getElementById('offline-status');
      if (node) {
        node.textContent = this.text();
        node.classList.toggle('ready', s === 'ready');
      }
    },
  };

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => OfflineStatus.set('ready')).catch(() => OfflineStatus.set('unsupported'));
  } else {
    OfflineStatus.state = 'unsupported';
  }

  // 再開するときは必ず目隠し画面から（保存データに revealed は含めない）
  render();
})();

/*
 * app.js — 数学目覚まし 本体ロジック
 *
 * 重要な制約（ユーザーに正直に伝えてある前提）:
 *  - PWA/Safari では画面スリープ/バックグラウンドで JS タイマーが止まる。
 *    → 「枕元で充電し画面つけっぱなし」運用を前提にする。
 *    → Wake Lock API で可能な限り画面を保持する。
 *  - 音声は iOS ではユーザー操作起点でしか再生できない。
 *    → 起動時に一度「開始」操作で AudioContext を解禁しておく。
 */
(function () {
  'use strict';

  // ---- 状態 ----------------------------------------------------------
  const STORE_KEY = 'math-alarm.alarms.v1';
  /** @type {Array} */
  let alarms = [];
  let editingId = null;
  let selectedWeekdays = new Set();

  // 鳴動状態
  let ringing = null;           // { alarm, remaining, current }
  let wakeLock = null;

  // 直近1分で既に発火したアラームを記録（二重発火防止）
  let lastFiredKey = '';

  // オーディオ
  let audioCtx = null;
  let audioUnlocked = false;
  let oscTimer = null;
  let beepGain = 0.5; // 現在のビープ音量（経過でエスカレーション）
  let soundNodes = null;   // 連続鳴動用の持続ノード群
  let soundSchedTimer = null; // パターンを先読みスケジュールするタイマー
  let soundNextTime = 0;   // 次にスケジュールすべき時刻

  // 鳴動中の経過時間管理
  let ringStartMs = 0;        // 鳴動開始時刻
  let escalationTimer = null; // 1秒ごとに経過を見るタイマー
  let hintShownStep = 0;      // 開示済みヒント段階
  let answerRevealed = false; // 正解を画面表示したか
  // テストモード: URL に ?test=1 を付けると時間を大幅短縮（本番挙動は不変）
  const TEST_MODE = /[?&]test=1\b/.test(location.search);
  const HINT_INTERVAL_MS = TEST_MODE ? 5 * 1000 : 60 * 1000;   // ヒント開示間隔
  const REVEAL_AFTER_MS = TEST_MODE ? 20 * 1000 : 4 * 60 * 1000; // 答え表示まで

  // ---- DOM -----------------------------------------------------------
  const $ = (id) => document.getElementById(id);
  const screens = {
    list: $('screen-list'),
    edit: $('screen-edit'),
    ring: $('screen-ring'),
  };

  // ---- 永続化 --------------------------------------------------------
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      alarms = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(alarms)) alarms = [];
    } catch (e) {
      alarms = [];
    }
  }
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(alarms));
    } catch (e) {
      /* ストレージ不可でもアプリは動かす */
    }
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // ---- 画面遷移 ------------------------------------------------------
  function showScreen(name) {
    Object.values(screens).forEach((s) => s.classList.remove('active'));
    screens[name].classList.add('active');
  }

  // ---- 時計表示 ------------------------------------------------------
  function tickClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    $('live-clock').textContent = `${hh}:${mm}:${ss}`;
  }

  // ---- アラーム一覧描画 ----------------------------------------------
  const WD_LABEL = ['日', '月', '火', '水', '木', '金', '土'];

  function repeatLabel(days) {
    if (!days || days.length === 0) return '繰り返しなし';
    if (days.length === 7) return '毎日';
    const set = new Set(days);
    if ([1, 2, 3, 4, 5].every((d) => set.has(d)) && set.size === 5) return '平日';
    if (set.size === 2 && set.has(0) && set.has(6)) return '週末';
    return days.slice().sort().map((d) => WD_LABEL[d]).join('・');
  }

  function renderList() {
    const ul = $('alarm-list');
    ul.innerHTML = '';
    if (alarms.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = '＋ ボタンでアラームを追加してください';
      ul.appendChild(li);
      return;
    }
    // 時刻順に並べる
    const sorted = alarms.slice().sort((a, b) => a.time.localeCompare(b.time));
    for (const al of sorted) {
      const li = document.createElement('li');
      li.className = 'alarm-item' + (al.enabled ? '' : ' disabled');

      const info = document.createElement('div');
      info.className = 'alarm-info';
      info.innerHTML =
        `<span class="alarm-time">${al.time}</span>` +
        `<span class="alarm-meta">${al.label ? escapeHtml(al.label) + ' · ' : ''}${repeatLabel(al.weekdays)}</span>` +
        `<span class="alarm-meta small">${problemTypeLabel(al.problemType)} × ${al.problemCount}問</span>`;
      info.addEventListener('click', () => openEdit(al.id));

      const toggle = document.createElement('button');
      toggle.className = 'switch' + (al.enabled ? ' on' : '');
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-checked', String(al.enabled));
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        al.enabled = !al.enabled;
        save();
        renderList();
      });

      li.appendChild(info);
      li.appendChild(toggle);
      ul.appendChild(li);
    }
  }

  function problemTypeLabel(t) {
    return t === 'ode' ? '微分方程式' : t === 'mixed' ? 'ミックス' : '定積分';
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }

  // ---- 編集画面 ------------------------------------------------------
  function openEdit(id) {
    editingId = id;
    const al = id ? alarms.find((a) => a.id === id) : null;
    $('edit-title').textContent = al ? 'アラームを編集' : '新規アラーム';
    $('edit-time').value = al ? al.time : defaultTime();
    $('edit-label').value = al ? al.label || '' : '';
    $('edit-problem-type').value = al ? al.problemType : 'integral';
    $('edit-problem-count').value = String(al ? al.problemCount : 1);
    selectedWeekdays = new Set(al ? al.weekdays : []);
    renderWeekdayButtons();
    $('btn-delete-edit').hidden = !al;
    showScreen('edit');
  }

  function defaultTime() {
    const d = new Date(Date.now() + 60 * 1000); // 1分後
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function renderWeekdayButtons() {
    const wrap = $('edit-weekdays');
    wrap.querySelectorAll('button').forEach((btn) => {
      const d = Number(btn.dataset.day);
      btn.classList.toggle('on', selectedWeekdays.has(d));
    });
  }

  function saveEdit() {
    const time = $('edit-time').value;
    if (!time) {
      alert('時刻を入力してください');
      return;
    }
    const data = {
      time,
      label: $('edit-label').value.trim(),
      weekdays: Array.from(selectedWeekdays).sort(),
      problemType: $('edit-problem-type').value,
      problemCount: Number($('edit-problem-count').value) || 1,
      enabled: true,
    };
    if (editingId) {
      const al = alarms.find((a) => a.id === editingId);
      Object.assign(al, data);
    } else {
      alarms.push({ id: uid(), ...data });
    }
    save();
    renderList();
    showScreen('list');
  }

  function deleteEdit() {
    if (editingId && confirm('このアラームを削除しますか？')) {
      alarms = alarms.filter((a) => a.id !== editingId);
      save();
      renderList();
      showScreen('list');
    }
  }

  // ---- アラーム監視 --------------------------------------------------
  // 毎秒チェック。現在時刻(分)がアラーム時刻と一致し、曜日条件を満たすと発火。
  function checkAlarms() {
    if (ringing) return; // 既に鳴動中
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const nowTime = `${hh}:${mm}`;
    const dow = now.getDay();
    const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()} ${nowTime}`;

    for (const al of alarms) {
      if (!al.enabled) continue;
      if (al.time !== nowTime) continue;
      // 曜日指定なし=一度きり。指定あり=その曜日のみ。
      const matchDay = !al.weekdays || al.weekdays.length === 0 || al.weekdays.includes(dow);
      if (!matchDay) continue;
      const key = al.id + '@' + minuteKey;
      if (lastFiredKey === key) continue; // 同一分の二重発火防止
      lastFiredKey = key;
      startRinging(al);
      return;
    }
  }

  // テスト用: 保存済みアラームの設定（なければ既定）で今すぐ鳴らす
  function ringNowForTest() {
    if (ringing) return;
    const base = alarms[0] || {};
    unlockAudio(); // ボタン操作起点なので音を解禁
    const now = new Date();
    startRinging({
      id: 'test',
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      label: base.label || 'テスト鳴動',
      weekdays: [1, 2, 3, 4, 5, 6, 0], // テスト発火では単発オフ処理を避ける
      problemType: base.problemType || 'integral',
      problemCount: base.problemCount || 1,
      enabled: true,
    });
  }

  // ---- 鳴動 ----------------------------------------------------------
  function startRinging(alarm) {
    ringing = { alarm, remaining: alarm.problemCount, current: null };
    $('ring-time').textContent = alarm.time;
    $('ring-label').textContent = alarm.label || '';
    $('answer-feedback').textContent = '';
    $('answer-input').value = '';

    // エスカレーション状態の初期化
    ringStartMs = Date.now();
    hintShownStep = 0;
    answerRevealed = false;
    beepGain = 0.5;
    $('problem-hint').hidden = true;
    $('answer-reveal').hidden = true;
    $('escalation-timer').textContent = '';

    showScreen('ring');
    requestWakeLock();
    nextProblem();
    startSound();
    startEscalation();
    // 画面を前面に（可能なら）
    try { window.focus(); } catch (e) {}
  }

  function nextProblem() {
    const { alarm, remaining } = ringing;
    const p = window.MathProblems.generate(alarm.problemType);
    ringing.current = p;
    const total = alarm.problemCount;
    const solved = total - remaining + 1;
    $('problem-progress').textContent =
      total > 1 ? `問題 ${solved} / ${total}` : '';
    renderStatement(p);
    // ヒント文は現在の問題のものに差し替える（表示可否は経過時間で制御）
    $('problem-help-text').textContent = p.help;
    $('answer-input').value = '';
    $('answer-input').focus();
    // すでに答え開示フェーズなら、新しい問題の答えを即表示
    refreshReveal();
  }

  // 問題文を表示する。TeX があり KaTeX が使えれば数式として描画、
  // だめならプレーンテキストにフォールバック。
  function renderStatement(p) {
    const el = $('problem-statement');
    if (p.tex && window.katex && typeof window.katex.render === 'function') {
      try {
        el.textContent = '';
        window.katex.render(p.tex, el, {
          displayMode: true,
          throwOnError: false,
        });
        return;
      } catch (e) {
        /* 失敗したらプレーン表示へ */
      }
    }
    el.textContent = p.statement;
  }

  // 経過時間に応じてヒント／答え表示／音量を更新する
  function startEscalation() {
    stopEscalation();
    escalationTimer = setInterval(escalationTick, 1000);
    escalationTick();
  }
  function stopEscalation() {
    if (escalationTimer) {
      clearInterval(escalationTimer);
      escalationTimer = null;
    }
  }

  function escalationTick() {
    if (!ringing) return;
    const elapsed = Date.now() - ringStartMs;

    // 1分ごとにヒントを開示（4分で全開。答え表示後は非表示にしてrevealに切替）
    const step = Math.min(3, Math.floor(elapsed / HINT_INTERVAL_MS));
    if (step > hintShownStep && !answerRevealed) {
      hintShownStep = step;
      showHint(step);
    }

    // 残り時間カウント表示
    const remainMs = Math.max(0, REVEAL_AFTER_MS - elapsed);
    if (!answerRevealed) {
      const mmss = formatMMSS(remainMs);
      $('escalation-timer').textContent =
        `あと ${mmss} 解けないと音量が上がり答えが表示されます`;
    }

    // 4分経過：音量アップ＋答え表示
    if (elapsed >= REVEAL_AFTER_MS && !answerRevealed) {
      answerRevealed = true;
      beepGain = 1.0; // 最大音量へ
      $('problem-hint').hidden = true;
      $('escalation-timer').textContent = '🔊 音量を上げました。答えを入力して止めてください';
      refreshReveal();
    }
  }

  function showHint(step) {
    // step 1,2,3 でヒントを段階開示。help が1本なので
    // 1分=ヒント見出しのみ、2分以降=全文、という緩やかな開示にする。
    const hintBox = $('problem-hint');
    hintBox.hidden = false;
    const full = ringing.current ? ringing.current.help : '';
    if (step <= 1) {
      // 1分: 冒頭のさわりだけ（最初の句点まで）
      const firstSentence = full.split(/[。\n]/)[0];
      $('problem-help-text').textContent = firstSentence + '…';
    } else {
      // 2分以降: ヒント全文
      $('problem-help-text').textContent = full;
    }
  }

  // 答え開示フェーズなら、現在の問題の正解を表示する
  function refreshReveal() {
    const box = $('answer-reveal');
    if (answerRevealed && ringing && ringing.current) {
      box.hidden = false;
      $('reveal-value').textContent = formatAnswer(ringing.current.answer);
    } else {
      box.hidden = true;
    }
  }

  function formatAnswer(v) {
    // 整数はそのまま、小数は小数4桁で表示（採点は±0.01許容）
    if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
    return v.toFixed(4);
  }

  function formatMMSS(ms) {
    const total = Math.ceil(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function submitAnswer(e) {
    e.preventDefault();
    if (!ringing || !ringing.current) return;
    const txt = $('answer-input').value;
    const ok = window.MathProblems.check(ringing.current, txt);
    const fb = $('answer-feedback');
    if (ok) {
      ringing.remaining -= 1;
      if (ringing.remaining <= 0) {
        stopRinging();
        return;
      }
      fb.className = 'answer-feedback ok';
      fb.textContent = '正解！ 次の問題へ';
      nextProblem();
    } else {
      fb.className = 'answer-feedback ng';
      fb.textContent = '不正解。もう一度考えてください（アラームは鳴り続けます）';
      $('answer-input').value = '';
      $('answer-input').focus();
    }
  }

  function stopRinging() {
    stopSound();
    stopEscalation();
    releaseWakeLock();
    beepGain = 0.5;
    const al = ringing ? ringing.alarm : null;
    // 繰り返しなし（単発）のアラームは鳴り終えたらオフにする
    if (al && (!al.weekdays || al.weekdays.length === 0)) {
      al.enabled = false;
      save();
    }
    ringing = null;
    renderList();
    showScreen('list');
  }

  // ---- 音（Web Audio でビープを鳴らす。音源ファイル不要） --------------
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    return audioCtx;
  }

  function unlockAudio() {
    const ctx = ensureAudio();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();
    // 無音を一瞬鳴らして iOS の再生許可を得る
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    g.gain.value = 0;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.01);
    audioUnlocked = true;
  }

  // 連続した起きやすいアラーム音を鳴らす。
  // 2つのオシレータ（わずかにデチューン）を master gain に通し、
  // 細かい on/off パターンを先読みスケジュールして「ピピピピ…」と途切れず鳴らす。
  const PULSE_PERIOD = 0.32; // 1パルスの周期（秒）: 短め＝せかす感じ
  const PULSE_ON = 0.18;     // 鳴っている時間

  function startSound() {
    stopSound();
    const ctx = ensureAudio();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();

    const master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(ctx.destination);

    // 主音＋少し高い副音で厚みと耳につきやすさを出す
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o2.type = 'square';
    o1.connect(master);
    o2.connect(master);
    o1.start();
    o2.start();

    soundNodes = { master, o1, o2 };
    soundNextTime = ctx.currentTime + 0.05;

    // 先読みでパターンをスケジュール（ブラウザのタイマー誤差に強い）
    scheduleSound();
    soundSchedTimer = setInterval(scheduleSound, 120);

    // バイブも鳴動パターンに合わせて（対応端末のみ）
    pulseVibrate();
    oscTimer = setInterval(pulseVibrate, 1000);
  }

  function scheduleSound() {
    const ctx = audioCtx;
    if (!ctx || !soundNodes) return;
    const { master, o1, o2 } = soundNodes;
    const loud = beepGain >= 0.9;
    const peak = Math.min(1, beepGain);
    // 大音量フェーズではピッチを上げ、周期も少し詰めて切迫感を出す
    const base = loud ? 1000 : 760;
    const hi = loud ? 1500 : 1015;

    const lookahead = ctx.currentTime + 0.3; // 300ms 先まで埋める
    while (soundNextTime < lookahead) {
      const t = soundNextTime;
      // パルスごとに2音を交互のピッチにしてサイレン風のうねりを出す
      const swap = Math.round(t / PULSE_PERIOD) % 2 === 0;
      o1.frequency.setValueAtTime(swap ? base : hi, t);
      o2.frequency.setValueAtTime(swap ? hi : base, t);
      // 立ち上げ→保持→素早く落とす、を1パルス内で
      master.gain.setValueAtTime(0.0001, t);
      master.gain.exponentialRampToValueAtTime(peak, t + 0.02);
      master.gain.setValueAtTime(peak, t + PULSE_ON - 0.02);
      master.gain.exponentialRampToValueAtTime(0.0001, t + PULSE_ON);
      soundNextTime += PULSE_PERIOD;
    }
  }

  function pulseVibrate() {
    if (!navigator.vibrate) return;
    const loud = beepGain >= 0.9;
    navigator.vibrate(loud ? [250, 80, 250, 80, 250] : [200, 120, 200]);
  }

  function stopSound() {
    if (soundSchedTimer) { clearInterval(soundSchedTimer); soundSchedTimer = null; }
    if (oscTimer) { clearInterval(oscTimer); oscTimer = null; }
    if (soundNodes) {
      try {
        const { master, o1, o2 } = soundNodes;
        const now = audioCtx ? audioCtx.currentTime : 0;
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(0.0001, now);
        o1.stop(now + 0.05);
        o2.stop(now + 0.05);
      } catch (e) { /* 既に停止済みなど */ }
      soundNodes = null;
    }
    if (navigator.vibrate) navigator.vibrate(0);
  }

  // ---- Wake Lock（画面を消させない） ---------------------------------
  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch (e) {
      /* 失敗しても致命的でない */
    }
  }
  function releaseWakeLock() {
    try {
      if (wakeLock) {
        wakeLock.release();
        wakeLock = null;
      }
    } catch (e) {}
  }
  // 画面復帰時に wake lock を取り直す
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (ringing) requestWakeLock();
      // バックグラウンドから戻ったら発火漏れが無いか即チェック
      checkAlarms();
    }
  });

  // ---- 起動時の状態バー（オーディオ解禁の案内） ----------------------
  function updateStatus() {
    const bar = $('status-bar');
    const txt = $('status-text');
    if (!audioUnlocked) {
      bar.className = 'status-bar warn';
      txt.textContent = '🔊 画面をタップして音を有効化してください';
    } else {
      const enabled = alarms.filter((a) => a.enabled).length;
      bar.className = 'status-bar ok';
      txt.textContent = enabled > 0
        ? `✅ 音 有効 / ${enabled} 件のアラームが待機中`
        : '✅ 音 有効 / アラーム未設定';
    }
  }

  // ---- イベント結線 --------------------------------------------------
  function wire() {
    $('btn-add').addEventListener('click', () => openEdit(null));
    $('btn-cancel-edit').addEventListener('click', () => showScreen('list'));
    $('btn-save-edit').addEventListener('click', saveEdit);
    $('btn-delete-edit').addEventListener('click', deleteEdit);

    $('edit-weekdays').querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const d = Number(btn.dataset.day);
        if (selectedWeekdays.has(d)) selectedWeekdays.delete(d);
        else selectedWeekdays.add(d);
        renderWeekdayButtons();
      });
    });

    $('answer-form').addEventListener('submit', submitAnswer);

    // ± ボタン: 入力値の符号を反転（iOSの数値キーボードに−が無い対策）
    $('btn-sign').addEventListener('click', () => {
      const inp = $('answer-input');
      let v = inp.value.trim();
      if (v.startsWith('-')) v = v.slice(1);
      else if (v.startsWith('−')) v = v.slice(1); // 全角マイナスも剥がす
      else v = '-' + v;
      inp.value = v;
      inp.focus();
    });

    // ⌫ ボタン: 末尾1文字を削除（長押し相当は不要なので1文字ずつ）
    $('btn-clear').addEventListener('click', () => {
      const inp = $('answer-input');
      inp.value = inp.value.slice(0, -1);
      inp.focus();
    });

    // 最初のタップ/クリックでオーディオ解禁
    const unlock = () => {
      unlockAudio();
      updateStatus();
    };
    document.body.addEventListener('pointerdown', unlock, { once: true });
  }

  // ---- Service Worker 登録 -------------------------------------------
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;

    // 新SWが制御を取ったら一度だけリロードして最新を反映
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    });

    const promote = (reg) => {
      // 待機中(waiting)の新SWがいれば即座に切り替えさせる
      if (reg.waiting) reg.waiting.postMessage('skipWaiting');
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed') nw.postMessage('skipWaiting');
        });
      });
    };

    navigator.serviceWorker
      .register('sw.js')
      .then((reg) => {
        promote(reg);
        reg.update(); // 毎回更新チェック
      })
      .catch(() => {});
  }

  // ---- 初期化 --------------------------------------------------------
  function init() {
    load();
    wire();
    renderList();
    tickClock();
    updateStatus();
    if (TEST_MODE) setupTestMode();
    setInterval(() => {
      tickClock();
      checkAlarms();
      if (!ringing) updateStatus();
    }, 1000);
    registerSW();
  }

  // テストモードの UI を注入（?test=1 のときだけ）
  function setupTestMode() {
    const header = document.querySelector('.app-header');
    const btn = document.createElement('button');
    btn.textContent = '🧪 今すぐ鳴らす（テスト）';
    btn.className = 'test-ring-btn';
    btn.addEventListener('click', ringNowForTest);
    if (header && header.appendChild) header.appendChild(btn);
    const note = document.createElement('div');
    note.className = 'test-note';
    note.textContent = 'テストモード: ヒント5秒ごと / 20秒で答え表示';
    if (header && header.appendChild) header.appendChild(note);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

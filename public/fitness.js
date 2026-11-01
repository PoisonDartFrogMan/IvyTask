// ===== Seated Fit（座ったまま運動モード） =====
// 種目データ・ガイド付きタイマー・1時間ごとの姿勢リセット通知を提供する独立モジュール
(function () {
  'use strict';

  // ---------- 種目データ ----------
  // steps: タイマーで順に実行するステップ
  //   { label, sec, type: 'work' | 'rest', reps?: 回数（ステップ内で回数をカウント表示）, hint? }
  function repeat(times, builder) {
    const out = [];
    for (let i = 1; i <= times; i++) out.push(...builder(i, times));
    return out;
  }

  const PATTERNS = {
    A: {
      title: 'パターンA：仕事中（バレない版）',
      foundation: '椅子に深く座って、<strong>坐骨で座る・背すじを伸ばす</strong>のが全ての土台だよ。',
      defaultSound: false, // 職場向けなので初期は音OFF
      exercises: [
        {
          id: 'drawin',
          name: 'ドローイン',
          how: '息を吐きながらおへそを背中側へゆっくり引き込む。そのまま浅く呼吸を続けて5〜10秒キープして緩める。',
          guide: '5回、会議中でもOK',
          steps: repeat(5, (i, n) => [
            { label: `引き込んでキープ（${i}/${n}回）`, sec: 10, type: 'work', hint: 'おへそを背中側へ。浅い呼吸を続ける' },
            ...(i < n ? [{ label: '緩める', sec: 5, type: 'rest', hint: 'ゆっくりお腹を戻す' }] : []),
          ]),
        },
        {
          id: 'march',
          name: '座ったままマーチ（小）',
          how: '背すじを伸ばしたまま、左右の足を交互に2〜3cmだけ浮かせる。お腹に力を入れたまま。',
          guide: '左右各10回、1分くらい',
          steps: [
            { label: '左右交互にマーチ', sec: 60, type: 'work', reps: 20, repUnit: '歩', hint: '2〜3cmだけ浮かせる。お腹に力を入れたまま' },
          ],
        },
        {
          id: 'posture',
          name: '姿勢リセット',
          how: '肩を後ろに回して下ろし、胸を開いて30秒キープ。',
          guide: '1時間に1回',
          reminder: true,
          steps: [
            { label: '肩を後ろに回して下ろす', sec: 5, type: 'rest', hint: 'ぐるっと後ろへ回してストンと下ろす' },
            { label: '胸を開いてキープ', sec: 30, type: 'work', hint: '肩甲骨を寄せて胸を開く' },
          ],
        },
      ],
    },
    B: {
      title: 'パターンB：自宅（5分・しっかり版）',
      foundation: '<strong>キャスターのない安定した椅子</strong>で。ソファは沈むからダイニングチェアが良いよ。',
      defaultSound: true,
      exercises: [
        {
          id: 'kneelift',
          name: '座位ニーリフト',
          how: '椅子の側面をつかみ、背すじを伸ばして片膝ずつ胸へ引き寄せる。吐きながら上げる。',
          guide: '左右各8回 ×2セット',
          steps: repeat(2, (set, n) => [
            { label: `右膝を引き寄せる（${set}/${n}セット）`, sec: 24, type: 'work', reps: 8, repUnit: '回', hint: '吐きながら上げる' },
            { label: `左膝を引き寄せる（${set}/${n}セット）`, sec: 24, type: 'work', reps: 8, repUnit: '回', hint: '吐きながら上げる' },
            ...(set < n ? [{ label: 'セット間休憩', sec: 20, type: 'rest', hint: '呼吸を整える' }] : []),
          ]),
        },
        {
          id: 'leanback',
          name: 'リーンバックホールド',
          how: '椅子の前寄りに座り、背すじを伸ばしたまま10〜15度だけ後ろに傾けて10秒キープ。最初は手で支えてOK。',
          guide: '5回',
          steps: repeat(5, (i, n) => [
            { label: `後ろに傾けてキープ（${i}/${n}回）`, sec: 10, type: 'work', hint: '10〜15度だけ。背すじは伸ばしたまま' },
            ...(i < n ? [{ label: '戻して休憩', sec: 8, type: 'rest', hint: 'ゆっくり起き上がる' }] : []),
          ]),
        },
        {
          id: 'twist',
          name: '座位ツイスト',
          how: '両手でクッションを抱え、息を吐きながらゆっくり左右に回す。可動域は小さめで。',
          guide: '左右各8回 ×2セット',
          steps: repeat(2, (set, n) => [
            { label: `左右にツイスト（${set}/${n}セット）`, sec: 48, type: 'work', reps: 8, repUnit: '往復', hint: '吐きながらゆっくり。可動域は小さめ' },
            ...(set < n ? [{ label: 'セット間休憩', sec: 20, type: 'rest', hint: '呼吸を整える' }] : []),
          ]),
        },
      ],
    },
  };

  const PREP_SEC = 5; // 開始前の準備カウント
  const BETWEEN_EXERCISE_REST = 15; // 通し実行時の種目間休憩

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const container = $('fitness-container');
  const startBtn = $('start-fitness-button');
  if (!container || !startBtn) return;

  const startupScreen = $('startup-screen');
  const backBtn = $('fitness-back-startup-button');
  const body = $('fitness-pattern-body');
  const tabs = container.querySelectorAll('.fit-tab');

  const overlay = $('fitness-timer-overlay');
  const elProgress = $('fit-timer-progress-text');
  const elExercise = $('fit-timer-exercise');
  const elStep = $('fit-timer-step');
  const elCount = $('fit-timer-count');
  const elRep = $('fit-timer-rep');
  const elHint = $('fit-timer-hint');
  const elNext = $('fit-timer-next');
  const elRing = $('fit-ring-fg');
  const btnPause = $('fit-timer-pause');
  const btnSkip = $('fit-timer-skip');
  const btnStop = $('fit-timer-stop');
  const btnSound = $('fit-timer-sound');

  const RING_LEN = 2 * Math.PI * 52;
  if (elRing) elRing.style.strokeDasharray = String(RING_LEN);

  let currentPattern = 'A';

  // ---------- 画面切り替え ----------
  function enterFitness() {
    if (startupScreen) startupScreen.classList.add('hidden');
    container.classList.remove('hidden');
    document.body.dataset.workspace = 'fitness';
    renderPattern(currentPattern);
    window.scrollTo(0, 0);
  }

  function exitFitness() {
    stopTimer();
    container.classList.add('hidden');
    document.body.removeAttribute('data-workspace');
    if (startupScreen) startupScreen.classList.remove('hidden');
  }

  startBtn.addEventListener('click', enterFitness);
  if (backBtn) backBtn.addEventListener('click', exitFitness);

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      currentPattern = tab.dataset.pattern;
      tabs.forEach((t) => t.classList.toggle('active', t === tab));
      renderPattern(currentPattern);
    });
  });

  // ---------- 描画 ----------
  function totalSec(steps) {
    return steps.reduce((s, st) => s + st.sec, 0);
  }

  function fmt(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.round(sec % 60);
    return m > 0 ? `${m}分${s ? s + '秒' : ''}` : `${s}秒`;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function buildAllSteps(pattern) {
    const p = PATTERNS[pattern];
    const all = [];
    p.exercises.forEach((ex, idx) => {
      ex.steps.forEach((st) => all.push({ ...st, exercise: ex.name }));
      if (idx < p.exercises.length - 1) {
        all.push({ label: `次は「${p.exercises[idx + 1].name}」`, sec: BETWEEN_EXERCISE_REST, type: 'rest', exercise: '種目間休憩', hint: '呼吸を整えて準備' });
      }
    });
    return all;
  }

  function renderPattern(pattern) {
    const p = PATTERNS[pattern];
    const allSec = totalSec(buildAllSteps(pattern));
    let html = `
      <div class="fit-foundation">💡 ${p.foundation}</div>
      <div class="fit-runall">
        <button class="fit-btn fit-btn-primary fit-runall-btn" data-runall="${pattern}">▶ 全種目を通しで実行（約${fmt(allSec + PREP_SEC)}）</button>
      </div>
      <div class="fit-cards">`;
    p.exercises.forEach((ex) => {
      html += `
        <div class="fit-card">
          <div class="fit-card-head">
            <h3>${escapeHtml(ex.name)}</h3>
            <span class="fit-badge">${escapeHtml(ex.guide)}</span>
          </div>
          <p class="fit-how">${escapeHtml(ex.how)}</p>
          <div class="fit-card-foot">
            <button class="fit-btn fit-btn-primary" data-start="${ex.id}">▶ スタート（約${fmt(totalSec(ex.steps) + PREP_SEC)}）</button>
            ${ex.reminder ? `
              <label class="fit-reminder">
                <input type="checkbox" id="fit-reminder-toggle" ${reminderTimer ? 'checked' : ''}>
                1時間ごとにお知らせ
              </label>` : ''}
          </div>
        </div>`;
    });
    html += '</div>';
    body.innerHTML = html;

    body.querySelectorAll('[data-start]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ex = p.exercises.find((e) => e.id === btn.dataset.start);
        startTimer(ex.steps.map((st) => ({ ...st, exercise: ex.name })), p.defaultSound);
      });
    });
    const runAll = body.querySelector('[data-runall]');
    if (runAll) runAll.addEventListener('click', () => startTimer(buildAllSteps(pattern), p.defaultSound));

    const reminderToggle = $('fit-reminder-toggle');
    if (reminderToggle) {
      reminderToggle.addEventListener('change', () => {
        if (reminderToggle.checked) startReminder();
        else stopReminder();
      });
    }
  }

  // ---------- サウンド ----------
  let audioCtx = null;
  let soundOn = false;

  function beep(freq = 880, dur = 0.12, vol = 0.15) {
    if (!soundOn) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.frequency.value = freq;
      gain.gain.value = vol;
      osc.connect(gain).connect(audioCtx.destination);
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
      osc.stop(audioCtx.currentTime + dur);
    } catch (e) { /* 音が出せない環境では無視 */ }
  }

  function updateSoundBtn() {
    btnSound.textContent = soundOn ? '🔔' : '🔕';
    btnSound.title = soundOn ? '音：ON（クリックでOFF）' : '音：OFF（クリックでON）';
  }

  btnSound.addEventListener('click', () => {
    soundOn = !soundOn;
    updateSoundBtn();
    if (soundOn) beep(660, 0.08);
  });

  // ---------- タイマー ----------
  let steps = [];
  let idx = 0;
  let stepEndAt = 0; // 現在ステップの終了時刻(ms)
  let remainingMs = 0; // 一時停止中の残り時間
  let paused = false;
  let tickId = null;
  let lastWholeSec = null;
  let wakeLock = null;

  async function requestWakeLock() {
    try {
      if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    } catch (e) { /* 非対応・拒否は無視 */ }
  }

  function releaseWakeLock() {
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  function startTimer(seq, defaultSound) {
    stopTimer();
    steps = [{ label: '準備してね', sec: PREP_SEC, type: 'prep', exercise: seq[0].exercise, hint: '坐骨で座って背すじを伸ばす' }, ...seq];
    idx = 0;
    paused = false;
    soundOn = defaultSound;
    updateSoundBtn();
    btnPause.textContent = '⏸ 一時停止';
    overlay.classList.remove('hidden');
    requestWakeLock();
    beginStep();
    tickId = setInterval(tick, 100);
  }

  function stopTimer() {
    if (tickId) clearInterval(tickId);
    tickId = null;
    overlay.classList.add('hidden');
    releaseWakeLock();
  }

  function beginStep() {
    const st = steps[idx];
    stepEndAt = Date.now() + st.sec * 1000;
    lastWholeSec = null;
    overlay.dataset.type = st.type;
    elExercise.textContent = st.exercise;
    elStep.textContent = st.label;
    elHint.textContent = st.hint || '';
    const realTotal = steps.length - 1;
    elProgress.textContent = idx === 0 ? `準備` : `ステップ ${idx} / ${realTotal}`;
    const next = steps[idx + 1];
    elNext.textContent = next ? `次：${next.exercise !== st.exercise ? next.exercise + ' - ' : ''}${next.label}（${next.sec}秒）` : '次：完了 🎉';
    if (idx > 0) {
      beep(st.type === 'work' ? 1046 : 523, 0.25, 0.2);
      if (navigator.vibrate) navigator.vibrate(st.type === 'work' ? [150] : [80, 60, 80]);
    }
    render(st.sec * 1000);
  }

  function render(msLeft) {
    const st = steps[idx];
    const secLeft = Math.ceil(msLeft / 1000);
    elCount.textContent = String(Math.max(0, secLeft));
    const ratio = Math.max(0, Math.min(1, msLeft / (st.sec * 1000)));
    elRing.style.strokeDashoffset = String(RING_LEN * (1 - ratio));

    if (st.reps) {
      const elapsed = st.sec * 1000 - msLeft;
      const per = (st.sec * 1000) / st.reps;
      const rep = Math.min(st.reps, Math.floor(elapsed / per) + 1);
      elRep.textContent = `${rep} / ${st.reps} ${st.repUnit || '回'}`;
    } else {
      elRep.textContent = st.type === 'work' ? 'キープ' : st.type === 'rest' ? '休憩' : 'まもなく開始';
    }
    return secLeft;
  }

  function tick() {
    if (paused) return;
    const msLeft = stepEndAt - Date.now();
    if (msLeft <= 0) {
      nextStep();
      return;
    }
    const secLeft = render(msLeft);
    if (secLeft !== lastWholeSec) {
      lastWholeSec = secLeft;
      if (secLeft <= 3 && secLeft > 0) beep(880, 0.08, 0.12); // 残り3秒のカウント音
    }
    // 回数ガイドのテンポ音
    const st = steps[idx];
    if (st.reps) {
      const per = (st.sec * 1000) / st.reps;
      const elapsed = st.sec * 1000 - msLeft;
      const repIdx = Math.floor(elapsed / per);
      if (st._lastRep !== repIdx) {
        if (st._lastRep !== undefined) beep(740, 0.05, 0.08);
        st._lastRep = repIdx;
      }
    }
  }

  function nextStep() {
    if (steps[idx]) delete steps[idx]._lastRep;
    idx++;
    if (idx >= steps.length) {
      finish();
      return;
    }
    beginStep();
  }

  function finish() {
    if (tickId) clearInterval(tickId);
    tickId = null;
    releaseWakeLock();
    overlay.dataset.type = 'done';
    elExercise.textContent = 'おつかれさま！🎉';
    elStep.textContent = '完了しました';
    elCount.textContent = '✓';
    elRep.textContent = '';
    elHint.textContent = '水分補給も忘れずに';
    elNext.textContent = '';
    elRing.style.strokeDashoffset = '0';
    beep(784, 0.15); setTimeout(() => beep(1046, 0.3), 160);
    btnPause.textContent = '↺ もう一度';
  }

  btnPause.addEventListener('click', () => {
    if (overlay.dataset.type === 'done') {
      // もう一度（準備ステップを除いた内容で再実行）
      startTimer(steps.slice(1), soundOn);
      return;
    }
    if (!paused) {
      paused = true;
      remainingMs = stepEndAt - Date.now();
      btnPause.textContent = '▶ 再開';
      overlay.classList.add('paused');
    } else {
      paused = false;
      stepEndAt = Date.now() + remainingMs;
      btnPause.textContent = '⏸ 一時停止';
      overlay.classList.remove('paused');
    }
  });

  btnSkip.addEventListener('click', () => {
    if (overlay.dataset.type === 'done') return;
    paused = false;
    overlay.classList.remove('paused');
    btnPause.textContent = '⏸ 一時停止';
    nextStep();
  });

  btnStop.addEventListener('click', () => {
    overlay.classList.remove('paused');
    stopTimer();
  });

  document.addEventListener('keydown', (e) => {
    if (overlay.classList.contains('hidden')) return;
    if (e.key === 'Escape') btnStop.click();
    else if (e.key === ' ') { e.preventDefault(); btnPause.click(); }
  });

  // ---------- 1時間ごとの姿勢リセット通知 ----------
  let reminderTimer = null;
  const REMINDER_MS = 60 * 60 * 1000;

  function startReminder() {
    stopReminder();
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
    reminderTimer = setInterval(notifyPosture, REMINDER_MS);
    showToast('⏰ 1時間ごとに姿勢リセットをお知らせします（このページを開いている間）');
  }

  function stopReminder() {
    if (reminderTimer) clearInterval(reminderTimer);
    reminderTimer = null;
  }

  function notifyPosture() {
    const msg = '肩を後ろに回して下ろし、胸を開いて30秒キープしよう';
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('🪑 姿勢リセットの時間です', { body: msg, icon: '/CoralDesk.png' }); } catch (e) { /* noop */ }
    }
    showToast('🪑 姿勢リセットの時間です：' + msg);
  }

  function showToast(text) {
    const t = document.createElement('div');
    t.className = 'fit-toast';
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, 6000);
  }
})();

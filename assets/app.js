/* ==========================================================================
 * 逻辑层：答题流程 / 计分 / 本地保存 / 结果渲染 / 长图导出
 * 纯原生 JS，无任何第三方依赖，可直接部署到任意静态托管。
 * ========================================================================== */
(function () {
  'use strict';

  var DIMS = window.DIMENSIONS;
  var QS = window.QUESTIONS;
  var LEVELS = window.LEVELS;
  var DIM_ADVICE = window.DIM_ADVICE;
  var LEVEL_ADVICE = window.LEVEL_ADVICE;

  // 站点文案配置：由 assets/data.js 里的 window.SITE 提供，缺省时用下面的兜底值
  var SITE = window.SITE || {};

  // 存档 key：优先读 SITE.storeKey，便于多套测评共用引擎时各自隔离
  var STORE_KEY = SITE.storeKey || 'kaoyan_quiz_v1';
  var RING_C = 2 * Math.PI * 86;   // 环形周长，与 style.css 中 r=86 对应

  /* ---------- DOM ---------- */
  var $ = function (id) { return document.getElementById(id); };
  var screens = {
    intro: $('screenIntro'),
    quiz: $('screenQuiz'),
    result: $('screenResult')
  };

  /* ---------- 状态 ---------- */
  var state = {
    index: 0,
    answers: new Array(QS.length).fill(null),  // 存选项下标 0~3
    completed: false
  };

  /* ======================================================================
   * 本地存储
   * ==================================================================== */
  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        index: state.index,
        answers: state.answers,
        completed: state.completed
      }));
    } catch (e) { /* 隐私模式下可能失败，忽略 */ }
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return null;
      var data = JSON.parse(raw);
      if (!data || !Array.isArray(data.answers) || data.answers.length !== QS.length) return null;
      return data;
    } catch (e) { return null; }
  }

  function clearSave() {
    try { localStorage.removeItem(STORE_KEY); } catch (e) {}
  }

  /* ======================================================================
   * 计分
   * ==================================================================== */
  function scoreOf(qIndex, optIndex) {
    var opt = QS[qIndex].options[optIndex];
    return opt ? opt.score : 0;
  }

  function computeResult() {
    var dimResults = DIMS.map(function (d) {
      var idxs = [];
      QS.forEach(function (q, i) { if (q.dim === d.key) idxs.push(i); });

      var raw = 0;
      idxs.forEach(function (i) { raw += scoreOf(i, state.answers[i]); });

      var maxRaw = idxs.length * 4;
      var minRaw = idxs.length * 1;
      var score = Math.round(((raw - minRaw) / (maxRaw - minRaw)) * 100);
      score = Math.max(0, Math.min(100, score));

      return { key: d.key, name: d.name, short: d.short, desc: d.desc, weight: d.weight, score: score };
    });

    var total = dimResults.reduce(function (s, d) { return s + d.score * d.weight; }, 0);
    total = Math.round(total);

    var level = LEVELS.find(function (l) { return total >= l.min; }) || LEVELS[LEVELS.length - 1];

    var sorted = dimResults.slice().sort(function (a, b) { return b.score - a.score; });
    var strengths = sorted.slice(0, 2);
    var weaks = sorted.slice(-2).reverse();

    // 组装建议：先补最弱的维度，再给分档建议，最多 5 条
    var advice = [];
    weaks.forEach(function (w) {
      if (w.score < 70 && DIM_ADVICE[w.key]) advice.push(DIM_ADVICE[w.key]);
    });
    advice = advice.slice(0, 2);
    (LEVEL_ADVICE[level.key] || []).forEach(function (a) {
      if (advice.length < 5) advice.push(a);
    });

    return {
      total: total, level: level, dims: dimResults,
      strengths: strengths, weaks: weaks, advice: advice
    };
  }

  /* ======================================================================
   * 屏幕切换
   * ==================================================================== */
  function show(name) {
    Object.keys(screens).forEach(function (k) {
      screens[k].classList.toggle('is-active', k === name);
    });
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  /* ======================================================================
   * 封面
   * ==================================================================== */
  function renderIntro() {
    var list = $('dimPreview');
    list.innerHTML = DIMS.map(function (d) {
      return '<li>' + d.name + '</li>';
    }).join('');

    var saved = load();
    var answered = saved ? saved.answers.filter(function (a) { return a !== null; }).length : 0;
    var resumeBtn = $('btnResume');

    if (saved && answered > 0) {
      $('resumeNum').textContent = String(Math.min(saved.index + 1, QS.length));
      resumeBtn.classList.remove('is-hidden');
    } else {
      resumeBtn.classList.add('is-hidden');
    }
  }

  /* ======================================================================
   * 答题
   * ==================================================================== */
  function renderQuestion() {
    var i = state.index;
    var q = QS[i];
    var dim = DIMS.find(function (d) { return d.key === q.dim; });

    $('qIndex').textContent = String(i + 1);
    $('qTotal').textContent = String(QS.length);
    $('progressBar').style.width = ((i / QS.length) * 100) + '%';

    var dimEl = $('qDim');
    dimEl.textContent = dim ? dim.name : '';

    $('qText').textContent = q.text;

    var box = $('options');
    box.innerHTML = '';
    q.options.forEach(function (opt, oi) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'option' + (state.answers[i] === oi ? ' is-selected' : '');
      btn.innerHTML = '<span class="option-mark"></span><span class="option-text"></span>';
      btn.querySelector('.option-text').textContent = opt.text;
      btn.addEventListener('click', function () { choose(oi); });
      box.appendChild(btn);
    });

    $('btnBack').classList.toggle('is-hidden', i === 0);

    // 卡片轻微重放动画
    var card = document.querySelector('.quiz-card');
    card.style.animation = 'none';
    void card.offsetWidth;
    card.style.animation = 'fadeUp .28s ease both';
  }

  var advancing = false;
  function choose(optIndex) {
    if (advancing) return;
    state.answers[state.index] = optIndex;

    // 立刻高亮
    var btns = $('options').querySelectorAll('.option');
    btns.forEach(function (b, i) { b.classList.toggle('is-selected', i === optIndex); });

    advancing = true;
    setTimeout(function () {
      advancing = false;
      if (state.index < QS.length - 1) {
        state.index++;
        save();
        renderQuestion();
      } else {
        state.completed = true;
        save();
        renderResult();
      }
    }, 230);

    save();
  }

  /* ======================================================================
   * 结果
   * ==================================================================== */
  var lastResult = null;

  function renderResult() {
    var r = computeResult();
    lastResult = r;
    var lv = r.level;

    // 分数环
    var ring = $('ringValue');
    var targetOffset = String(RING_C * (1 - r.total / 100));
    ring.style.stroke = lv.color;
    ring.style.strokeDashoffset = String(RING_C);      // 起点：空环
    animateNumber($('scoreNum'), 0, r.total, 900);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { ring.style.strokeDashoffset = targetOffset; });
    });
    setTimeout(function () { ring.style.strokeDashoffset = targetOffset; }, 1300); // 兜底

    // 等级
    var badge = $('levelBadge');
    badge.style.background = lv.bg;
    badge.style.borderRadius = '14px';
    badge.style.padding = '14px 16px';
    $('levelKey').style.background = lv.color;
    $('levelKey').textContent = lv.key;
    $('levelTitle').textContent = lv.title;
    $('levelSub').textContent = lv.sub;
    $('levelDesc').textContent = lv.desc;

    // 六维
    var dimsBox = $('dimsList');
    dimsBox.innerHTML = '';
    r.dims.forEach(function (d) {
      var row = document.createElement('div');
      row.className = 'dim-row';
      row.innerHTML =
        '<div class="dim-head"><b></b><span>' + d.score + '</span></div>' +
        '<div class="dim-bar"><i></i></div>';
      row.querySelector('b').textContent = d.name;
      dimsBox.appendChild(row);
      var bar = row.querySelector('i');
      bar.style.background = 'linear-gradient(90deg, ' + lv.color + '99, ' + lv.color + ')';
      setTimeout(function () { bar.style.width = d.score + '%'; }, 120);
    });

    // 优势 / 短板
    var best = r.strengths[0];
    $('strengthTags').innerHTML = (best.score < 60)
      ? '<span>各维度普遍偏低，暂时没有明显优势</span>'
      : r.strengths.map(function (d) {
          return '<span>' + d.name + ' ' + d.score + '</span>';
        }).join('');

    var weakest = r.weaks[r.weaks.length - 1];
    $('weakTags').innerHTML = (weakest.score >= 75)
      ? '<span>各维度都比较均衡，没有明显短板</span>'
      : r.weaks.map(function (d) {
          return '<span>' + d.name + ' ' + d.score + '</span>';
        }).join('');

    // 建议
    $('adviceList').innerHTML = r.advice.map(function (a) {
      return '<li>' + escapeHtml(a) + '</li>';
    }).join('');

    show('result');
  }

  function animateNumber(el, from, to, dur) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = String(to);
      return;
    }
    var start = null, done = false;
    function finish() { if (!done) { done = true; el.textContent = String(to); } }
    function step(ts) {
      if (done) return;                       // 已收尾就不再回写，避免覆盖最终值
      if (start === null) start = ts;
      var p = Math.min((ts - start) / dur, 1);
      if (p >= 1) { finish(); return; }
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(from + (to - from) * eased));
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
    // 兜底：标签页被切走、rAF 被节流时，保证最终落到正确数字
    setTimeout(finish, dur + 250);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ======================================================================
   * 结果长图导出（原生 Canvas 2D 绘制，不依赖任何库）
   * ==================================================================== */
  function exportImage() {
    if (!lastResult) return;
    var r = lastResult;
    var W = 750;
    var S = 2;                  // 2 倍图，小红书清晰度足够
    var PAD = 56;
    var CW = W - PAD * 2;

    var canvas = $('shareCanvas');
    var ctx = canvas.getContext('2d');

    function layout(c, measureOnly) {
      var ACCENT = SITE.accent || '#4F46E5';        // 强调色（换主题时在 data.js 配置）
      var ACCENT_SOFT = SITE.accentSoft || '#EFF1FE'; // 强调色的浅色版
      var y = 0;

      function font(weight, size) { c.font = weight + ' ' + size + 'px ' + FONT_STACK; }
      // 中文避头标点：不允许出现在行首
      var NO_LINE_START = '，。、；：！？）》」』】·…—,.!?;:)]}%”’';

      function wrap(text, maxW) {
        var lines = [], cur = '';
        for (var i = 0; i < text.length; i++) {
          var ch = text[i];
          if (ch === '\n') { lines.push(cur); cur = ''; continue; }
          if (c.measureText(cur + ch).width > maxW && cur !== '') {
            if (NO_LINE_START.indexOf(ch) >= 0) {
              cur += ch;              // 标点跟随上一行，避免行首出现标点
              lines.push(cur); cur = '';
            } else {
              lines.push(cur); cur = ch;
            }
          } else {
            cur += ch;
          }
        }
        if (cur) lines.push(cur);
        return lines;
      }

      // ---- 背景 ----
      if (!measureOnly) {
        var g = c.createLinearGradient(0, 0, 0, 1400);
        g.addColorStop(0, ACCENT_SOFT);
        g.addColorStop(0.35, '#FFFFFF');
        g.addColorStop(1, '#FFFFFF');
        c.fillStyle = g;
        c.fillRect(0, 0, W, 3000);
      }

      y = PAD + 26;

      // ---- 顶部标签 ----
      font('600', 24);
      c.textAlign = 'center';
      c.fillStyle = ACCENT;
      if (!measureOnly) c.fillText(SITE.shareLabel || '在线测评', W / 2, y);
      y += 24 + 140;          // 留足空间，避免和下方大号分数重叠

      // ---- 大分数 ----
      font('800', 132);
      c.fillStyle = r.level.color;
      if (!measureOnly) c.fillText(String(r.total), W / 2, y);
      y += 132 * 0.34;
      font('500', 24);
      c.fillStyle = '#9AA1AE';
      if (!measureOnly) c.fillText(SITE.scoreLabel || '得分', W / 2, y);
      y += 30 + 34;

      // ---- 等级标题 ----
      font('800', 42);
      c.fillStyle = '#1F2430';
      if (!measureOnly) c.fillText(r.level.title, W / 2, y);
      y += 42 + 18;

      font('400', 24);
      c.fillStyle = '#9AA1AE';
      if (!measureOnly) c.fillText(r.level.sub, W / 2, y);
      y += 24 + 44;

      // ---- 分隔线 ----
      if (!measureOnly) {
        c.strokeStyle = '#E8EAF0';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(PAD, y);
        c.lineTo(W - PAD, y);
        c.stroke();
      }
      y += 44;

      // ---- 结果描述 ----
      c.textAlign = 'left';
      font('400', 25);
      c.fillStyle = '#5A6270';
      var descLines = wrap(r.level.desc, CW);
      descLines.forEach(function (ln) {
        if (!measureOnly) c.fillText(ln, PAD, y);
        y += 42;
      });
      y += 30;

      // ---- 六维得分 ----
      font('700', 28);
      c.fillStyle = '#1F2430';
      if (!measureOnly) c.fillText('六维得分', PAD, y);
      y += 30;
      // 标题下小色条
      if (!measureOnly) {
        c.fillStyle = ACCENT;
        c.fillRect(PAD, y, 42, 5);
      }
      y += 5 + 34;

      r.dims.forEach(function (d) {
        font('500', 25);
        c.fillStyle = '#1F2430';
        if (!measureOnly) c.fillText(d.name, PAD, y);
        font('600', 25);
        c.fillStyle = '#9AA1AE';
        c.textAlign = 'right';
        if (!measureOnly) c.fillText(String(d.score), W - PAD, y);
        c.textAlign = 'left';
        y += 20;

        // 轨道
        var barH = 14;
        if (!measureOnly) {
          roundRect(c, PAD, y, CW, barH, 7);
          c.fillStyle = '#EEF0F6';
          c.fill();
          var w = Math.max(barH, CW * d.score / 100);
          roundRect(c, PAD, y, w, barH, 7);
          var lg = c.createLinearGradient(PAD, 0, PAD + w, 0);
          lg.addColorStop(0, r.level.color + 'AA');
          lg.addColorStop(1, r.level.color);
          c.fillStyle = lg;
          c.fill();
        }
        y += barH + 32;
      });
      y += 8;

      // ---- 建议 ----
      font('700', 28);
      c.fillStyle = '#1F2430';
      if (!measureOnly) c.fillText('给你的建议', PAD, y);
      y += 30;
      if (!measureOnly) {
        c.fillStyle = ACCENT;
        c.fillRect(PAD, y, 42, 5);
      }
      y += 5 + 32;

      font('400', 24);
      c.fillStyle = '#5A6270';
      r.advice.slice(0, 4).forEach(function (a, i) {
        var lines = wrap((i + 1) + '. ' + a, CW - 10);
        lines.forEach(function (ln) {
          if (!measureOnly) c.fillText(ln, PAD, y);
          y += 38;
        });
        y += 12;
      });

      // ---- 页脚 ----
      y += 26;
      if (!measureOnly) {
        c.strokeStyle = '#E8EAF0';
        c.lineWidth = 1;
        c.beginPath();
        c.moveTo(PAD, y); c.lineTo(W - PAD, y); c.stroke();
      }
      y += 34;
      font('400', 21);
      c.fillStyle = '#B4BAC6';
      c.textAlign = 'center';
      if (!measureOnly) c.fillText(SITE.shareFooter || '本测评结果仅供参考，不构成专业建议', W / 2, y);
      y += 21 + PAD;

      return y;
    }

    // 第一遍：量高度
    canvas.width = W * S;
    canvas.height = 200 * S;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(S, S);
    var H = layout(ctx, true);

    // 第二遍：正式绘制
    canvas.width = W * S;
    canvas.height = Math.ceil(H) * S;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(S, S);
    ctx.textBaseline = 'alphabetic';
    layout(ctx, false);

    var url = canvas.toDataURL('image/png');
    showImageOverlay(url, r.total);
  }

  var FONT_STACK = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", Roboto, sans-serif';

  function roundRect(c, x, y, w, h, r) {
    if (w < 2 * r) r = w / 2;
    if (h < 2 * r) r = h / 2;
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  /* ---------- 长图预览浮层（兼容小红书/微信内置浏览器无法直接下载的情况） ---------- */
  function showImageOverlay(url, score) {
    var overlay = document.createElement('div');
    overlay.className = 'img-overlay';
    overlay.innerHTML =
      '<div class="img-overlay__inner">' +
        '<p class="img-overlay__hint">长按图片可保存到相册</p>' +
        '<img alt="测评结果长图" />' +
        '<div class="img-overlay__btns">' +
          '<button type="button" class="btn btn--primary" data-act="download">下载图片</button>' +
          '<button type="button" class="btn btn--ghost" data-act="close">关闭</button>' +
        '</div>' +
      '</div>';
    overlay.querySelector('img').src = url;
    document.body.appendChild(overlay);
    document.body.style.overflow = 'hidden';

    function close() {
      overlay.remove();
      document.body.style.overflow = '';
    }

    overlay.addEventListener('click', function (e) {
      var act = e.target.getAttribute && e.target.getAttribute('data-act');
      if (act === 'close' || e.target === overlay) close();
      if (act === 'download') {
        var a = document.createElement('a');
        a.href = url;
        a.download = (SITE.filePrefix || '测评') + '-' + score + '分.png';
        document.body.appendChild(a);
        a.click();
        a.remove();
        toast('已开始下载，若没反应请长按图片保存');
      }
    });
  }

  /* ---------- 轻提示 ---------- */
  var toastTimer = null;
  function toast(msg) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-show'); }, 2200);
  }

  /* ======================================================================
   * 事件绑定 & 启动
   * ==================================================================== */
  $('btnStart').addEventListener('click', function () {
    clearSave();
    state.index = 0;
    state.answers = new Array(QS.length).fill(null);
    state.completed = false;
    save();
    show('quiz');
    renderQuestion();
  });

  $('btnResume').addEventListener('click', function () {
    var saved = load();
    if (!saved) return;
    state.index = saved.index;
    state.answers = saved.answers;
    state.completed = saved.completed;
    if (state.completed) {
      renderResult();
    } else {
      show('quiz');
      renderQuestion();
    }
  });

  $('btnBack').addEventListener('click', function () {
    if (state.index > 0) {
      state.index--;
      save();
      renderQuestion();
    }
  });

  $('btnExport').addEventListener('click', exportImage);

  $('btnRestart').addEventListener('click', function () {
    clearSave();
    state.index = 0;
    state.answers = new Array(QS.length).fill(null);
    state.completed = false;
    renderIntro();
    show('intro');
  });

  /* 启动 */
  renderIntro();
  var initial = load();
  if (initial && initial.completed) {
    state.index = initial.index;
    state.answers = initial.answers;
    state.completed = true;
    renderResult();
  } else {
    show('intro');
  }
})();

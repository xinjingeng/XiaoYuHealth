/* 小愈 · 前端交互与报告渲染 */
(function (G) {
  var YX = G.YX;
  YX.init();

  var STORE_PROFILE = 'xy_profile_v1';
  var STORE_HISTORY = 'xy_history_v1';
  var STORE_THEME = 'xy_theme_v1';

  var state = {
    view: 'consult',
    zone: 'head',
    exampleIdx: 0,
    overrides: {},
    asked: [],
    analysis: null,
    selectedDiseaseId: null,
    activeRxTab: 'meds',
    wikiCat: 'all',
    wikiQuery: '',
    profile: loadJson(STORE_PROFILE, { sex: '', age: '', pregnant: false, allergy: [], chronic: [] }),
    history: loadJson(STORE_HISTORY, [])
  };

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function loadJson(key, fb) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : fb; } catch (e) { return fb; }
  }
  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  var toastTimer = null;
  function showToast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2200);
  }

  /* ==================== 主题切换 ==================== */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    $('#btnTheme').textContent = theme === 'dark' ? '☀️' : '🌙';
    var meta = $('#metaThemeColor');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f1420' : '#f7f9fc');
    saveJson(STORE_THEME, theme);
  }
  function initTheme() {
    var saved = loadJson(STORE_THEME, '');
    applyTheme(saved === 'dark' ? 'dark' : 'light');
    $('#btnTheme').addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme');
      applyTheme(cur === 'dark' ? 'light' : 'dark');
    });
  }

  /* ==================== 视图切换 ==================== */
  function switchView(name) {
    state.view = name;
    $$('.nav-tab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-view') === name); });
    $$('.m-tab[data-view]').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-view') === name); });
    $$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + name); });
    if (window.innerWidth <= 768) window.scrollTo({ top: 0, behavior: 'smooth' });
    if (name === 'wiki') renderWiki();
    if (name === 'history') renderHistory();
  }

  /* ==================== 症状输入辅助 ==================== */
  function appendSymptom(word) {
    var ta = $('#symptomInput');
    var cur = ta.value.trim();
    if (cur.indexOf(word) !== -1) {
      showToast('已包含「' + word + '」');
      return;
    }
    ta.value = cur ? (cur + '，' + word) : word;
    ta.focus();
    syncPickedChips();
  }

  function syncPickedChips() {
    var text = $('#symptomInput').value;
    $$('.chip').forEach(function (c) {
      var w = c.getAttribute('data-word');
      c.classList.toggle('picked', !!w && text.indexOf(w) !== -1);
    });
  }

  function initQuickAndBody() {
    var qWrap = $('#quickChips');
    qWrap.innerHTML = YX.QUICK.map(function (w) {
      return '<button type="button" class="chip" data-word="' + esc(w) + '">+ ' + esc(w) + '</button>';
    }).join('');
    qWrap.addEventListener('click', function (e) {
      var btn = e.target.closest('.chip');
      if (btn) appendSymptom(btn.getAttribute('data-word'));
    });

    // 身体部位标签
    var zTabs = $('#zoneTabs');
    zTabs.innerHTML = Object.keys(YX.ZONES).map(function (k) {
      return '<button type="button" class="zone-tab' + (k === state.zone ? ' active' : '') + '" data-zone="' + k + '">' + esc(YX.ZONES[k].n) + '</button>';
    }).join('');

    function selectZone(z) {
      if (!YX.ZONES[z]) return;
      state.zone = z;
      $('#activeZoneName').textContent = YX.ZONES[z].n;
      $$('.zone-tab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-zone') === z); });
      $$('.hotspot').forEach(function (h) { h.classList.toggle('active', h.getAttribute('data-zone') === z); });
      $('.zone-whole-btn').classList.toggle('active', z === 'whole');
      $('#zoneSymptoms').innerHTML = YX.ZONES[z].s.map(function (w) {
        return '<button type="button" class="chip" data-word="' + esc(w) + '">+ ' + esc(w) + '</button>';
      }).join('');
      syncPickedChips();
    }

    zTabs.addEventListener('click', function (e) {
      var b = e.target.closest('.zone-tab');
      if (b) selectZone(b.getAttribute('data-zone'));
    });
    $('#bodySvg').addEventListener('click', function (e) {
      var h = e.target.closest('.hotspot');
      if (h) selectZone(h.getAttribute('data-zone'));
    });
    $('.zone-whole-btn').addEventListener('click', function () { selectZone('whole'); });
    $('#zoneSymptoms').addEventListener('click', function (e) {
      var btn = e.target.closest('.chip');
      if (btn) appendSymptom(btn.getAttribute('data-word'));
    });

    selectZone('head');
  }

  /* ==================== 问诊推理主流程 ==================== */
  function runConsult(resetFollowup, saveToHist) {
    var text = $('#symptomInput').value.trim();
    if (!text) {
      showToast('请先描述你的症状，或点击下方标签快速选择');
      $('#symptomInput').focus();
      return;
    }
    if (resetFollowup) {
      state.overrides = {};
      state.asked = [];
      state.selectedDiseaseId = null;
      state.activeRxTab = 'meds';
    }
    var a = YX.analyze(text, state.overrides, state.profile);
    state.analysis = a;
    if (!state.selectedDiseaseId || !a.ranked.some(function (r) { return r.id === state.selectedDiseaseId; })) {
      state.selectedDiseaseId = a.ranked.length ? a.ranked[0].id : null;
    }

    if (saveToHist && a.ranked.length) {
      pushHistory(text, a);
    }
    renderReport();
    if (resetFollowup && window.innerWidth <= 1040) {
      var pane = $('#resultPane');
      if (pane && pane.scrollIntoView) {
        setTimeout(function () { pane.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
      }
    }
  }

  function pushHistory(text, a) {
    var top = a.ranked[0];
    var now = new Date();
    var ts = now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate()) + ' ' + pad2(now.getHours()) + ':' + pad2(now.getMinutes());
    // 避免同一句话连续重复写入
    if (state.history.length && state.history[0].text === text) {
      state.history[0].dx = top.d.n;
      state.history[0].icon = top.d.i;
      state.history[0].pct = top.pct;
      state.history[0].time = ts;
    } else {
      state.history.unshift({ id: Date.now(), time: ts, text: text, dx: top.d.n, dxId: top.id, icon: top.d.i, pct: top.pct });
      if (state.history.length > 30) state.history = state.history.slice(0, 30);
    }
    saveJson(STORE_HISTORY, state.history);
    updateHistBadge();
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function updateHistBadge() {
    var b = $('#histBadge');
    b.textContent = state.history.length;
    b.hidden = state.history.length === 0;
    var mb = $('#mHistBadge');
    if (mb) {
      mb.textContent = state.history.length;
      mb.hidden = state.history.length === 0;
    }
  }

  /* ==================== 渲染诊断与处方报告 ==================== */
  function renderReport() {
    var a = state.analysis;
    var empty = $('#emptyState');
    var box = $('#reportContainer');
    if (!a) {
      empty.hidden = false;
      box.hidden = true;
      return;
    }
    empty.hidden = true;
    box.hidden = false;

    var html = [];

    // 1. 危险信号横幅
    a.flags.forEach(function (f) {
      var ic = f.lv === 'crisis' ? '💜' : (f.lv === 'warn' ? '🌡️' : '🚨');
      html.push(
        '<div class="flag-banner ' + esc(f.lv) + '">' +
          '<div class="flag-ic">' + ic + '</div>' +
          '<div class="flag-body"><h4>' + esc(f.t) + '</h4><p>' + esc(f.a) + '</p></div>' +
        '</div>'
      );
    });

    // 病程预警
    a.warns.forEach(function (w) {
      html.push(
        '<div class="flag-banner warn">' +
          '<div class="flag-ic">⏱️</div>' +
          '<div class="flag-body"><h4>病程提醒</h4><p>' + esc(w) + '</p></div>' +
        '</div>'
      );
    });

    // 2. 已提取的关键线索
    var clues = [];
    Object.keys(a.found).forEach(function (k) {
      if (YX.LEX[k]) clues.push('<span class="clue-tag">✓ ' + esc(YX.LEX[k][0]) + '</span>');
    });
    Object.keys(a.denied).forEach(function (k) {
      if (YX.LEX[k]) clues.push('<span class="clue-tag denied">✕ 无' + esc(YX.LEX[k][0]) + '</span>');
    });
    if (a.temp !== null) clues.push('<span class="clue-tag meta">🌡️ 体温 ' + esc(a.temp) + '℃</span>');
    if (a.days !== null) clues.push('<span class="clue-tag meta">📅 病程约 ' + esc(YX.fmtDays(a.days)) + '</span>');
    if (clues.length) {
      html.push(
        '<div class="clues-card">' +
          '<div class="sub-label">AI 已提取的症状线索</div>' +
          '<div class="clues-row">' + clues.join('') + '</div>' +
        '</div>'
      );
    }

    // 3. 信息较少/未匹配病症时：不卡死，直接弹出互动引导追问
    if (a.insufficient) {
      var guide = YX.guideQuestions(a.text, a.found, a.denied, state.asked);
      var firstQ = guide.items[0];
      var pillsHtml = guide.items.slice(0, 8).map(function (it) {
        return '<button type="button" class="ans-btn yes" data-q="' + esc(it.key) + '" data-v="1">+ 有' + esc(it.label) + '</button>';
      }).join('');
      html.push(
        '<div class="followup-card">' +
          '<div class="followup-top">' +
            '<span class="followup-badge">💬 主动追问 · 帮你定位「' + esc(guide.region) + '」问题</span>' +
          '</div>' +
          (firstQ
            ? '<p class="followup-q">' + esc(firstQ.q) + '</p>' +
              '<div class="followup-actions" style="margin-bottom:12px">' +
                '<button type="button" class="ans-btn yes" data-q="' + esc(firstQ.key) + '" data-v="1">✓ 是的，有</button>' +
                '<button type="button" class="ans-btn no" data-q="' + esc(firstQ.key) + '" data-v="0">✕ 没有</button>' +
                '<button type="button" class="ans-btn skip" data-q="' + esc(firstQ.key) + '" data-v="-1">不确定 / 下一题</button>' +
              '</div>'
            : '<p class="followup-q">你目前最明显的不舒服是下面哪一项？</p>') +
          '<div class="sub-label" style="margin-top:8px">或者直接点选你有的症状（点一下立即开始推理）：</div>' +
          '<div class="followup-actions">' + pillsHtml + '</div>' +
        '</div>'
      );
      box.innerHTML = html.join('');
      bindReportEvents(box, null, false);
      return;
    }

    if (a.lowConfidence && state.asked.length === 0) {
      html.push(
        '<div class="flag-banner warn">' +
          '<div class="flag-ic">💡</div>' +
          '<div class="flag-body"><h4>当前线索较少，以下为初步推测</h4><p>回答下方 1–2 个追问，或补充持续时间、伴随症状，推理准确度会立刻提升。</p></div>' +
        '</div>'
      );
    }

    // 4. 自适应精准追问（最多追问 3 题，已高置信时跳过）
    var hasEmergency = a.flags.some(function (f) { return f.lv === 'emergency' || f.lv === 'crisis'; });
    if (!hasEmergency && state.asked.length < 3 && !YX.isConfident(a)) {
      var nq = YX.nextQuestion(a, state.asked);
      if (nq) {
        html.push(
          '<div class="followup-card">' +
            '<div class="followup-top">' +
              '<span class="followup-badge">💬 精准追问（第 ' + (state.asked.length + 1) + ' / 3 步 · 让推理更准确）</span>' +
            '</div>' +
            '<p class="followup-q">' + esc(nq.q) + '</p>' +
            '<div class="followup-actions">' +
              '<button type="button" class="ans-btn yes" data-q="' + esc(nq.key) + '" data-v="1">✓ 是的，有</button>' +
              '<button type="button" class="ans-btn no" data-q="' + esc(nq.key) + '" data-v="0">✕ 没有</button>' +
              '<button type="button" class="ans-btn skip" data-q="' + esc(nq.key) + '" data-v="-1">不确定 / 跳过</button>' +
            '</div>' +
          '</div>'
        );
      }
    }

    // 5. 候选病症对比条
    html.push('<div class="cand-strip">' + a.ranked.map(function (r, idx) {
      var active = r.id === state.selectedDiseaseId;
      return (
        '<button type="button" class="cand-card' + (active ? ' active' : '') + '" data-did="' + esc(r.id) + '">' +
          '<div class="cand-top">' +
            '<span class="cand-name"><span>' + r.d.i + '</span><span>' + esc(r.d.n) + '</span></span>' +
            '<span class="cand-pct">' + r.pct + '%</span>' +
          '</div>' +
          '<div class="cand-bar"><i style="width:' + r.pct + '%;background:' + esc(r.d.c) + '"></i></div>' +
          '<div class="cand-dept">' + (idx === 0 ? '最可能 · ' : '鉴别参考 · ') + esc(r.d.dept) + '</div>' +
        '</button>'
      );
    }).join('') + '</div>');

    // 6. 当前选中病症的完整对症处方报告
    var cur = a.ranked.filter(function (r) { return r.id === state.selectedDiseaseId; })[0] || a.ranked[0];
    html.push(renderRxCard(cur.d, cur, false));

    box.innerHTML = html.join('');
    bindReportEvents(box, cur.d);
  }

  /* ---------- 通用处方报告卡片（问诊与百科共用） ---------- */
  function renderRxCard(d, matchInfo, isModal) {
    var P = state.profile;
    var pNotes = YX.profileNotes(P);
    var tab = isModal ? 'meds' : state.activeRxTab;

    // 药品区
    var medsHtml = '';
    if (pNotes.length) {
      medsHtml += '<div class="profile-notes">' + pNotes.map(function (n) {
        return '<div class="p-note">' + esc(n) + '</div>';
      }).join('') + '</div>';
    }
    medsHtml += '<div class="med-list">' + d.m.map(function (m) {
      var warns = YX.medWarnings(m[0], P);
      var hasBan = warns.some(function (w) { return w.lv === 'ban'; });
      var isRx = /处方/.test(m[1]);
      return (
        '<div class="med-card' + (hasBan ? ' has-ban' : '') + '">' +
          '<div class="med-head">' +
            '<span class="med-name">💊 ' + esc(m[0]) + '</span>' +
            '<span class="med-type' + (isRx ? ' rx' : '') + '">' + esc(m[1]) + '</span>' +
          '</div>' +
          '<p class="med-use"><strong>作用：</strong>' + esc(m[2]) + '</p>' +
          '<p class="med-tip"><strong>注意：</strong>' + esc(m[3]) + '</p>' +
          (warns.length ? '<div class="med-alerts">' + warns.map(function (w) {
            return '<div class="med-alert ' + w.lv + '">' + (w.lv === 'ban' ? '⛔ ' : '⚠️ ') + esc(w.t) + '</div>';
          }).join('') + '</div>' : '') +
        '</div>'
      );
    }).join('') + '</div>';

    // 忌口区
    var tabooHtml = '<div class="taboo-grid">' + d.x.map(function (x) {
      return (
        '<div class="taboo-card">' +
          '<span class="taboo-em">' + YX.emojiFor(x[0]) + '</span>' +
          '<div><strong>' + esc(x[0]) + '</strong><span>' + esc(x[1]) + '</span></div>' +
        '</div>'
      );
    }).join('') + '</div>';

    // 蔬菜 · 水果 · 主食区
    function foodPills(str) {
      return '<div class="food-grid">' + YX.split(str).map(function (name) {
        var fw = YX.foodWarn(name, P);
        return (
          '<span class="food-pill' + (fw ? ' caution' : '') + '">' +
            '<span class="f-em">' + YX.emojiFor(name) + '</span>' +
            '<span>' + esc(name) + '</span>' +
            (fw ? '<span class="f-warn">⚠ ' + esc(fw) + '</span>' : '') +
          '</span>'
        );
      }).join('') + '</div>';
    }
    var dietHtml =
      '<div class="diet-section"><h4 class="diet-title">🥬 推荐蔬菜</h4>' + foodPills(d.veg) + '</div>' +
      '<div class="diet-section"><h4 class="diet-title">🍎 推荐水果</h4>' + foodPills(d.fruit) + '</div>' +
      '<div class="diet-section"><h4 class="diet-title">🥣 推荐主食与优质蛋白</h4>' + foodPills(d.staple) + '</div>';

    // 食疗方区
    var recipeHtml = '<div class="recipe-grid">' + d.r.map(function (r) {
      return (
        '<div class="recipe-card">' +
          '<h4><span>🍲</span><span>' + esc(r[0]) + '</span></h4>' +
          '<div class="recipe-row"><strong>食材：</strong>' + esc(r[1]) + '</div>' +
          '<div class="recipe-row"><strong>做法：</strong>' + esc(r[2]) + '</div>' +
          '<div class="recipe-eff">✨ 功效：' + esc(r[3]) + '</div>' +
        '</div>'
      );
    }).join('') + '</div>';

    // 护理与就医区
    var careHtml =
      '<div class="care-grid">' +
        '<div class="care-box"><h4>🌿 居家护理要点</h4><ul class="care-list">' +
          YX.split(d.t).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
        '</ul></div>' +
        '<div class="care-box dr"><h4>🏥 出现以下情况请立即就医</h4><ul class="care-list">' +
          YX.split(d.dr).map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') +
        '</ul></div>' +
      '</div>';

    var matchedMeta = '';
    if (matchInfo && matchInfo.matched && matchInfo.matched.length) {
      matchedMeta = '<span class="meta-pill">🎯 匹配：' + matchInfo.matched.slice(0, 4).map(function (k) { return esc(YX.LEX[k][0]); }).join('、') + '</span>';
    }

    return (
      '<div class="rx-card" style="--rx-color:' + esc(d.c) + '">' +
        '<div class="rx-hero">' +
          '<div class="rx-hero-top">' +
            '<div class="rx-title-row">' +
              '<div class="rx-icon">' + d.i + '</div>' +
              '<div><h2>' + esc(d.n) + '</h2><div class="rx-alias">' + esc(d.a) + '</div></div>' +
            '</div>' +
            '<div class="rx-actions">' +
              '<button type="button" class="ghost-btn sm btn-copy-rx" data-did="' + esc(d.id) + '">📋 复制处方</button>' +
              (isModal ? '' : '<button type="button" class="ghost-btn sm btn-print-rx">🖨️ 打印</button>') +
            '</div>' +
          '</div>' +
          '<p class="rx-desc">' + esc(d.d) + '</p>' +
          '<div class="rx-meta">' +
            '<span class="meta-pill">🏥 推荐科室：' + esc(d.dept) + '</span>' +
            '<span class="meta-pill">⏳ 参考病程：' + esc(d.rec) + '</span>' +
            (d.lv >= 2 ? '<span class="meta-pill lv2">⚡ 建议必要时面诊医生</span>' : '<span class="meta-pill">🌱 轻症可先居家调理</span>') +
            matchedMeta +
          '</div>' +
        '</div>' +
        '<div class="rx-tabs">' +
          rxTabBtn('meds', '💊 对症用药', tab) +
          rxTabBtn('taboo', '🚫 严格忌口', tab) +
          rxTabBtn('diet', '🥬 蔬果与饮食', tab) +
          rxTabBtn('recipe', '🍲 居家食疗方', tab) +
          rxTabBtn('care', '🌿 护理与就医', tab) +
        '</div>' +
        '<div class="rx-body">' +
          '<div class="rx-pane' + (tab === 'meds' ? ' active' : '') + '" data-pane="meds">' + medsHtml + '</div>' +
          '<div class="rx-pane' + (tab === 'taboo' ? ' active' : '') + '" data-pane="taboo">' + tabooHtml + '</div>' +
          '<div class="rx-pane' + (tab === 'diet' ? ' active' : '') + '" data-pane="diet">' + dietHtml + '</div>' +
          '<div class="rx-pane' + (tab === 'recipe' ? ' active' : '') + '" data-pane="recipe">' + recipeHtml + '</div>' +
          '<div class="rx-pane' + (tab === 'care' ? ' active' : '') + '" data-pane="care">' + careHtml + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function rxTabBtn(id, label, active) {
    return '<button type="button" class="rx-tab' + (id === active ? ' active' : '') + '" data-rxtab="' + id + '">' + label + '</button>';
  }

  function bindReportEvents(root, d, isModal) {
    // 追问按钮
    $$('.ans-btn', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-q'), v = parseInt(b.getAttribute('data-v'), 10);
        if (state.asked.indexOf(k) === -1) state.asked.push(k);
        if (v === 1 || v === 0) state.overrides[k] = v;
        runConsult(false, true);
      });
    });

    // 切换候选病症
    $$('.cand-card', root).forEach(function (c) {
      c.addEventListener('click', function () {
        state.selectedDiseaseId = c.getAttribute('data-did');
        renderReport();
      });
    });

    // 处方子标签切换
    $$('.rx-tab', root).forEach(function (t) {
      t.addEventListener('click', function () {
        var tab = t.getAttribute('data-rxtab');
        if (!isModal) state.activeRxTab = tab;
        $$('.rx-tab', root).forEach(function (x) { x.classList.toggle('active', x === t); });
        $$('.rx-pane', root).forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-pane') === tab); });
      });
    });

    // 复制处方
    var copyBtn = $('.btn-copy-rx', root);
    if (copyBtn) {
      copyBtn.addEventListener('click', function () { copyPrescription(d); });
    }
    var printBtn = $('.btn-print-rx', root);
    if (printBtn) {
      printBtn.addEventListener('click', function () { window.print(); });
    }
  }

  function copyPrescription(d) {
    var lines = [
      '【小愈 · 健康调理参考】' + d.n + '（' + d.a + '）',
      '推荐科室：' + d.dept + ' | 参考病程：' + d.rec,
      '',
      '💊 对症用药参考：',
      d.m.map(function (m) { return ' - ' + m[0] + '（' + m[1] + '）：' + m[2] + '；注意：' + m[3]; }).join('\n'),
      '',
      '🚫 严格忌口：',
      d.x.map(function (x) { return ' - ' + x[0] + '：' + x[1]; }).join('\n'),
      '',
      '🥬 推荐蔬菜：' + d.veg,
      '🍎 推荐水果：' + d.fruit,
      '🥣 推荐主食：' + d.staple,
      '',
      '🍲 居家食疗方：',
      d.r.map(function (r) { return ' - ' + r[0] + '（' + r[1] + '）：' + r[2] + ' → ' + r[3]; }).join('\n'),
      '',
      '🌿 居家护理：' + YX.split(d.t).join('；'),
      '🏥 何时就医：' + YX.split(d.dr).join('；'),
      '（注：仅作健康科普参考，不能替代医生面诊。）'
    ].join('\n');

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(lines).then(function () { showToast('已复制完整用药与饮食处方'); });
    } else {
      var ta = document.createElement('textarea');
      ta.value = lines; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); showToast('已复制完整用药与饮食处方'); } catch (e) {}
      document.body.removeChild(ta);
    }
  }

  /* ==================== 常见病百科 ==================== */
  function initWiki() {
    var cats = $('#wikiCats');
    var items = [['all', '全部 (' + YX.D.length + ')']];
    Object.keys(YX.CATS).forEach(function (k) { items.push([k, YX.CATS[k]]); });
    cats.innerHTML = items.map(function (p) {
      return '<button type="button" class="cat-pill' + (p[0] === 'all' ? ' active' : '') + '" data-cat="' + p[0] + '">' + esc(p[1]) + '</button>';
    }).join('');
    cats.addEventListener('click', function (e) {
      var b = e.target.closest('.cat-pill');
      if (!b) return;
      state.wikiCat = b.getAttribute('data-cat');
      $$('.cat-pill', cats).forEach(function (x) { x.classList.toggle('active', x === b); });
      renderWiki();
    });
    $('#wikiSearch').addEventListener('input', function (e) {
      state.wikiQuery = e.target.value.trim().toLowerCase();
      renderWiki();
    });
    $('#btnCloseWiki').addEventListener('click', function () { $('#wikiModal').hidden = true; });
    $('#wikiModal').addEventListener('click', function (e) {
      if (e.target === $('#wikiModal')) $('#wikiModal').hidden = true;
    });
  }

  function renderWiki() {
    var q = state.wikiQuery;
    var list = YX.D.filter(function (d) {
      if (state.wikiCat !== 'all' && d.cat !== state.wikiCat) return false;
      if (!q) return true;
      var hay = [d.n, d.a, d.d, d.dept, d.veg, d.fruit, d.staple,
        d.m.map(function (x) { return x[0]; }).join(' '),
        d.r.map(function (x) { return x[0]; }).join(' ')
      ].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    var grid = $('#wikiGrid');
    if (!list.length) {
      grid.innerHTML = '<div class="insuff-card" style="grid-column:1/-1"><h3>未找到匹配的病症</h3><p>换一个关键词或切换分类试试</p></div>';
      return;
    }
    grid.innerHTML = list.map(function (d) {
      return (
        '<article class="wiki-card" data-did="' + esc(d.id) + '">' +
          '<div class="wiki-card-top">' +
            '<div class="wiki-card-title"><span>' + d.i + '</span><span>' + esc(d.n) + '</span></div>' +
            '<span class="zone-pill">' + esc(YX.CATS[d.cat] || '') + '</span>' +
          '</div>' +
          '<p class="wiki-card-desc">' + esc(d.d) + '</p>' +
          '<div class="wiki-card-foot">' +
            '<span>🏥 ' + esc(d.dept) + '</span>' +
            '<span>查看用药与食疗 →</span>' +
          '</div>' +
        '</article>'
      );
    }).join('');

    $$('.wiki-card', grid).forEach(function (card) {
      card.addEventListener('click', function () {
        var d = YX.get(card.getAttribute('data-did'));
        if (!d) return;
        $('#wikiModalTitle').textContent = d.i + ' ' + d.n + ' · 完整调理指南';
        var body = $('#wikiModalBody');
        body.innerHTML = renderRxCard(d, null, true);
        bindReportEvents(body, d, true);
        $('#wikiModal').hidden = false;
      });
    });
  }

  /* ==================== 问诊记录 ==================== */
  function renderHistory() {
    var list = $('#historyList');
    if (!state.history.length) {
      list.innerHTML = '<div class="insuff-card"><div style="font-size:32px">📋</div><h3>还没有问诊记录</h3><p>完成一次智能问诊后，会自动保存在这里方便回顾。</p></div>';
      return;
    }
    list.innerHTML = state.history.map(function (h) {
      return (
        '<div class="hist-item">' +
          '<div class="hist-left">' +
            '<div class="hist-top">' +
              '<span class="hist-dx">' + (h.icon || '🩺') + ' ' + esc(h.dx) + '</span>' +
              '<span class="zone-pill">匹配度 ' + esc(h.pct) + '%</span>' +
              '<span class="hist-time">' + esc(h.time) + '</span>' +
            '</div>' +
            '<p class="hist-text">' + esc(h.text) + '</p>' +
          '</div>' +
          '<button type="button" class="ghost-btn sm btn-replay" data-id="' + h.id + '">重新查看 →</button>' +
        '</div>'
      );
    }).join('');

    $$('.btn-replay', list).forEach(function (b) {
      b.addEventListener('click', function () {
        var id = Number(b.getAttribute('data-id'));
        var item = state.history.filter(function (x) { return x.id === id; })[0];
        if (!item) return;
        $('#symptomInput').value = item.text;
        syncPickedChips();
        switchView('consult');
        runConsult(true, false);
      });
    });
  }

  /* ==================== 健康档案弹窗 ==================== */
  function initProfile() {
    var alWrap = $('#allergyPills');
    var chWrap = $('#chronicPills');
    alWrap.innerHTML = YX.ALLERGY.map(function (x) {
      return '<button type="button" class="check-pill" data-v="' + esc(x) + '">' + esc(x) + '</button>';
    }).join('');
    chWrap.innerHTML = YX.CHRONIC.map(function (x) {
      return '<button type="button" class="check-pill" data-v="' + esc(x) + '">' + esc(x) + '</button>';
    }).join('');

    function syncModalFromProfile() {
      var P = state.profile;
      $$('#sexGroup .seg-btn').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-val') === (P.sex || '')); });
      $('#inputAge').value = P.age || '';
      $('#inputPregnant').checked = !!P.pregnant;
      $('#pregRow').hidden = P.sex === 'male';
      $$('#allergyPills .check-pill').forEach(function (b) { b.classList.toggle('active', (P.allergy || []).indexOf(b.getAttribute('data-v')) !== -1); });
      $$('#chronicPills .check-pill').forEach(function (b) { b.classList.toggle('active', (P.chronic || []).indexOf(b.getAttribute('data-v')) !== -1); });
    }

    function updateProfileSummary() {
      var P = state.profile, parts = [];
      if (P.sex === 'male') parts.push('男');
      else if (P.sex === 'female') parts.push('女');
      if (P.age) parts.push(P.age + '岁');
      var cnt = (P.allergy || []).length + (P.chronic || []).length + (P.pregnant ? 1 : 0);
      if (cnt) parts.push(cnt + '项安全标注');
      $('#profileSummary').textContent = parts.length ? parts.join(' · ') : '健康档案';
      $('#btnProfile').classList.toggle('configured', parts.length > 0);
    }

    $('#btnProfile').addEventListener('click', function () {
      syncModalFromProfile();
      $('#profileModal').hidden = false;
    });
    var mProf = $('#mBtnProfile');
    if (mProf) {
      mProf.addEventListener('click', function () {
        syncModalFromProfile();
        $('#profileModal').hidden = false;
      });
    }
    $('#btnCloseProfile').addEventListener('click', function () { $('#profileModal').hidden = true; });
    $('#profileModal').addEventListener('click', function (e) {
      if (e.target === $('#profileModal')) $('#profileModal').hidden = true;
    });

    $('#sexGroup').addEventListener('click', function (e) {
      var b = e.target.closest('.seg-btn');
      if (!b) return;
      $$('#sexGroup .seg-btn').forEach(function (x) { x.classList.toggle('active', x === b); });
      var val = b.getAttribute('data-val');
      $('#pregRow').hidden = val === 'male';
      if (val === 'male') $('#inputPregnant').checked = false;
    });
    [alWrap, chWrap].forEach(function (wrap) {
      wrap.addEventListener('click', function (e) {
        var b = e.target.closest('.check-pill');
        if (b) b.classList.toggle('active');
      });
    });

    $('#btnSaveProfile').addEventListener('click', function () {
      var activeSex = $('#sexGroup .seg-btn.active');
      var sex = activeSex ? activeSex.getAttribute('data-val') : '';
      state.profile = {
        sex: sex,
        age: $('#inputAge').value.trim(),
        pregnant: sex === 'male' ? false : $('#inputPregnant').checked,
        allergy: $$('#allergyPills .check-pill.active').map(function (b) { return b.getAttribute('data-v'); }),
        chronic: $$('#chronicPills .check-pill.active').map(function (b) { return b.getAttribute('data-v'); })
      };
      saveJson(STORE_PROFILE, state.profile);
      updateProfileSummary();
      $('#profileModal').hidden = true;
      showToast('健康档案已更新，用药与饮食安全提示已同步');
      if (state.analysis) runConsult(false, false);
    });

    $('#btnResetProfile').addEventListener('click', function () {
      state.profile = { sex: '', age: '', pregnant: false, allergy: [], chronic: [] };
      saveJson(STORE_PROFILE, state.profile);
      syncModalFromProfile();
      updateProfileSummary();
      showToast('已重置健康档案');
      if (state.analysis) runConsult(false, false);
    });

    updateProfileSummary();
  }

  /* ==================== 全局事件绑定 ==================== */
  function bindGlobal() {
    $$('.nav-tab').forEach(function (b) {
      b.addEventListener('click', function () { switchView(b.getAttribute('data-view')); });
    });
    $$('.m-tab[data-view]').forEach(function (b) {
      b.addEventListener('click', function () { switchView(b.getAttribute('data-view')); });
    });
    var bodyCard = $('#bodyCard'), toggleBody = $('#btnToggleBody');
    if (bodyCard && toggleBody) {
      if (window.innerWidth <= 768) bodyCard.classList.add('collapsed');
      toggleBody.addEventListener('click', function () {
        if (window.innerWidth <= 768) bodyCard.classList.toggle('collapsed');
      });
    }
    $('#btnHome').addEventListener('click', function () { switchView('consult'); });

    $('#btnAnalyze').addEventListener('click', function () { runConsult(true, true); });
    $('#symptomInput').addEventListener('input', syncPickedChips);
    $('#symptomInput').addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        runConsult(true, true);
      }
    });

    $('#btnExample').addEventListener('click', function () {
      var ex = YX.EXAMPLES[state.exampleIdx % YX.EXAMPLES.length];
      state.exampleIdx++;
      $('#symptomInput').value = ex;
      syncPickedChips();
      runConsult(true, true);
    });

    $('#btnReset').addEventListener('click', function () {
      $('#symptomInput').value = '';
      state.overrides = {};
      state.asked = [];
      state.analysis = null;
      state.selectedDiseaseId = null;
      syncPickedChips();
      renderReport();
      $('#symptomInput').focus();
    });

    $('#btnClearHistory').addEventListener('click', function () {
      if (!state.history.length) return;
      state.history = [];
      saveJson(STORE_HISTORY, []);
      updateHistBadge();
      renderHistory();
      showToast('已清空问诊记录');
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        $('#profileModal').hidden = true;
        $('#wikiModal').hidden = true;
      }
    });
  }

  /* ==================== 启动 ==================== */
  initTheme();
  initQuickAndBody();
  initWiki();
  initProfile();
  bindGlobal();
  updateHistBadge();
})(window);

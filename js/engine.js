/* 小愈 · 推理引擎：症状抽取 → 加权推理 → 危险信号 → 自适应追问 → 个性化安全规则 */
(function (G) {
  var YX = G.YX;
  var IDX = [];   // 同义词索引 {k, w, b}
  var DMAP = {};

  function init() {
    if (IDX.length) return;
    Object.keys(YX.LEX).forEach(function (k) {
      YX.LEX[k][2].split('|').forEach(function (w) {
        var p = w.split('^');
        if (p[0]) IDX.push({ k: k, w: p[0], b: p[1] || '' });
      });
    });
    // 长词优先，保证"偏头痛"等先被识别
    IDX.sort(function (a, b) { return b.w.length - a.w.length; });
    YX.D.forEach(function (d) {
      d.sym = {}; d.total = 0;
      d.s.split(',').forEach(function (pair) {
        var kv = pair.split(':'), w = parseFloat(kv[1]);
        if (kv[0]) { d.sym[kv[0].trim()] = w; d.total += w; }
      });
      d.negs = (d.neg || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      DMAP[d.id] = d;
    });
  }
  YX.init = init;
  YX.get = function (id) { init(); return DMAP[id]; };
  YX.split = function (s) { return (s || '').split(/[、|]/).map(function (x) { return x.trim(); }).filter(Boolean); };

  /* ---------- 文本预处理 ---------- */
  function normalize(t) {
    return (t || '')
      .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 65248); })
      .replace(/[．。]/g, function (c) { return c === '．' ? '.' : '。'; })
      .replace(/\s+/g, '')
      .toLowerCase();
  }

  var CLAUSE_BREAK = /[，,。;；！!？?\n]/;
  var NEG_STOPS = ['但是', '但', '却', '而且', '而是', '只是', '就是', '还', '可是', '不过', '倒是', '反而', '又', '有点', '有些', '很'];
  var NEG_EXC = ['不停', '不断', '不止', '不舒服', '不住', '不了', '不好', '不适', '不行', '受不了', '吃不下', '睡不着', '说不出', '不通',
    '不透', '拉不出', '上不来', '喘不', '透不过', '止不住', '忍不住', '不得了', '没完', '没胃口', '睡不好', '没劲', '没力气', '没血色',
    '不想吃', '咳不出', '憋不住', '叫不醒', '不清', '不稳', '不知道', '不知', '不少', '不见好', '没好', '不退', '不消', '不对劲'];

  function isNegated(t, idx) {
    var start = idx;
    while (start > 0 && !CLAUSE_BREAK.test(t.charAt(start - 1)) && idx - start < 10) start--;
    var scope = t.slice(start, idx);
    NEG_STOPS.forEach(function (s) {
      var p = scope.lastIndexOf(s);
      if (p !== -1) scope = scope.slice(p + s.length);
    });
    NEG_EXC.forEach(function (e) { scope = scope.split(e).join('#'); });
    return /没|不|无|未|否/.test(scope);
  }

  /* ---------- 体温 & 病程解析 ---------- */
  var CN = { 零: 0, 一: 1, 二: 2, 两: 2, 俩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 半: 0.5, 几: 3 };
  function cn2n(s) {
    if (/^\d/.test(s)) return parseFloat(s);
    if (s === '半') return 0.5;
    if (s.indexOf('好几') === 0) return 4;
    if (s.indexOf('十') !== -1) {
      var p = s.split('十');
      var a = p[0] ? (CN[p[0].charAt(p[0].length - 1)] || 1) : 1;
      var b = p[1] ? (CN[p[1].charAt(0)] || 0) : 0;
      return a * 10 + b;
    }
    return CN[s.charAt(0)] || 1;
  }
  function parseTemp(t) {
    var best = null, m;
    var re = /(3[5-9]|4[0-2])(?:[.点](\d))?(?:度|℃|°)(\d(?!\d))?/g;
    while ((m = re.exec(t))) {
      var ctx = t.slice(Math.max(0, m.index - 5), m.index);
      if (/气温|天气|外面|室外|高温|户外|温度/.test(ctx) && !/体温/.test(ctx)) continue;
      var v = +m[1] + (m[2] ? +m[2] / 10 : (m[3] ? +m[3] / 10 : 0));
      if (best === null || v > best) best = v;
    }
    var re2 = /体温(?:是|有|达到|量了|测了|才)?(3[5-9]|4[0-2])(?:\.(\d))?/g;
    while ((m = re2.exec(t))) {
      var v2 = +m[1] + (m[2] ? +m[2] / 10 : 0);
      if (best === null || v2 > best) best = v2;
    }
    var re3 = /(三十[五六七八九]|四十[一二]?)(?:点([一二三四五六七八九]))?度/g;
    while ((m = re3.exec(t))) {
      var v3 = cn2n(m[1]) + (m[2] ? CN[m[2]] / 10 : 0);
      if (best === null || v3 > best) best = v3;
    }
    return best;
  }
  function parseDays(t) {
    var days = null, m;
    var re = /(\d+(?:\.\d+)?|好几|[一二两俩三四五六七八九十半几]+)(?:个)?(?:多)?(天|日|周|星期|礼拜|月|小时)/g;
    var unit = { 天: 1, 日: 1, 周: 7, 星期: 7, 礼拜: 7, 月: 30, 小时: 1 / 24 };
    while ((m = re.exec(t))) {
      var prev = t.charAt(m.index - 1);
      if (prev === '每') continue;
      var d = cn2n(m[1]) * unit[m[2]];
      if (d > 0 && d < 3650 && (days === null || d > days)) days = d;
    }
    if (days === null) {
      if (/前天/.test(t)) days = 2;
      else if (/昨天|昨晚|昨夜/.test(t)) days = 1;
      else if (/今天|今早|早上|刚才|中午|下午|今晚|半夜/.test(t)) days = 0.5;
    }
    return days;
  }

  /* ---------- 症状抽取 ---------- */
  function extract(text) {
    init();
    var t = normalize(text), found = {}, denied = {}, covered = [];
    IDX.forEach(function (e) {
      var pos = t.indexOf(e.w);
      while (pos !== -1) {
        var blocked = e.b && pos > 0 && e.b.indexOf(t.charAt(pos - 1)) !== -1;
        if (!blocked) {
          if (isNegated(t, pos)) { if (!found[e.k]) denied[e.k] = e.w; }
          else { found[e.k] = e.w; delete denied[e.k]; }
        }
        pos = t.indexOf(e.w, pos + e.w.length);
      }
    });
    var temp = parseTemp(t), days = parseDays(t);
    if (temp !== null) {
      if (temp >= 37.3) { found.fever = '体温 ' + temp + '℃'; delete denied.fever; }
      if (temp >= 39) { found.high_fever = '体温 ' + temp + '℃'; delete denied.high_fever; }
      if (temp < 37.3) { denied.fever = '体温 ' + temp + '℃'; delete found.fever; delete found.high_fever; }
    }
    if (found.high_fever) delete denied.fever, found.fever = found.fever || found.high_fever;
    return { found: found, denied: denied, temp: temp, days: days, norm: t };
  }

  /* ---------- 推理排序 ---------- */
  function rank(found, denied, P) {
    init();
    P = P || {};
    var res = [];
    YX.D.forEach(function (d) {
      if (d.sex && P.sex && P.sex !== d.sex) return;
      var matched = 0, mk = [], miss = [], dk = [], anchor = false, pen = 0, k;
      for (k in d.sym) {
        var w = d.sym[k];
        if (found[k]) { matched += w; mk.push(k); if (w >= 4) anchor = true; }
        else if (denied[k]) { if (w >= 2) { pen += w * 0.6; dk.push(k); } }
        else miss.push(k);
      }
      if (!matched) return;
      d.negs.forEach(function (n) { if (found[n]) pen += 1.5; });
      var cov = matched / d.total;
      var score = (matched - pen) * (0.55 + 0.9 * cov) + (anchor ? 1 : 0);
      var chronic = P.chronic || [];
      if (d.id === 'gout' && chronic.indexOf('痛风') !== -1) score *= 1.15;
      if (d.id === 'dyspepsia' && chronic.indexOf('胃溃疡') !== -1) score *= 1.1;
      if (score <= 0.3) return;
      mk.sort(function (a, b) { return d.sym[b] - d.sym[a]; });
      miss.sort(function (a, b) { return d.sym[b] - d.sym[a]; });
      res.push({ id: d.id, d: d, score: score, matched: mk, deniedHit: dk, missing: miss, cov: cov });
    });
    res.sort(function (a, b) { return b.score - a.score; });
    var top = res.slice(0, 4), sum = 0;
    top.slice(0, 3).forEach(function (r) { sum += r.score; });
    top.forEach(function (r) {
      var abs = r.score / (r.score + 3.5), share = Math.min(1, r.score / (sum || 1));
      r.pct = Math.max(6, Math.min(97, Math.round(100 * (0.55 * abs + 0.45 * share))));
    });
    return top;
  }

  /* ---------- 危险信号 ---------- */
  var SUPPRESS = { mi: ['chest', 'dysp'], ana: ['dysp'], hs: ['hf'] };
  function detectFlags(found) {
    var hit = YX.FLAGS.filter(function (f) {
      return f.all.every(function (g) { return g.some(function (k) { return found[k]; }); });
    });
    var drop = {};
    hit.forEach(function (f) { (SUPPRESS[f.id] || []).forEach(function (x) { drop[x] = 1; }); });
    var order = { crisis: 0, emergency: 1, urgent: 2, warn: 3 };
    return hit.filter(function (f) { return !drop[f.id]; }).sort(function (a, b) { return order[a.lv] - order[b.lv]; });
  }
  function durationWarns(found, days, temp) {
    var w = [];
    if (days === null) return w;
    if (found.fever && days >= 3) w.push('发热已持续约 ' + fmtDays(days) + '，超过 3 天建议到医院查血常规。');
    if (found.cough && days >= 14) w.push('咳嗽已超过 2 周，建议到呼吸内科排查，必要时拍胸片。');
    if (found.diarrhea && days >= 3) w.push('腹泻已超过 3 天，请注意补液并就医查大便常规。');
    if (found.headache && days >= 7) w.push('头痛持续 1 周以上，建议神经内科就诊。');
    if (days >= 30) w.push('症状已持续一个月以上，建议到医院做系统检查。');
    return w;
  }
  function fmtDays(d) {
    if (d < 1) return Math.round(d * 24) + ' 小时';
    if (d >= 30) return Math.round(d / 30) + ' 个月';
    if (d >= 7 && d % 7 === 0) return (d / 7) + ' 周';
    return Math.round(d) + ' 天';
  }
  YX.fmtDays = fmtDays;

  /* ---------- 对外：完整分析 ---------- */
  YX.analyze = function (text, overrides, P) {
    var ex = extract(text);
    overrides = overrides || {};
    Object.keys(overrides).forEach(function (k) {
      if (overrides[k] === 1) { ex.found[k] = ex.found[k] || '问诊确认'; delete ex.denied[k]; }
      else if (overrides[k] === 0) { ex.denied[k] = ex.denied[k] || '问诊否认'; delete ex.found[k]; }
    });
    var ranked = rank(ex.found, ex.denied, P);
    var nSym = Object.keys(ex.found).filter(function (k) { return YX.LEX[k] && YX.LEX[k][1]; }).length;
    return {
      text: text, found: ex.found, denied: ex.denied, temp: ex.temp, days: ex.days,
      flags: detectFlags(ex.found), warns: durationWarns(ex.found, ex.days, ex.temp),
      ranked: ranked, symptomCount: nSym,
      lowConfidence: ranked.length > 0 && ranked[0].score < 2.2,
      insufficient: !ranked.length
    };
  };

  /* ---------- 零线索/弱线索时的部位引导追问 ---------- */
  var REGION_GUIDES = [
    { re: /鼻|涕|喷嚏/, name: '鼻部', keys: ['nose_sore', 'nose_itch', 'nasal_block', 'runny_clear', 'sneeze', 'runny_yellow'] },
    { re: /嗓|喉|咽|咳|痰/, name: '咽喉与呼吸道', keys: ['sore_throat', 'cough', 'phlegm_yellow', 'phlegm_white', 'dry_cough', 'fever'] },
    { re: /眼|泪|视/, name: '眼部', keys: ['red_eye', 'eye_itch', 'eye_discharge', 'tearing'] },
    { re: /口|嘴|牙|舌/, name: '口腔', keys: ['mouth_ulcer', 'gum', 'dry_mouth', 'bad_breath'] },
    { re: /头|脑|晕/, name: '头部', keys: ['headache', 'side_headache', 'band_headache', 'dizzy', 'fever'] },
    { re: /胃|肚|腹|拉|吐|便|肛/, name: '消化道', keys: ['stomach_pain', 'abd_pain', 'diarrhea', 'nausea', 'acid', 'bloating', 'constipation'] },
    { re: /皮|疹|痒|包|红点|脚/, name: '皮肤', keys: ['itchy_skin', 'wheal', 'eczema_skin', 'rash', 'foot_itch', 'allergen'] },
    { re: /脖|肩|颈|腰|关节|趾|手麻/, name: '骨骼关节', keys: ['neck_pain', 'hand_numb', 'back_pain', 'joint_pain', 'toe'] },
    { re: /尿|小便|经|姨妈/, name: '泌尿 / 妇科', keys: ['urine_freq', 'urine_pain', 'period_pain', 'lower_abd'] },
    { re: /睡|梦|累|乏|慌|烦|焦/, name: '睡眠与情绪', keys: ['insomnia', 'anxiety', 'fatigue', 'palpitation', 'stress'] }
  ];

  YX.guideQuestions = function (text, found, denied, asked) {
    init();
    var t = normalize(text);
    var region = null;
    for (var i = 0; i < REGION_GUIDES.length; i++) {
      if (REGION_GUIDES[i].re.test(t)) { region = REGION_GUIDES[i]; break; }
    }
    var pool = region ? region.keys : ['fever', 'cough', 'sore_throat', 'headache', 'stomach_pain', 'diarrhea', 'itchy_skin', 'insomnia', 'nose_itch', 'neck_pain'];
    var list = [];
    pool.forEach(function (k) {
      if (!found[k] && !denied[k] && asked.indexOf(k) === -1 && YX.LEX[k] && YX.LEX[k][1]) {
        list.push({ key: k, label: YX.LEX[k][0], q: YX.LEX[k][1] });
      }
    });
    return { region: region ? region.name : '全身常见不适', items: list };
  };

  /* ---------- 自适应追问：挑选最能区分候选病症的症状 ---------- */
  YX.nextQuestion = function (a, asked) {
    var cands = a.ranked.slice(0, 3);
    if (!cands.length) return null;
    var keys = {}, best = null, bestV = 0;
    cands.forEach(function (c) { for (var k in c.d.sym) keys[k] = 1; });
    Object.keys(keys).forEach(function (k) {
      if (a.found[k] || a.denied[k] || asked.indexOf(k) !== -1) return;
      var lex = YX.LEX[k];
      if (!lex || !lex[1]) return;
      var ws = cands.map(function (c) { return c.d.sym[k] || 0; });
      var max = Math.max.apply(null, ws), min = Math.min.apply(null, ws);
      if (max < 1.5) return;
      var v = (cands.length > 1 ? (max - min) : max) + ws[0] * 0.4;
      if (v > bestV) { bestV = v; best = k; }
    });
    return best ? { key: best, q: YX.LEX[best][1], label: YX.LEX[best][0] } : null;
  };
  YX.isConfident = function (a) {
    var r = a.ranked;
    if (!r.length) return false;
    return r[0].pct >= 86 && (!r[1] || r[0].score - r[1].score > 6);
  };

  /* ---------- 个性化用药安全 ---------- */
  var NSAID = /布洛芬|阿司匹林|双氯芬酸|依托考昔|萘普生/;
  function has(arr, v) { return (arr || []).indexOf(v) !== -1; }
  YX.medWarnings = function (name, P) {
    P = P || {};
    var w = [], age = +P.age || 0, al = P.allergy || [], ch = P.chronic || [];
    function add(lv, t) { w.push({ lv: lv, t: t }); }
    if (NSAID.test(name)) {
      if (has(al, '解热镇痛药')) add('ban', '你对解热镇痛药过敏，禁止使用');
      if (P.pregnant) add('ban', '孕期（尤其孕 28 周后）禁用此类药物，请咨询医生');
      if (has(ch, '胃溃疡')) add('warn', '有胃溃疡/胃出血史，慎用，可改用对乙酰氨基酚');
      if (has(ch, '哮喘')) add('warn', '哮喘患者可能诱发支气管痉挛，慎用');
      if (has(ch, '肾病')) add('warn', '肾功能不全者慎用');
      if (has(ch, '心脏病') || has(ch, '高血压')) add('warn', '心血管疾病患者长期使用需评估风险');
    }
    if (/阿司匹林/.test(name) && age && age < 16) add('ban', '16 岁以下禁用阿司匹林（瑞氏综合征风险）');
    if (/阿莫西林|青霉素/.test(name) && has(al, '青霉素')) add('ban', '你对青霉素过敏，严禁使用');
    if (/头孢/.test(name) && has(al, '头孢类')) add('ban', '你对头孢类过敏，严禁使用');
    if (/左氧氟沙星/.test(name)) {
      if (age && age < 18) add('ban', '18 岁以下禁用喹诺酮类');
      if (P.pregnant) add('ban', '孕妇及哺乳期禁用');
    }
    if (/对乙酰氨基酚/.test(name) && has(ch, '肝病')) add('warn', '肝病患者慎用，严格控制每日剂量');
    if (/西地碘/.test(name) && has(al, '碘')) add('ban', '你对碘过敏，禁止使用');
    if (/牛黄|麝香|益母草|十滴水/.test(name) && P.pregnant) add('ban', '孕妇禁用');
    if (/藿香正气水|十滴水/.test(name)) add('warn', '含酒精：开车前、服用头孢或甲硝唑期间禁用');
    if (/糖浆|颗粒/.test(name) && has(ch, '糖尿病')) add('warn', '糖尿病患者请选择无糖型');
    if (/多潘立酮/.test(name) && has(ch, '心脏病')) add('warn', '心脏病患者慎用（QT 间期延长风险）');
    if (/铝碳酸镁|奥美拉唑/.test(name) && has(ch, '肾病')) add('warn', '肾功能不全者需遵医嘱');
    if (/秋水仙碱|非布司他/.test(name) && has(ch, '肝病')) add('warn', '肝功能异常需医生调整方案');
    if (/益母草/.test(name) && P.pregnant === false && has(ch, '心脏病')) add('warn', '心脏病患者遵医嘱');
    return w;
  };
  YX.profileNotes = function (P) {
    P = P || {};
    var n = [], age = +P.age || 0, ch = P.chronic || [];
    if (age && age < 12) n.push('👶 儿童用药请选择儿童专用剂型，并严格按体重计算剂量。');
    if (age >= 65) n.push('👴 老年人肝肾功能减退，建议从小剂量开始，用药前咨询医生或药师。');
    if (P.pregnant) n.push('🤰 孕期 / 哺乳期用药前务必咨询医生，以下药物已按孕期安全标注。');
    if (has(ch, '高血压')) n.push('❤️ 高血压：避免含伪麻黄碱的复方感冒药（部分"日夜片"等），每日盐 <5g。');
    if (has(ch, '糖尿病')) n.push('🩸 糖尿病：颗粒剂、糖浆请选无糖型，食疗方可去糖。');
    return n;
  };
  YX.foodWarn = function (name, P) {
    P = P || {};
    var al = P.allergy || [], ch = P.chronic || [];
    if (has(al, '海鲜') && /海鲜|虾|蟹|贝|蛤蜊/.test(name)) return '你对海鲜过敏';
    if (has(al, '芒果') && /芒果/.test(name)) return '你对芒果过敏';
    if (has(ch, '痛风') && /肝|内脏|海鲜|虾|蟹|贝|蛤蜊|浓汤|鱼头|香菇|菌|羊肉|排骨|鸭血/.test(name)) return '痛风人群慎食（嘌呤较高）';
    if (has(ch, '糖尿病') && /红糖|冰糖|蜂蜜|甘蔗|荔枝|桂圆|红枣|榴莲/.test(name)) return '糖尿病慎用 / 少量';
    if (has(ch, '肾病') && /香蕉|橙|猕猴桃|土豆|红枣/.test(name)) return '肾病注意高钾';
    if (has(ch, '高血压') && /咸|腌|虾皮/.test(name)) return '高血压注意控盐';
    return null;
  };

  /* ---------- 食物图标：取最长匹配 ---------- */
  YX.emojiFor = function (name) {
    var best = '', e = '🥗';
    YX.FOOD_EMOJI.forEach(function (p) {
      if (p[0].length > best.length && name.indexOf(p[0]) !== -1) { best = p[0]; e = p[1]; }
    });
    return e;
  };
})(typeof window !== 'undefined' ? window : globalThis);

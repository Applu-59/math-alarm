/*
 * math.js — 数学問題の自動生成と採点
 *
 * 方針:
 *  - 答えは「数値」で採点する（記号採点は誤判定が多いため）。
 *  - 生成時に必ず答えが「人が解けて、数値で表せる」ように係数を作る。
 *  - 誤差許容(ε)を設け、小数答えにも対応。
 *
 * 公開API:
 *  MathProblems.generate(type)  -> { statement, answer, help, raw }
 *    type: 'integral' | 'ode' | 'mixed'
 *  MathProblems.check(problem, userText) -> true/false
 */
(function (global) {
  'use strict';

  // ---- ユーティリティ -------------------------------------------------
  function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }
  function nonZero(min, max) {
    let v = 0;
    while (v === 0) v = randInt(min, max);
    return v;
  }
  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  // 分数を既約表示する（説明用）
  function gcd(a, b) {
    a = Math.abs(a); b = Math.abs(b);
    while (b) { [a, b] = [b, a % b]; }
    return a || 1;
  }

  // ---- 定積分の問題 ---------------------------------------------------
  // 多項式 ∫_a^b (sum c_k x^k) dx を出題。答えは厳密に計算できる。
  function genIntegralPolynomial() {
    const degree = randInt(1, 3);
    const coeffs = [];
    for (let k = 0; k <= degree; k++) {
      // 最高次は0にしない
      coeffs.push(k === degree ? nonZero(-4, 5) : randInt(-4, 5));
    }
    const a = randInt(-2, 1);
    const b = a + randInt(1, 3); // b > a を保証

    // 原始関数 F(x) = sum c_k/(k+1) x^(k+1) を評価
    function F(x) {
      let s = 0;
      for (let k = 0; k <= degree; k++) {
        s += (coeffs[k] / (k + 1)) * Math.pow(x, k + 1);
      }
      return s;
    }
    const answer = F(b) - F(a);

    const poly = polyToString(coeffs);
    const statement =
      `∫ from ${a} to ${b} of ( ${poly} ) dx = ?`;

    return {
      statement,
      tex: `\\int_{${a}}^{${b}} \\left( ${polyToTex(coeffs)} \\right)\\, dx = \\;?`,
      answer,
      help:
        '多項式の定積分です。各項 c·xⁿ を c/(n+1)·x^(n+1) に積分し、' +
        `上端 ${b} と下端 ${a} を代入して差をとります。答えは分数になることがあるので小数で入力してください（例: 1/3 → 0.3333、誤差±0.01まで許容）。`,
      raw: { kind: 'integral-poly', coeffs, a, b },
    };
  }

  // ∫_0^? sin / cos / exp などの基本定積分（入試レベル）
  function genIntegralElementary() {
    const variants = [
      () => {
        // ∫_0^(π/2) sin(x) dx = 1,  一般化: ∫_0^(kπ/2) ...は難しくなるので固定端
        const n = randInt(1, 2); // ∫_0^(nπ) sin? など避け、きれいな端に
        // ∫_0^(π) sin(x) dx = 2 を係数倍
        const c = nonZero(1, 4);
        const answer = c * 2;
        return {
          statement: `∫ from 0 to π of ( ${c}·sin(x) ) dx = ?`,
          tex: `\\int_{0}^{\\pi} ${c}\\sin x \\, dx = \\;?`,
          answer,
          help: '∫ sin x dx = -cos x。0 から π では (-cos π)-(-cos 0)=1-(-1)=2。係数を掛けます。',
          raw: { kind: 'integral-sin' },
        };
      },
      () => {
        // ∫_0^(π/2) cos(x) dx = 1
        const c = nonZero(1, 4);
        const answer = c * 1;
        return {
          statement: `∫ from 0 to π/2 of ( ${c}·cos(x) ) dx = ?`,
          tex: `\\int_{0}^{\\pi/2} ${c}\\cos x \\, dx = \\;?`,
          answer,
          help: '∫ cos x dx = sin x。0 から π/2 では sin(π/2)-sin(0)=1。係数を掛けます。',
          raw: { kind: 'integral-cos' },
        };
      },
      () => {
        // ∫_0^1 e^(kx) dx = (e^k - 1)/k
        const k = nonZero(1, 3);
        const answer = (Math.exp(k) - 1) / k;
        return {
          statement: `∫ from 0 to 1 of ( e^(${k}x) ) dx = ?`,
          tex: `\\int_{0}^{1} e^{${k}x} \\, dx = \\;?`,
          answer,
          help: '∫ e^(kx) dx = e^(kx)/k。0から1で (e^k − 1)/k。小数で入力してください（誤差±0.01）。',
          raw: { kind: 'integral-exp' },
        };
      },
      () => {
        // ∫_1^b (1/x) dx = ln b
        const b = pick([2, 3, 4, 5]);
        const answer = Math.log(b);
        return {
          statement: `∫ from 1 to ${b} of ( 1/x ) dx = ?`,
          tex: `\\int_{1}^{${b}} \\frac{1}{x} \\, dx = \\;?`,
          answer,
          help: '∫ 1/x dx = ln|x|。1 から b では ln b。小数で入力してください（誤差±0.01）。',
          raw: { kind: 'integral-ln' },
        };
      },
    ];
    return pick(variants)();
  }

  function genIntegral() {
    // 70% 多項式、30% 初等関数
    return Math.random() < 0.6 ? genIntegralPolynomial() : genIntegralElementary();
  }

  // ---- 微分方程式の問題 -----------------------------------------------
  // 解いた上で「ある点での値」を数値で答えさせる。
  function genODE() {
    const variants = [
      // 1階線形・変数分離: y' = k y, y(0)=y0  ->  y(t)=y0 e^(kt)。y(t1)を問う
      () => {
        const k = nonZero(-2, 2);
        const y0 = nonZero(1, 5);
        const t1 = randInt(1, 2);
        const answer = y0 * Math.exp(k * t1);
        return {
          statement:
            `微分方程式 y' = ${k}·y, 初期条件 y(0) = ${y0}。\n` +
            `このとき y(${t1}) の値は？`,
          tex:
            `y' = ${texCoef(k)}y,\\quad y(0) = ${y0} \\\\[4pt] ` +
            `y(${t1}) = \\;?`,
          answer,
          help:
            '変数分離で y = C·e^(kt)。初期条件から C=y0。' +
            `よって y(t)=y0·e^(kt)。t=${t1} を代入。小数で入力（誤差±0.01）。`,
          raw: { kind: 'ode-exp', k, y0, t1 },
        };
      },
      // y' = a,  y(0)=y0 (最も易しい) : y(t)=y0+a t
      () => {
        const a = nonZero(-4, 5);
        const y0 = randInt(-3, 5);
        const t1 = randInt(1, 4);
        const answer = y0 + a * t1;
        return {
          statement:
            `微分方程式 y' = ${a}, 初期条件 y(0) = ${y0}。\n` +
            `このとき y(${t1}) の値は？`,
          tex:
            `y' = ${a},\\quad y(0) = ${y0} \\\\[4pt] ` +
            `y(${t1}) = \\;?`,
          answer,
          help: `y' が定数 a なので y = y0 + a·t。t=${t1} を代入。答えは整数です。`,
          raw: { kind: 'ode-const', a, y0, t1 },
        };
      },
      // 2階定数係数（実二重でない相異実根）: y'' - (r1+r2) y' + r1 r2 y = 0
      // 一般解 y=A e^(r1 t)+B e^(r2 t)。y(0),y'(0)から定数決定、y(t1)を問う。
      () => {
        let r1 = nonZero(-2, 2);
        let r2 = nonZero(-2, 2);
        while (r2 === r1) r2 = nonZero(-2, 2); // 相異実根
        const sum = r1 + r2;
        const prod = r1 * r2;
        const y0 = randInt(1, 3);
        const yp0 = randInt(-2, 3);
        // A + B = y0 ;  A r1 + B r2 = yp0
        const A = (yp0 - y0 * r2) / (r1 - r2);
        const B = y0 - A;
        const t1 = 1;
        const answer = A * Math.exp(r1 * t1) + B * Math.exp(r2 * t1);
        const coef = (v) => (Math.abs(v) === 1 ? '' : `${Math.abs(v)}·`);
        const eqMid = sum === 0 ? '' : `${sgn(-sum)}${coef(sum)}y'`;
        const eqEnd = prod === 0 ? '' : `${sgn(prod)}${coef(prod)}y`;
        // TeX 版の方程式（-sum が y' の係数、prod が y の係数）
        const texMid = sum === 0 ? '' : ` ${texTerm(-sum, "y'")}`;
        const texEnd = prod === 0 ? '' : ` ${texTerm(prod, 'y')}`;
        return {
          statement:
            `微分方程式 y'' ${eqMid} ${eqEnd} = 0,\n` +
            `初期条件 y(0) = ${y0}, y'(0) = ${yp0}。\n` +
            `このとき y(1) の値は？`,
          tex:
            `y'' ${texMid} ${texEnd} = 0 \\\\[4pt] ` +
            `y(0) = ${y0},\\; y'(0) = ${yp0} \\\\[4pt] ` +
            `y(1) = \\;?`,
          answer,
          help:
            `特性方程式 r² ${sgn(-sum)}${coef(sum)}r ${sgn(prod)}${coef(prod)} = 0 の解は r=${r1}, ${r2}。` +
            ' 一般解 y=A·e^(r1 t)+B·e^(r2 t) を初期条件で決め、t=1 を代入。小数で入力（誤差±0.01）。',
          raw: { kind: 'ode-2nd', r1, r2, y0, yp0, t1 },
        };
      },
    ];
    return pick(variants)();
  }

  // ---- 文字列整形 -----------------------------------------------------
  function sgn(v) {
    return v >= 0 ? '+ ' : '− ';
  }

  // ---- TeX 整形 -------------------------------------------------------
  // 係数付き変数（先頭項用）: 2 -> "2", 1 -> "", -1 -> "-"
  function texCoef(v) {
    if (v === 1) return '';
    if (v === -1) return '-';
    return String(v);
  }
  // 符号付きの項（2項目以降用）: (coef, varStr) -> "+ 2y" / "- y" など
  function texTerm(coef, varStr) {
    const sign = coef >= 0 ? '+' : '-';
    const a = Math.abs(coef);
    const body = a === 1 ? varStr : `${a}${varStr}`;
    return `${sign} ${body}`;
  }
  // 多項式を TeX に（coeffs[k] は x^k の係数）
  function polyToTex(coeffs) {
    let out = '';
    let first = true;
    for (let k = coeffs.length - 1; k >= 0; k--) {
      const c = coeffs[k];
      if (c === 0) continue;
      const a = Math.abs(c);
      let base;
      if (k === 0) base = `${a}`;
      else if (k === 1) base = `${a === 1 ? '' : a}x`;
      else base = `${a === 1 ? '' : a}x^{${k}}`;
      if (first) {
        out = (c < 0 ? '-' : '') + base;
        first = false;
      } else {
        out += (c < 0 ? ' - ' : ' + ') + base;
      }
    }
    return out === '' ? '0' : out;
  }
  function polyToString(coeffs) {
    // coeffs[k] は x^k の係数
    const terms = [];
    for (let k = coeffs.length - 1; k >= 0; k--) {
      const c = coeffs[k];
      if (c === 0) continue;
      let term;
      const ac = Math.abs(c);
      if (k === 0) term = `${ac}`;
      else if (k === 1) term = `${ac === 1 ? '' : ac}x`;
      else term = `${ac === 1 ? '' : ac}x^${k}`;
      terms.push({ sign: c < 0 ? '−' : '+', term });
    }
    if (terms.length === 0) return '0';
    let out = (terms[0].sign === '−' ? '−' : '') + terms[0].term;
    for (let i = 1; i < terms.length; i++) {
      out += ` ${terms[i].sign} ${terms[i].term}`;
    }
    return out;
  }

  // ---- 公開メソッド ---------------------------------------------------
  function generate(type) {
    let t = type;
    if (t === 'mixed') t = Math.random() < 0.5 ? 'integral' : 'ode';
    const p = t === 'ode' ? genODE() : genIntegral();
    // 浮動小数点のゴミを掃除（例: 2.22e-16 を 0 に）
    const r = Math.round(p.answer);
    if (Math.abs(p.answer - r) < 1e-9) p.answer = r;
    return p;
  }

  function check(problem, userText) {
    if (!problem) return false;
    const parsed = parseUserNumber(userText);
    if (parsed === null) return false;
    const eps = chooseEpsilon(problem.answer);
    return Math.abs(parsed - problem.answer) <= eps;
  }

  // 整数答えは厳しく、小数答えは少し緩く
  function chooseEpsilon(answer) {
    const isIntAnswer = Math.abs(answer - Math.round(answer)) < 1e-9;
    return isIntAnswer ? 1e-6 : 0.01;
  }

  // "1/3", "-2.5", "3.14" などを数値化。分数も許可。
  function parseUserNumber(text) {
    if (text == null) return null;
    let s = String(text).trim();
    if (s === '') return null;
    // 全角をざっくり半角へ
    s = s.replace(/[０-９．－／]/g, (ch) =>
      ({ '０':'0','１':'1','２':'2','３':'3','４':'4','５':'5','６':'6','７':'7','８':'8','９':'9','．':'.','－':'-','／':'/' }[ch])
    );
    s = s.replace(/\s+/g, '');
    // 分数 a/b
    const frac = s.match(/^(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/);
    if (frac) {
      const num = parseFloat(frac[1]);
      const den = parseFloat(frac[2]);
      if (den === 0) return null;
      return num / den;
    }
    const num = s.match(/^-?\d+(?:\.\d+)?$/);
    if (num) return parseFloat(s);
    return null;
  }

  global.MathProblems = { generate, check, _parse: parseUserNumber };
})(window);

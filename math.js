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
  // 多項式 ∫_a^b (sum c_k x^k) dx を出題。
  // 答えが「整数」になる係数・区間だけを採用する（汚い小数を出さない方針）。
  function genIntegralPolynomial() {
    let coeffs, a, b, answer;
    for (let tries = 0; tries < 200; tries++) {
      const degree = randInt(1, 3);
      coeffs = [];
      for (let k = 0; k <= degree; k++) {
        coeffs.push(k === degree ? nonZero(-4, 5) : randInt(-4, 5));
      }
      a = randInt(-2, 1);
      b = a + randInt(1, 3); // b > a を保証

      // 原始関数 F(x) = sum c_k/(k+1) x^(k+1) を評価
      const F = (x) => {
        let s = 0;
        for (let k = 0; k <= coeffs.length - 1; k++) {
          s += (coeffs[k] / (k + 1)) * Math.pow(x, k + 1);
        }
        return s;
      };
      answer = F(b) - F(a);
      // 整数答えのみ採用（丸め誤差を考慮）
      if (Math.abs(answer - Math.round(answer)) < 1e-9) {
        answer = Math.round(answer);
        break;
      }
    }

    const poly = polyToString(coeffs);
    const statement =
      `∫ from ${a} to ${b} of ( ${poly} ) dx = ?`;

    return {
      statement,
      tex: `\\int_{${a}}^{${b}} \\left( ${polyToTex(coeffs)} \\right)\\, dx = \\;?`,
      answer,
      help:
        '多項式の定積分です。各項 c·xⁿ を c/(n+1)·x^(n+1) に積分し、' +
        `上端 ${b} と下端 ${a} を代入して差をとります。答えは整数になります。`,
      raw: { kind: 'integral-poly', coeffs, a, b },
    };
  }

  // 三角関数の基本定積分。答えが「整数」になる端だけを使う方針。
  // （e や ln の積分は答えが無理数になるため出題しない）
  function genIntegralElementary() {
    const variants = [
      () => {
        // ∫_0^π c·sin(x) dx = c·[-cos x]_0^π = c·(1-(-1)) = 2c
        const c = nonZero(1, 4);
        return {
          statement: `∫ from 0 to π of ( ${c}·sin(x) ) dx = ?`,
          tex: `\\int_{0}^{\\pi} ${c === 1 ? '' : c}\\sin x \\, dx = \\;?`,
          answer: 2 * c,
          help: '∫ sin x dx = −cos x。0 から π では (−cos π)−(−cos 0)=1−(−1)=2。係数を掛けると答えは整数です。',
          raw: { kind: 'integral-sin' },
        };
      },
      () => {
        // ∫_0^(π/2) c·cos(x) dx = c·[sin x]_0^(π/2) = c·1 = c
        const c = nonZero(1, 4);
        return {
          statement: `∫ from 0 to π/2 of ( ${c}·cos(x) ) dx = ?`,
          tex: `\\int_{0}^{\\pi/2} ${c === 1 ? '' : c}\\cos x \\, dx = \\;?`,
          answer: c,
          help: '∫ cos x dx = sin x。0 から π/2 では sin(π/2)−sin(0)=1。係数を掛けると答えは整数です。',
          raw: { kind: 'integral-cos' },
        };
      },
      () => {
        // ∫_0^(2π) c·sin(x) dx = 0  （1周期ぶんで打ち消す）
        const c = nonZero(1, 4);
        return {
          statement: `∫ from 0 to 2π of ( ${c}·sin(x) ) dx = ?`,
          tex: `\\int_{0}^{2\\pi} ${c === 1 ? '' : c}\\sin x \\, dx = \\;?`,
          answer: 0,
          help: '∫ sin x dx = −cos x。0 から 2π では −cos(2π)−(−cos 0)=−1−(−1)=0。1周期ぶんなので答えは 0 です。',
          raw: { kind: 'integral-sin0' },
        };
      },
    ];
    return pick(variants)();
  }

  function genIntegral() {
    // 55% 多項式、45% 三角関数
    return Math.random() < 0.55 ? genIntegralPolynomial() : genIntegralElementary();
  }

  // ---- 微分方程式の問題 -----------------------------------------------
  // 解いた上で「ある点での値」を数値で答えさせる。
  function genODE() {
    // いずれも「答えが整数」になる微分方程式だけを出題する。
    // （指数関数 e^(kt) を含む解は無理数になるため出題しない）
    const variants = [
      // 1) y' = a, y(0)=y0  ->  y(t)=y0 + a·t（答えは整数）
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
          help: `y' が定数 ${a} なので y = y0 + ${a}·t。t=${t1} を代入すると整数になります。`,
          raw: { kind: 'ode-const', a, y0, t1 },
        };
      },
      // 2) y' = 2a·t, y(0)=y0  ->  y(t)=y0 + a·t²（答えは整数）
      () => {
        const a = nonZero(-3, 3);
        const y0 = randInt(-3, 5);
        const t1 = randInt(1, 3);
        const slope = 2 * a; // y' の係数
        const answer = y0 + a * t1 * t1;
        return {
          statement:
            `微分方程式 y' = ${slope}·t, 初期条件 y(0) = ${y0}。\n` +
            `このとき y(${t1}) の値は？`,
          tex:
            `y' = ${slope}t,\\quad y(0) = ${y0} \\\\[4pt] ` +
            `y(${t1}) = \\;?`,
          answer,
          help:
            `右辺を積分すると y = y0 + (${slope}/2)·t² = y0 + ${a}·t²。` +
            `t=${t1} を代入すると整数になります。`,
          raw: { kind: 'ode-linear-t', slope, y0, t1 },
        };
      },
      // 3) y'' = c（定数）, y(0)=y0, y'(0)=yp0  ->  y(t)=y0 + yp0·t + (c/2)·t²
      //    c を偶数にして t=t1 で整数になるよう調整
      () => {
        const half = nonZero(-2, 2); // c/2
        const c = 2 * half;
        const y0 = randInt(-2, 4);
        const yp0 = randInt(-3, 4);
        const t1 = randInt(1, 3);
        const answer = y0 + yp0 * t1 + half * t1 * t1;
        return {
          statement:
            `微分方程式 y'' = ${c},\n` +
            `初期条件 y(0) = ${y0}, y'(0) = ${yp0}。\n` +
            `このとき y(${t1}) の値は？`,
          tex:
            `y'' = ${c} \\\\[4pt] ` +
            `y(0) = ${y0},\\; y'(0) = ${yp0} \\\\[4pt] ` +
            `y(${t1}) = \\;?`,
          answer,
          help:
            `2回積分して y = y0 + y'(0)·t + (${c}/2)·t² = ${y0} + ${yp0}·t + ${half}·t²。` +
            `t=${t1} を代入すると整数になります。`,
          raw: { kind: 'ode-2nd-const', c, y0, yp0, t1 },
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

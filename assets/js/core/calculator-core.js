/**
 * Pure scientific calculator parser and evaluator functions.
 */

/** Find matching closing parenthesis index starting from an opening `'('`. */
export function findMatchingCloseParen(str, openIdx) {
  let depth = 1;
  for (let i = openIdx + 1; i < str.length; i++) {
    if (str[i] === '(') depth++;
    else if (str[i] === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Find matching opening parenthesis index scanning backwards from `')'`. */
export function findMatchingOpenParen(str, closeIdx) {
  let depth = 1;
  for (let i = closeIdx - 1; i >= 0; i--) {
    if (str[i] === ')') depth++;
    else if (str[i] === '(') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Snap floating-point trigonometric noise near zero (`|x| < 1e-12`) cleanly to `0`. */
export function snapTrigZero(val) {
  return Math.abs(val) < 1e-12 ? 0 : val;
}

/** Wrap unary +/- immediately preceding exponentiation (e.g. `-2**2` -> `-(2**2)`). */
function wrapUnaryExponent(expr) {
  let s = expr;
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '+' || ch === '-') {
      let prev = i - 1;
      while (prev >= 0 && /\s/.test(s[prev])) prev--;
      const isUnary = prev < 0 || '(+-*/,'.includes(s[prev]);
      if (isUnary) {
        let j = i + 1;
        while (j < s.length && /\s/.test(s[j])) j++;
        let opEnd = -1;
        if (s[j] === '(') {
          const close = findMatchingCloseParen(s, j);
          if (close !== -1) opEnd = close + 1;
        } else {
          const numMatch = s.slice(j).match(/^(?:Infinity|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)/i);
          if (numMatch) opEnd = j + numMatch[0].length;
        }
        if (opEnd !== -1) {
          let afterOp = opEnd;
          while (afterOp < s.length && /\s/.test(s[afterOp])) afterOp++;
          if (s.slice(afterOp, afterOp + 2) === '**') {
            let expEnd = afterOp + 2;
            while (true) {
              while (expEnd < s.length && /\s/.test(s[expEnd])) expEnd++;
              if (s[expEnd] === '+' || s[expEnd] === '-') expEnd++;
              while (expEnd < s.length && /\s/.test(s[expEnd])) expEnd++;
              if (s[expEnd] === '(') {
                const closeExp = findMatchingCloseParen(s, expEnd);
                if (closeExp === -1) break;
                expEnd = closeExp + 1;
              } else {
                const expNum = s.slice(expEnd).match(/^(?:Infinity|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)/i);
                if (!expNum) break;
                expEnd += expNum[0].length;
              }
              let nextOp = expEnd;
              while (nextOp < s.length && /\s/.test(s[nextOp])) nextOp++;
              if (s.slice(nextOp, nextOp + 2) === '**') {
                expEnd = nextOp + 2;
                continue;
              }
              break;
            }
            s = s.slice(0, j) + '(' + wrapUnaryExponent(s.slice(j, expEnd)) + ')' + s.slice(expEnd);
            i += 1;
            continue;
          }
        }
      }
    }
    i++;
  }
  return s;
}

/** Evaluate a stripped numeric arithmetic expression safely without arbitrary identifiers. */
export function evaluateSafeArithmetic(expr) {
  const clean = String(expr || '').trim();
  if (!clean) return { error: null, value: NaN };
  const stripped = clean
    .replace(/\b(?:Infinity|NaN)\b/g, '')
    .replace(/(?:\d|\.)e[+-]?\d+/gi, '');
  if (/[a-zA-Z_$]/.test(stripped)) {
    return { error: null, value: NaN };
  }
  const safeExpr = wrapUnaryExponent(clean);
  const val = Function('"use strict"; return (' + safeExpr + ')')();
  return { error: null, value: val };
}

/** Check parenthesis/bracket balance: 0 = extra closer, 1 = unclosed opener, 2 = balanced. */
export function checkBalancedParentheses(str) {
  const stack = [];
  const map = { '(': ')', '[': ']', '{': '}' };
  for (let i = 0; i < str.length; i++) {
    if (str[i] === '(' || str[i] === '{' || str[i] === '[') {
      stack.push(str[i]);
    } else if (str[i] === ')' || str[i] === '}' || str[i] === ']') {
      const last = stack.pop();
      if (str[i] !== map[last]) return 0;
    }
  }
  if (stack.length !== 0) return 1;
  return 2;
}

function extractPostfixNumberStart(expr, endExclusive) {
  let idx = endExclusive - 1;
  if (idx < 0 || !/[0-9.]/.test(expr[idx])) return -1;
  while (idx >= 0 && /[0-9.]/.test(expr[idx])) idx--;
  if (
    idx >= 2 &&
    (expr[idx] === '+' || expr[idx] === '-') &&
    (expr[idx - 1] === 'e' || expr[idx - 1] === 'E') &&
    /[0-9.]/.test(expr[idx - 2])
  ) {
    idx -= 2;
    while (idx >= 0 && /[0-9.]/.test(expr[idx])) idx--;
  } else if (idx >= 1 && (expr[idx] === 'e' || expr[idx] === 'E') && /[0-9.]/.test(expr[idx - 1])) {
    idx -= 1;
    while (idx >= 0 && /[0-9.]/.test(expr[idx])) idx--;
  }
  return idx + 1;
}

/** Recursively evaluate encoded scientific calculator expressions (factorials, percentages, trig in degrees, logs, sqrt, abs). */
export function evalExpressionRecursive(rawExpr) {
  let expr = String(rawExpr || '').trim();
  if (!expr) throw new SyntaxError('Empty expression');

  const fnDefs = [
    { token: '√', fn: (n) => Math.pow(n, 0.5) },
    { token: 'sss', fn: (n) => snapTrigZero(Math.sin((n / 180) * Math.PI)) },
    { token: 'ccc', fn: (n) => snapTrigZero(Math.cos((n / 180) * Math.PI)) },
    { token: 'ttt', fn: (n) => (n % 90 === 0 && n % 180 !== 0 ? Infinity : snapTrigZero(Math.tan((n / 180) * Math.PI))) },
    { token: 'lll', fn: (n) => Math.log10(n) },
    { token: 'jj', fn: (n) => Math.log(n) },
    { token: 'aaa', fn: (n) => Math.abs(n), requireParen: true },
  ];

  for (let f = 0; f < fnDefs.length; f++) {
    const def = fnDefs[f];
    while (true) {
      const pos = expr.indexOf(def.token);
      if (pos === -1) break;
      const argStart = pos + def.token.length;
      let argVal;
      let endIdx;

      if (expr[argStart] === '(') {
        const closeIdx = findMatchingCloseParen(expr, argStart);
        if (closeIdx === -1) throw new SyntaxError('Unclosed parenthesis');
        endIdx = closeIdx + 1;
        argVal = evalExpressionRecursive(expr.slice(argStart + 1, closeIdx));
      } else if (def.requireParen) {
        return { calcError: 'Please add parenthesis after abs' };
      } else {
        let scan = argStart;
        if (expr[scan] === '-') scan++;
        while (scan < expr.length && /[0-9.]/.test(expr[scan])) scan++;
        if (scan === argStart) throw new SyntaxError('Missing function argument');
        endIdx = scan;
        argVal = Number(expr.slice(argStart, endIdx));
      }

      if (argVal && typeof argVal === 'object' && argVal.calcError) {
        return argVal;
      }
      const computed = def.fn(argVal);
      expr = expr.slice(0, pos) + '(' + String(computed) + ')' + expr.slice(endIdx);
    }
  }

  while (true) {
    const exclIdx = expr.indexOf('!');
    const pctIdx = expr.indexOf('%');
    if (exclIdx === -1 && pctIdx === -1) break;
    const isPct = pctIdx !== -1 && (exclIdx === -1 || pctIdx < exclIdx);
    const opIdx = isPct ? pctIdx : exclIdx;
    const opSym = isPct ? '%' : '!';
    if (opIdx === 0) throw new SyntaxError(`Missing operand before ${opSym}`);

    let operandVal;
    let replaceStart;
    if (expr[opIdx - 1] === ')') {
      const openIdx = findMatchingOpenParen(expr, opIdx - 1);
      if (openIdx === -1) throw new SyntaxError('Mismatched parenthesis');
      replaceStart = openIdx;
      operandVal = evalExpressionRecursive(expr.slice(openIdx + 1, opIdx - 1));
    } else {
      replaceStart = extractPostfixNumberStart(expr, opIdx);
      if (replaceStart === -1) throw new SyntaxError(`Missing operand before ${opSym}`);
      const numStr = expr.slice(replaceStart, opIdx);
      if (!numStr || numStr === '.') throw new SyntaxError(`Missing operand before ${opSym}`);
      operandVal = Number(numStr);
      if (Number.isNaN(operandVal)) throw new SyntaxError(`Invalid operand before ${opSym}`);
    }

    if (operandVal && typeof operandVal === 'object' && operandVal.calcError) {
      return operandVal;
    }

    let computedStr;
    if (isPct) {
      computedStr = String(operandVal / 100);
    } else {
      if (typeof operandVal !== 'number' || !Number.isInteger(operandVal) || operandVal < 0) {
        return { calcError: 'Factorial function is defined for non-negative integers.' };
      }
      let fact = 1;
      if (operandVal > 170) {
        fact = Infinity;
      } else {
        for (let j = 2; j <= operandVal; j++) fact *= j;
      }
      computedStr = String(fact);
    }
    expr = expr.slice(0, replaceStart) + '(' + computedStr + ')' + expr.slice(opIdx + 1);
  }

  const res = evaluateSafeArithmetic(expr);
  if (res && typeof res === 'object' && res.calcError) return res;
  return res.value;
}

/** Normalize final numeric calculator result to precision 12 with `-0` mapped to `0`. */
export function formatCalcNumber(y) {
  if (!Number.isFinite(y)) return y;
  return Object.is(y, -0) ? 0 : parseFloat(y.toPrecision(12));
}

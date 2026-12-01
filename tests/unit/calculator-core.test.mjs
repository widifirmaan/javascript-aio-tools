import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  findMatchingCloseParen,
  findMatchingOpenParen,
  snapTrigZero,
  evaluateSafeArithmetic,
  evalExpressionRecursive,
  checkBalancedParentheses,
  formatCalcNumber,
} from '../../assets/js/core/calculator-core.js';

describe('Scientific Calculator Core (calculator-core.js)', () => {
  it('matches nested opening and closing parentheses cleanly', () => {
    const sample = 'sss((30+60)*(1))';
    assert.equal(findMatchingCloseParen(sample, 3), sample.length - 1);
    assert.equal(findMatchingCloseParen('(unclosed', 0), -1);
    assert.equal(findMatchingOpenParen(sample, sample.length - 1), 3);
    assert.equal(findMatchingOpenParen('extra)', 5), -1);
  });

  it('validates balanced parentheses state codes', () => {
    assert.equal(checkBalancedParentheses('(1+[2*{3}])'), 2);
    assert.equal(checkBalancedParentheses('((1+2)'), 1);
    assert.equal(checkBalancedParentheses('(1+2))'), 0);
  });

  it('evaluates arithmetic, operator precedence, and rejects arbitrary identifiers', () => {
    assert.equal(evaluateSafeArithmetic('2+3*4**2').value, 50);
    assert.equal(evaluateSafeArithmetic('1.5e2 + 50').value, 200);
    assert.equal(evaluateSafeArithmetic('1/0').value, Infinity);
    assert.ok(Number.isNaN(evaluateSafeArithmetic('').value));
    assert.ok(Number.isNaN(evaluateSafeArithmetic('process.exit(1)').value));
  });

  it('evaluates trigonometric functions in degrees and snaps near-zero float noise', () => {
    assert.equal(snapTrigZero(1e-16), 0);
    assert.equal(snapTrigZero(-1e-13), 0);
    assert.equal(snapTrigZero(0.5), 0.5);

    assert.equal(formatCalcNumber(evalExpressionRecursive('sss(30)')), 0.5);
    assert.equal(formatCalcNumber(evalExpressionRecursive('sss(180)')), 0);
    assert.equal(formatCalcNumber(evalExpressionRecursive('ccc(60)')), 0.5);
    assert.equal(formatCalcNumber(evalExpressionRecursive('ccc(90)')), 0);
    assert.equal(formatCalcNumber(evalExpressionRecursive('ttt(45)')), 1);
    assert.equal(evalExpressionRecursive('ttt(90)'), Infinity);
  });

  it('evaluates logs, roots, nested expressions, abs, and factorials', () => {
    assert.equal(evalExpressionRecursive('lll(1000)'), 3);
    assert.equal(formatCalcNumber(evalExpressionRecursive('jj(' + String(Math.E) + ')')), 1);
    assert.equal(evalExpressionRecursive('√(81)'), 9);
    assert.equal(evalExpressionRecursive('√(sss(30)*2+8)'), 3);
    assert.equal(evalExpressionRecursive('aaa(-42.5)'), 42.5);
    assert.deepEqual(evalExpressionRecursive('aaa5'), { calcError: 'Please add parenthesis after abs' });

    assert.equal(evalExpressionRecursive('0!'), 1);
    assert.equal(evalExpressionRecursive('5!'), 120);
    assert.equal(evalExpressionRecursive('(2+3)!'), 120);
    assert.equal(evalExpressionRecursive('171!'), Infinity);
    assert.deepEqual(evalExpressionRecursive('(-1)!'), {
      calcError: 'Factorial function is defined for non-negative integers.',
    });
    assert.deepEqual(evalExpressionRecursive('2.5!'), {
      calcError: 'Factorial function is defined for non-negative integers.',
    });
    assert.throws(() => evalExpressionRecursive('!'), SyntaxError);
    assert.throws(() => evalExpressionRecursive('sss(30'), SyntaxError);
  });

  it('normalizes negative zero and infinite results consistently', () => {
    assert.equal(formatCalcNumber(-0), 0);
    assert.equal(Object.is(formatCalcNumber(-0), -0), false);
    assert.equal(formatCalcNumber(0.1 + 0.2), 0.3);
    assert.equal(formatCalcNumber(Infinity), Infinity);
  });

  it('enforces unary minus precedence before exponentiation, postfix factorial on calls, postfix percentage precedence, and scientific notation binding', () => {
    assert.equal(evalExpressionRecursive('-2**2'), -4);
    assert.equal(evalExpressionRecursive('(-2)**2'), 4);
    assert.equal(evalExpressionRecursive('√(9)!'), 6);
    assert.equal(evalExpressionRecursive('aaa(-4)!'), 24);
    assert.equal(formatCalcNumber(evalExpressionRecursive('6/2e3')), 0.003);
    assert.equal(evalExpressionRecursive('√(16)+2*5!'), 244);
    assert.deepEqual(evalExpressionRecursive('10+(-1)!'), {
      calcError: 'Factorial function is defined for non-negative integers.',
    });
    assert.equal(evalExpressionRecursive('100/50%'), 200);
    assert.equal(formatCalcNumber(evalExpressionRecursive('2**50%')), formatCalcNumber(Math.SQRT2));
    assert.equal(evalExpressionRecursive('50%**2'), 0.25);
    assert.equal(evalExpressionRecursive('(1+1)%'), 0.02);
    assert.equal(evalExpressionRecursive('1e1!'), 3628800);
    assert.equal(evalExpressionRecursive('2.*3'), 6);
    assert.throws(() => evalExpressionRecursive('%'), SyntaxError);
    assert.equal(evalExpressionRecursive('-Infinity**2'), -Infinity);
    assert.equal(formatCalcNumber(evalExpressionRecursive('2**-2**2')), 0.0625);
    assert.equal(Number.isNaN(evalExpressionRecursive('lll(-1)')), true);
    assert.equal(Number.isNaN(evalExpressionRecursive('√(-4)')), true);
    assert.equal(evalExpressionRecursive('ttt(-90)'), Infinity);
    assert.equal(evalExpressionRecursive('ttt(270)'), Infinity);
    assert.equal(formatCalcNumber(evalExpressionRecursive('sss30')), 0.5);
    assert.equal(Number.isNaN(evaluateSafeArithmetic('2e').value), true);
  });
});

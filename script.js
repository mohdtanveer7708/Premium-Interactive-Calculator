'use strict';

(() => {
  const DIVISION_PRECISION = 10;
  const MAX_DISPLAY_DIGITS = 15;
  const MAX_EXPRESSION_LENGTH = 80;

  const OPERATORS = new Set(['+', '-', '*', '/']);
  const DISPLAY_SYMBOLS = {
    '+': ' + ',
    '-': ' \u2212 ',
    '*': ' \u00d7 ',
    '/': ' \u00f7 ',
  };

  class CalculatorError extends Error {
    constructor(message) {
      super(message);
      this.name = 'CalculatorError';
    }
  }

  /**
   * Normalizes a scaled BigInt decimal by stripping trailing fractional zeros.
   * @param {{ coeff: bigint, scale: number }} dec
   * @returns {{ coeff: bigint, scale: number }}
   */
  function normalizeDecimal(dec) {
    let { coeff, scale } = dec;
    if (coeff === 0n) {
      return { coeff: 0n, scale: 0 };
    }
    while (scale > 0 && coeff % 10n === 0n) {
      coeff /= 10n;
      scale -= 1;
    }
    return { coeff, scale };
  }

  /**
   * Parses a numeric string (decimal or scientific notation) into a scaled BigInt.
   * @param {string} raw
   * @returns {{ coeff: bigint, scale: number }}
   */
  function parseDecimal(raw) {
    const str = raw.trim();
    const match = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(str);
    if (!match) {
      throw new CalculatorError('Invalid number');
    }

    const sign = match[1] === '-' ? -1n : 1n;
    const intPart = match[2] || '';
    const fracPart = match[3] || match[4] || '';
    const exponent = match[5] ? Number.parseInt(match[5], 10) : 0;

    if (!Number.isFinite(exponent) || Math.abs(exponent) > 300) {
      throw new CalculatorError('Number too large');
    }

    const digits = `${intPart}${fracPart}`;
    let coeff = BigInt(digits) * sign;
    let scale = fracPart.length - exponent;

    if (scale < 0) {
      coeff *= 10n ** BigInt(-scale);
      scale = 0;
    }

    return normalizeDecimal({ coeff, scale });
  }

  function addDecimal(a, b) {
    const scale = Math.max(a.scale, b.scale);
    const coeffA = a.coeff * (10n ** BigInt(scale - a.scale));
    const coeffB = b.coeff * (10n ** BigInt(scale - b.scale));
    return normalizeDecimal({ coeff: coeffA + coeffB, scale });
  }

  function subDecimal(a, b) {
    return addDecimal(a, { coeff: -b.coeff, scale: b.scale });
  }

  function mulDecimal(a, b) {
    return normalizeDecimal({
      coeff: a.coeff * b.coeff,
      scale: a.scale + b.scale,
    });
  }

  function divDecimal(a, b) {
    if (b.coeff === 0n) {
      throw new CalculatorError('Cannot divide by zero');
    }

    const isNegative = (a.coeff < 0n) !== (b.coeff < 0n);
    const absA = a.coeff < 0n ? -a.coeff : a.coeff;
    const absB = b.coeff < 0n ? -b.coeff : b.coeff;

    const numerator = absA * (10n ** BigInt(b.scale + DIVISION_PRECISION));
    const denominator = absB * (10n ** BigInt(a.scale));

    let quotient = numerator / denominator;
    const remainder = numerator % denominator;

    if (remainder * 2n >= denominator) {
      quotient += 1n;
    }

    const signedQuotient = isNegative && quotient !== 0n ? -quotient : quotient;
    return normalizeDecimal({ coeff: signedQuotient, scale: DIVISION_PRECISION });
  }

  function roundDecimal(dec, maxScale) {
    if (dec.scale <= maxScale) {
      return normalizeDecimal(dec);
    }
    const dropDigits = dec.scale - maxScale;
    const divisor = 10n ** BigInt(dropDigits);
    const isNegative = dec.coeff < 0n;
    const absCoeff = isNegative ? -dec.coeff : dec.coeff;
    let rounded = absCoeff / divisor;
    const remainder = absCoeff % divisor;

    if (remainder * 2n >= divisor) {
      rounded += 1n;
    }

    const signed = isNegative && rounded !== 0n ? -rounded : rounded;
    return normalizeDecimal({ coeff: signed, scale: maxScale });
  }

  /**
   * Formats a scaled BigInt decimal for clean calculator display.
   * Switches to compact scientific notation only for very large or very tiny numbers.
   * @param {{ coeff: bigint, scale: number }} dec
   * @returns {string}
   */
  function formatDecimal(dec) {
    let normalized = normalizeDecimal(dec);
    if (normalized.coeff === 0n) {
      return '0';
    }

    let sign = normalized.coeff < 0n ? '-' : '';
    let digits = (normalized.coeff < 0n ? -normalized.coeff : normalized.coeff).toString();
    let intDigitsCount = digits.length - normalized.scale;

    if (intDigitsCount > 300) {
      throw new CalculatorError('Number too large');
    }

    if (intDigitsCount > MAX_DISPLAY_DIGITS || intDigitsCount < -9) {
      return formatScientific(sign, digits, normalized.scale);
    }

    if (normalized.scale > 12) {
      normalized = roundDecimal(normalized, 12);
      if (normalized.coeff === 0n) {
        return '0';
      }
      sign = normalized.coeff < 0n ? '-' : '';
      digits = (normalized.coeff < 0n ? -normalized.coeff : normalized.coeff).toString();
      intDigitsCount = digits.length - normalized.scale;
    }

    if (normalized.scale === 0) {
      return `${sign}${digits}`;
    }

    if (digits.length <= normalized.scale) {
      const padded = `${'0'.repeat(normalized.scale - digits.length)}${digits}`;
      return `${sign}0.${padded}`;
    }

    const splitIndex = digits.length - normalized.scale;
    return `${sign}${digits.slice(0, splitIndex)}.${digits.slice(splitIndex)}`;
  }

  function formatScientific(sign, digits, scale) {
    const trimmed = digits.replace(/0+$/, '');
    const exponent = digits.length - scale - 1;
    const mantissaRaw = trimmed.length > 1
      ? `${trimmed[0]}.${trimmed.slice(1, 10)}`
      : trimmed[0];
    const mantissa = mantissaRaw.includes('.')
      ? mantissaRaw.replace(/\.?0+$/, '')
      : mantissaRaw;
    const expSign = exponent >= 0 ? '+' : '';
    return `${sign}${mantissa}e${expSign}${exponent}`;
  }

  /**
   * Tokenizes a raw expression string without using eval().
   * @param {string} expr
   * @returns {Array<{ type: 'number' | 'operator', value: string }>}
   */
  function tokenize(expr) {
    const tokens = [];
    let index = 0;

    while (index < expr.length) {
      const char = expr[index];

      if (char === ' ') {
        index += 1;
        continue;
      }

      if (OPERATORS.has(char)) {
        tokens.push({ type: 'operator', value: char });
        index += 1;
        continue;
      }

      if (/\d|\./.test(char)) {
        const slice = expr.slice(index);
        const numMatch = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(slice);
        if (!numMatch) {
          throw new CalculatorError('Invalid expression');
        }
        tokens.push({ type: 'number', value: numMatch[0] });
        index += numMatch[0].length;
        continue;
      }

      throw new CalculatorError('Invalid expression');
    }

    return tokens;
  }

  /**
   * Evaluates a mathematical expression using a recursive descent parser
   * respecting standard operator precedence (* and / before + and -).
   * @param {string} expr
   * @returns {string}
   */
  function evaluateExpression(expr) {
    if (!expr || expr === '-') {
      throw new CalculatorError('Invalid expression');
    }

    const lastChar = expr[expr.length - 1];
    if (OPERATORS.has(lastChar)) {
      throw new CalculatorError('Incomplete expression');
    }

    const tokens = tokenize(expr);
    if (tokens.length === 0) {
      throw new CalculatorError('Invalid expression');
    }

    let cursor = 0;

    function peek() {
      return tokens[cursor] || null;
    }

    function consume() {
      const token = tokens[cursor];
      cursor += 1;
      return token;
    }

    function parseExpression() {
      let left = parseTerm();

      while (peek() && peek().type === 'operator' && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseTerm();
        left = op === '+' ? addDecimal(left, right) : subDecimal(left, right);
      }

      return left;
    }

    function parseTerm() {
      let left = parseFactor();

      while (peek() && peek().type === 'operator' && (peek().value === '*' || peek().value === '/')) {
        const op = consume().value;
        const right = parseFactor();
        left = op === '*' ? mulDecimal(left, right) : divDecimal(left, right);
      }

      return left;
    }

    function parseFactor() {
      const isLeadingToken = cursor === 0;
      const token = peek();
      if (!token) {
        throw new CalculatorError('Invalid expression');
      }

      if (isLeadingToken && token.type === 'operator' && token.value === '-') {
        consume();
        const factor = parseFactor();
        return { coeff: factor.coeff === 0n ? 0n : -factor.coeff, scale: factor.scale };
      }

      if (token.type === 'number') {
        consume();
        return parseDecimal(token.value);
      }

      throw new CalculatorError('Invalid expression');
    }

    const result = parseExpression();
    if (cursor !== tokens.length) {
      throw new CalculatorError('Invalid expression');
    }

    return formatDecimal(result);
  }

  /**
   * Formats an internal expression into readable display notation.
   * Preserves scientific notation signs (e.g. 1e+16) without extra spacing.
   * @param {string} expr
   * @returns {string}
   */
  function formatExpressionForDisplay(expr) {
    let formatted = '';
    for (let i = 0; i < expr.length; i += 1) {
      const ch = expr[i];
      const prev = i > 0 ? expr[i - 1] : '';

      if (ch === '-' && i === 0) {
        formatted += '\u2212';
      } else if ((ch === '+' || ch === '-') && (prev === 'e' || prev === 'E')) {
        formatted += ch;
      } else if (DISPLAY_SYMBOLS[ch]) {
        formatted += DISPLAY_SYMBOLS[ch];
      } else {
        formatted += ch;
      }
    }
    return formatted;
  }

  // Expose pure calculation engine in CommonJS/Node for automated testing if loaded outside browser
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      evaluateExpression,
      formatExpressionForDisplay,
      CalculatorError,
    };
  }

  // Stop here if running in a non-DOM environment (e.g., Node test runner)
  if (typeof document === 'undefined') {
    return;
  }

  // DOM Elements
  const expressionDisplay = document.getElementById('expression-display');
  const resultDisplay = document.getElementById('result-display');
  const keypad = document.querySelector('.calculator-keypad');

  // Calculator State
  const state = {
    expression: '0',
    lastExpression: '',
    errorMessage: null,
    justEvaluated: false,
  };

  /**
   * Extracts the current numeric operand segment being typed (after the last binary operator).
   */
  function getCurrentNumberSegment(expr) {
    for (let i = expr.length - 1; i >= 0; i -= 1) {
      const ch = expr[i];
      const prev = i > 0 ? expr[i - 1] : '';
      if (OPERATORS.has(ch) && prev !== 'e' && prev !== 'E') {
        return expr.slice(i + 1);
      }
    }
    return expr;
  }

  function appendDigit(digit) {
    if (state.errorMessage || state.justEvaluated) {
      state.expression = digit;
      state.lastExpression = '';
      state.errorMessage = null;
      state.justEvaluated = false;
      render();
      return;
    }

    if (state.expression.length >= MAX_EXPRESSION_LENGTH) {
      return;
    }

    const segment = getCurrentNumberSegment(state.expression);

    if (state.expression === '0') {
      state.expression = digit;
    } else if (segment === '0') {
      if (digit !== '0') {
        state.expression = `${state.expression.slice(0, -1)}${digit}`;
      }
    } else {
      state.expression += digit;
    }

    render();
  }

  function appendDecimal() {
    if (state.errorMessage || state.justEvaluated) {
      state.expression = '0.';
      state.lastExpression = '';
      state.errorMessage = null;
      state.justEvaluated = false;
      render();
      return;
    }

    if (state.expression.length >= MAX_EXPRESSION_LENGTH) {
      return;
    }

    const segment = getCurrentNumberSegment(state.expression);
    if (segment.includes('.')) {
      return;
    }

    if (segment === '') {
      state.expression += '0.';
    } else {
      state.expression += '.';
    }

    render();
  }

  function appendOperator(operator) {
    if (state.errorMessage) {
      return;
    }

    state.justEvaluated = false;
    state.lastExpression = '';

    if (state.expression === '0' && operator === '-') {
      state.expression = '-';
      render();
      return;
    }

    if (state.expression === '-') {
      if (operator !== '-') {
        state.expression = `0${operator}`;
        render();
      }
      return;
    }

    if (state.expression.length >= MAX_EXPRESSION_LENGTH) {
      return;
    }

    const lastChar = state.expression[state.expression.length - 1];
    if (OPERATORS.has(lastChar)) {
      state.expression = `${state.expression.slice(0, -1)}${operator}`;
    } else if (lastChar === '.') {
      state.expression = `${state.expression}0${operator}`;
    } else {
      state.expression += operator;
    }

    render();
  }

  function handleBackspace() {
    if (state.errorMessage) {
      state.errorMessage = null;
      render();
      return;
    }

    state.justEvaluated = false;
    state.lastExpression = '';

    if (state.expression.length <= 1 || /^-\d$/.test(state.expression) || /[eE]/.test(state.expression)) {
      state.expression = '0';
    } else {
      state.expression = state.expression.slice(0, -1);
    }

    render();
  }

  function handleClear() {
    state.expression = '0';
    state.lastExpression = '';
    state.errorMessage = null;
    state.justEvaluated = false;
    render();
  }

  function calculateResult() {
    if (state.errorMessage) {
      return;
    }

    const rawExpression = state.expression;

    try {
      const result = evaluateExpression(rawExpression);
      state.lastExpression = `${formatExpressionForDisplay(rawExpression)} =`;
      state.expression = result;
      state.errorMessage = null;
      state.justEvaluated = true;
    } catch (error) {
      state.errorMessage = error instanceof CalculatorError
        ? error.message
        : 'Invalid calculation';
      state.justEvaluated = false;
    }

    render();
  }

  function render() {
    if (state.errorMessage) {
      expressionDisplay.textContent = formatExpressionForDisplay(state.expression);
      expressionDisplay.classList.add('is-error-hint');

      resultDisplay.textContent = state.errorMessage;
      resultDisplay.className = 'display-main is-error';
      return;
    }

    expressionDisplay.textContent = state.lastExpression;
    expressionDisplay.classList.remove('is-error-hint');

    const formatted = formatExpressionForDisplay(state.expression);
    resultDisplay.textContent = formatted;
    resultDisplay.className = 'display-main';

    if (formatted.length > 16) {
      resultDisplay.classList.add('is-small');
    } else if (formatted.length > 11) {
      resultDisplay.classList.add('is-medium');
    }

    resultDisplay.scrollLeft = resultDisplay.scrollWidth;
  }

  function flashButton(key) {
    const button = keypad.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (!button) {
      return;
    }
    button.classList.add('is-active');
    window.setTimeout(() => {
      button.classList.remove('is-active');
    }, 140);
  }

  // Pointer / Click Event Delegation
  keypad.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || !keypad.contains(button)) {
      return;
    }

    if (event.detail > 0) {
      button.blur();
    }

    const { value, operator, action } = button.dataset;

    if (value !== undefined) {
      if (value === '.') {
        appendDecimal();
      } else {
        appendDigit(value);
      }
      return;
    }

    if (operator !== undefined) {
      appendOperator(operator);
      return;
    }

    if (action === 'clear') {
      handleClear();
    } else if (action === 'backspace') {
      handleBackspace();
    } else if (action === 'equals') {
      calculateResult();
    }
  });

  // Keyboard Support
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }

    const { key } = event;

    if (/^[0-9]$/.test(key)) {
      event.preventDefault();
      appendDigit(key);
      flashButton(key);
      return;
    }

    if (key === '.') {
      event.preventDefault();
      appendDecimal();
      flashButton('.');
      return;
    }

    if (OPERATORS.has(key)) {
      event.preventDefault();
      appendOperator(key);
      flashButton(key);
      return;
    }

    if (key === 'Enter' || key === '=') {
      event.preventDefault();
      if (document.activeElement && keypad.contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
        document.activeElement.blur();
      }
      calculateResult();
      flashButton('Enter');
      return;
    }

    if (key === 'Backspace') {
      event.preventDefault();
      handleBackspace();
      flashButton('Backspace');
      return;
    }

    if (key === 'Escape') {
      event.preventDefault();
      handleClear();
      flashButton('Escape');
    }
  });

  render();

  /**
   * Initializes the live 60fps ambient canvas animation (flowing aurora waves,
   * drifting luminous orbs, and subtle particle constellations) plus subtle 3D glass tilt.
   */
  function initLiveBackdropAndGlassEffects() {
    const canvas = document.getElementById('live-bg-canvas');
    const calculatorEl = document.querySelector('.calculator');
    if (!canvas || typeof canvas.getContext !== 'function') {
      return;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const prefersReducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hasFinePointer = typeof window.matchMedia === 'function'
      && window.matchMedia('(pointer: fine)').matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let pointerX = 0.5;
    let pointerY = 0.5;

    const orbs = [
      { bx: 0.22, by: 0.26, r: 280, speed: 0.00045, phase: 0.0, color: 'rgba(139, 92, 246, 0.32)' },
      { bx: 0.78, by: 0.30, r: 300, speed: 0.00038, phase: 2.1, color: 'rgba(59, 130, 246, 0.28)' },
      { bx: 0.50, by: 0.74, r: 260, speed: 0.00052, phase: 4.2, color: 'rgba(99, 102, 241, 0.26)' },
      { bx: 0.34, by: 0.55, r: 200, speed: 0.00060, phase: 1.3, color: 'rgba(56, 189, 248, 0.16)' },
    ];

    const particles = Array.from({ length: 42 }, (_, idx) => ({
      x: ((idx * 73) % 100) / 100,
      y: ((idx * 41) % 100) / 100,
      vx: ((idx % 2 === 0 ? 1 : -1) * (0.00004 + (idx % 5) * 0.000012)),
      vy: -(0.00007 + (idx % 7) * 0.000016),
      radius: 1.1 + (idx % 3) * 0.65,
      phase: idx * 0.7,
    }));

    function resizeCanvas() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawAuroraWaves(time) {
      const waveConfigs = [
        { baseY: 0.42, amp: 52, freq: 0.0032, speed: 0.0011, colorStart: 'rgba(124, 58, 237, 0.18)', colorEnd: 'rgba(59, 130, 246, 0.04)', thickness: 150 },
        { baseY: 0.56, amp: 64, freq: 0.0026, speed: -0.0009, colorStart: 'rgba(59, 130, 246, 0.16)', colorEnd: 'rgba(139, 92, 246, 0.03)', thickness: 170 },
        { baseY: 0.68, amp: 44, freq: 0.0038, speed: 0.0013, colorStart: 'rgba(56, 189, 248, 0.12)', colorEnd: 'rgba(99, 102, 241, 0.02)', thickness: 130 },
      ];

      waveConfigs.forEach((wave, index) => {
        const grad = ctx.createLinearGradient(0, height * wave.baseY - wave.thickness, width, height * wave.baseY + wave.thickness);
        grad.addColorStop(0, wave.colorEnd);
        grad.addColorStop(0.5, wave.colorStart);
        grad.addColorStop(1, wave.colorEnd);

        ctx.beginPath();
        const step = Math.max(24, Math.floor(width / 32));
        for (let x = 0; x <= width + step; x += step) {
          const offset = Math.sin(x * wave.freq + time * wave.speed + index * 1.4) * wave.amp
            + Math.cos(x * wave.freq * 0.5 - time * wave.speed * 0.7) * (wave.amp * 0.45);
          const y = height * wave.baseY + offset + (pointerY - 0.5) * 24;
          if (x === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.lineTo(width, height);
        ctx.lineTo(0, height);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      });
    }

    function drawOrbs(time) {
      const scaleFactor = Math.min(width, height) / 800;
      orbs.forEach((orb) => {
        const cx = (orb.bx + Math.sin(time * orb.speed + orb.phase) * 0.09 + (pointerX - 0.5) * 0.04) * width;
        const cy = (orb.by + Math.cos(time * orb.speed * 0.85 + orb.phase) * 0.09 + (pointerY - 0.5) * 0.04) * height;
        const radius = orb.r * Math.max(0.65, scaleFactor);

        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
        grad.addColorStop(0, orb.color);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    function drawParticles(time) {
      const coords = [];

      particles.forEach((p) => {
        if (!prefersReducedMotion) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.y < -0.04) p.y = 1.04;
          if (p.x < -0.04) p.x = 1.04;
          if (p.x > 1.04) p.x = -0.04;
        }

        const px = p.x * width + (pointerX - 0.5) * 18;
        const py = p.y * height + (pointerY - 0.5) * 18;
        const twinkle = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(time * 0.0022 + p.phase));

        coords.push({ x: px, y: py, alpha: twinkle });

        ctx.beginPath();
        ctx.arc(px, py, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(219, 234, 254, ${twinkle.toFixed(3)})`;
        ctx.fill();
      });

      // Subtle constellation lines between nearby particles
      const maxDist = 125;
      ctx.lineWidth = 0.7;
      for (let i = 0; i < coords.length; i += 1) {
        for (let j = i + 1; j < coords.length; j += 1) {
          const dx = coords[i].x - coords[j].x;
          const dy = coords[i].y - coords[j].y;
          const dist = Math.hypot(dx, dy);
          if (dist < maxDist) {
            const lineAlpha = (1 - dist / maxDist) * 0.13;
            ctx.strokeStyle = `rgba(165, 180, 252, ${lineAlpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(coords[i].x, coords[i].y);
            ctx.lineTo(coords[j].x, coords[j].y);
            ctx.stroke();
          }
        }
      }
    }

    function renderFrame(time) {
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = 'screen';
      drawOrbs(time);
      drawAuroraWaves(time);
      ctx.globalCompositeOperation = 'source-over';
      drawParticles(time);

      if (!prefersReducedMotion && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(renderFrame);
      }
    }

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    if (hasFinePointer && !prefersReducedMotion && calculatorEl) {
      document.addEventListener('pointermove', (event) => {
        pointerX = event.clientX / Math.max(1, window.innerWidth);
        pointerY = event.clientY / Math.max(1, window.innerHeight);

        const rect = calculatorEl.getBoundingClientRect();
        const relX = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 100;
        const relY = ((event.clientY - rect.top) / Math.max(1, rect.height)) * 100;
        calculatorEl.style.setProperty('--glare-x', `${Math.max(0, Math.min(100, relX)).toFixed(1)}%`);
        calculatorEl.style.setProperty('--glare-y', `${Math.max(0, Math.min(100, relY)).toFixed(1)}%`);

        const rotateY = (pointerX - 0.5) * 5.5;
        const rotateX = (0.5 - pointerY) * 5.5;
        calculatorEl.style.transform = `rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg)`;
      });

      document.addEventListener('pointerleave', () => {
        calculatorEl.style.transform = 'rotateX(0deg) rotateY(0deg)';
      });
    }

    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(renderFrame);
    } else {
      renderFrame(0);
    }
  }

  initLiveBackdropAndGlassEffects();
})();

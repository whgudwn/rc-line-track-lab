const MAX_SOURCE = 180_000;
const MAX_TOKENS = 42_000;

const LIBRARIES = new Set([
  'Arduino.h', 'SoftwareSerial.h', 'avr/pgmspace.h', 'stdint.h', 'stddef.h',
  'math.h', 'string.h', 'stdlib.h', 'limits.h', 'stdbool.h', 'WString.h',
  'Wire.h', 'LiquidCrystal_I2C.h',
]);
const QUALIFIERS = new Set(['const', 'volatile', 'static', 'inline', 'constexpr', 'register']);
const SIMPLE_TYPES = [
  'void', 'bool', 'float', 'double', 'byte', 'size_t', 'String', 'SoftwareSerial', 'LiquidCrystal_I2C',
  'uint8_t', 'int8_t', 'uint16_t', 'int16_t', 'uint32_t', 'int32_t',
  'uint64_t', 'int64_t', '__FlashStringHelper', 'word',
];
const INTEGER_WORDS = new Set(['char', 'short', 'int', 'long', 'signed', 'unsigned']);
const CASTS = new Set(['static_cast', 'reinterpret_cast', 'const_cast']);
const RESERVED = new Set([
  'if', 'else', 'while', 'do', 'for', 'switch', 'case', 'default', 'return', 'break',
  'continue', 'enum', 'typedef', 'using', 'struct', 'class', 'template', 'goto', 'new',
  'delete', 'true', 'false', 'nullptr', 'sizeof', 'decltype', 'namespace', 'auto',
]);

function error(line, message) {
  throw new Error('줄 ' + line + ': ' + message);
}

const identifiers = /[A-Za-z_][A-Za-z0-9_]*/y;
const numbers = /(?:0[xX][\da-fA-F]+[uUlL]*|0[bB][01]+[uUlL]*|(?:(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?|\d+[eE][+-]?\d+)[fFlL]?|\d+[uUlL]*)/y;
const operators = />>=|<<=|\+\+|--|&&|\|\||==|!=|<=|>=|<<|>>|[+\-*/%&|^]=|->|::|[!~+*/%<>&|^=?.,:;{}()[\]\-]/y;
const spaces = /\s+/y;

function matchAt(regex, source, start) {
  regex.lastIndex = start;
  return regex.exec(source)?.[0];
}

function numberToken(text, line) {
  const based = /^0[xXbB]/.test(text);
  const floating = !based && /[.eE]/.test(text);
  const suffix = text.match(floating ? /[fFlL]$/ : /[uUlL]+$/)?.[0]?.toLowerCase() ?? '';
  const baseText = suffix ? text.slice(0, -suffix.length) : text;
  const value = !based && !floating && /^0[0-7]+$/.test(baseText)
    ? Number.parseInt(baseText, 8) : Number(baseText);
  if (!Number.isFinite(value)) error(line, '숫자 범위를 지원하지 않습니다.');
  let type = 'int';
  if (floating) type = suffix === 'f' ? 'float' : 'double';
  else if (suffix.includes('ll')) type = suffix.includes('u') ? 'unsigned long long' : 'long long';
  else if (value > 0xffffffff) type = suffix.includes('u') || based ? 'unsigned long long' : 'long long';
  else if (value > 0x7fffffff && (based || suffix.includes('u'))) type = 'unsigned long';
  else if (value > 0x7fffffff) type = 'long long';
  else if (suffix.includes('l') || value > 65535) type = suffix.includes('u') ? 'unsigned long' : 'long';
  else if (suffix.includes('u') || (based && value > 32767)) type = 'unsigned int';
  else if (value > 32767) type = 'long';
  return { kind: 'literal', text, value, type, line };
}

function readQuoted(source, start, line) {
  const quote = source[start];
  const escapes = { n: '\n', r: '\r', t: '\t', v: '\v', f: '\f', b: '\b', a: '\x07', "'": "'", '"': '"', '\\': '\\', '?': '?' };
  let i = start + 1;
  let decoded = '';
  while (source[i] !== quote) {
    const ch = source[i++];
    if (ch === undefined || ch === '\r' || ch === '\n') error(line, '문자열 또는 문자 리터럴을 닫아 주세요.');
    if (ch !== '\\') {
      decoded += ch;
      continue;
    }
    const code = source[i++];
    if (Object.hasOwn(escapes, code)) decoded += escapes[code];
    else if (/[0-7]/.test(code ?? '')) {
      const tail = source.slice(i, i + 2).match(/^[0-7]{1,2}/)?.[0] ?? '';
      decoded += String.fromCharCode(Number.parseInt(code + tail, 8));
      i += tail.length;
    } else if (code === 'x') {
      const hex = source.slice(i).match(/^[a-f\d]+/i)?.[0];
      if (!hex) error(line, '16진수 이스케이프에 숫자가 필요합니다.');
      decoded += String.fromCharCode(Number.parseInt(hex, 16));
      i += hex.length;
    } else error(line, '지원하지 않는 문자열 이스케이프입니다.');
  }
  if (quote === "'" && Array.from(decoded).length !== 1) error(line, '문자 리터럴은 한 글자여야 합니다.');
  return {
    end: i + 1,
    token: {
      kind: 'literal', text: source.slice(start, i + 1), line,
      value: quote === "'" ? decoded.codePointAt(0) : decoded,
      type: quote === "'" ? 'char' : undefined,
    },
  };
}

function scan(source, initialLine = 1) {
  const result = [];
  let line = initialLine;
  let i = 0;
  while (i < source.length) {
    const whitespace = matchAt(spaces, source, i);
    if (whitespace) {
      line += whitespace.split('\n').length - 1;
      i += whitespace.length;
      continue;
    }
    if (source.startsWith('//', i) || source[i] === '#') {
      const end = source.indexOf('\n', i);
      const stop = end < 0 ? source.length : end;
      if (source[i] === '#') result.push({ kind: 'directive', text: source.slice(i, stop), line });
      i = stop;
      continue;
    }
    if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) error(line, '블록 주석을 닫아 주세요.');
      line += source.slice(i, end).split('\n').length - 1;
      i = end + 2;
      continue;
    }
    if (source[i] === "'" || source[i] === '"') {
      const quoted = readQuoted(source, i, line);
      result.push(quoted.token);
      i = quoted.end;
      continue;
    }
    const identifier = matchAt(identifiers, source, i);
    const number = identifier ? null : matchAt(numbers, source, i);
    const operator = identifier || number ? null : matchAt(operators, source, i);
    const text = identifier || number || operator;
    if (!text) error(line, '지원하지 않는 문자 ' + JSON.stringify(source[i]) + '입니다.');
    result.push(number ? numberToken(number, line) : { kind: identifier ? 'id' : 'operator', text, line });
    i += text.length;
  }
  result.push({ kind: 'eof', text: '', line });
  return result;
}

function tokenize(source) {
  const raw = scan(source);
  // PROGMEM은 AVR에서 배열을 플래시에 두는 표시일 뿐이므로 시뮬레이터에서는 지운다.
  const macros = new Map([['PROGMEM', []]]);
  const output = [];
  const now = new Date().toISOString();
  const predefined = { __DATE__: now.slice(0, 10), __TIME__: now.slice(11, 19) };
  const conditional = [];
  let enabled = true;
  let expansionWork = 0;

  function expand(token, trail = []) {
    if (++expansionWork > MAX_TOKENS * 4 || output.length >= MAX_TOKENS) {
      error(token.line, '코드 또는 매크로 확장이 시뮬레이터 지원 범위를 넘었습니다.');
    }
    const macro = token.kind === 'id' ? macros.get(token.text) : null;
    if (macro) {
      if (trail.includes(token.text) || trail.length >= 25) error(token.line, '매크로 확장에 순환 참조가 있습니다.');
      for (const next of macro) expand({ ...next, line: token.line }, [...trail, token.text]);
    } else if (token.kind === 'id' && Object.hasOwn(predefined, token.text)) {
      output.push({ ...token, kind: 'literal', value: predefined[token.text] });
    } else output.push(token);
  }

  for (const token of raw) {
    if (token.kind === 'eof') {
      if (conditional.length) error(token.line, '전처리 조건을 #endif로 닫아 주세요.');
      output.push(token);
      break;
    }
    if (token.kind !== 'directive') {
      if (enabled) expand(token);
      continue;
    }
    const [, name = '', rest = ''] = token.text.match(/^#\s*(\w+)([\s\S]*)$/) ?? [];
    const body = rest.trim();
    if (name === 'ifdef' || name === 'ifndef') {
      const symbol = body.match(/^([A-Za-z_]\w*)/);
      if (!symbol) error(token.line, '전처리 조건에 매크로 이름을 입력해 주세요.');
      const set = macros.has(symbol[1]) || Object.hasOwn(predefined, symbol[1]);
      const matches = name === 'ifdef' ? set : !set;
      conditional.push({ parent: enabled, matches, hasElse: false });
      enabled = enabled && matches;
    } else if (name === 'else') {
      const top = conditional.at(-1);
      if (!top || top.hasElse) error(token.line, '#else와 짝이 되는 전처리 조건이 없습니다.');
      top.hasElse = true;
      enabled = top.parent && !top.matches;
    } else if (name === 'endif') {
      const top = conditional.pop();
      if (!top) error(token.line, '#endif와 짝이 되는 전처리 조건이 없습니다.');
      enabled = top.parent;
    } else if (!enabled) {
      continue;
    } else if (name === 'define') {
      const definition = body.match(/^([A-Za-z_]\w*)([\s\S]*)$/);
      if (!definition || definition[2].startsWith('(') || body.endsWith('\\')) {
        error(token.line, '한 줄로 쓴 값·이름 매크로만 지원합니다.');
      }
      macros.set(definition[1], scan(definition[2], token.line).slice(0, -1));
    } else if (name === 'undef') {
      macros.delete(body.match(/^\w+/)?.[0]);
    } else if (name === 'include') {
      const library = body.match(/^(?:<([^>]+)>|"([^"]+)")/);
      if (!library || !LIBRARIES.has(library[1] ?? library[2])) {
        error(token.line, body + ' 라이브러리는 이 시뮬레이터에서 지원하지 않습니다.');
      }
    } else {
      error(token.line, '#' + name + ' 전처리 구문을 지원하지 않습니다.');
    }
  }
  return output;
}

const PRECEDENCE = new Map();
[
  [','], ['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '&=', '^=', '|='],
  ['?'], ['||'], ['&&'], ['|'], ['^'], ['&'], ['==', '!='], ['<', '>', '<=', '>='],
  ['<<', '>>'], ['+', '-'], ['*', '/', '%'],
].forEach((operators, index) => operators.forEach((op) => PRECEDENCE.set(op, index + 1)));
const PREFIX_OPS = new Set(['++', '--', '+', '-', '!', '~', '*', '&']);
const ASSIGNMENT_PRECEDENCE = 2;

class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.pos = 0;
    this.names = new Set(SIMPLE_TYPES);
    this.types = new Map();
    this.functions = new Map();
  }

  peek(offset = 0) {
    return this.tokens[this.pos + offset] ?? this.tokens.at(-1);
  }

  at(text, offset = 0) {
    const token = this.peek(offset);
    return token.kind !== 'literal' && token.text === text;
  }

  take() { return this.tokens[this.pos++]; }

  eat(text) {
    if (!this.at(text)) return null;
    return this.take();
  }

  require(text) {
    if (this.at(text)) return this.take();
    this.fail('"' + text + '"이(가) 필요합니다.');
  }

  fail(message) {
    error(this.peek().line, message + (this.peek().kind === 'eof' ? '' : ' (' + this.peek().text + ')'));
  }

  identifier() {
    const token = this.peek();
    if (token.kind !== 'id' || RESERVED.has(token.text)) this.fail('이름이 필요합니다.');
    return this.take();
  }

  isType(token = this.peek()) {
    return token.kind === 'id'
      && (QUALIFIERS.has(token.text) || INTEGER_WORDS.has(token.text) || this.names.has(token.text));
  }

  qualifiers(record) {
    while (QUALIFIERS.has(this.peek().text)) {
      const kind = this.take().text;
      if (kind === 'const' || kind === 'constexpr') record.constant = true;
      if (kind === 'constexpr') record.constexpr = true;
      if (kind === 'static') record.static = true;
    }
  }

  type() {
    const record = { line: this.peek().line, type: '', constant: false, static: false };
    this.qualifiers(record);
    const base = this.peek().text;
    if (INTEGER_WORDS.has(base) || base === 'double') {
      const words = [];
      while (INTEGER_WORDS.has(this.peek().text) || this.at('double')) words.push(this.take().text);
      const longs = words.filter((word) => word === 'long').length;
      const stem = words.includes('char') ? 'char' : words.includes('double') ? 'double'
        : words.includes('short') ? 'short' : longs === 2 ? 'long long' : longs ? 'long' : 'int';
      const sign = words.includes('unsigned') ? 'unsigned ' : words.includes('signed') && stem === 'char' ? 'signed ' : '';
      record.type = sign + stem;
    } else if (this.names.has(base)) {
      record.type = this.take().text;
    } else this.fail('지원하는 자료형이 필요합니다.');
    this.qualifiers(record);
    return record;
  }

  decorations(record) {
    const entry = { ...record, ref: false };
    while (this.eat('*')) {
      entry.type += '*';
      // A const pointee does not make the pointer variable const.
      entry.constant = entry.constexpr === true;
      this.qualifiers(entry);
    }
    if (this.eat('&')) entry.ref = true;
    return entry;
  }

  typedName(base, optional = false) {
    const value = this.decorations(base);
    if (!optional || (this.peek().kind === 'id' && !RESERVED.has(this.peek().text))) {
      value.name = this.identifier().text;
    }
    return value;
  }

  parameters() {
    const params = [];
    if (this.eat(')')) return params;
    if (this.at('void') && this.at(')', 1)) {
      this.take();
      this.take();
      return params;
    }
    do {
      const param = this.typedName(this.type(), true);
      if (this.eat('[')) {
        if (!this.at(']')) this.expression(ASSIGNMENT_PRECEDENCE);
        this.require(']');
        param.type += '*';
      }
      if (this.eat('=')) param.default = this.expression(ASSIGNMENT_PRECEDENCE);
      params.push(param);
    } while (this.eat(','));
    this.require(')');
    return params;
  }

  argumentList() {
    const args = [];
    if (this.eat(')')) return args;
    do {
      args.push(this.expression(ASSIGNMENT_PRECEDENCE));
    } while (this.eat(','));
    this.require(')');
    return args;
  }

  defineFunction(record, params) {
    if (this.eat(';')) return;
    if (params.some((param) => !param.name)) this.fail('함수 정의에는 매개변수 이름이 필요합니다.');
    const body = this.block();
    const overloads = this.functions.get(record.name) ?? [];
    if (overloads.some((overload) => overload.params.length === params.length
      && overload.params.every((param, index) => param.type === params[index].type && param.ref === params[index].ref))) {
      error(record.line, record.name + ' 함수가 중복 정의되었습니다.');
    }
    overloads.push({ name: record.name, type: record.type, params, body, line: record.line });
    this.functions.set(record.name, overloads);
  }

  declarations(global = false) {
    const base = this.type();
    const items = [];
    let item = this.typedName(base);
    if (global && this.at('(') && (this.at(')', 1) || this.isType(this.peek(1)))) {
      this.take();
      this.defineFunction(item, this.parameters());
      return null;
    }
    for (;;) {
      if (this.eat('[')) {
        item.array = true;
        if (!this.at(']')) item.size = this.expression(ASSIGNMENT_PRECEDENCE);
        this.require(']');
        if (this.at('[')) this.fail('다차원 배열은 지원하지 않습니다.');
      }
      if (this.eat('=')) item.init = this.expression(ASSIGNMENT_PRECEDENCE);
      else if (this.at('{')) item.init = this.initializer();
      else if (this.eat('(')) {
        const args = this.argumentList();
        if (item.type === 'SoftwareSerial' || item.type === 'String' || item.type === 'LiquidCrystal_I2C') {
          item.init = { kind: 'call', callee: { kind: 'id', name: item.type, line: item.line }, args, line: item.line };
        } else if (args.length === 1) item.init = args[0];
        else this.fail(item.type + ' 생성자 구문을 지원하지 않습니다.');
      }
      items.push(item);
      if (!this.eat(',')) break;
      item = this.typedName(base);
    }
    this.require(';');
    return { kind: 'decl', items, line: base.line };
  }

  enum() {
    const { line } = this.require('enum');
    const name = this.peek().kind === 'id' ? this.identifier().text : null;
    const base = this.eat(':') ? this.type().type : 'int';
    if (name) {
      this.names.add(name);
      this.types.set(name, base);
    }
    this.require('{');
    const items = [];
    while (!this.at('}')) {
      const member = this.identifier();
      const prev = items.at(-1);
      const item = { name: member.text, type: base, line: member.line, constant: true };
      item.init = this.eat('=') ? this.expression(ASSIGNMENT_PRECEDENCE)
        : prev ? {
          kind: 'binary', op: '+', line,
          left: { kind: 'id', name: prev.name, line },
          right: { kind: 'literal', value: 1, type: 'int', line },
        } : { kind: 'literal', value: 0, type: 'int', line };
      items.push(item);
      if (!this.eat(',')) break;
    }
    this.require('}');
    this.require(';');
    return { kind: 'decl', items, line };
  }

  alias() {
    let name;
    let record;
    if (this.eat('typedef')) {
      record = this.typedName(this.type());
      name = record.name;
    } else {
      this.require('using');
      name = this.identifier().text;
      this.require('=');
      record = this.decorations(this.type());
    }
    this.require(';');
    this.names.add(name);
    this.types.set(name, record.type);
  }

  program() {
    const globals = [];
    while (this.peek().kind !== 'eof') {
      if (this.eat(';')) continue;
      if (this.at('enum')) globals.push(this.enum());
      else if (this.at('typedef') || this.at('using')) this.alias();
      else if (this.isType()) {
        const declaration = this.declarations(true);
        if (declaration) globals.push(declaration);
      } else this.fail('이 위치의 선언을 지원하지 않습니다.');
    }
    return { globals, functions: this.functions, types: this.types };
  }

  block() {
    const { line } = this.require('{');
    const body = [];
    while (!this.eat('}')) body.push(this.statement());
    return { kind: 'block', body, line };
  }

  condition() {
    this.require('(');
    const test = this.expression();
    this.require(')');
    return test;
  }

  statement() {
    const { line, text } = this.peek();
    if (text === '{') return this.block();
    if (this.eat('if')) {
      const test = this.condition();
      const then = this.statement();
      const otherwise = this.eat('else') ? this.statement() : undefined;
      return { kind: 'if', test, then, else: otherwise, line };
    }
    if (this.eat('while')) {
      const test = this.condition();
      return { kind: 'while', test, body: this.statement(), line };
    }
    if (this.eat('do')) {
      const body = this.statement();
      this.require('while');
      const test = this.condition();
      this.require(';');
      return { kind: 'do', test, body, line };
    }
    if (this.eat('for')) {
      this.require('(');
      let init;
      if (this.isType()) init = this.declarations();
      else if (!this.eat(';')) {
        init = { kind: 'expr', expr: this.expression(), line };
        this.require(';');
      }
      const test = this.at(';') ? undefined : this.expression();
      this.require(';');
      const step = this.at(')') ? undefined : this.expression();
      this.require(')');
      return { kind: 'for', init, test, step, body: this.statement(), line };
    }
    if (this.eat('switch')) {
      const expr = this.condition();
      this.require('{');
      const cases = [];
      while (!this.eat('}')) {
        const caseLine = this.peek().line;
        const test = this.eat('default') ? undefined : (this.require('case'), this.expression(ASSIGNMENT_PRECEDENCE));
        this.require(':');
        const body = [];
        while (!this.at('case') && !this.at('default') && !this.at('}')) body.push(this.statement());
        cases.push({ test, body, line: caseLine });
      }
      return { kind: 'switch', expr, cases, line };
    }
    if (this.eat('return')) {
      const expr = this.at(';') ? undefined : this.expression();
      this.require(';');
      return { kind: 'return', expr, line };
    }
    if (this.eat('break') || this.eat('continue')) {
      this.require(';');
      return { kind: text, line };
    }
    if (this.eat(';')) return { kind: 'block', body: [], line };
    if (this.isType()) return this.declarations();
    if (this.at('enum')) return this.enum();
    const expr = this.expression();
    this.require(';');
    return { kind: 'expr', expr, line };
  }

  initializer() {
    const { line } = this.require('{');
    const items = [];
    while (!this.at('}')) {
      items.push(this.expression(ASSIGNMENT_PRECEDENCE));
      if (!this.eat(',')) break;
    }
    this.require('}');
    return { kind: 'init', items, line };
  }

  primary() {
    const token = this.peek();
    if (token.kind === 'literal') {
      this.take();
      let value = token.value;
      if (typeof value === 'string') {
        while (this.peek().kind === 'literal' && typeof this.peek().value === 'string') value += this.take().value;
      }
      return { kind: 'literal', value, type: token.type, line: token.line };
    }
    if (this.eat('true') || this.eat('false')) {
      return { kind: 'literal', value: token.text === 'true', type: 'bool', line: token.line };
    }
    if (this.eat('nullptr')) return { kind: 'literal', value: null, line: token.line };
    if (this.eat('(')) {
      const expr = this.expression();
      this.require(')');
      return expr;
    }
    if (this.at('{')) return this.initializer();
    if (token.kind === 'id' && !RESERVED.has(token.text)) {
      this.take();
      return { kind: 'id', name: token.text, line: token.line };
    }
    this.fail('지원하는 식이 필요합니다.');
  }

  prefix() {
    const { text, line } = this.peek();
    if (PREFIX_OPS.has(text)) {
      this.take();
      return { kind: 'unary', op: text, arg: this.prefix(), line };
    }
    if (this.eat('sizeof')) {
      if (this.at('(') && this.isType(this.peek(1))) {
        this.take();
        const { type } = this.decorations(this.type());
        this.require(')');
        return { kind: 'size', type, line };
      }
      return { kind: 'size', arg: this.prefix(), line };
    }
    if (CASTS.has(text)) {
      this.take();
      this.require('<');
      const { type } = this.decorations(this.type());
      this.require('>');
      const arg = this.condition();
      return this.postfix({ kind: 'cast', type, arg, line });
    }
    if (this.at('(') && this.isType(this.peek(1))) {
      this.take();
      const { type } = this.decorations(this.type());
      this.require(')');
      return { kind: 'cast', type, arg: this.prefix(), line };
    }
    return this.postfix(this.primary());
  }

  postfix(first) {
    let expr = first;
    for (;;) {
      const { line, text } = this.peek();
      if (this.eat('[')) {
        const index = this.expression();
        this.require(']');
        expr = { kind: 'index', object: expr, index, line };
      } else if (this.eat('.') || this.eat('->')) {
        expr = { kind: 'member', object: expr, name: this.identifier().text, line };
      } else if (this.eat('(')) {
        expr = { kind: 'call', callee: expr, args: this.argumentList(), line };
      } else if (this.eat('++') || this.eat('--')) {
        expr = { kind: 'unary', op: text, arg: expr, postfix: true, line };
      } else return expr;
    }
  }

  expression(min = 1) {
    let left = this.prefix();
    for (;;) {
      const token = this.peek();
      const op = token.text;
      const precedence = token.kind === 'operator' ? PRECEDENCE.get(op) : undefined;
      if (precedence === undefined || precedence < min) return left;
      this.take();
      if (op === '?') {
        const then = this.expression();
        this.require(':');
        left = { kind: 'ternary', test: left, then, else: this.expression(ASSIGNMENT_PRECEDENCE), line: token.line };
      } else {
        const right = this.expression(precedence === ASSIGNMENT_PRECEDENCE ? precedence : precedence + 1);
        left = { kind: 'binary', op, left, right, line: token.line };
      }
    }
  }
}

export function parseSketch(source) {
  if (typeof source !== 'string' || !source.trim()) error(1, 'Arduino 스케치를 입력해 주세요.');
  if (source.length > MAX_SOURCE) error(1, '코드는 180,000자 이내로 입력해 주세요.');
  const parser = new Parser(tokenize(source));
  try {
    return parser.program();
  } catch (cause) {
    if (cause instanceof RangeError) error(parser.peek().line, '구문의 중첩이 너무 깊습니다.');
    throw cause;
  }
}

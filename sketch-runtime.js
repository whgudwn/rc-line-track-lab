const STEP_MS = 20;
const INSTRUCTIONS_PER_TICK = 4000;
const MAX_ARRAY_LENGTH = 4096;
const PIN_COUNT = 20;
const BUILTIN_ARITY = new Map(Object.entries({
  pinMode: 2, analogRead: 1, digitalRead: 1, digitalWrite: 2, analogWrite: 2,
  delay: 1, delayMicroseconds: 1, millis: 0, micros: 0, SoftwareSerial: [2, 3],
  LiquidCrystal_I2C: 3, pulseIn: [2, 3],
  String: [0, 2], F: 1, strlen: 1, strlen_P: 1, strcmp: 2, pgm_read_byte: 1,
  abs: 1, min: 2, max: 2, constrain: 3, map: 5, sq: 1,
  sqrt: 1, round: 1, floor: 1, ceil: 1,
}));
const METHODS = new Set(['begin', 'end', 'flush', 'listen', 'available',
  'availableForWrite', 'read', 'peek', 'write', 'print', 'println', 'length', 'c_str',
  'init', 'backlight', 'noBacklight', 'clear', 'home', 'setCursor',
  'setWireTimeout', 'clearWireTimeoutFlag', 'getWireTimeoutFlag', 'beginTransmission', 'endTransmission']);
const BREAK = Symbol('break');
const CONTINUE = Symbol('continue');
const PWM_PINS = new Set([3, 5, 6, 9, 10, 11]);
const assignments = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
const floatTypes = new Set(['float', 'double']);
const integerTypes = {
  char: [8, true], 'signed char': [8, true], int8_t: [8, true],
  byte: [8, false], 'unsigned char': [8, false], uint8_t: [8, false],
  int: [16, true], short: [16, true], 'short int': [16, true], 'signed int': [16, true], int16_t: [16, true],
  unsigned: [16, false], 'unsigned int': [16, false], 'unsigned short': [16, false], uint16_t: [16, false], size_t: [16, false],
  long: [32, true], 'long int': [32, true], int32_t: [32, true],
  'unsigned long': [32, false], 'unsigned long int': [32, false], uint32_t: [32, false],
};

function fail(node, message) {
  throw new Error(node?.line ? node.line + '행 · ' + message : message);
}

class Scope {
  constructor(parent = null) {
    this.parent = parent;
    this.cells = new Map();
  }

  find(name, node) {
    for (let scope = this; scope; scope = scope.parent) {
      if (scope.cells.has(name)) return scope.cells.get(name);
    }
    fail(node, '정의되지 않은 이름: ' + name);
  }
}

class ArrayValue {
  constructor(cells, type) {
    this.cells = cells;
    this.type = type;
  }
}

class Pointer {
  constructor(target, offset = 0) {
    this.target = target;
    this.offset = offset;
  }
}

class SerialPort {}

// 16×2 I2C LCD(LiquidCrystal_I2C). 화면 내용을 문자열 두 줄로 보관한다.
export class LcdDevice {
  constructor(columns = 16, rows = 2) {
    this.columns = columns;
    this.rows = rows;
    this.lines = Array.from({ length: rows }, () => ' '.repeat(columns));
    this.column = 0;
    this.row = 0;
    this.backlight = false;
    this.version = 0;
  }

  put(text) {
    for (const character of text) {
      if (this.column < this.columns && this.row < this.rows) {
        const line = this.lines[this.row];
        this.lines[this.row] = line.slice(0, this.column) + character + line.slice(this.column + 1);
      }
      this.column++;
    }
    this.version++;
  }
}

// I2C 버스(Wire). LCD가 연결되어 응답하는 것으로 본다.
class WireBus {}

function cell(type, value, constant = false) {
  return { type, value, constant };
}

function truth(value) {
  return Boolean(value);
}

function number(value, node) {
  if ((typeof value !== 'number' && typeof value !== 'boolean') || !Number.isFinite(Number(value))) {
    fail(node, '숫자 값이 필요합니다.');
  }
  return Number(value);
}

function convertInteger(value, bits, signed) {
  const range = 2 ** bits;
  const wrapped = ((Math.trunc(value) % range) + range) % range;
  return signed && wrapped >= range / 2 ? wrapped - range : wrapped;
}

function printable(value) {
  const target = value instanceof Pointer ? value.target : value;
  const index = value instanceof Pointer ? value.offset : 0;
  if (typeof target === 'string') return cString(target.slice(index));
  if (target instanceof ArrayValue && target.type === 'char') {
    let result = '';
    for (let offset = index; offset >= 0 && offset < target.cells.length; offset++) {
      const byte = target.cells[offset].value & 255;
      if (!byte) break;
      result += String.fromCharCode(byte);
    }
    return result;
  }
  if (typeof value === 'boolean') return value ? '1' : '0';
  return String(value ?? '');
}

function cString(value) {
  const zero = value.indexOf('\0');
  return zero >= 0 ? value.slice(0, zero) : value;
}

function callableWith(fn, count) {
  return count <= fn.params.length &&
    fn.params.slice(count).every(parameter => parameter.default !== undefined);
}

// Resolve calls before running setup(), while leaving variable and type checks to the interpreter.
export function validateSketch(program) {
  if (!program.functions.get('loop')?.some(fn => fn.params.length === 0 && fn.type === 'void')) {
    fail(null, 'void loop() 함수를 작성해 주세요.');
  }
  const pending = [...program.globals, ...Array.from(program.functions.values()).flat()];
  while (pending.length) {
    const node = pending.pop();
    if (node.kind === 'call') {
      const { callee, args } = node;
      if (callee.kind === 'member') {
        if (!METHODS.has(callee.name)) fail(node, '시뮬레이터에서 지원되지 않는 멤버 함수: ' + callee.name);
      } else if (callee.kind === 'id') {
        const functions = program.functions.get(callee.name);
        const arity = BUILTIN_ARITY.get(callee.name);
        if (!functions && arity === undefined) fail(node, '시뮬레이터에서 지원되지 않는 함수: ' + callee.name);
        const validArity = functions ? functions.some(fn => callableWith(fn, args.length)) :
          Array.isArray(arity) ? args.length >= arity[0] && args.length <= arity[1] : args.length === arity;
        if (!validArity) fail(node, '매개변수 수가 맞지 않습니다: ' + callee.name);
      } else {
        fail(node, '지원되지 않는 함수 호출입니다.');
      }
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const entry of value) if (entry && typeof entry === 'object') pending.push(entry);
      } else if (value && typeof value === 'object') {
        pending.push(value);
      }
    }
  }
}

export class SketchController {
  constructor(program, onEvent = () => {}, { projectLifecycle = false, sonar = null } = {}) {
    this.program = program;
    this.onEvent = onEvent;
    this.projectLifecycle = projectLifecycle;
    this.global = new Scope();
    this.statics = new WeakMap();
    this.leftPWM = 0;
    this.rightPWM = 0;
    this.routeIndex = 0;
    this.phase = '스케치 시작 대기';
    this.stopped = false;
    this.error = '';
    this.clock = 0;
    this.time = 0;
    this.wake = 0;
    this.bits = 0;
    this.outputs = new Uint8Array(PIN_COUNT);
    this.pwm = new Uint8Array(PIN_COUNT);
    this.serialBuffer = '';
    this.serialLinesBudget = 32;
    this.stackDepth = 0;
    this.busyTicks = 0;
    this.arrayBudget = 0;
    this.hasClockRead = false;
    this.hasSensorRead = false;
    this.generator = this.runProgram();
    // 초음파: sonar(echoPin) → 반사 시간(µs), 반사가 없으면 0
    this.sonar = sonar;
    this.lastTrigger = -1;
    this.pullups = new Set();
    this.lcd = null;
    // SoftwareSerial로 들어오는 블루투스 입력
    this.serialInput = [];

    this.global.cells.set('Serial', cell('Serial', new SerialPort(), true));
    this.global.cells.set('Wire', cell('Wire', new WireBus(), true));
    const constants = { HIGH: 1, LOW: 0, INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2, LED_BUILTIN: 13,
      DEC: 10, HEX: 16, OCT: 8, BIN: 2, PI: Math.PI, TWO_PI: 2 * Math.PI,
      A0: 14, A1: 15, A2: 16, A3: 17, A4: 18, A5: 19, SDA: 18, SCL: 19 };
    for (const [name, value] of Object.entries(constants)) {
      this.global.cells.set(name, cell(Number.isInteger(value) ? 'int' : 'double', value, true));
    }
  }

  routeValue() {
    const index = this.projectLifecycle ? this.global.cells.get('route_step')?.value : undefined;
    return Number.isInteger(index) && index >= 0 ? index : 0;
  }

  update(bits, sensorAdc) {
    if (this.stopped) return;
    this.bits = bits & 7;
    this.sensorAdc = sensorAdc;
    this.hasClockRead = false;
    this.hasSensorRead = false;
    this.arrayBudget = 16000;
    this.serialLinesBudget = 32;

    try {
      let progressed = this.wake > this.clock;
      for (let instruction = 0; this.wake <= this.clock && instruction < INSTRUCTIONS_PER_TICK; instruction++) {
        this.time = this.wake;
        const step = this.generator.next();
        if (step.done) fail(null, '스케치 실행이 끝났습니다.');
        if (step.value !== undefined) {
          this.wake = this.time + step.value;
          progressed = progressed || step.value > 0;
        }
      }
      // Sensor and clock busy-waits use the next simulated tick after exhausting their instruction slice.
      if (this.wake <= this.clock) this.wake = this.clock + STEP_MS;
      if (progressed || this.hasClockRead || this.hasSensorRead) {
        this.busyTicks = 0;
      } else if (++this.busyTicks >= 12) {
        fail(null, '시간 대기나 센서 판독 없이 코드가 계속 반복되었습니다.');
      }

      this.rightPWM = this.drivePWM(6, 7, 3);
      this.leftPWM = this.drivePWM(5, 4, 2);
      this.routeIndex = this.routeValue();

      const halted = this.projectLifecycle &&
        ['route_aborted', 'alignment_aborted', 'test_finished'].some(name => this.global.cells.get(name)?.value);
      const queuedSerial = this.global.cells.get('debug_read_pos')?.value !== this.global.cells.get('debug_write_pos')?.value;
      if (halted && !queuedSerial && this.rightPWM === 0 && this.leftPWM === 0) {
        this.stopped = true;
        if (this.phase === '스케치 실행') this.phase = '스케치에서 정지';
      }
      this.clock += STEP_MS;
    } catch (error) {
      this.error = error.message;
      this.leftPWM = 0;
      this.rightPWM = 0;
      this.phase = '스케치 오류 · ' + this.error;
      this.stopped = true;
      this.onEvent(this.phase, this.bits);
    }
  }

  // 블루투스 모듈로 문자열을 보낸다(줄바꿈 포함).
  sendSerial(text) {
    for (const character of text) this.serialInput.push(character.charCodeAt(0) & 255);
  }

  stop() {
    this.pwm[5] = this.pwm[6] = 0;
    this.outputs[5] = this.outputs[6] = 0;
    this.leftPWM = this.rightPWM = 0;
  }

  drivePWM(enable, forward,reverse) {
    const power = this.pwm[enable];
    return power ? power * (this.outputs[forward] - this.outputs[reverse]) : 0;
  }

  *runProgram() {
    for (const statement of this.program.globals) yield* this.execute(statement, this.global);
    if (this.program.functions.has('setup')) yield* this.invoke('setup', [], this.global, null);
    this.phase = '스케치 실행';
    if (!this.program.functions.get('loop')?.some(fn => fn.params.length === 0)) fail(null, 'void loop() 함수를 작성해 주세요.');
    while (true) {
      const started = this.time;
      yield* this.invoke('loop', [], this.global, null);
      if (started === this.time) yield STEP_MS;
    }
  }

  resolveType(type) {
    let resolved = type;
    for (let depth = 0; depth < 8 && this.program.types?.has(resolved); depth++) resolved = this.program.types.get(resolved);
    return resolved;
  }

  coerce(type, value, node) {
    const target = this.resolveType(type);
    if (target?.endsWith('*')) {
      if (value === null || value === undefined || value === 0) return null;
      if (value instanceof Pointer) return value;
      if (typeof value === 'string' || value instanceof ArrayValue) return new Pointer(value);
      fail(node, '이 값은 포인터에 저장할 수 없습니다.');
    }
    if (target === 'bool') return truth(value);
    if (target === 'String') return printable(value);
    if (target === 'Serial' || target === 'SoftwareSerial') {
      if (value instanceof SerialPort) return value;
      fail(node, '시리얼 포트 초기화가 필요합니다.');
    }
    if (target === 'LiquidCrystal_I2C') {
      if (value instanceof LcdDevice) return value;
      fail(node, 'LCD 초기화가 필요합니다.');
    }
    if (target === 'void') return undefined;
    const numeric = value === undefined ? 0 : number(value, node);
    if (floatTypes.has(target)) return numeric;
    const [bits, signed] = integerTypes[target] ?? integerTypes.int;
    return convertInteger(numeric, bits, signed);
  }

  set(target, value, node) {
    if (target.constant || target.value instanceof ArrayValue) fail(node, '이 값에는 대입할 수 없습니다.');
    target.value = this.coerce(target.type, value, node);
    return target.value;
  }

  *evaluateArgs(args, scope) {
    const values = [];
    for (const arg of args) values.push(yield* this.evaluate(arg, scope));
    return values;
  }

  *declare(entry, scope, node) {
    const { name, type, ref, constant } = entry;
    if (entry.static && this.statics.has(entry)) {
      scope.cells.set(name, this.statics.get(entry));
      return;
    }
    let target;
    if (ref) {
      target = yield* this.location(entry.init, scope);
    } else if (entry.array) {
      const initial = entry.init ? yield* this.evaluate(entry.init, scope) : [];
      const fromString = typeof initial === 'string';
      const values = fromString ? Array.from(initial, character => character.charCodeAt(0)).concat(0) : initial;
      if (!Array.isArray(values)) fail(entry, '배열 초기값을 읽을 수 없습니다.');
      const count = entry.size ? number(yield* this.evaluate(entry.size, scope), entry) : values.length;
      if (!Number.isInteger(count) || count < 0 || count > MAX_ARRAY_LENGTH || count > this.arrayBudget) {
        fail(entry, '배열 크기가 실행 한도를 벗어났습니다.');
      }
      this.arrayBudget -= count;
      if (values.length > count) fail(entry, '배열 초기값이 배열 크기를 초과했습니다.');
      const cells = Array.from({ length: count }, (_, index) => cell(type, this.coerce(type, values[index], entry), constant));
      target = cell(type, new ArrayValue(cells, type), constant);
    } else {
      const initial = entry.init ? yield* this.evaluate(entry.init, scope) : undefined;
      target = cell(type, this.coerce(type, Array.isArray(initial) ? initial[0] : initial, entry), constant);
    }
    if (scope.cells.has(name)) fail(node, '같은 범위에서 선언된 이름: ' + name);
    scope.cells.set(name, target);
    if (entry.static) this.statics.set(entry, target);
  }

  *execute(node, scope) {
    if (!node) return undefined;
    yield;
    switch (node.kind) {
      case 'block': return yield* this.executeList(node.body, new Scope(scope));
      case 'decl':
        for (const entry of node.items) yield* this.declare(entry, scope, node);
        return undefined;
      case 'expr':
        if (node.expr) yield* this.evaluate(node.expr, scope);
        return undefined;
      case 'if': {
        const condition = truth(yield* this.evaluate(node.test, scope));
        return yield* this.execute(condition ? node.then : node.else, new Scope(scope));
      }
      case 'while':
      case 'for':
      case 'do':
        return yield* this.repeat(node, scope);
      case 'switch':
        return yield* this.chooseCase(node, scope);
      case 'return': return { value: node.expr ? yield* this.evaluate(node.expr, scope) : undefined };
      case 'break': return BREAK;
      case 'continue': return CONTINUE;
      case 'empty': return undefined;
      default: fail(node, '지원되지 않는 문장: ' + node.kind);
    }
  }

  *executeList(statements, scope) {
    for (const statement of statements) {
      const result = yield* this.execute(statement, scope);
      if (result !== undefined) return result;
    }
    return undefined;
  }

  *repeat(node, scope) {
    const loopScope = new Scope(scope);
    if (node.init) {
      if (node.init.kind === 'decl' || node.init.kind === 'expr') yield* this.execute(node.init, loopScope);
      else yield* this.evaluate(node.init, loopScope);
    }
    let first = true;
    while ((node.kind === 'do' && first) || !node.test || truth(yield* this.evaluate(node.test, loopScope))) {
      first = false;
      yield;
      const result = yield* this.execute(node.body, new Scope(loopScope));
      if (result === BREAK) break;
      if (result !== undefined && result !== CONTINUE) return result;
      if (node.step) yield* this.evaluate(node.step, loopScope);
    }
    return undefined;
  }

  *chooseCase(node, scope) {
    const value = yield* this.evaluate(node.expr, scope);
    let match = -1;
    let fallback = node.cases.length;
    for (const [index, option] of node.cases.entries()) {
      if (!option.test) fallback = index;
      else if (this.equal(yield* this.evaluate(option.test, scope), value)) {
        match = index;
        break;
      }
    }
    const caseScope = new Scope(scope);
    for (let index = match < 0 ? fallback : match; index < node.cases.length; index++) {
      const result = yield* this.executeList(node.cases[index].body, caseScope);
      if (result === BREAK) break;
      if (result !== undefined) return result;
    }
    return undefined;
  }

  *location(node, scope) {
    if (!node) fail(null, '변수 또는 배열 원소가 필요합니다.');
    if (node.kind === 'id') return scope.find(node.name, node);
    if (node.kind === 'index') {
      const object = yield* this.evaluate(node.object, scope);
      const index = number(yield* this.evaluate(node.index, scope), node);
      return this.indexCell(object, index, node);
    }
    if (node.kind === 'unary' && node.op === '*') {
      const pointer = yield* this.evaluate(node.arg, scope);
      return this.indexCell(pointer, 0, node);
    }
    fail(node, '변수 또는 배열 원소가 필요합니다.');
  }

  indexCell(value, index, node) {
    const target = value instanceof Pointer ? value.target : value;
    const position = index + (value instanceof Pointer ? value.offset : 0);
    if (!Number.isInteger(position) || position < 0) fail(node, '잘못된 배열 인덱스입니다.');
    if (target instanceof ArrayValue && position < target.cells.length) return target.cells[position];
    if (typeof target === 'string' && position <= target.length) return cell('char', target.charCodeAt(position) || 0, true);
    fail(node, '배열 또는 문자열 범위를 벗어났습니다.');
  }

  *evaluate(node, scope) {
    yield;
    switch (node.kind) {
      case 'literal': return node.value;
      case 'id': return scope.find(node.name, node).value;
      case 'init': return yield* this.evaluateArgs(node.items, scope);
      case 'index': return (yield* this.location(node, scope)).value;
      case 'cast': return this.coerce(node.type, yield* this.evaluate(node.arg, scope), node);
      case 'size': return node.type ? this.typeSize(node.type) : this.expressionSize(node.arg, scope);
      case 'call': return yield* this.call(node, scope);
      case 'unary': return yield* this.unary(node, scope);
      case 'binary': return yield* this.binary(node, scope);
      case 'ternary': {
        const condition = truth(yield* this.evaluate(node.test, scope));
        return yield* this.evaluate(condition ? node.then : node.else, scope);
      }
      default: fail(node, '지원되지 않는 식: ' + node.kind);
    }
  }

  *unary(node, scope) {
    const { op, arg } = node;
    if (op === '++' || op === '--') {
      const target = yield* this.location(arg, scope);
      const previous = target.value;
      const change = op === '++' ? 1 : -1;
      const next = this.set(target, this.operator('+', previous, change, node), node);
      return node.postfix ? previous : next;
    }
    if (op === '&') {
      const target = yield* this.location(arg, scope);
      if (target.value instanceof ArrayValue) return new Pointer(target.value);
      return new Pointer(new ArrayValue([target], target.type));
    }
    if (op === '*') return (yield* this.location(node, scope)).value;
    const value = yield* this.evaluate(arg, scope);
    if (op === '!') return !truth(value);
    const n = number(value, node);
    if (op === '+') return n;
    if (op === '-') return -n;
    if (op === '~') return ~n;
    fail(node, '지원되지 않는 단항 연산자: ' + op);
  }

  *binary(node, scope) {
    const { op, left, right } = node;
    if (assignments.has(op)) {
      const target = yield* this.location(left, scope);
      const rhs = yield* this.evaluate(right, scope);
      const floating = this.isFloating(left, scope) || this.isFloating(right, scope);
      const result = op === '=' ? rhs : this.operator(op.slice(0, -1), target.value, rhs, node, floating);
      return this.set(target, result, node);
    }
    const lhs = yield* this.evaluate(left, scope);
    if (op === '&&') return truth(lhs) && truth(yield* this.evaluate(right, scope));
    if (op === '||') return truth(lhs) || truth(yield* this.evaluate(right, scope));
    const rhs = yield* this.evaluate(right, scope);
    if (op === ',') return rhs;
    const floating = op === '/' && (this.isFloating(left, scope) || this.isFloating(right, scope));
    return this.operator(op, lhs, rhs, node, floating);
  }

  equal(a, b) {
    if (a instanceof Pointer && b instanceof Pointer) return a.target === b.target && a.offset === b.offset;
    if (typeof a === 'boolean') a = Number(a);
    if (typeof b === 'boolean') b = Number(b);
    if (a === null && b === 0 || a === 0 && b === null) return true;
    return a === b;
  }

  operator(op, a, b, node, floating = false) {
    if (op === '==') return this.equal(a, b);
    if (op === '!=') return !this.equal(a, b);
    if (op === '+' || op === '-') {
      if (a instanceof ArrayValue) a = new Pointer(a);
      if (a instanceof Pointer && (typeof b === 'number' || typeof b === 'boolean')) {
        return new Pointer(a.target, a.offset + (op === '+' ? +b : -b));
      }
      if (op === '+' && (typeof a === 'string' || typeof b === 'string')) {
        const combined = printable(a) + printable(b);
        if (combined.length > 8192) fail(node, '문자열의 최대 길이를 초과했습니다.');
        return combined;
      }
    }
    const lhs = number(a, node);
    const rhs = number(b, node);
    switch (op) {
      case '+': return lhs + rhs;
      case '-': return lhs - rhs;
      case '*': return lhs * rhs;
      case '/':
        if (rhs === 0) fail(node, '0으로 나눌 수 없습니다.');
        return floating || !Number.isInteger(lhs) || !Number.isInteger(rhs) ? lhs / rhs : Math.trunc(lhs / rhs);
      case '%':
        if (rhs === 0) fail(node, '0으로 나눌 수 없습니다.');
        return lhs % rhs;
      case '<': return lhs < rhs;
      case '>': return lhs > rhs;
      case '<=': return lhs <= rhs;
      case '>=': return lhs >= rhs;
      case '&': return lhs & rhs;
      case '|': return lhs | rhs;
      case '^': return lhs ^ rhs;
      case '<<': return lhs << rhs;
      case '>>': return lhs >> rhs;
      default: fail(node, '지원되지 않는 연산자: ' + op);
    }
  }

  expressionType(node, scope) {
    if (node.kind === 'id') return scope.find(node.name, node).type;
    if (node.kind === 'index') {
      const type = this.expressionType(node.object, scope);
      return type?.endsWith('*') ? type.slice(0, -1) : type;
    }
    if (node.kind === 'literal') return node.type ?? (typeof node.value === 'boolean' ? 'bool' : 'int');
    if (node.kind === 'cast') return node.type;
    if (node.kind === 'call' && node.callee.kind === 'id') {
      return this.program.functions.get(node.callee.name)?.find(fn => fn.params.length === node.args.length)?.type;
    }
    return undefined;
  }

  isFloating(node, scope) {
    if (floatTypes.has(this.resolveType(this.expressionType(node, scope)))) return true;
    if (node.kind === 'binary') return this.isFloating(node.left, scope) || this.isFloating(node.right, scope);
    return node.kind === 'unary' && this.isFloating(node.arg, scope);
  }

  typeSize(type) {
    const resolved = this.resolveType(type);
    if (resolved?.endsWith('*')) return 2;
    if (resolved === 'bool') return 1;
    if (floatTypes.has(resolved)) return 4;
    return (integerTypes[resolved]?.[0] ?? 16) / 8;
  }

  expressionSize(node, scope) {
    if (node.kind === 'id') {
      const target = scope.find(node.name, node);
      if (target.value instanceof ArrayValue) return target.value.cells.length * this.typeSize(target.value.type);
    }
    if (node.kind === 'literal' && typeof node.value === 'string') return node.value.length + 1;
    return this.typeSize(this.expressionType(node, scope));
  }

  *call(node, scope) {
    const { callee, args } = node;
    if (callee.kind === 'id') {
      if (this.program.functions.has(callee.name)) return yield* this.invoke(callee.name, args, scope, node);
      return yield* this.builtin(callee.name, yield* this.evaluateArgs(args, scope), node);
    }
    if (callee.kind === 'member') {
      const receiver = yield* this.evaluate(callee.object, scope);
      const values = yield* this.evaluateArgs(args, scope);
      if (receiver instanceof SerialPort) return this.serial(callee.name, values, node, receiver);
      if (receiver instanceof LcdDevice) return this.lcdCall(receiver, callee.name, values, node);
      if (receiver instanceof WireBus) return this.wireCall(callee.name, node);
      if (typeof receiver === 'string' && callee.name === 'length') return receiver.length;
      if (typeof receiver === 'string' && callee.name === 'c_str') return new Pointer(receiver);
    }
    fail(node, '지원되지 않는 함수 호출입니다.');
  }

  *invoke(name, args, caller, node) {
    if (++this.stackDepth > 48) fail(node, '함수 호출 깊이가 한도를 초과했습니다.');
    try {
      const overloads = this.program.functions.get(name);
      const eligible = overloads.filter(fn => callableWith(fn, args.length));
      if (!eligible.length) fail(node, '매개변수 수가 맞지 않습니다: ' + name);
      const match = eligible.find(fn => fn.params.length === args.length &&
        args.every((arg, index) => this.resolveType(this.expressionType(arg, caller)) === this.resolveType(fn.params[index].type))) ??
        eligible.find(fn => fn.params.length === args.length) ?? eligible[0];
      const local = new Scope(this.global);
      for (const [index, parameter] of match.params.entries()) {
        const arg = args[index];
        const target = parameter.ref ? yield* this.location(arg, caller) :
          cell(parameter.type, this.coerce(parameter.type,
            yield* this.evaluate(arg ?? parameter.default, arg ? caller : local), node));
        local.cells.set(parameter.name, target);
      }
      const result = yield* this.executeList(match.body.body, local);
      if (result === BREAK || result === CONTINUE) fail(node, '반복문 밖에서 break 또는 continue를 사용했습니다.');
      return this.coerce(match.type, result?.value, node);
    } finally {
      this.stackDepth--;
    }
  }

  *builtin(name, args, node) {
    switch (name) {
      case 'pinMode': {
        const pin = this.pin(args[0], node);
        if (number(args[1], node) === 2) this.pullups.add(pin);
        else this.pullups.delete(pin);
        return;
      }
      case 'pulseIn': {
        const pin = this.pin(args[0], node);
        const timeout = args.length > 2 ? number(args[2], node) : 1000000;
        const echo = this.sonar ? this.sonar(pin, this.lastTrigger) : 0;
        const width = echo > 0 && echo <= timeout ? Math.round(echo) : 0;
        yield (width || timeout) / 1000;
        return width;
      }
      case 'analogRead': {
        this.hasSensorRead = true;
        const pin = this.pin(args[0], node);
        const channel = pin >= 14 ? pin - 14 : pin;
        return this.sensorAdc?.[channel] ?? ((channel < 3 && this.bits & (4 >> channel)) ? 800 : 30);
      }
      case 'digitalRead': {
        this.hasSensorRead = true;
        const pin = this.pin(args[0], node);
        if (pin >= 14 && pin <= 16) return Number(Boolean(this.bits & (4 >> (pin - 14))));
        if (this.pullups.has(pin)) return 1;
        return this.outputs[pin];
      }
      case 'digitalWrite': {
        const pin = this.pin(args[0], node);
        if (truth(args[1])) this.lastTrigger = pin;
        this.outputs[pin] = truth(args[1]) ? 1 : 0;
        if (PWM_PINS.has(pin)) this.pwm[pin] = this.outputs[pin] * 255;
        return;
      }
      case 'analogWrite': {
        const pin = this.pin(args[0], node);
        const duty = Math.max(0, Math.min(255, Math.trunc(number(args[1], node))));
        this.pwm[pin] = PWM_PINS.has(pin) ? duty : (duty >= 128 ? 255 : 0);
        this.outputs[pin] = duty >= 128 ? 1 : 0;
        return;
      }
      case 'delay':
      case 'delayMicroseconds':
        yield Math.max(0, number(args[0], node)) / (name === 'delay' ? 1 : 1000);
        return;
      case 'millis':
      case 'micros':
        this.hasClockRead = true;
        return Math.floor(this.time * (name === 'micros' ? 1000 : 1)) >>> 0;
      case 'SoftwareSerial': {
        const port = new SerialPort();
        port.software = true;
        return port;
      }
      case 'LiquidCrystal_I2C': {
        this.lcd = new LcdDevice(number(args[1], node), number(args[2], node));
        return this.lcd;
      }
      case 'String': return printable(args[0]);
      case 'F': return new Pointer(printable(args[0]));
      case 'strlen':
      case 'strlen_P': return printable(args[0]).length;
      case 'strcmp': {
        const left = printable(args[0]);
        const right = printable(args[1]);
        return left === right ? 0 : left < right ? -1 : 1;
      }
      case 'pgm_read_byte': return this.indexCell(args[0], 0, node).value & 255;
      case 'abs': return Math.abs(number(args[0], node));
      case 'min': return Math.min(number(args[0], node), number(args[1], node));
      case 'max': return Math.max(number(args[0], node), number(args[1], node));
      case 'constrain': return Math.max(number(args[1], node), Math.min(number(args[2], node), number(args[0], node)));
      case 'map': {
        const [value, from, to, low, high] = args.map(arg => number(arg, node));
        if (from === to) fail(node, 'map 입력 범위가 비어 있습니다.');
        return Math.trunc((value - from) * (high - low) / (to - from)) + low;
      }
      case 'sq': return number(args[0], node) ** 2;
      case 'sqrt': return Math.sqrt(number(args[0], node));
      case 'round': return Math.round(number(args[0], node));
      case 'floor': return Math.floor(number(args[0], node));
      case 'ceil': return Math.ceil(number(args[0], node));
      default: fail(node, '시뮬레이터에서 지원되지 않는 함수: ' + name);
    }
  }

  pin(value, node) {
    const pin = number(value, node);
    if (!Number.isInteger(pin) || pin < 0 || pin >= PIN_COUNT) fail(node, '보드 핀 번호가 범위를 벗어났습니다.');
    return pin;
  }

  lcdCall(lcd, method, args, node) {
    if (method === 'init' || method === 'begin' || method === 'clear') {
      lcd.lines = lcd.lines.map(() => ' '.repeat(lcd.columns));
      lcd.column = lcd.row = 0;
      if (method === 'init') lcd.backlight = true;
      lcd.version++;
      return;
    }
    if (method === 'backlight' || method === 'noBacklight') {
      lcd.backlight = method === 'backlight';
      lcd.version++;
      return;
    }
    if (method === 'home') {
      lcd.column = lcd.row = 0;
      return;
    }
    if (method === 'setCursor') {
      lcd.column = number(args[0], node);
      lcd.row = number(args[1], node);
      return;
    }
    if (method === 'write' || method === 'print' || method === 'println') {
      let text = printable(args[0]);
      if (method === 'write' && (typeof args[0] === 'number' || typeof args[0] === 'boolean')) {
        text = String.fromCharCode(Number(args[0]) & 255);
      }
      lcd.put(text);
      return text.length;
    }
    fail(node, '지원되지 않는 LCD 기능: ' + method);
  }

  wireCall(method, node) {
    if (method === 'endTransmission') return 0;
    if (method === 'getWireTimeoutFlag') return false;
    if (['begin', 'end', 'setWireTimeout', 'clearWireTimeoutFlag', 'beginTransmission'].includes(method)) return;
    fail(node, '지원되지 않는 I2C 기능: ' + method);
  }

  serial(method, args, node, port) {
    // 실제 SoftwareSerial처럼 begin()을 부르기 전에는 아무것도 받지 못한다(통합본에서 begin이 빠져 stop을 못 받던 오류를 잡기 위해).
    if (method === 'begin') { if (port) port.begun = true; return; }
    if (method === 'end' || method === 'flush' || method === 'listen') return;
    if (method === 'availableForWrite') return 0;
    const input = port?.software && port.begun ? this.serialInput : null;
    if (method === 'available') return input ? input.length : 0;
    if (method === 'read') return input?.length ? input.shift() : -1;
    if (method === 'peek') return input?.length ? input[0] : -1;
    if (method !== 'write' && method !== 'print' && method !== 'println') fail(node, '지원되지 않는 시리얼 기능: ' + method);
    let output = printable(args[0]);
    if (method === 'write' && (typeof args[0] === 'number' || typeof args[0] === 'boolean')) {
      output = String.fromCharCode(Number(args[0]) & 255);
    } else if (typeof args[0] === 'number' && Number.isInteger(args[1]) && args[1] >= 2 && args[1] <= 36) {
      output = args[0].toString(args[1]).toUpperCase();
    }
    if (method === 'println') output += '\n';
    for (const character of output.slice(0, 8192)) {
      if (character === '\n') {
        const line = this.serialBuffer.trim();
        this.serialBuffer = '';
        if (line) this.serialLine(line);
      } else if (character !== '\r' && this.serialBuffer.length < 512) {
        this.serialBuffer += character;
      }
    }
    return output.length;
  }

  serialLine(line) {
    if (this.serialLinesBudget-- <= 0) return;
    if (!this.projectLifecycle) {
      this.onEvent(line, this.bits);
      return;
    }
    if (/^[01]{3}$/.test(line)) return;
    const match = line.match(/^(.+?) ([01]{3})$/);
    const label = match?.[1] ?? line;
    const pattern = match ? Number.parseInt(match[2], 2) : this.bits;
    if (!/^(?:AI|AF|AR|AB|AC|FS|FC|UA|UC|UR|TR|TC|LC|RC)(?:$| )/.test(label)) this.phase = label;
    this.onEvent(label, pattern);
  }
}

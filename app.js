import { parseSketch } from './sketch-parser.js';
import { SketchController, validateSketch } from './sketch-runtime.js';
import { SKETCH_SOURCES } from './sketch-sources.js';
import { CAR, createCar, readLineReflectance, readSensors, sensorPoints, stepCar } from './physics.js';
import { COURSES } from './course.js';
import { ProjectRun } from './project-run.js';
import {
  CONE_BASE_SIZE, CONE_BOTTOM_DIAMETER, NODES, OBJECT_NAMES, OBJECT_SITES, PARKING_LINE_X, ROADS, VALID_PAIRS,
  buildWorld, collision, expectedLcdLine, parkedAllWheels, randomBlocked, randomObjects,
  sonarEchoMicros, validBlockedPair,
} from './section3-world.js';

const POLL_MS = 20;
const DEG = 180 / Math.PI;
const ROUTE = ['유턴', '우회전', '우회전', '유턴', '좌회전', '좌회전'];
const COURSE_PRESETS = {
  section3: [
    ['s3practice', '구간 3 코드 연습 시험판 · 2바퀴 후 주차'],
    ['r10', 'R10 최신 수정본 · 교차로 정렬'],
    ['r11', 'R11 최신 수정본 · 반복 정렬 생략'],
    ['r12', 'R12 최신 수정본 · Threshold 센서 순서'],
  ],
  section1: [['lfs', 'LFS 통합본 · 연습·프로젝트 구간 1 공통']],
  project1: [['lfs', 'LFS 통합본 · 연습·프로젝트 구간 1 공통']],
  project3: [['s3mission', '구간 3 전체 주행 · rev6 기반']],
  projectFull: [['projectFull', '프로젝트 전체 · 구간 1 LFS → 구간 3 rev6']],
};
const PROJECT_EVENTS = {
  curtainLifted: '완전 정지 1초 확인 · 암막 제거',
  curtainReinstalled: '암막 직선 통과 · 암막 재설치',
  section2Entered: '구간 2 진입 · 모터 출력 차단',
  section2Settled: '구간 2 완전 정지',
};
const PHASE_LABELS = {
  JUNCTION_CANDIDATE: '교차로 확인 중',
  JUNCTION_OPPOSITE: '반대편 센서 감지',
  JUNCTION_REJECT: '교차로 후보 기각',
  JUNCTION_UTURN_EXIT_REJECT: '유턴 직후 교차로 후보 기각',
  ALIGN_UTURN_FWD_RECONTACT: '유턴 전 가로선 재접촉',
  ENTRY_STOP_FWD: '교차로 접근 · 정지',
  ENTRY_STOP_OTHER: '교차로 접근 · 정지',
  ENTRY_STOP_EXTEND: '교차로 접근 · 정지 유지',
  ADVANCE_BEGIN: '교차로 접근 · 재출발',
  ADVANCE_OUTER_FALL: '교차로 진입 · 정지',
  LEFT_ADVANCE_CENTER_FALL: '좌회전 진입 · 중앙 센서 해제',
  LEFT_LOCAL_RECONTACT: '좌회전 진입 · 가로선 재감지',
  ENTRY_FORWARD: '회전 진입 · 직진',
  ENTRY_SENSOR: '회전 진입 · 정지 후 확인',
  ENTRY_READY: '회전 진입 조건 충족',
  ENTRY_DRIFT: '정지 중 센서값 변화',
  ALIGN_DONE: '교차로 정렬 완료',
  ALIGN_FALLBACK: '교차로 접촉 복구 중',
  LEFT_RECONTACT_B: '좌회전 · 왼쪽 바퀴 후진',
  RIGHT_RECONTACT_A: '우회전 · 오른쪽 바퀴 후진',
  LEFT_TURN_A: '좌회전 · 오른쪽 바퀴 전진',
  RIGHT_TURN_B: '우회전 · 왼쪽 바퀴 전진',
  UTURN_STAGE_1: '유턴 1단계 · 진입',
  UTURN_SIDE_RECOVERY: '유턴 1단계 · 외측 센서로 복구',
  UTURN_STAGE_2: '유턴 2단계 · 왼쪽 바퀴 후진',
  UTURN_STAGE_3: '유턴 3단계 · 직진',
  UTURN_WIDE_CROSS_STOP: '유턴 · 가로선 통과 확인',
  UTURN_STAGE_4: '유턴 4단계 · 중앙 재감지',
  UTURN_CROSSING_UNCONFIRMED: '유턴 중단 · 가로선 통과 미확인',
  UTURN_EXIT_WRONG_ORDER: '유턴 중단 · 출구 센서 순서 불일치',
  ROUTE_ACTION_DONE: '교차로 동작 완료',
  TURN_ADC_PEAK_PASSED: '회전 · 중앙 센서 ADC 최대점 통과',
  TURN_LOCAL_PEAK: '회전 · 현재 띠에서 중앙 반사값 정점 확인',
  EXIT_TRIM: '회전 출구 · 중앙 센서값으로 보정',
  EXIT_TRIM_STALLED: '회전 출구 · 보정 중단',
  EXIT_RECOVERY: '회전 출구 · 주행선 재탐색',
  EXIT_RETRACE_LOST: '회전 출구 · 후진 중 선 재확인 실패',
  EXIT_RECONNECTED: '회전 출구 · 중앙선 재확인',
  EXIT_NOT_FOUND: '회전 출구 · 복구 중단',
  LINE_LOST: '중앙선 감지 끊김 · 모터 정지',
  TURN_EXIT_TIMEOUT: '회전 출구 탐색 시간 초과',
  TURN_RECONTACT_TIMEOUT: '회전 전 선 재감지 시간 초과',
  TURN_APPROACH_TIMEOUT: '회전 진입 시간 초과',
  AT_NODE: '교차로 도착',
  SCAN_OBJECT_F: '앞쪽 초음파 · 물체 위치 측정',
  SCAN_OBJECT_R: '오른쪽 초음파 · 물체 위치 측정',
  SCAN_ROAD_F: '앞쪽 초음파 · 도로 측정',
  SCAN_ROAD_R: '오른쪽 초음파 · 도로 측정',
  ROAD_BLOCKED: '막힌 길 확인',
  ROAD_CLEAR: '열린 길 확인',
  OBJECT_PRESENT: '물체 있음',
  OBJECT_EMPTY: '물체 없음',
  ROUTE_CONFIRMED: '막힌 길 두 개 확정 · 경로 결정',
  ACTION_STRAIGHT: '교차로 직진',
  ACTION_LEFT: '교차로 좌회전',
  ACTION_RIGHT: '교차로 우회전',
  ACTION_UTURN: '교차로 유턴(왼쪽)',
  ACTION_UTURN_R: '교차로 유턴(오른쪽)',
  UTURN_STAGE_2_R: '오른쪽 유턴 2단계 · 오른쪽 바퀴 후진',
  UTURN_STAGE_3_R: '오른쪽 유턴 3단계 · 직진',
  UTURN_STAGE_4_R: '오른쪽 유턴 4단계 · 중앙 재감지',
  STRAIGHT_STAGE_1: '직진 · 가로선 통과',
  STRAIGHT_DONE: '직진 완료',
  SCAN_BACK_START: '막다른 길 · 교차로까지 후진',
  SCAN_BACK_END: '막다른 길 · 후진 완료',
  SCAN_LEAVE_CROSS: '측정 후 가로선 통과',
  PARKING_SEARCH_LEFT: '주차 · 왼쪽으로 선 찾기',
  PARKING_SEARCH_RIGHT: '주차 · 오른쪽으로 선 찾기',
  PARKING_SIDE: '주차 · 바깥 센서 쪽으로 보정',
  PARKING_LINE_END: '주차 · 선 끝 확인',
  PARKING_ALIGNED: '주차 · 정렬 완료',
  PARKED: '주차 완료 · LCD 출력',
  MISSION_FAULT: '구간 3 중단',
  PAUSED: '블루투스 stop · 일시 정지',
  RESUMED: '블루투스 start · 주행 재개',
};
const MAX_SKETCH_BYTES = 200_000;
const EXAMPLE_SKETCH = `// LL·FF·RR: A0·A1·A2, 오른쪽 모터: 6/7/3, 왼쪽: 5/4/2
void drive(int left, int right) {
  digitalWrite(7, HIGH);
  digitalWrite(3, LOW);
  digitalWrite(4, HIGH);
  digitalWrite(2, LOW);
  analogWrite(5, left);
  analogWrite(6, right);
}

void setup() {
  pinMode(6, OUTPUT);
  pinMode(7, OUTPUT);
  pinMode(3, OUTPUT);
  pinMode(5, OUTPUT);
  pinMode(4, OUTPUT);
  pinMode(2, OUTPUT);
}

void loop() {
  bool left = analogRead(A0) > 200;
  bool center = analogRead(A1) > 200;
  bool right = analogRead(A2) > 200;

  if (center) drive(90, 90);
  else if (left) drive(0, 120);
  else if (right) drive(120, 0);
  else drive(0, 0);
  delay(20);
}
`;
const statusLabels = { ready: '준비', running: '주행 중', paused: '일시정지', stopped: '중단' };
const sensorMasks = [4, 2, 1];
const ui = Object.fromEntries(
  Array.from(document.querySelectorAll('[id]'), (element) => [element.id, element]),
);
const canvas = ui.track;
const ctx = canvas.getContext('2d');
const settings = {};
let car, controller, bits, elapsed, status, trail, routeIndexShown;
let activeCourse = COURSES.section3;
let activeSketch;
let projectRun;
// 전체 코스: 구간 2 정지 뒤 start를 보낼 시각(ms). null이면 보낼 예정 없음.
let fullStartAt = null;
// 전체 코스: 구간 2에 들어서면 stop을 보낸다.
let fullStopPending = false;
let fullStopSent = false;
// 구간 3 배치: 막힌 길 두 개와 물체 네 개
const s3Layout = { mode: 'random', blocked: randomBlocked(), objects: randomObjects() };
let world = null;
let lcdVersionShown = -1;
const sketchesByCourse = new Map();
let lastCustomSource = EXAMPLE_SKETCH;
let noticeShown = '';
let placing = false;
let pendingPose;
let carry = 0;
let lastFrame = 0;
let frameId = 0;
let view;
const events = [];
let logDirty = true;

const routeItems = ROUTE.map((action, index) => {
  const item = document.createElement('li');
  const number = document.createElement('span');
  number.className = 'route-index';
  number.textContent = index + 1;
  item.append(number, action);
  ui.route.append(item);
  return item;
});

function timeText(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const minute = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const second = String(totalSeconds % 60).padStart(2, '0');
  return minute + ':' + second + '.' + String(Math.floor((ms % 1000) / 10)).padStart(2, '0');
}

function addEvent(label, pattern) {
  const sample = Number.isInteger(pattern) && pattern >= 0 && pattern <= 7 ? pattern : bits;
  events.unshift({ label, pattern: sample, at: elapsed });
  if (events.length > 90) events.pop();
  logDirty = true;
}

function renderLog() {
  if (!logDirty) return;
  logDirty = false;
  const rows = events.map(({ label, pattern, at }) => {
    const row = document.createElement('tr');
    for (const value of [timeText(at), pattern.toString(2).padStart(3, '0'), label]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    return row;
  });
  if (!rows.length) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 3;
    cell.textContent = '주행 기록이 아직 없습니다.';
    row.append(cell);
    rows.push(row);
  }
  ui.events.replaceChildren(...rows);
}

function reset(pose = activeCourse.launch, nextStatus = 'ready') {
  cancelAnimationFrame(frameId);
  frameId = 0;
  carry = 0;
  lastFrame = 0;
  status = nextStatus;
  elapsed = 0;
  car = createCar(pose);
  projectRun = activeCourse.project ? new ProjectRun(activeCourse.project) : null;
  world = activeCourse.section3 ? buildWorld(s3Layout.blocked, s3Layout.objects) : null;
  controller = new SketchController(activeSketch.program, addEvent, {
    projectLifecycle: activeSketch.projectLifecycle,
    sonar: world ? (echoPin) => sonarEchoMicros(car, world, echoPin) : null,
  });
  lcdVersionShown = -1;
  fullStartAt = null;
  fullStopPending = false;
  fullStopSent = false;
  const practiceSketch = activeSketch.key === 's3practice';
  if ((world && !activeCourse.full && ui['s3-autostart'].checked) || practiceSketch) controller.sendSerial('start\n');
  bits = readSensors(car, activeCourse.segments, activeCourse.tapeWidth);
  trail = [{ x: car.x, y: car.y }];
  routeIndexShown = -1;
  setSketchNotice('');
  events.length = 0;
  if (world) {
    addEvent('배치 · 막힌 길 ' + world.blocked.join('·') + ' · 물체 ' +
      world.objects.map(index => OBJECT_NAMES[index]).join(' '), bits);
    if (ui['s3-autostart'].checked && !activeCourse.full) addEvent('블루투스 입력 · start', bits);
  }
  if (practiceSketch) addEvent('블루투스 입력 · start', bits);
  updateSection3Panel();
  logDirty = true;
  renderLog();
  redraw();
}

function advance() {
  if (projectRun?.section2 === 'settled' && !activeCourse.full) {
    reset(activeCourse.launch, status);
    addEvent('구간 2 정지 완료 · 출발점에서 재시작', bits);
    return false;
  }

  const { segments, tapeWidth, view: bounds } = activeCourse;
  const reading = readSensors(car, segments, tapeWidth);
  bits = reading;
  const previousX = car.x;
  if (!projectRun?.section2 || activeCourse.full) {
    let adc = activeSketch.useReflectance ? readLineReflectance(car, segments, tapeWidth) : undefined;
    if (projectRun) {
      if (projectRun.enterCurtain(car, elapsed)) addEvent('암막 진입 · 조도 변화', bits);
      // Sparse ADC leaves the original binary line readings in A0–A2 intact.
      adc ??= [];
      adc[3] = projectRun.lightAdc;   // 조도 센서: A3
    }
    controller.update(reading, adc);
  }
  stepCar(car, controller.leftPWM, controller.rightPWM, settings, POLL_MS / 1000);
  elapsed += POLL_MS;

  const projectEvent = projectRun?.afterMotion(car, previousX, controller.leftPWM === 0 && controller.rightPWM === 0, elapsed);
  if (activeCourse.full) {
    // 전체 코스: 구간 2에 들어서면 블루투스 stop, 완전히 멈추고 1초 뒤 start(자동 전송을 켠 경우)
    if (projectEvent === 'section2Entered') {
      addEvent(PROJECT_EVENTS.section2Entered.split(' · ')[0], bits);
      fullStopPending = true;
    } else if (projectEvent) addEvent(PROJECT_EVENTS[projectEvent], bits);
    const zone = activeCourse.project.section2Entry;
    // 구간 2에 들어서자마자(갈림길에서 꺾은 직후 비뚤어진 채로) stop을 보낸다.
    if (fullStopPending && car.x <= zone.maxX) {
      fullStopPending = false;
      fullStopSent = true;
      addEvent('구간 2 진입 · 블루투스 입력 · stop', bits);
      controller.sendSerial('stop\n');
    }
    // stop 뒤 완전히 멈추면 1초 뒤 start(자동 전송을 켠 경우)
    if (fullStopSent && fullStartAt === null && projectRun.section2 !== 'section3' &&
        controller.leftPWM === 0 && controller.rightPWM === 0 && car.speed === 0 && car.angularVelocity === 0) {
      fullStopSent = false;
      addEvent(PROJECT_EVENTS.section2Settled, bits);
      if (ui['s3-autostart'].checked) fullStartAt = elapsed + 1000;
      else projectRun.section2 = 'settled';
    }
    if (fullStartAt !== null && elapsed >= fullStartAt) {
      fullStartAt = null;
      projectRun.section2 = 'section3';
      addEvent('블루투스 입력 · start (구간 3 시작)', bits);
      controller.sendSerial('start\n');
    }
  } else {
    if (projectEvent === 'section2Entered') controller.stop();
    if (projectEvent) addEvent(PROJECT_EVENTS[projectEvent], bits);
  }

  const lastPoint = trail.at(-1);
  if (Math.hypot(lastPoint.x - car.x, lastPoint.y - car.y) >= 0.6) {
    trail.push({ x: car.x, y: car.y });
    if (trail.length > 2200) trail.shift();
  }

  const hit = collision(car, world);
  if (hit) {
    status = 'stopped';
    controller.phase = '충돌 · ' + hit;
    addEvent(controller.phase, bits);
  } else if (controller.stopped) {
    status = 'stopped';
  } else if (car.x < bounds.minX || car.x > bounds.maxX || car.y < bounds.minY || car.y > bounds.maxY) {
    status = 'stopped';
    controller.phase = '코스 표시 범위 이탈';
    addEvent(controller.phase, bits);
  }
  // Draw a stationary frame before returning the car to the start.
  return activeCourse.full || projectEvent !== 'section2Settled';
}

function animate(now) {
  if (status !== 'running') return;
  const playback = Number(ui.rate.value);
  if (lastFrame !== 0) carry += Math.min(120, now - lastFrame) * playback;
  lastFrame = now;
  while (carry >= POLL_MS && status === 'running') {
    carry -= POLL_MS;
    if (!advance()) break;
  }
  redraw();
  frameId = status === 'running' ? requestAnimationFrame(animate) : 0;
}

function pause() {
  if (status === 'running') {
    status = 'paused';
    cancelAnimationFrame(frameId);
    frameId = 0;
    redraw();
  }
}

function setPlacing(enabled) {
  placing = enabled;
  if (enabled) pause();
  ui.place.setAttribute('aria-pressed', String(placing));
  ui['map-wrap'].classList.toggle('placing', placing);
  ui['map-hint'].hidden = !placing;
}

function redraw() {
  ui.status.dataset.status = status;
  ui['status-label'].textContent = statusLabels[status];
  ui.clock.textContent = timeText(elapsed);
  ui.play.disabled = status === 'stopped';
  ui.step.disabled = status === 'running' || status === 'stopped';
  ui['play-icon'].textContent = status === 'running' ? 'Ⅱ' : '▶';
  ui['play-label'].textContent = status === 'running' ? '일시정지' : status === 'paused' ? '이어서 주행' : '주행 시작';

  if (projectRun) {
    let label = '암막 설치됨';
    if (projectRun.section2 === 'section3') label = '구간 3 주행';
    else if (projectRun.section2 === 'settled') label = activeCourse.full ? '구간 2 · 정지 완료 · start 대기' : '구간 2 · 정지 완료';
    else if (projectRun.section2 === 'stopping') label = '구간 2 · 감속 중';
    else if (projectRun.curtain === 'lifted') label = '암막 제거됨';
    else if (projectRun.restingSince !== null) label = '완전 정지 · 암막 제거 대기';
    else if (projectRun.curtain === 'occupied') label = '암막 안 · 정지 확인 중';
    if (ui['project-state'].textContent !== label) ui['project-state'].textContent = label;
  }

  [ui['bit-left'], ui['bit-center'], ui['bit-right']].forEach((element, index) => {
    const enabled = (bits & sensorMasks[index]) !== 0;
    element.textContent = enabled ? '1' : '0';
    element.parentElement.classList.toggle('on', enabled);
  });
  ui['pwm-left'].textContent = status === 'stopped' ? 0 : controller.leftPWM;
  ui['pwm-right'].textContent = status === 'stopped' ? 0 : controller.rightPWM;
  ui.speed.textContent = car.forwardSpeed.toFixed(1);
  ui.yaw.textContent = (car.angularVelocity * DEG).toFixed(0);
  const phaseTag = controller.phase.split(' ')[0];
  ui.phase.textContent = activeSketch.key !== 'custom' && Object.hasOwn(PHASE_LABELS, phaseTag)
    ? PHASE_LABELS[phaseTag] : controller.phase;
  if (controller.error) setSketchNotice(errorText(controller.error));
  ui.stall.hidden = status === 'stopped' || !car.steeringStalled;

  if (routeIndexShown !== controller.routeIndex) {
    routeItems.forEach((item, index) => {
      if (index === controller.routeIndex) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
    });
    routeIndexShown = controller.routeIndex;
  }
  updateSection3Panel();
  renderLog();
  draw();
}

// 구간 3: 배치 설명, LCD 화면, 결과 판정
function updateSection3Panel() {
  const practice = !world && activeSketch?.key === 's3practice';
  if (!world && !practice) return;
  if (world) {
    ui['s3-layout'].textContent = '막힌 길 ' + world.blocked.join(', ') + ' · 물체 ' +
      world.objects.map(index => OBJECT_NAMES[index]).join(' ');
  }
  const lcd = controller?.lcd;
  const version = lcd ? lcd.version : -2;
  if (version !== lcdVersionShown) {
    lcdVersionShown = version;
    ui['lcd-row0'].textContent = lcd ? lcd.lines[0] : '';
    ui['lcd-row1'].textContent = lcd ? lcd.lines[1] : '';
    ui['s3-lcd'].classList.toggle('lit', Boolean(lcd?.backlight));
  }
  const missionState = controller?.global.cells.get('mission_state')?.value;
  let result = '';
  if (practice) {
    if (missionState === 2) result = '연습 코스 주행 완료 · 선 끝 주차';
    else if (missionState === 3) result = '주행 중단 · LCD의 사유를 확인하세요';
  } else if (missionState === 2 && lcd) {
    const shown = lcd.lines[0].trim();
    const expected = expectedLcdLine(world);
    result = (shown === expected ? '탐색 결과 정답' : '탐색 결과 오답(정답 ' + expected + ')') +
      ' · ' + (parkedAllWheels(car) ? '모든 바퀴가 주차선 통과' : '주차선을 넘지 못한 바퀴 있음');
  } else if (missionState === 3) {
    result = '주행 중단 · LCD의 사유를 확인하세요';
  }
  if (ui['s3-result'].textContent !== result) ui['s3-result'].textContent = result;
}

// 슬라이더와 숫자 입력란 중 하나가 바뀌면 다른 쪽을 맞추고 값을 적용한다(0~100%).
function updateParameter(value, slider, field, key) {
  const number = Math.min(100, Math.max(0, Number(value)));
  settings[key] = number;
  slider.value = String(number);
  if (document.activeElement !== field) field.value = String(number);
  slider.style.setProperty('--fill', number + '%');
  if (car) redraw();
}

function fitView(width, height) {
  const bounds = activeCourse.view;
  const worldWidth = bounds.maxX - bounds.minX;
  const worldHeight = bounds.maxY - bounds.minY;
  const padding = 15;
  const scale = Math.min((width - padding * 2) / worldWidth, (height - padding * 2) / worldHeight);
  return {
    scale,
    ox: (width - worldWidth * scale) / 2 - bounds.minX * scale,
    oy: (height - worldHeight * scale) / 2 - bounds.minY * scale,
  };
}

function pathLine(x0, y0, x1, y1) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function roundBox(x, y, w, h, radius) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
}

function drawBoard() {
  const { board, start, segments, tapeWidth, junctions } = activeCourse;
  ctx.lineWidth = 0.38;
  ctx.strokeStyle = '#cfdadd';
  ctx.fillStyle = '#f3f6f6';
  roundBox(board.minX, board.minY, board.maxX - board.minX, board.maxY - board.minY, 2);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.clip();
  for (let x = Math.ceil(board.minX / 10) * 10; x <= board.maxX; x += 10) {
    pathLine(x, board.minY, x, board.maxY);
  }
  for (let y = Math.ceil(board.minY / 10) * 10; y <= board.maxY; y += 10) {
    pathLine(board.minX, y, board.maxX, y);
  }
  ctx.restore();

  ctx.strokeStyle = '#212830';
  ctx.lineWidth = tapeWidth;
  ctx.lineCap = 'round';
  for (const [x0, y0, x1, y1] of segments) pathLine(x0, y0, x1, y1);
  ctx.lineCap = 'butt';

  if (projectRun) drawProjectMarkers();
  if (world) drawSection3World();

  ctx.lineWidth = 0.4;
  ctx.textBaseline = 'top';
  ctx.font = '600 4.3px "Malgun Gothic", "Noto Sans KR", sans-serif';
  for (const { x, y, label } of junctions) {
    const right = x + 5;
    const bottom = y + 5;
    const w = ctx.measureText(label).width + 4;
    roundBox(right, bottom, w, 7.3, 1.25);
    ctx.strokeStyle = '#c4d3d7';
    ctx.fillStyle = '#f8fafb';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#37555f';
    ctx.fillText(label, right + 2, bottom + 1.5);
  }

  ctx.setLineDash([1.2, 1.25]);
  ctx.lineWidth = 0.55;
  ctx.strokeStyle = '#096862';
  const markerX = Math.sin(start.heading);
  const markerY = -Math.cos(start.heading);
  pathLine(start.x + 3.5 * markerX, start.y + 3.5 * markerY,
    start.x + 11.5 * markerX, start.y + 11.5 * markerY);
  ctx.setLineDash([]);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#116a65';
  ctx.fillText('출발', start.x + 16 * markerX, start.y + 12.6 * markerY - 2 * Math.abs(markerX));
  ctx.textAlign = 'start';
}

function drawProjectMarkers() {
  const { section2Entry, curtain } = projectRun.layout;
  ctx.save();
  ctx.font = '600 5px "Malgun Gothic", "Noto Sans KR", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = '#147381';
  ctx.lineWidth = 0.8;
  ctx.setLineDash([2, 1.2]);
  pathLine(section2Entry.maxX, section2Entry.minY, section2Entry.maxX, section2Entry.maxY);
  ctx.fillStyle = '#174d61';
  ctx.textAlign = 'right';
  ctx.fillText('구간 2', section2Entry.maxX - 3, section2Entry.maxY + 2.5);
  ctx.textAlign = 'left';

  const lifted = projectRun.curtain === 'lifted';
  ctx.setLineDash(lifted ? [2, 1.2] : []);
  roundBox(curtain.minX, curtain.minY, curtain.maxX - curtain.minX, curtain.maxY - curtain.minY, 2);
  if (!lifted) {
    ctx.fillStyle = '#263b54a6';
    ctx.fill();
  }
  ctx.strokeStyle = lifted ? '#667e89' : '#223247';
  ctx.stroke();
  ctx.fillStyle = '#30455b';
  ctx.fillText(lifted ? '암막 제거' : '암막', curtain.maxX + 3, (curtain.minY + curtain.maxY) / 2);
  ctx.restore();
}

function drawLabel(text, x, y, fill, stroke, color) {
  ctx.font = '700 4.6px "Malgun Gothic", "Noto Sans KR", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.beginPath();
  ctx.arc(x, y, 3.4, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 0.45;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(text, x, y + 0.2);
}

function drawSection3World() {
  ctx.save();
  // 구간 2(출발)와 Parking 영역
  const { section2Entry } = activeCourse.section3;
  ctx.fillStyle = '#e9852633';
  ctx.strokeStyle = '#c96a12';
  ctx.lineWidth = 0.5;
  ctx.setLineDash([1.6, 1]);
  roundBox(section2Entry.minX, section2Entry.minY, section2Entry.maxX - section2Entry.minX,
    section2Entry.maxY - section2Entry.minY, 1.5);
  ctx.fill();
  ctx.stroke();
  roundBox(PARKING_LINE_X, NODES.N_06[1] - 10, 216 + 6 - PARKING_LINE_X, 20, 1.5);
  ctx.fill();
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = '700 4.6px "Malgun Gothic", "Noto Sans KR", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#a2520c';
  ctx.fillText('구간 2 · 출발', (section2Entry.minX + section2Entry.maxX) / 2, section2Entry.minY - 3.5);
  ctx.fillText('Parking', (PARKING_LINE_X + 222) / 2, NODES.N_06[1] + 13.5);

  // 도로 번호
  for (let road = 1; road <= 7; road++) {
    const [a, b] = ROADS[road].map(name => NODES[name]);
    const x = (a[0] + b[0]) / 2;
    const y = (a[1] + b[1]) / 2;
    // 막힌 길의 벽(도로 양쪽 12 cm)과 겹치지 않도록 도로 옆에 둔다.
    const offsetX = a[1] === b[1] ? 0 : 16.5;
    const offsetY = a[1] === b[1] ? -16.5 : 0;
    drawLabel(String(road), x + offsetX, y + offsetY, '#ffffff', '#7b8d95', '#37555f');
  }
  // 막힌 길: 종이 벽
  for (const { segment: [x0, y0, x1, y1] } of world.walls) {
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#b4372d';
    pathLine(x0, y0, x1, y1);
    ctx.lineCap = 'butt';
  }
  // 물체 위치 A~H와 물체(콘: 정사각형 받침 + 원뿔)
  const half = CONE_BASE_SIZE / 2;
  OBJECT_SITES.forEach(([x, y], index) => {
    const present = world.objects.includes(index);
    if (present) {
      roundBox(x - half, y - half, CONE_BASE_SIZE, CONE_BASE_SIZE, 1.2);
      ctx.fillStyle = '#9fe3a8';
      ctx.fill();
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = '#2f9b45';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, CONE_BOTTOM_DIAMETER / 2, 0, 2 * Math.PI);
      ctx.fillStyle = '#4cc764';
      ctx.fill();
      ctx.stroke();
    }
    // 위치 표시는 콘 바깥쪽(보드 가장자리 쪽이 아니면 가지 선 끝 너머)에 둔다.
    const labelX = x < 20 ? x + half + 4 : x + half + 4;
    const labelY = y < 40 ? y - half + 1 : y > 160 ? y + half - 1 : y - half - 2;
    drawLabel(OBJECT_NAMES[index], labelX, labelY, present ? '#eafbea' : '#f8fafb',
      present ? '#2f9b45' : '#b8c6cb', present ? '#1d6b2d' : '#7a8f96');
  });
  // 교차로 이름
  ctx.font = '600 3.8px "Malgun Gothic", "Noto Sans KR", sans-serif';
  ctx.fillStyle = '#56707b';
  ctx.textAlign = 'left';
  for (const [name, [x, y]] of Object.entries(NODES)) ctx.fillText(name, x + 2.8, y + 4.6);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}

function drawTrail() {
  if (trail.length < 2) return;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(trail[0].x, trail[0].y);
  for (const point of trail.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.lineTo(car.x, car.y);
  ctx.strokeStyle = '#f6fffc';
  ctx.lineWidth = 1.75;
  ctx.stroke();
  ctx.strokeStyle = '#009c89';
  ctx.lineWidth = 0.9;
  ctx.stroke();
}

function drawCar() {
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.heading);
  ctx.lineWidth = 0.5;

  const signs = [-1, 1];
  const halfLength = CAR.length / 2;
  const halfWidth = CAR.width / 2;
  const wheelWidth = 3.7;
  const wheelLength = 6.6;
  for (const front of signs) {
    const x = front * CAR.wheelbase / 2 - wheelLength / 2;
    for (const side of signs) {
      const y = side * CAR.trackWidth / 2 - wheelWidth / 2;
      ctx.fillStyle = '#16232d';
      roundBox(x, y, wheelLength, wheelWidth, 1);
      ctx.fill();
      ctx.lineWidth = 0.32;
      ctx.strokeStyle = '#52636c';
      for (let inset = 1.4; inset < wheelLength - 0.8; inset += 1.15) {
        pathLine(x + inset, y + 0.35, x + inset, y + wheelWidth - 0.35);
      }
    }
  }
  ctx.lineWidth = 0.55;
  ctx.strokeStyle = '#0b484a';
  ctx.fillStyle = '#287c78';
  roundBox(-halfLength, -halfWidth + 1.9, CAR.length, CAR.width - 3.8, 2.3);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#67aaa3';
  roundBox(-9, -4.3, 17, 8.6, 1.8);
  ctx.fill();
  ctx.fillStyle = '#d4e9e5';
  roundBox(3.7, -3.1, 4.6, 6.2, 0.8);
  ctx.fill();
  ctx.fillStyle = '#15706c';
  roundBox(-7.4, -2.8, 8, 5.6, 0.7);
  ctx.fill();
  ctx.fillStyle = '#e8eee6';
  ctx.beginPath();
  ctx.moveTo(11.8, 0);
  ctx.lineTo(9.25, -1.6);
  ctx.lineTo(9.25, 1.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  if (!ui['show-sensors'].checked) return;
  sensorPoints(car).forEach((point, index) => {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 1.48, 0, 2 * Math.PI);
    ctx.fillStyle = bits & sensorMasks[index] ? '#8cf2c0' : '#f0f3f3';
    ctx.fill();
    ctx.lineWidth = 0.55;
    ctx.strokeStyle = '#0f4d52';
    ctx.stroke();
  });
}

function drawScale(width, height) {
  const size = 10 * view.scale;
  const x = width - size - 23;
  const y = height - 20;
  ctx.strokeStyle = '#56707b';
  ctx.lineWidth = 1.4;
  pathLine(x, y, x + size, y);
  pathLine(x, y - 3, x, y + 3);
  pathLine(x + size, y - 3, x + size, y + 3);
  ctx.fillStyle = '#47616e';
  ctx.font = '11px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('10 cm', x + size / 2, y - 5);
}

function draw() {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width <= 30 || height <= 30) return;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  view = fitView(width, height);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.fillStyle = '#e7edef';
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(view.ox, view.oy);
  ctx.scale(view.scale, view.scale);
  drawBoard();
  if (ui['show-trail'].checked) drawTrail();
  drawCar();
  ctx.restore();
  drawScale(width, height);
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

function setSketchNotice(message) {
  if (noticeShown === message) return;
  noticeShown = message;
  ui['sketch-notice'].textContent = message;
  ui['sketch-notice'].hidden = !message;
}

function setEditorError(message = '') {
  ui['sketch-error'].textContent = message;
  ui['sketch-error'].hidden = !message;
}

function updateCoursePicker(course) {
  ui['course-select'].value = course.id;
  ui['active-section'].textContent = course.label;
  ui['course-title'].textContent = course.title ?? course.label + ' 연습 코스';
  ui['course-subtitle'].textContent = course.project || course.section3 ? '프로젝트 지도 · 검은 띠 3.2 cm' : '프로젝트 데모 지도 · 검은 띠 3.2 cm';
  const section3 = course.id === 'section3';
  ui['section1-model'].hidden = course.id !== 'section1';
  ui['project1-model'].hidden = !course.project;
  ui['project-state'].hidden = !course.project;
  ui['section3-map-notes'].hidden = !section3;
  ui['project3-model'].hidden = !course.section3;
  ui['s3-panel'].hidden = !course.section3;
  ui['section3-code-notes'].hidden = !section3;

  const options = [...COURSE_PRESETS[course.id], ['custom', '직접 입력']].map(([key, label]) => {
    const option = document.createElement('option');
    option.value = key;
    option.textContent = label;
    return option;
  });
  ui['sketch-version'].replaceChildren(...options);
}

function activateSketch(key, source, course = activeCourse) {
  if (new TextEncoder().encode(source).length > MAX_SKETCH_BYTES) {
    throw new Error('스케치는 200 KB 이하로 입력해 주세요.');
  }
  const program = parseSketch(source);
  validateSketch(program);

  const useReflectance = program.globals.some(block => block.items?.some(item =>
    item.name === 'simulate_line_reflectance' && item.init?.value === true,
  ));
  if (activeCourse !== course) updateCoursePicker(course);
  activeCourse = course;
  const projectLifecycle = course.id === 'section3' && key !== 'custom';
  activeSketch = { key, source, program, useReflectance, projectLifecycle };
  sketchesByCourse.set(course.id, activeSketch);
  ui['sketch-version'].value = key;
  const label = {
    custom: '입력 코드',
    lfs: 'LFS 통합본',
    s3mission: '구간 3 전체 주행',
    s3practice: '구간 3 연습 시험판',
    projectFull: '프로젝트 전체',
  }[key] ?? key.toUpperCase() + ' 최신 수정본';
  ui['active-sketch-name'].textContent = label;
  ui['route-bar'].hidden = !projectLifecycle;
  ui['straight-start'].hidden = !projectLifecycle;
  // 연습 시험판: 구간 3 패널에서 LCD와 블루투스 입력만 보인다.
  const practicePanel = course.id === 'section3' && key === 's3practice';
  ui['s3-panel'].hidden = !(course.section3 || practicePanel);
  ui['s3-panel'].classList.toggle('practice', practicePanel);
  setPlacing(false);
  reset();
}

function openSketchEditor(source) {
  pause();
  setPlacing(false);
  setEditorError();
  ui['sketch-source'].value = source;
  ui['sketch-dialog'].showModal();
  ui['sketch-source'].focus();
}

ui['course-select'].addEventListener('change', () => {
  const course = COURSES[ui['course-select'].value];
  const previous = sketchesByCourse.get(course.id);
  const [[defaultKey]] = COURSE_PRESETS[course.id];
  try {
    if (previous) activateSketch(previous.key, previous.source, course);
    else activateSketch(defaultKey, SKETCH_SOURCES[defaultKey], course);
  } catch (error) {
    ui['course-select'].value = activeCourse.id;
    setSketchNotice(errorText(error));
  }
});

ui['sketch-version'].addEventListener('change', () => {
  const requested = ui['sketch-version'].value;
  if (requested === 'custom') {
    ui['sketch-version'].value = activeSketch.key;
    openSketchEditor(lastCustomSource);
    return;
  }
  try {
    activateSketch(requested, SKETCH_SOURCES[requested]);
  } catch (error) {
    ui['sketch-version'].value = activeSketch.key;
    setSketchNotice(errorText(error));
  }
});
ui['edit-sketch'].addEventListener('click', () => openSketchEditor(activeSketch.source));
ui['close-sketch-editor'].addEventListener('click', () => ui['sketch-dialog'].close());
ui['load-sketch-example'].addEventListener('click', () => {
  ui['sketch-source'].value = EXAMPLE_SKETCH;
  setEditorError();
  ui['sketch-source'].focus();
});
ui['open-sketch-file'].addEventListener('click', () => {
  ui['sketch-file'].value = '';
  ui['sketch-file'].click();
});
ui['sketch-file'].addEventListener('change', async () => {
  const file = ui['sketch-file'].files[0];
  if (!file) return;
  if (file.size > MAX_SKETCH_BYTES) {
    setEditorError('스케치는 200 KB 이하로 입력해 주세요.');
    return;
  }
  try {
    const source = await file.text();
    if (ui['sketch-dialog'].open && ui['sketch-file'].files[0] === file) {
      ui['sketch-source'].value = source;
      setEditorError();
      ui['sketch-source'].focus();
    }
  } catch {
    setEditorError('파일을 읽을 수 없습니다.');
  }
});
ui['sketch-form'].addEventListener('submit', (event) => {
  event.preventDefault();
  const source = ui['sketch-source'].value;
  try {
    activateSketch('custom', source);
    lastCustomSource = source;
    ui['sketch-dialog'].close();
  } catch (error) {
    setEditorError(errorText(error));
  }
});

ui.play.addEventListener('click', () => {
  if (status === 'running') {
    pause();
  } else if (status !== 'stopped') {
    setPlacing(false);
    lastFrame = 0;
    status = 'running';
    redraw();
    frameId = requestAnimationFrame(animate);
  }
});
ui.step.addEventListener('click', () => {
  if (status === 'stopped' || status === 'running') return;
  setPlacing(false);
  status = 'paused';
  advance();
  redraw();
});
ui.reset.addEventListener('click', () => {
  setPlacing(false);
  reset();
});
ui['straight-start'].addEventListener('click', () => {
  setPlacing(false);
  reset(activeCourse.start);
});
ui['clear-log'].addEventListener('click', () => {
  events.length = 0;
  logDirty = true;
  renderLog();
});
// 구간 3 배치 조작
function fillRoadSelects() {
  for (const id of ['s3-road-a', 's3-road-b']) {
    const options = [1, 2, 3, 4, 5, 6, 7].map((road) => {
      const option = document.createElement('option');
      option.value = String(road);
      option.textContent = '도로 ' + road;
      return option;
    });
    ui[id].replaceChildren(...options);
  }
  ui['s3-road-a'].value = String(s3Layout.blocked[0]);
  ui['s3-road-b'].value = String(s3Layout.blocked[1]);
}

function syncLayoutControls() {
  const manual = s3Layout.mode === 'manual';
  ui['s3-mode'].value = s3Layout.mode;
  ui['s3-road-a'].disabled = !manual;
  ui['s3-road-b'].disabled = !manual;
  ui['s3-road-a'].value = String(s3Layout.blocked[0]);
  ui['s3-road-b'].value = String(s3Layout.blocked[1]);
  ui['s3-shuffle'].textContent = manual ? '물체 다시 배치' : '막힌 길·물체 다시 배치';
}

function setLayoutError(message = '') {
  ui['s3-layout-error'].textContent = message;
  ui['s3-layout-error'].hidden = !message;
}

function applyLayout() {
  setPlacing(false);
  syncLayoutControls();
  reset();
}

ui['s3-mode'].addEventListener('change', () => {
  s3Layout.mode = ui['s3-mode'].value;
  setLayoutError();
  if (s3Layout.mode === 'random') s3Layout.blocked = randomBlocked();
  applyLayout();
});
for (const id of ['s3-road-a', 's3-road-b']) {
  ui[id].addEventListener('change', () => {
    const a = Number(ui['s3-road-a'].value);
    const b = Number(ui['s3-road-b'].value);
    if (!validBlockedPair(a, b)) {
      setLayoutError(a === b
        ? '서로 다른 도로 두 개를 고르세요.'
        : '도로 ' + Math.min(a, b) + '·' + Math.max(a, b) + '를 막으면 모든 물체를 방문할 수 없어 출제되지 않는 조합입니다.');
      ui['s3-road-a'].value = String(s3Layout.blocked[0]);
      ui['s3-road-b'].value = String(s3Layout.blocked[1]);
      return;
    }
    setLayoutError();
    s3Layout.blocked = [Math.min(a, b), Math.max(a, b)];
    applyLayout();
  });
}
ui['s3-shuffle'].addEventListener('click', () => {
  setLayoutError();
  if (s3Layout.mode === 'random') s3Layout.blocked = randomBlocked();
  s3Layout.objects = randomObjects();
  applyLayout();
});
ui['bt-form'].addEventListener('submit', (event) => {
  event.preventDefault();
  const command = ui['bt-input'].value.trim();
  if (!command || !controller) return;
  controller.sendSerial(command + '\n');
  // 전체 코스에서 직접 보낸 stop/start도 구간 진행 표시에 반영한다.
  if (activeCourse.full && projectRun) {
    if (command === 'stop') { fullStopPending = false; fullStopSent = true; }
    if (command === 'start' && projectRun.section2) { fullStartAt = null; projectRun.section2 = 'section3'; }
  }
  addEvent('블루투스 입력 · ' + command, bits);
  ui['bt-input'].value = '';
  renderLog();
});
ui['s3-valid-pairs'].textContent = '출제 가능한 막힌 길 조합 ' + VALID_PAIRS.length + '가지: ' +
  VALID_PAIRS.map(([a, b]) => a + '·' + b).join(', ');
fillRoadSelects();
syncLayoutControls();

ui['show-trail'].addEventListener('change', draw);
ui['show-sensors'].addEventListener('change', draw);
ui.place.addEventListener('click', () => setPlacing(!placing));
canvas.addEventListener('click', (event) => {
  if (!placing || !view) return;
  const box = canvas.getBoundingClientRect();
  const x = (event.clientX - box.left - view.ox) / view.scale;
  const y = (event.clientY - box.top - view.oy) / view.scale;
  const { board } = activeCourse;
  pendingPose = {
    x: Math.min(board.maxX, Math.max(board.minX, x)),
    y: Math.min(board.maxY, Math.max(board.minY, y)),
  };
  ui['placement-dialog'].returnValue = '';
  ui['placement-dialog'].showModal();
});
ui['placement-dialog'].addEventListener('close', () => {
  if (ui['placement-dialog'].returnValue === 'place' && pendingPose) {
    reset({ ...pendingPose, heading: Number(ui['heading-select'].value) / DEG });
    addEvent('차량 시작 위치 변경', bits);
    renderLog();
  }
  pendingPose = undefined;
  setPlacing(false);
});
for (const [id, key] of [
  ['power', 'motorPower'],
  ['start-acceleration', 'startAcceleration'],
  ['stop-braking', 'stopBraking'],
  ['idle-wheel-resistance', 'idleWheelResistance'],
  ['grip', 'lateralGrip'],
  ['rolling-resistance', 'rollingResistance'],
]) {
  const slider = ui[id];
  const field = ui[id + '-value'];
  slider.addEventListener('input', () => updateParameter(slider.value, slider, field, key));
  // 타이핑 중에는 숫자로 읽히는 값만 바로 적용하고, 입력을 마치면 0~100 범위로 정리한다.
  field.addEventListener('input', () => {
    if (field.value.trim() !== '' && Number.isFinite(Number(field.value))) {
      updateParameter(field.value, slider, field, key);
    }
  });
  field.addEventListener('change', () => {
    const typed = Number(field.value);
    const value = field.value.trim() !== '' && Number.isFinite(typed) ? typed : settings[key];
    updateParameter(value, slider, field, key);
    field.value = String(settings[key]);
  });
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') field.blur();
  });
  updateParameter(slider.value, slider, field, key);
}
new ResizeObserver(draw).observe(canvas);
activateSketch('r10', SKETCH_SOURCES.r10);

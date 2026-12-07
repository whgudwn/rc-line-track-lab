// 프로젝트 구간 3: 막힌 길(종이 벽)과 물체(콘) 배치, 초음파 거리, 충돌 판정.
import { CAR } from './physics.js';

// 교차로 좌표(cm). 프로젝트 지도 p.18: 세로선 간격 70 cm. 위쪽 가로선은 위 가장자리에서 65 cm,
// 아래쪽 가로선은 가운데 타일 위 경계(78 cm)에서 57 cm 아래(135 cm)이므로 가로선 간격도 70 cm다.
export const NODES = {
  N_01: [178.5, 65], N_02: [108.5, 65], N_03: [38.5, 65],
  N_04: [38.5, 135], N_05: [108.5, 135], N_06: [178.5, 135],
};
// 도로 번호 1~7의 양 끝 교차로
export const ROADS = [null, ['N_02', 'N_03'], ['N_01', 'N_02'], ['N_03', 'N_04'], ['N_02', 'N_05'],
  ['N_01', 'N_06'], ['N_04', 'N_05'], ['N_05', 'N_06']];
// 물체(장애물): 높이 24 cm 원뿔형 콘, 정사각형 받침 한 변 13.5 cm.
// 원뿔 지름은 사진 비율로 바닥 약 11.5 cm, 꼭대기 약 3.2 cm로 보았다.
export const CONE_BASE_SIZE = 13.5;
export const CONE_HEIGHT = 24;
export const CONE_BOTTOM_DIAMETER = 11.5;
export const CONE_TOP_DIAMETER = 3.2;
// 초음파 센서 높이(바닥에서 cm, 가정). 이 높이의 원뿔 단면에서 초음파가 반사된다.
export const SONAR_HEIGHT_CM = 7;
export const CONE_ECHO_RADIUS = (CONE_BOTTOM_DIAMETER +
  (CONE_TOP_DIAMETER - CONE_BOTTOM_DIAMETER) * SONAR_HEIGHT_CM / CONE_HEIGHT) / 2;
const CONE_HALF = CONE_BASE_SIZE / 2;
// 보드 크기(cm). 콘 받침은 보드 안에 놓는다.
const BOARD = { minX: 0, minY: 0, maxX: 324, maxY: 234 };
// 물체 위치 A~H: 가지 선 끝. 받침이 보드 밖으로 나가지 않도록 D·E는 가장자리에 붙여 둔다.
const SITE_ENDS = [
  [178.5, 30], [108.5, 30], [38.5, 30], [2.5, 65], [2.5, 135], [38.5, 170], [108.5, 170], [178.5, 170],
];
export const OBJECT_SITES = SITE_ENDS.map(([x, y]) => [
  Math.min(Math.max(x, BOARD.minX + CONE_HALF), BOARD.maxX - CONE_HALF),
  Math.min(Math.max(y, BOARD.minY + CONE_HALF), BOARD.maxY - CONE_HALF),
]);
export const OBJECT_NAMES = 'ABCDEFGH';
// 종이 벽: 도로 가운데에서 도로를 가로지르는 폭 24 cm
const WALL_HALF = 12;
// N_06 세로선의 동쪽 가장자리. 모든 바퀴가 이 선을 넘으면 주차로 본다.
export const PARKING_LINE_X = 178.5 + 1.6;

// 초음파 센서: 차체 중심 기준 전방·우측 위치(cm)와 방향. 키는 Echo 핀 번호.
const SONARS = {
  12: { forward: 12, side: 0, angle: 0 },            // 1번 앞쪽 (Trig 11, Echo 12)
  8: { forward: 9, side: 9.5, angle: Math.PI / 2 },  // 2번 오른쪽 (Trig 9, Echo 8)
};
// 빔 폭: 실측에서 근거리 물체는 센서가 30°까지 틀어져도 감지됐고, 틀어질수록 거리가 크게 측정됐다.
// 50 cm 이내는 ±30°, 그보다 멀면 150 cm에서 ±15°가 되도록 좁힌다(먼 거리 폭은 실측 전 가정).
const NEAR_HALF_ANGLE = 30 * Math.PI / 180;
const FAR_HALF_ANGLE = 15 * Math.PI / 180;
const NEAR_RANGE_CM = 50;
const FAR_RANGE_CM = 150;
const RAY_STEP = 2 * Math.PI / 180;
const MAX_RANGE_CM = 400;

// 막힌 길 두 개로 모든 교차로가 이어지는지(물체를 모두 방문할 수 있는지) 확인한다.
export function validBlockedPair(a, b) {
  if (a === b || a < 1 || a > 7 || b < 1 || b > 7) return false;
  const reach = new Set(['N_01']);
  for (let pass = 0; pass < 6; pass++) {
    for (let road = 1; road <= 7; road++) {
      if (road === a || road === b) continue;
      const [x, y] = ROADS[road];
      if (reach.has(x) || reach.has(y)) {
        reach.add(x);
        reach.add(y);
      }
    }
  }
  return reach.size === 6;
}

export const VALID_PAIRS = [];
for (let a = 1; a <= 7; a++) for (let b = a + 1; b <= 7; b++) if (validBlockedPair(a, b)) VALID_PAIRS.push([a, b]);

export function randomBlocked(random = Math.random) {
  return [...VALID_PAIRS[Math.floor(random() * VALID_PAIRS.length)]];
}

export function randomObjects(random = Math.random) {
  const sites = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = sites.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [sites[i], sites[j]] = [sites[j], sites[i]];
  }
  return sites.slice(0, 4).sort((a, b) => a - b);
}

export function buildWorld(blocked, objects) {
  const walls = blocked.map((road) => {
    const [a, b] = ROADS[road].map(name => NODES[name]);
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    const segment = a[1] === b[1]
      ? [mx, my - WALL_HALF, mx, my + WALL_HALF]
      : [mx - WALL_HALF, my, mx + WALL_HALF, my];
    return { road, segment };
  });
  const cups = objects.map(index => ({ index, center: OBJECT_SITES[index] }));
  return { blocked: [...blocked].sort((a, b) => a - b), objects: [...objects].sort((a, b) => a - b), walls, cups };
}

// LCD 1줄 정답(예: "1 4 OBJ:BDEH")
export function expectedLcdLine(world) {
  return world.blocked.map(road => road + ' ').join('') + 'OBJ:' +
    world.objects.map(index => OBJECT_NAMES[index]).join('');
}

function raySegment(px, py, dx, dy, x0, y0, x1, y1) {
  const ex = x1 - x0;
  const ey = y1 - y0;
  const den = dx * ey - dy * ex;
  if (Math.abs(den) < 1e-9) return Infinity;
  const t = ((x0 - px) * ey - (y0 - py) * ex) / den;
  const u = ((x0 - px) * dy - (y0 - py) * dx) / den;
  return t > 0 && u >= 0 && u <= 1 ? t : Infinity;
}

function rayCircle(px, py, dx, dy, cx, cy, radius) {
  const fx = px - cx;
  const fy = py - cy;
  const b = fx * dx + fy * dy;
  const h = b * b - (fx * fx + fy * fy - radius * radius);
  if (h < 0) return Infinity;
  const t = -b - Math.sqrt(h);
  return t > 0 ? t : Infinity;
}

function halfAngleAt(distance) {
  if (distance <= NEAR_RANGE_CM) return NEAR_HALF_ANGLE;
  if (distance >= FAR_RANGE_CM) return FAR_HALF_ANGLE;
  const t = (distance - NEAR_RANGE_CM) / (FAR_RANGE_CM - NEAR_RANGE_CM);
  return NEAR_HALF_ANGLE + (FAR_HALF_ANGLE - NEAR_HALF_ANGLE) * t;
}

// Echo 핀의 센서가 측정할 거리(cm). 빔 안의 각 방향으로 가장 가까운 벽·콘을 찾고,
// 센서 축에서 θ만큼 벗어난 반사는 거리 / cos θ로 크게 측정되는 것으로 본다. 그중 가장 짧은 값.
export function sonarDistance(car, world, echoPin) {
  const sonar = SONARS[echoPin];
  if (!sonar || !world) return Infinity;
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const px = car.x + sonar.forward * cos - sonar.side * sin;
  const py = car.y + sonar.forward * sin + sonar.side * cos;
  let best = Infinity;
  const steps = Math.round(NEAR_HALF_ANGLE / RAY_STEP);
  for (let k = -steps; k <= steps; k++) {
    const offset = k * RAY_STEP;
    const angle = car.heading + sonar.angle + offset;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let hit = Infinity;
    for (const { segment } of world.walls) hit = Math.min(hit, raySegment(px, py, dx, dy, ...segment));
    for (const { center } of world.cups) hit = Math.min(hit, rayCircle(px, py, dx, dy, center[0], center[1], CONE_ECHO_RADIUS));
    if (hit === Infinity || Math.abs(offset) > halfAngleAt(hit) + 1e-9) continue;
    best = Math.min(best, hit / Math.cos(offset));
  }
  return best;
}

// pulseIn이 돌려줄 왕복 시간(µs). 범위 밖이면 0.
export function sonarEchoMicros(car, world, echoPin) {
  const distance = sonarDistance(car, world, echoPin);
  return distance < MAX_RANGE_CM ? distance * 58 : 0;
}

function bodyCorners(car) {
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const halfLength = CAR.length / 2;
  const halfWidth = CAR.width / 2;
  return [[halfLength, -halfWidth], [halfLength, halfWidth], [-halfLength, halfWidth], [-halfLength, -halfWidth]]
    .map(([forward, side]) => [car.x + forward * cos - side * sin, car.y + forward * sin + side * cos]);
}

function segmentsCross(a, b, c, d) {
  const cross = (o, p, q) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}

function insidePolygon([x, y], polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function coneBaseCorners([cx, cy]) {
  return [[cx - CONE_HALF, cy - CONE_HALF], [cx + CONE_HALF, cy - CONE_HALF],
    [cx + CONE_HALF, cy + CONE_HALF], [cx - CONE_HALF, cy + CONE_HALF]];
}

// 차체(27 × 17 cm 직사각형)가 벽이나 콘 받침(13.5 cm 정사각형)에 닿았는지. 닿은 대상 설명 또는 null.
export function collision(car, world) {
  if (!world) return null;
  const polygon = bodyCorners(car);
  for (const { road, segment } of world.walls) {
    const a = [segment[0], segment[1]];
    const b = [segment[2], segment[3]];
    if (insidePolygon(a, polygon) || insidePolygon(b, polygon)) return '막힌 길 ' + road + '의 벽';
    for (let i = 0; i < 4; i++) {
      if (segmentsCross(polygon[i], polygon[(i + 1) % 4], a, b)) return '막힌 길 ' + road + '의 벽';
    }
  }
  for (const { index, center } of world.cups) {
    const base = coneBaseCorners(center);
    const touches = base.some(point => insidePolygon(point, polygon)) ||
      polygon.some(point => insidePolygon(point, base)) ||
      polygon.some((p, i) => base.some((q, j) =>
        segmentsCross(p, polygon[(i + 1) % 4], q, base[(j + 1) % 4])));
    if (touches) return '물체 ' + OBJECT_NAMES[index];
  }
  return null;
}

// 주차 판정: 동쪽을 향하고 네 바퀴가 모두 N_06 세로선 동쪽, 주차 선(y = 135) 근처
export function parkedAllWheels(car) {
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const wheels = [];
  for (const forward of [-CAR.wheelbase / 2, CAR.wheelbase / 2]) {
    for (const side of [-CAR.trackWidth / 2, CAR.trackWidth / 2]) {
      wheels.push([car.x + forward * cos - side * sin, car.y + forward * sin + side * cos]);
    }
  }
  return wheels.every(([x, y]) => x > PARKING_LINE_X && Math.abs(y - 135) < 20);
}

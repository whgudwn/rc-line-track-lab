// 프로젝트 구간 3: 막힌 길(종이 벽)과 물체(컵) 배치, 초음파 거리, 충돌 판정.
import { CAR } from './physics.js';

// 교차로 좌표(cm). 프로젝트 지도 p.18: 세로선 간격 70 cm, 가로선 간격 57 cm.
export const NODES = {
  N_01: [178.5, 65], N_02: [108.5, 65], N_03: [38.5, 65],
  N_04: [38.5, 122], N_05: [108.5, 122], N_06: [178.5, 122],
};
// 도로 번호 1~7의 양 끝 교차로
export const ROADS = [null, ['N_02', 'N_03'], ['N_01', 'N_02'], ['N_03', 'N_04'], ['N_02', 'N_05'],
  ['N_01', 'N_06'], ['N_04', 'N_05'], ['N_05', 'N_06']];
// 물체 위치 A~H: 가지 선 끝(컵 중심)
export const OBJECT_SITES = [
  [178.5, 30], [108.5, 30], [38.5, 30], [2.5, 65], [2.5, 122], [38.5, 170], [108.5, 170], [178.5, 170],
];
export const OBJECT_NAMES = 'ABCDEFGH';
export const CUP_RADIUS = 4;
// 종이 벽: 도로 가운데에서 도로를 가로지르는 폭 24 cm
const WALL_HALF = 12;
// N_06 세로선의 동쪽 가장자리. 모든 바퀴가 이 선을 넘으면 주차로 본다.
export const PARKING_LINE_X = 178.5 + 1.6;

// 초음파 센서: 차체 중심 기준 전방·우측 위치(cm)와 방향. 키는 Echo 핀 번호.
const SONARS = {
  12: { forward: 12, side: 0, angle: 0 },            // 1번 앞쪽 (Trig 11, Echo 12)
  8: { forward: 9, side: 9.5, angle: Math.PI / 2 },  // 2번 오른쪽 (Trig 9, Echo 8)
};
const BEAM_HALF_ANGLE = 12 * Math.PI / 180;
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

// Echo 핀의 센서에서 가장 가까운 벽·컵까지의 거리(cm). 빔 폭 ±12° 안을 9개 광선으로 훑는다.
export function sonarDistance(car, world, echoPin) {
  const sonar = SONARS[echoPin];
  if (!sonar || !world) return Infinity;
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const px = car.x + sonar.forward * cos - sonar.side * sin;
  const py = car.y + sonar.forward * sin + sonar.side * cos;
  let best = Infinity;
  for (let k = -4; k <= 4; k++) {
    const angle = car.heading + sonar.angle + BEAM_HALF_ANGLE * k / 4;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (const { segment } of world.walls) best = Math.min(best, raySegment(px, py, dx, dy, ...segment));
    for (const { center } of world.cups) best = Math.min(best, rayCircle(px, py, dx, dy, center[0], center[1], CUP_RADIUS));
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

// 차체(27 × 17 cm 직사각형)가 벽이나 컵에 닿았는지. 닿은 대상 설명 또는 null.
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
  for (const { index, center: [cx, cy] } of world.cups) {
    if (insidePolygon([cx, cy], polygon)) return '물체 ' + OBJECT_NAMES[index];
    for (let i = 0; i < 4; i++) {
      const [x0, y0] = polygon[i];
      const [x1, y1] = polygon[(i + 1) % 4];
      const dx = x1 - x0;
      const dy = y1 - y0;
      const t = Math.max(0, Math.min(1, ((cx - x0) * dx + (cy - y0) * dy) / (dx * dx + dy * dy)));
      if (Math.hypot(x0 + t * dx - cx, y0 + t * dy - cy) < CUP_RADIUS) return '물체 ' + OBJECT_NAMES[index];
    }
  }
  return null;
}

// 주차 판정: 동쪽을 향하고 네 바퀴가 모두 N_06 세로선 동쪽, 주차 선(y = 122) 근처
export function parkedAllWheels(car) {
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const wheels = [];
  for (const forward of [-CAR.wheelbase / 2, CAR.wheelbase / 2]) {
    for (const side of [-CAR.trackWidth / 2, CAR.trackWidth / 2]) {
      wheels.push([car.x + forward * cos - side * sin, car.y + forward * sin + side * cos]);
    }
  }
  return wheels.every(([x, y]) => x > PARKING_LINE_X && Math.abs(y - 122) < 20);
}

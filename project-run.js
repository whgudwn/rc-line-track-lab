import { CAR } from './physics.js';

const BRIGHT_ADC = 30;
const DARK_ADC = 800;
const CURTAIN_HOLD_MS = 1000;

function carBounds(car) {
  const cos = Math.abs(Math.cos(car.heading));
  const sin = Math.abs(Math.sin(car.heading));
  const halfWidth = (CAR.length * cos + CAR.width * sin) / 2;
  const halfHeight = (CAR.length * sin + CAR.width * cos) / 2;
  return {
    minX: car.x - halfWidth, maxX: car.x + halfWidth,
    minY: car.y - halfHeight, maxY: car.y + halfHeight,
  };
}

function inside(inner, outer) {
  return inner.minX >= outer.minX && inner.maxX <= outer.maxX &&
    inner.minY >= outer.minY && inner.maxY <= outer.maxY;
}

function overlaps(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export class ProjectRun {
  constructor(layout) {
    this.layout = layout;
    this.curtain = 'installed';
    this.restingSince = null;
    this.section2 = null;
    this.passedEntry = false;
  }

  enterCurtain(car, elapsed) {
    // Give setup() an unobstructed ambient reading on the first tick, even after manual placement.
    if (elapsed === 0 || this.curtain !== 'installed' || !inside(carBounds(car), this.layout.curtain)) return false;
    this.curtain = 'occupied';
    return true;
  }

  get lightAdc() {
    return this.curtain === 'occupied' ? DARK_ADC : BRIGHT_ADC;
  }

  afterMotion(car, previousX, motorsOff, elapsed) {
    let curtainEvent;
    if (this.curtain === 'lifted') {
      const bounds = carBounds(car);
      if (!overlaps(bounds, this.layout.curtainStraight) && !overlaps(bounds, this.layout.curtain)) {
        this.curtain = 'installed';
        curtainEvent = 'curtainReinstalled';
      }
    }

    const still = motorsOff && car.speed === 0 && car.angularVelocity === 0;
    if (this.section2 === 'stopping') {
      if (!still) return curtainEvent;
      this.section2 = 'settled';
      return 'section2Settled';
    }

    // 구간 2 판정이 끝난 뒤(전체 코스의 구간 3 주행 포함)에는 다시 판정하지 않는다.
    if (this.section2) return curtainEvent;

    const entry = this.layout.section2Entry;
    if (car.x > entry.maxX) this.passedEntry = true;
    if (this.passedEntry && car.x < previousX && Math.cos(car.heading) < -0.8 &&
        car.x >= entry.minX && car.x <= entry.maxX && car.y >= entry.minY && car.y <= entry.maxY) {
      this.section2 = 'stopping';
      return 'section2Entered';
    }

    if (this.curtain === 'occupied') {
      if (!still) {
        this.restingSince = null;
        return;
      }
      this.restingSince ??= elapsed;
      if (elapsed - this.restingSince >= CURTAIN_HOLD_MS) {
        this.curtain = 'lifted';
        this.restingSince = null;
        return 'curtainLifted';
      }
    }
    return curtainEvent;
  }
}

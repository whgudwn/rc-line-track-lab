// 실측: 중앙과 바깥 센서의 좌우 간격 약 4.6 cm(사진 측정). 중앙 센서 앞섬 0.7 cm를 더한 직선거리.
const CENTER_TO_OUTER_SENSOR_DISTANCE = 4.65;
const CENTER_SENSOR_LEAD = 0.7;

export const CAR = Object.freeze({
  length: 27,
  width: 17,
  wheelbase: 18,
  trackWidth: 16,
  sensorForward: 14,
  sensorSpread: 2 * Math.sqrt(CENTER_TO_OUTER_SENSOR_DISTANCE ** 2 - CENTER_SENSOR_LEAD ** 2),
  sensorCenterLead: CENTER_SENSOR_LEAD,
});

const HALF_TRACK = CAR.trackWidth / 2;
const HALF_WHEELBASE = CAR.wheelbase / 2;
const YAW_INERTIA = (CAR.length ** 2 + CAR.width ** 2) / 12;
const STATIC_MOTOR_DUTY = 0.10;
const DEFAULT_MOTOR_RESPONSE_SECONDS = 0.10;
const DRIVETRAIN_DRAG = 1.25;
const MAX_IDLE_WHEEL_TURN_DRAG = 32;
const MAX_WHEEL_STOP_DRAG = 8.5;
const ROLLING_DRAG = 0.55;
const COAST_DRAG = 0.5;
const MAX_STEP = 1 / 120;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function createCar({ x, y, heading = 0 }) {
  return {
    x,
    y,
    heading,
    forwardSpeed: 0,
    lateralSpeed: 0,
    angularVelocity: 0,
    leftWheelSpeed: 0,
    rightWheelSpeed: 0,
    leftMotorDuty: 0,
    rightMotorDuty: 0,
    speed: 0,
    distance: 0,
    steeringStalled: false,
  };
}

function motorDuty(current, target, blend) {
  if (target === 0) return 0;
  // Direction changes build force from zero while the chassis retains its momentum.
  const start = current * target < 0 ? 0 : current;
  return start + (target - start) * blend;
}

function longitudinalForce(duty, wheelSpeed, drivetrainDrag) {
  const effectiveDuty = Math.max(Math.abs(duty) - STATIC_MOTOR_DUTY, 0);
  if (effectiveDuty === 0) return -drivetrainDrag * wheelSpeed;

  // Force is expressed as mass-normalized acceleration (cm/s²).
  const availableForce = 145 * effectiveDuty;
  const freeSpeed = Math.sign(duty) * 90 * effectiveDuty / (1 - STATIC_MOTOR_DUTY);
  return clamp(6 * (freeSpeed - wheelSpeed), -availableForce, availableForce);
}

function integrate(car, grip, forwardDrag, leftDrag, rightDrag, dt) {
  const { forwardSpeed, lateralSpeed, angularVelocity } = car;
  const leftSpeed = forwardSpeed + HALF_TRACK * angularVelocity;
  const rightSpeed = forwardSpeed - HALF_TRACK * angularVelocity;
  const leftForce = longitudinalForce(car.leftMotorDuty, leftSpeed, leftDrag);
  const rightForce = longitudinalForce(car.rightMotorDuty, rightSpeed, rightDrag);

  // Each axle scrubs sideways when the four rigid wheels yaw about the chassis center.
  const lateralDrag = 0.9 + 2.5 * grip;
  const frontSlip = lateralSpeed + HALF_WHEELBASE * angularVelocity;
  const rearSlip = lateralSpeed - HALF_WHEELBASE * angularVelocity;
  const frontFriction = -lateralDrag * frontSlip;
  const rearFriction = -lateralDrag * rearSlip;
  const driveTorque = (leftForce - rightForce) * HALF_TRACK;
  const holdTorque = 30 + 800 * grip;

  if (Math.abs(angularVelocity) < 0.015 && Math.abs(driveTorque) <= holdTorque) {
    car.angularVelocity = 0;
  } else {
    const motionSign = Math.sign(Math.abs(angularVelocity) >= 0.015 ? angularVelocity : driveTorque);
    const slidingTorque = 0.52 * holdTorque * motionSign;
    const scrubTorque = (frontFriction - rearFriction) * HALF_WHEELBASE;
    const nextYaw = angularVelocity + dt * (driveTorque + scrubTorque - slidingTorque) / YAW_INERTIA;
    // Dry friction can stop an existing turn. It cannot create a turn in the opposite direction.
    car.angularVelocity = Math.sign(nextYaw) === motionSign ? nextYaw : 0;
  }

  car.forwardSpeed += dt * (leftForce + rightForce - forwardDrag * forwardSpeed + angularVelocity * lateralSpeed);
  car.lateralSpeed += dt * (frontFriction + rearFriction - angularVelocity * forwardSpeed);
  if (Math.abs(car.forwardSpeed) < 0.025) car.forwardSpeed = 0;
  if (Math.abs(car.lateralSpeed) < 0.025) car.lateralSpeed = 0;

  const midHeading = car.heading + car.angularVelocity * dt / 2;
  const cos = Math.cos(midHeading);
  const sin = Math.sin(midHeading);
  const dx = dt * (car.forwardSpeed * cos - car.lateralSpeed * sin);
  const dy = dt * (car.forwardSpeed * sin + car.lateralSpeed * cos);
  car.x += dx;
  car.y += dy;
  car.heading += car.angularVelocity * dt;
  car.distance += Math.hypot(dx, dy);
  car.speed = Math.hypot(car.forwardSpeed, car.lateralSpeed);
  car.leftWheelSpeed = car.forwardSpeed + HALF_TRACK * car.angularVelocity;
  car.rightWheelSpeed = car.forwardSpeed - HALF_TRACK * car.angularVelocity;
}

export function stepCar(car, leftPWM, rightPWM, settings = {}, dtSeconds = 1 / 60) {
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return car;
  const power = clamp(settings.motorPower ?? 100, 0, 100) / 100;
  const grip = clamp(settings.lateralGrip ?? 45, 0, 100) / 100;
  // The slider doubles rolling drag every 25 points. Its midpoint retains the baseline.
  const resistance = clamp(settings.rollingResistance ?? 50, 0, 100);
  const rollingDrag = ROLLING_DRAG * 2 ** ((resistance - 50) / 25);
  const motorsOff = leftPWM === 0 && rightPWM === 0;
  const forwardDrag = rollingDrag + (motorsOff ? COAST_DRAG : 0);
  const braking = clamp(settings.stopBraking ?? 50, 0, 100) / 100;
  // Braking acts at both wheels, so it also resists rotation after shutoff.
  const drivetrainDrag = DRIVETRAIN_DRAG + (motorsOff ? MAX_WHEEL_STOP_DRAG * braking : 0);
  const acceleration = clamp(settings.startAcceleration ?? 50, 0, 100);
  const responseSeconds = DEFAULT_MOTOR_RESPONSE_SECONDS * 2 ** ((50 - acceleration) / 25);
  const leftTarget = clamp(leftPWM, -255, 255) * power / 255;
  const rightTarget = clamp(rightPWM, -255, 255) * power / 255;
  // In a single-sided turn, the idle wheels resist being dragged along the floor.
  const idleResistance = clamp(settings.idleWheelResistance ?? 50, 0, 100) / 100;
  const idleDrag = MAX_IDLE_WHEEL_TURN_DRAG * idleResistance;
  const leftDrag = drivetrainDrag + (leftTarget === 0 && rightTarget !== 0 ? idleDrag : 0);
  const rightDrag = drivetrainDrag + (rightTarget === 0 && leftTarget !== 0 ? idleDrag : 0);
  const substeps = Math.ceil(dtSeconds / MAX_STEP);
  const dt = dtSeconds / substeps;
  const blend = -Math.expm1(-dt / responseSeconds);
  for (let step = 0; step < substeps; step++) {
    car.leftMotorDuty = motorDuty(car.leftMotorDuty, leftTarget, blend);
    car.rightMotorDuty = motorDuty(car.rightMotorDuty, rightTarget, blend);
    integrate(car, grip, forwardDrag, leftDrag, rightDrag, dt);
  }
  const rampSettled = Math.abs(car.leftMotorDuty - leftTarget) <= .05 * Math.abs(leftTarget) &&
    Math.abs(car.rightMotorDuty - rightTarget) <= .05 * Math.abs(rightTarget);
  car.steeringStalled = rampSettled && leftPWM !== rightPWM && Math.abs(car.angularVelocity) < 0.015;
  return car;
}

export function sensorPoints(car) {
  const cos = Math.cos(car.heading);
  const sin = Math.sin(car.heading);
  const halfSpread = CAR.sensorSpread / 2;
  return [
    [CAR.sensorForward, -halfSpread],
    [CAR.sensorForward + CAR.sensorCenterLead, 0],
    [CAR.sensorForward, halfSpread],
  ].map(([forward, side]) => ({
    x: car.x + forward * cos - side * sin,
    y: car.y + forward * sin + side * cos,
  }));
}

function distanceSquaredToLine(x, y, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lengthSquared = dx * dx + dy * dy;
  const fraction = lengthSquared ? clamp(((x - x0) * dx + (y - y0) * dy) / lengthSquared, 0, 1) : 0;
  return (x - x0 - fraction * dx) ** 2 + (y - y0 - fraction * dy) ** 2;
}

export function readSensors(car, segments, tapeWidth = 3.2) {
  const radiusSquared = (tapeWidth / 2) ** 2;
  return sensorPoints(car).reduce((bits, { x, y }) => {
    const onTape = segments.some(([x0, y0, x1, y1]) => distanceSquaredToLine(x, y, x0, y0, x1, y1) <= radiusSquared);
    return (bits << 1) | Number(onTape);
  }, 0);
}

// Approximate ADC response across a tape edge for sketches that use reflectance.
export function readLineReflectance(car, segments, tapeWidth = 3.2) {
  const edge = tapeWidth / 2;
  return sensorPoints(car).map(({ x, y }) => {
    const distance = Math.sqrt(Math.min(...segments.map(([x0, y0, x1, y1]) =>
      distanceSquaredToLine(x, y, x0, y0, x1, y1),
    )));
    if (distance <= edge) {
      return Math.max(201, Math.round(200 + 600 * (edge - distance) / edge));
    }
    return Math.max(30, Math.round(200 - 340 * (distance - edge)));
  });
}

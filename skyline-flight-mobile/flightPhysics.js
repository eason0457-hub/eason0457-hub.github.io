import * as THREE from "./vendor/three.module.min.js";

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOCAL_FORWARD = new THREE.Vector3(0, 0, -1);
const LOCAL_RIGHT = new THREE.Vector3(1, 0, 0);
const LOCAL_UP = new THREE.Vector3(0, 1, 0);

const clamp = THREE.MathUtils.clamp;
const smoothstep = THREE.MathUtils.smoothstep;
const damp = (value, target, smoothing, dt) =>
  THREE.MathUtils.lerp(value, target, 1 - Math.exp(-smoothing * dt));

export const FLIGHT_LIMITS = Object.freeze({
  maxSpeed: 92,
  takeoffSpeed: 29,
  stallSpeed: 23,
  maxPitch: 38 * DEG,
  minPitch: -42 * DEG,
  maxBank: 76 * DEG,
  mapWarningRadius: 4700,
  mapFailureRadius: 6100,
});

/**
 * A deliberately approachable, deterministic flight model. It calculates
 * forces in SI-like units, but uses mild stability assistance so a phone
 * player can fly without trim controls or pedals.
 */
export class FlightPhysics {
  constructor({ getTerrainHeight, getSurface, getTerrainSlope, checkObstacle, onEvent } = {}) {
    this.getTerrainHeight = getTerrainHeight ?? (() => 0);
    this.getSurface = getSurface ?? (() => "grass");
    this.getTerrainSlope = getTerrainSlope ?? (() => 0);
    this.checkObstacle = checkObstacle ?? (() => null);
    this.onEvent = onEvent ?? (() => {});

    this.mass = 850;
    this.gravityAcceleration = 9.81;
    this.wingArea = 16.2;
    this.airDensity = 1.18;
    this.maxThrustForce = 5100;
    this.gearClearance = 1.18;

    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.orientation = new THREE.Quaternion();
    this.forward = new THREE.Vector3();
    this.right = new THREE.Vector3();
    this.up = new THREE.Vector3();

    this.controls = { pitch: 0, roll: 0, rudder: 0, throttle: 0 };
    this.filtered = { pitch: 0, roll: 0, rudder: 0 };
    this.angularRates = { pitch: 0, roll: 0, yaw: 0 };

    this._accumulator = 0;
    this._collisionTimer = 0;
    this._collisionCooldown = 0;
    this._stallWasActive = false;
    this._outOfBoundsTimer = 0;
    this._lastSafe = {
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      orientation: new THREE.Quaternion(),
    };

    this._force = new THREE.Vector3();
    this._acceleration = new THREE.Vector3();
    this._velocityDirection = new THREE.Vector3();
    this._liftDirection = new THREE.Vector3();
    this._tempVector = new THREE.Vector3();
    this._tempQuaternion = new THREE.Quaternion();
    this._yawQuaternion = new THREE.Quaternion();
    this._pitchQuaternion = new THREE.Quaternion();
    this._rollQuaternion = new THREE.Quaternion();
    this._levelRight = new THREE.Vector3();
    this._levelUp = new THREE.Vector3();

    this.reset();
  }

  reset() {
    const ground = this.getTerrainHeight(0, 2380);
    this.position.set(0, ground + this.gearClearance, 2380);
    this.velocity.set(0, 0, 0);
    this.orientation.identity();
    this.controls.pitch = 0;
    this.controls.roll = 0;
    this.controls.rudder = 0;
    this.controls.throttle = 0;
    this.filtered.pitch = 0;
    this.filtered.roll = 0;
    this.filtered.rudder = 0;
    this.angularRates.pitch = 0;
    this.angularRates.roll = 0;
    this.angularRates.yaw = 0;
    this.throttleSpool = 0;
    this.speed = 0;
    this.verticalSpeed = 0;
    this.pitch = 0;
    this.bank = 0;
    this.heading = 0;
    this.angleOfAttack = 0;
    this.controlAuthority = 0.2;
    this.liftForce = 0;
    this.thrustForce = 0;
    this.dragForce = 0;
    this.gLoad = 1;
    this.agl = 0;
    this.altitude = this.position.y;
    this.grounded = true;
    this.hasTakenOff = false;
    this.stall = false;
    this.crashed = false;
    this.crashReason = "";
    this.damage = 100;
    this.currentSurface = "runway";
    this.outOfBounds = false;
    this.boundaryRatio = 0;
    this._accumulator = 0;
    this._collisionTimer = 0;
    this._collisionCooldown = 0;
    this._stallWasActive = false;
    this._outOfBoundsTimer = 0;
    this._saveSafeState();
    this._refreshAxes();
    return this.snapshot;
  }

  setControls(next = {}) {
    if (Number.isFinite(next.pitch)) this.controls.pitch = clamp(next.pitch, -1, 1);
    if (Number.isFinite(next.roll)) this.controls.roll = clamp(next.roll, -1, 1);
    if (Number.isFinite(next.rudder)) this.controls.rudder = clamp(next.rudder, -1, 1);
    if (Number.isFinite(next.throttle)) this.controls.throttle = clamp(next.throttle, 0, 1);
  }

  clearTransientControls() {
    this.controls.pitch = 0;
    this.controls.roll = 0;
    this.controls.rudder = 0;
  }

  update(deltaTime) {
    if (this.crashed) return this.snapshot;

    const safeDelta = Number.isFinite(deltaTime) ? clamp(deltaTime, 0, 0.05) : 0;
    this._accumulator = Math.min(this._accumulator + safeDelta, 0.075);
    const fixedStep = 1 / 90;
    let steps = 0;

    while (this._accumulator >= fixedStep && steps < 7) {
      this._step(fixedStep);
      this._accumulator -= fixedStep;
      steps += 1;
    }

    if (steps === 7) this._accumulator = 0;

    if (!this._isFiniteState()) this._recoverFiniteState();
    return this.snapshot;
  }

  _step(dt) {
    this._collisionCooldown = Math.max(0, this._collisionCooldown - dt);
    this.filtered.pitch = damp(this.filtered.pitch, this.controls.pitch, 7.5, dt);
    this.filtered.roll = damp(this.filtered.roll, this.controls.roll, 8.5, dt);
    this.filtered.rudder = damp(this.filtered.rudder, this.controls.rudder, 9, dt);
    this.throttleSpool = damp(this.throttleSpool, this.controls.throttle, 1.55, dt);

    this._refreshAxes();
    this.speed = this.velocity.length();

    if (this.grounded) this._updateGroundAttitude(dt);
    else this._updateAirAttitude(dt);

    this._refreshAxes();
    this._calculateAndApplyForces(dt);
    this._handleGroundContact(dt);
    this._handleWorldLimits(dt);
    this._handleObstacleCollision(dt);

    this.speed = this.velocity.length();
    this.verticalSpeed = this.velocity.y;
    this.altitude = this.position.y;
    const terrain = this.getTerrainHeight(this.position.x, this.position.z);
    this.agl = Math.max(0, this.position.y - terrain - this.gearClearance);
    this.currentSurface = this.getSurface(this.position.x, this.position.z);
    this._updateAngles();

    const lowSpeedStall = this.speed < FLIGHT_LIMITS.stallSpeed;
    const highAlphaStall = Math.abs(this.angleOfAttack) > 17.5 * DEG;
    this.stall = !this.grounded && this.agl > 2 && (lowSpeedStall || highAlphaStall);

    if (this.stall && !this._stallWasActive) this._emit("stall-enter", { speed: this.speed });
    if (!this.stall && this._stallWasActive) this._emit("stall-exit", {});
    this._stallWasActive = this.stall;

    if (!this.grounded && !this.stall && this.agl > 8 && this.speed > 20) this._saveSafeState();
  }

  _updateGroundAttitude(dt) {
    this._updateAngles();
    const forwardSpeed = Math.max(0, this.velocity.dot(this.forward));
    const steerAuthority = clamp(0.16 + forwardSpeed * 0.0045, 0.16, 0.42);
    this.heading += this.filtered.rudder * steerAuthority * dt;

    const rotationSpeedFactor = smoothstep(forwardSpeed, 18, 34);
    const targetPitch = clamp(this.filtered.pitch * 12 * DEG * rotationSpeedFactor, -2 * DEG, 12 * DEG);
    this.pitch = damp(this.pitch, targetPitch, 4.2, dt);
    this.bank = damp(this.bank, 0, 8, dt);

    this._yawQuaternion.setFromAxisAngle(WORLD_UP, -this.heading);
    this._pitchQuaternion.setFromAxisAngle(LOCAL_RIGHT, this.pitch);
    this.orientation.copy(this._yawQuaternion).multiply(this._pitchQuaternion).normalize();
    this.angularRates.pitch = damp(this.angularRates.pitch, 0, 7, dt);
    this.angularRates.roll = damp(this.angularRates.roll, 0, 7, dt);
    this.angularRates.yaw = this.filtered.rudder * steerAuthority;
  }

  _updateAirAttitude(dt) {
    this._updateAngles();
    const authority = 0.22 + 0.78 * smoothstep(this.speed, 8, 35);
    this.controlAuthority = authority * (this.stall ? 0.52 : 1);

    const pitchLimitFactor = this._limitInput(this.pitch, this.filtered.pitch, FLIGHT_LIMITS.minPitch, FLIGHT_LIMITS.maxPitch);
    const bankLimitFactor = this._limitInput(this.bank, this.filtered.roll, -FLIGHT_LIMITS.maxBank, FLIGHT_LIMITS.maxBank);
    let targetPitchRate = pitchLimitFactor * 48 * DEG * this.controlAuthority;
    let targetRollRate = bankLimitFactor * 78 * DEG * this.controlAuthority;

    const neutralPitch = Math.abs(this.filtered.pitch) < 0.08;
    const neutralRoll = Math.abs(this.filtered.roll) < 0.06;
    // A gentle pitch-attitude trim is easier to understand on a phone than a
    // true AoA trim, which would keep pitching up as the flight path follows.
    const cruiseTrim = (2.4 - smoothstep(this.speed, 48, 78) * 2.0) * DEG;
    const trimCorrection = neutralPitch ? clamp((cruiseTrim - this.pitch) * 0.48, -12 * DEG, 12 * DEG) : 0;
    const rollStability = neutralRoll ? -this.bank * 0.32 : 0;

    if (this.pitch > FLIGHT_LIMITS.maxPitch) targetPitchRate = Math.min(targetPitchRate, -16 * DEG);
    if (this.pitch < FLIGHT_LIMITS.minPitch) targetPitchRate = Math.max(targetPitchRate, 16 * DEG);
    if (this.bank > FLIGHT_LIMITS.maxBank) targetRollRate = Math.min(targetRollRate, -24 * DEG);
    if (this.bank < -FLIGHT_LIMITS.maxBank) targetRollRate = Math.max(targetRollRate, 24 * DEG);

    this.angularRates.pitch = damp(this.angularRates.pitch, targetPitchRate + trimCorrection, 4.1, dt);
    this.angularRates.roll = damp(this.angularRates.roll, targetRollRate + rollStability, 4.6, dt);

    const coordinatedTurn = clamp(
      this.gravityAcceleration * Math.tan(clamp(this.bank, -68 * DEG, 68 * DEG)) / Math.max(this.speed, 18),
      -32 * DEG,
      32 * DEG,
    );
    const rudderYaw = this.filtered.rudder * 22 * DEG * this.controlAuthority;
    this.angularRates.yaw = damp(this.angularRates.yaw, coordinatedTurn + rudderYaw, 3.8, dt);

    if (this.stall) {
      const buffet = Math.sin(performance.now() * 0.019) * 1.8 * DEG;
      this.angularRates.roll += buffet * dt * 7;
      this.angularRates.pitch -= 4.5 * DEG * dt;
    }

    this._yawQuaternion.setFromAxisAngle(WORLD_UP, -this.angularRates.yaw * dt);
    this._pitchQuaternion.setFromAxisAngle(LOCAL_RIGHT, this.angularRates.pitch * dt);
    this._rollQuaternion.setFromAxisAngle(LOCAL_FORWARD, this.angularRates.roll * dt);
    this.orientation
      .premultiply(this._yawQuaternion)
      .multiply(this._pitchQuaternion)
      .multiply(this._rollQuaternion)
      .normalize();
  }

  _calculateAndApplyForces(dt) {
    this.speed = this.velocity.length();
    this._force.set(0, -this.mass * this.gravityAcceleration, 0);

    const altitudeDensity = clamp(1 - Math.max(0, this.position.y) / 14500, 0.72, 1);
    const density = this.airDensity * altitudeDensity;
    const damageFactor = 0.55 + 0.45 * (this.damage / 100);
    this.thrustForce = this.maxThrustForce * this.throttleSpool * damageFactor;
    this._force.addScaledVector(this.forward, this.thrustForce);

    if (this.speed > 0.2) {
      this._velocityDirection.copy(this.velocity).multiplyScalar(1 / this.speed);
      const forwardFlow = clamp(this._velocityDirection.dot(this.forward), -1, 1);
      const upFlow = clamp(this._velocityDirection.dot(this.up), -1, 1);
      this.angleOfAttack = Math.atan2(-upFlow, Math.max(0.08, forwardFlow));

      const absAlpha = Math.abs(this.angleOfAttack);
      const dynamicPressure = 0.5 * density * this.speed * this.speed;
      let liftCoefficient = clamp(0.27 + this.angleOfAttack * 4.45, -0.72, 1.52);
      if (absAlpha > 15 * DEG) {
        const separation = 1 - smoothstep(absAlpha, 15 * DEG, 31 * DEG) * 0.72;
        liftCoefficient *= separation;
      }

      const lowSpeedLift = smoothstep(this.speed, 6, 18);
      this.liftForce = dynamicPressure * this.wingArea * liftCoefficient * lowSpeedLift * damageFactor;
      this._liftDirection.copy(this.up).addScaledVector(this._velocityDirection, -this.up.dot(this._velocityDirection));
      if (this._liftDirection.lengthSq() < 0.001) this._liftDirection.copy(WORLD_UP);
      else this._liftDirection.normalize();
      this._force.addScaledVector(this._liftDirection, this.liftForce);

      const controlDrag = 0.18 * (Math.abs(this.filtered.pitch) + Math.abs(this.filtered.roll));
      const inducedDrag = Math.abs(liftCoefficient) * 0.34;
      const bankDrag = Math.abs(Math.sin(this.bank)) * 0.22;
      const damageDrag = (1 - this.damage / 100) * 0.5;
      const dragArea = 0.56 + absAlpha * 2.3 + controlDrag + inducedDrag + bankDrag + damageDrag;
      this.dragForce = dynamicPressure * dragArea;
      this._force.addScaledVector(this._velocityDirection, -this.dragForce);

      const sideSpeed = this.velocity.dot(this.right);
      const sideForce = clamp(-sideSpeed * this.mass * 0.72, -4500, 4500);
      this._force.addScaledVector(this.right, sideForce);
      this.gLoad = clamp(Math.abs(this.liftForce) / (this.mass * this.gravityAcceleration), 0, 4.5);
    } else {
      this.angleOfAttack = 0;
      this.liftForce = 0;
      this.dragForce = 0;
      this.gLoad = this.grounded ? 1 : 0;
    }

    if (this.grounded) {
      this._force.y = 0;
      const forwardSpeed = Math.max(0, this.velocity.dot(this.forward));
      const brake = this.controls.throttle < 0.08 ? 2.45 : 0.34;
      const rollingResistance = Math.min(forwardSpeed * this.mass / Math.max(dt, 0.001), this.mass * brake);
      this._force.addScaledVector(this.forward, -rollingResistance);

      const lateralSpeed = this.velocity.dot(this.right);
      this._force.addScaledVector(this.right, -lateralSpeed * this.mass * 8.5);
    }

    this._acceleration.copy(this._force).multiplyScalar(1 / this.mass);
    this.velocity.addScaledVector(this._acceleration, dt);

    if (this.grounded) {
      const horizontalForward = this._tempVector.copy(this.forward).setY(0).normalize();
      const forwardSpeed = Math.max(0, this.velocity.dot(horizontalForward));
      this.velocity.copy(horizontalForward).multiplyScalar(forwardSpeed);
    }

    const totalSpeed = this.velocity.length();
    if (totalSpeed > FLIGHT_LIMITS.maxSpeed) this.velocity.multiplyScalar(FLIGHT_LIMITS.maxSpeed / totalSpeed);
    this.position.addScaledVector(this.velocity, dt);
  }

  _handleGroundContact(dt) {
    const surface = this.getSurface(this.position.x, this.position.z);
    const sampledHeight = this.getTerrainHeight(this.position.x, this.position.z);
    const terrainHeight = surface === "water" && sampledHeight < 1 ? 0 : sampledHeight;
    const contactHeight = terrainHeight + this.gearClearance;

    if (this.grounded) {
      this.position.y = contactHeight;
      this.velocity.y = 0;
      const enoughLift = this.liftForce > this.mass * this.gravityAcceleration * 0.73;
      const rotateReady = this.speed > FLIGHT_LIMITS.takeoffSpeed && this.pitch > 2.5 * DEG;
      if (surface !== "water" && enoughLift && rotateReady && this.filtered.pitch > 0.08) {
        this.grounded = false;
        this.hasTakenOff = true;
        this.position.y += 0.12;
        this.velocity.y = Math.max(1.8, this.forward.y * this.speed);
        this._emit("takeoff", { speed: this.speed });
      }
      return;
    }

    if (this.position.y > contactHeight) return;

    const impactVerticalSpeed = Math.max(0, -this.velocity.y);
    const impactSpeed = this.velocity.length();
    this._updateAngles();
    const bankDegrees = Math.abs(this.bank * RAD);
    const pitchDegrees = Math.abs(this.pitch * RAD);
    const slope = this.getTerrainSlope(this.position.x, this.position.z);
    const onRunway = surface === "runway";

    if (surface === "water") {
      this.position.y = contactHeight;
      this.crash("坠入水面", { impactSpeed, impactVerticalSpeed });
      return;
    }

    const runwaySafe = onRunway && impactVerticalSpeed <= 5.8 && impactSpeed <= 48 && bankDegrees <= 18 && pitchDegrees <= 17;
    const fieldSafe = !onRunway && slope < 0.16 && impactVerticalSpeed <= 3.7 && impactSpeed <= 31 && bankDegrees <= 11;
    const clearlyTerrainCollision = !onRunway && (slope > 0.24 || impactSpeed > 42 || bankDegrees > 24);

    if (!runwaySafe && !fieldSafe) {
      if (clearlyTerrainCollision || impactVerticalSpeed > 8 || impactSpeed > 57 || bankDegrees > 36) {
        this.position.y = contactHeight;
        this.crash(onRunway ? "着陆冲击过大" : "撞上山体或地面", { impactSpeed, impactVerticalSpeed });
        return;
      }

      const damage = clamp(impactVerticalSpeed * 5 + bankDegrees * 0.8 + (onRunway ? 0 : 14), 12, 55);
      this.applyDamage(damage, "重着陆");
    }

    this.position.y = contactHeight;
    this.grounded = true;
    const horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    this.velocity.y = 0;
    this._emit("touchdown", {
      safe: runwaySafe || fieldSafe,
      onRunway,
      fieldLanding: fieldSafe,
      verticalSpeed: impactVerticalSpeed,
      horizontalSpeed,
      bankDegrees,
    });

    if (!onRunway) this.applyDamage(fieldSafe ? 6 : 12, "跑道外迫降");
    this.angularRates.pitch = 0;
    this.angularRates.roll = 0;
    this._updateGroundAttitude(dt);
  }

  _handleWorldLimits(dt) {
    const radius = Math.hypot(this.position.x, this.position.z);
    this.boundaryRatio = clamp((radius - FLIGHT_LIMITS.mapWarningRadius) / (FLIGHT_LIMITS.mapFailureRadius - FLIGHT_LIMITS.mapWarningRadius), 0, 1);
    this.outOfBounds = radius > FLIGHT_LIMITS.mapWarningRadius;

    if (radius > FLIGHT_LIMITS.mapFailureRadius) this._outOfBoundsTimer += dt;
    else this._outOfBoundsTimer = Math.max(0, this._outOfBoundsTimer - dt * 2);

    if (this._outOfBoundsTimer > 6) this.crash("飞离任务空域", { impactSpeed: this.speed });
  }

  _handleObstacleCollision(dt) {
    this._collisionTimer -= dt;
    if (this._collisionTimer > 0 || this.grounded && this.speed < 2) return;
    this._collisionTimer = 1 / 24;

    const hit = this.checkObstacle(this.position, 2.15);
    if (!hit || this._collisionCooldown > 0) return;
    this._collisionCooldown = 1.1;

    const speed = this.velocity.length();
    if (hit.fatal || speed > (hit.safeSpeed ?? 18)) {
      this.crash(hit.reason ?? "撞上障碍物", { impactSpeed: speed });
      return;
    }

    this.applyDamage(hit.damage ?? 22, hit.reason ?? "擦碰障碍物");
    this.velocity.multiplyScalar(0.68);
    this._emit("collision", { reason: hit.reason, speed, severe: false });
  }

  applyDamage(amount, reason = "机体受损") {
    if (this.crashed || !Number.isFinite(amount) || amount <= 0) return;
    this.damage = clamp(this.damage - amount, 0, 100);
    this._emit("damage", { amount, reason, remaining: this.damage });
    if (this.damage <= 0) this.crash(reason, { impactSpeed: this.speed });
  }

  crash(reason = "飞机坠毁", details = {}) {
    if (this.crashed) return;
    this.crashed = true;
    this.crashReason = reason;
    this.damage = 0;
    this.throttleSpool = 0;
    this.clearTransientControls();
    this.velocity.set(0, 0, 0);
    this.angularRates.pitch = 0;
    this.angularRates.roll = 0;
    this.angularRates.yaw = 0;
    this._emit("crash", { reason, ...details });
  }

  get snapshot() {
    return {
      position: this.position,
      velocity: this.velocity,
      orientation: this.orientation,
      forward: this.forward,
      right: this.right,
      up: this.up,
      speed: this.speed,
      speedKmh: this.speed * 3.6,
      verticalSpeed: this.verticalSpeed,
      altitude: this.altitude,
      agl: this.agl,
      pitch: this.pitch,
      pitchDegrees: this.pitch * RAD,
      bank: this.bank,
      bankDegrees: this.bank * RAD,
      heading: this.heading,
      headingDegrees: ((this.heading * RAD) % 360 + 360) % 360,
      angleOfAttack: this.angleOfAttack,
      throttle: this.controls.throttle,
      throttleSpool: this.throttleSpool,
      thrustForce: this.thrustForce,
      liftForce: this.liftForce,
      dragForce: this.dragForce,
      gravityForce: this.mass * this.gravityAcceleration,
      controlAuthority: this.controlAuthority,
      gLoad: this.gLoad,
      grounded: this.grounded,
      hasTakenOff: this.hasTakenOff,
      stall: this.stall,
      crashed: this.crashed,
      crashReason: this.crashReason,
      damage: this.damage,
      surface: this.currentSurface,
      outOfBounds: this.outOfBounds,
      boundaryRatio: this.boundaryRatio,
      angularRates: this.angularRates,
    };
  }

  _refreshAxes() {
    this.forward.copy(LOCAL_FORWARD).applyQuaternion(this.orientation).normalize();
    this.right.copy(LOCAL_RIGHT).applyQuaternion(this.orientation).normalize();
    this.up.copy(LOCAL_UP).applyQuaternion(this.orientation).normalize();
  }

  _updateAngles() {
    this._refreshAxes();
    this.pitch = Math.asin(clamp(this.forward.y, -1, 1));
    this.heading = Math.atan2(this.forward.x, -this.forward.z);

    this._levelRight.crossVectors(this.forward, WORLD_UP);
    if (this._levelRight.lengthSq() < 0.0001) this._levelRight.copy(this.right);
    else this._levelRight.normalize();
    this._levelUp.crossVectors(this._levelRight, this.forward).normalize();
    this.bank = Math.atan2(this.up.dot(this._levelRight), this.up.dot(this._levelUp));
  }

  _limitInput(angle, input, minAngle, maxAngle) {
    if (angle >= maxAngle && input > 0) return 0;
    if (angle <= minAngle && input < 0) return 0;
    const upperSoft = 1 - smoothstep(angle, maxAngle - 12 * DEG, maxAngle);
    const lowerSoft = smoothstep(angle, minAngle, minAngle + 12 * DEG);
    if (input > 0) return input * upperSoft;
    if (input < 0) return input * lowerSoft;
    return 0;
  }

  _saveSafeState() {
    this._lastSafe.position.copy(this.position);
    this._lastSafe.velocity.copy(this.velocity);
    this._lastSafe.orientation.copy(this.orientation);
  }

  _isFiniteState() {
    return [
      this.position.x, this.position.y, this.position.z,
      this.velocity.x, this.velocity.y, this.velocity.z,
      this.orientation.x, this.orientation.y, this.orientation.z, this.orientation.w,
      this.damage, this.throttleSpool,
    ].every(Number.isFinite);
  }

  _recoverFiniteState() {
    const savedIsValid = [
      this._lastSafe.position.x, this._lastSafe.position.y, this._lastSafe.position.z,
      this._lastSafe.velocity.x, this._lastSafe.velocity.y, this._lastSafe.velocity.z,
    ].every(Number.isFinite);

    if (savedIsValid) {
      this.position.copy(this._lastSafe.position);
      this.velocity.copy(this._lastSafe.velocity).multiplyScalar(0.6);
      this.orientation.copy(this._lastSafe.orientation).normalize();
      this._accumulator = 0;
      this._emit("recovered", { reason: "飞行状态异常，已恢复到安全状态" });
    } else {
      this.reset();
      this._emit("recovered", { reason: "飞行状态已重置" });
    }
  }

  _emit(type, payload) {
    try {
      this.onEvent(type, payload);
    } catch (error) {
      console.warn("Flight event handler failed:", type, error);
    }
  }
}

export const physicsMath = Object.freeze({ clamp, smoothstep, DEG, RAD });

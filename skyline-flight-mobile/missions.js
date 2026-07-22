import * as THREE from "./vendor/three.module.min.js";
import { RUNWAY } from "./world.js";

export const MISSION_STAGE = Object.freeze({
  TAKEOFF: "takeoff",
  CLIMB: "climb",
  CHECKPOINTS: "checkpoints",
  VALLEY: "valley",
  RETURN: "return",
  LANDING: "landing",
  COMPLETE: "complete",
});

const STAGE_NUMBER = Object.freeze({
  [MISSION_STAGE.TAKEOFF]: 1,
  [MISSION_STAGE.CLIMB]: 2,
  [MISSION_STAGE.CHECKPOINTS]: 3,
  [MISSION_STAGE.VALLEY]: 4,
  [MISSION_STAGE.RETURN]: 5,
  [MISSION_STAGE.LANDING]: 6,
  [MISSION_STAGE.COMPLETE]: 6,
});

const CHECKPOINT_LAYOUT = Object.freeze([
  { x: 0, z: 180, agl: 175 },
  { x: -850, z: -500, agl: 145 },
  { x: -1720, z: -1120, agl: 145 },
  { x: -2460, z: -2050, agl: 135 },
  { x: -1810, z: -2860, agl: 125 },
  { x: -620, z: -3380, agl: 140 },
  { x: 680, z: -3190, agl: 135 },
  { x: 1710, z: -2640, agl: 125 },
]);

const VALLEY_LAYOUT = Object.freeze([
  { x: 2200, z: -2220, agl: 118 },
  { x: 2200, z: -1420, agl: 82 },
  { x: 2200, z: -610, agl: 104 },
]);

const APPROACH_POINT = new THREE.Vector3(0, RUNWAY.elevation + 115, 640);
const RUNWAY_TARGET = new THREE.Vector3(0, RUNWAY.elevation + 4, RUNWAY.centerZ);

function segmentSphereIntersects(start, end, center, radius) {
  const segment = _segment.copy(end).sub(start);
  const lengthSq = segment.lengthSq();
  if (lengthSq < 0.0001) return end.distanceToSquared(center) <= radius * radius;
  const t = THREE.MathUtils.clamp(_toCenter.copy(center).sub(start).dot(segment) / lengthSq, 0, 1);
  _closest.copy(start).addScaledVector(segment, t);
  return _closest.distanceToSquared(center) <= radius * radius;
}

const _segment = new THREE.Vector3();
const _toCenter = new THREE.Vector3();
const _closest = new THREE.Vector3();
const _normal = new THREE.Vector3(0, 0, 1);
const _direction = new THREE.Vector3();
const _previousDirectionPoint = new THREE.Vector3();

export class MissionSystem {
  constructor(scene, { getTerrainHeight, onEvent } = {}) {
    this.scene = scene;
    this.getTerrainHeight = getTerrainHeight ?? (() => 0);
    this.onEvent = onEvent ?? (() => {});
    this.group = new THREE.Group();
    this.group.name = "Training mission route";
    this.scene.add(this.group);

    this.checkpoints = CHECKPOINT_LAYOUT.map((point, index) => ({
      index,
      position: new THREE.Vector3(point.x, this.getTerrainHeight(point.x, point.z) + point.agl, point.z),
      radius: 57,
      passed: false,
      mesh: null,
    }));
    this.valleyGates = VALLEY_LAYOUT.map((point, index) => ({
      index,
      position: new THREE.Vector3(point.x, this.getTerrainHeight(point.x, point.z) + point.agl, point.z),
      radius: 105,
      passed: false,
      mesh: null,
    }));

    this._createVisuals();
    this.previousPosition = new THREE.Vector3(0, RUNWAY.elevation + 1, 2380);
    this.reset();
  }

  _createVisuals() {
    const ringGeometry = new THREE.TorusGeometry(48, 3.2, 8, 32);
    const gateGeometry = new THREE.TorusGeometry(82, 2.2, 7, 28);
    this.ringMaterials = {
      current: new THREE.MeshBasicMaterial({ color: 0x9ffff4, transparent: true, opacity: 0.96, fog: false }),
      future: new THREE.MeshBasicMaterial({ color: 0x4cb8b1, transparent: true, opacity: 0.2, fog: true }),
      passed: new THREE.MeshBasicMaterial({ color: 0x7df0a8, transparent: true, opacity: 0.08, fog: true }),
      valley: new THREE.MeshBasicMaterial({ color: 0xffc45d, transparent: true, opacity: 0.18, fog: true }),
      valleyCurrent: new THREE.MeshBasicMaterial({ color: 0xffdd81, transparent: true, opacity: 0.86, fog: false }),
    };

    _previousDirectionPoint.set(0, RUNWAY.elevation + 40, RUNWAY.minZ);
    for (const checkpoint of this.checkpoints) {
      const ring = new THREE.Mesh(ringGeometry, this.ringMaterials.future);
      ring.position.copy(checkpoint.position);
      _direction.copy(checkpoint.position).sub(_previousDirectionPoint).normalize();
      ring.quaternion.setFromUnitVectors(_normal, _direction);
      ring.renderOrder = 2;
      ring.name = `Checkpoint ${checkpoint.index + 1}`;
      checkpoint.mesh = ring;
      this.group.add(ring);
      _previousDirectionPoint.copy(checkpoint.position);

      const core = new THREE.Mesh(
        new THREE.RingGeometry(6.5, 8, 16),
        new THREE.MeshBasicMaterial({ color: 0xd4fff9, transparent: true, opacity: 0.52, side: THREE.DoubleSide, fog: false }),
      );
      core.position.copy(checkpoint.position);
      core.quaternion.copy(ring.quaternion);
      core.name = `Checkpoint ${checkpoint.index + 1} center marker`;
      checkpoint.core = core;
      this.group.add(core);
    }

    _previousDirectionPoint.copy(this.checkpoints.at(-1).position);
    for (const gate of this.valleyGates) {
      const ring = new THREE.Mesh(gateGeometry, this.ringMaterials.valley);
      ring.position.copy(gate.position);
      _direction.copy(gate.position).sub(_previousDirectionPoint).normalize();
      ring.quaternion.setFromUnitVectors(_normal, _direction);
      ring.name = `Valley guide ${gate.index + 1}`;
      gate.mesh = ring;
      this.group.add(ring);
      _previousDirectionPoint.copy(gate.position);
    }

    const beaconGeometry = new THREE.CylinderGeometry(3, 16, 130, 10, 1, true);
    const beaconMaterial = new THREE.MeshBasicMaterial({
      color: 0x8af7e8,
      transparent: true,
      opacity: 0.11,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.approachBeacon = new THREE.Mesh(beaconGeometry, beaconMaterial);
    this.approachBeacon.position.copy(APPROACH_POINT).setY(65);
    this.approachBeacon.visible = false;
    this.group.add(this.approachBeacon);

    this.runwayBeacon = new THREE.Mesh(beaconGeometry, beaconMaterial.clone());
    this.runwayBeacon.material.color.setHex(0xffd374);
    this.runwayBeacon.position.copy(RUNWAY_TARGET).setY(65);
    this.runwayBeacon.visible = false;
    this.group.add(this.runwayBeacon);
  }

  reset() {
    this.stage = MISSION_STAGE.TAKEOFF;
    this.checkpointIndex = 0;
    this.valleyGateIndex = 0;
    this.valleyLowTime = 0;
    this.score = 0;
    this.routeDeviationTime = 0;
    this.touchdown = null;
    this.complete = false;
    this.active = false;
    this.previousPosition.set(0, RUNWAY.elevation + 1, 2380);

    for (const checkpoint of this.checkpoints) checkpoint.passed = false;
    for (const gate of this.valleyGates) gate.passed = false;
    this._refreshVisuals();
    return this.status;
  }

  start(position) {
    this.active = true;
    if (position) this.previousPosition.copy(position);
    this._emit("mission-update", this.status);
  }

  update(dt, flight, elapsed = 0) {
    if (!this.active || this.complete || flight.crashed) return this.status;

    switch (this.stage) {
      case MISSION_STAGE.TAKEOFF:
        if (!flight.grounded && flight.agl > 12 && flight.speed > 23) {
          this.score += 500;
          this._setStage(MISSION_STAGE.CLIMB);
        }
        break;

      case MISSION_STAGE.CLIMB:
        if (flight.agl >= 145 && flight.speed > 25) {
          this.score += 650;
          this._setStage(MISSION_STAGE.CHECKPOINTS);
        }
        break;

      case MISSION_STAGE.CHECKPOINTS:
        this._updateCheckpoints(flight);
        break;

      case MISSION_STAGE.VALLEY:
        this._updateValley(dt, flight);
        break;

      case MISSION_STAGE.RETURN:
        if (flight.position.distanceTo(APPROACH_POINT) < 240 || flight.grounded && flight.hasTakenOff) {
          this.score += 500;
          this._setStage(MISSION_STAGE.LANDING);
        }
        break;

      case MISSION_STAGE.LANDING:
        if (this.touchdown && flight.grounded && flight.speed < 3.2) this._finishMission();
        break;

      default:
        break;
    }

    const target = this.targetPosition;
    if (target && flight.position.distanceTo(target) > 1650) this.routeDeviationTime += dt;
    this._animateVisuals(elapsed);
    this.previousPosition.copy(flight.position);
    return this.status;
  }

  _updateCheckpoints(flight) {
    const checkpoint = this.checkpoints[this.checkpointIndex];
    if (!checkpoint) {
      this._setStage(MISSION_STAGE.VALLEY);
      return;
    }

    if (segmentSphereIntersects(this.previousPosition, flight.position, checkpoint.position, checkpoint.radius)) {
      checkpoint.passed = true;
      this.checkpointIndex += 1;
      this.score += 900 + Math.round(Math.max(0, 120 - Math.abs(flight.bankDegrees)));
      this._emit("checkpoint", {
        index: checkpoint.index,
        count: this.checkpoints.length,
        position: checkpoint.position,
        score: this.score,
      });
      this._refreshVisuals();

      if (this.checkpointIndex >= this.checkpoints.length) {
        this.score += 800;
        this._setStage(MISSION_STAGE.VALLEY);
      }
    }
  }

  _updateValley(dt, flight) {
    const inValley = flight.position.x > 1550 && flight.position.x < 2850 && flight.position.z > -2500 && flight.position.z < -350;
    const lowEnough = flight.agl >= 24 && flight.agl <= 175;
    if (inValley && lowEnough && flight.speed > 22) this.valleyLowTime += dt;

    const gate = this.valleyGates[this.valleyGateIndex];
    if (gate && segmentSphereIntersects(this.previousPosition, flight.position, gate.position, gate.radius)) {
      gate.passed = true;
      this.valleyGateIndex += 1;
      this.score += lowEnough ? 550 : 260;
      this._emit("valley-gate", {
        index: gate.index,
        count: this.valleyGates.length,
        lowEnough,
        score: this.score,
      });
      this._refreshVisuals();
    }

    if (this.valleyGateIndex >= this.valleyGates.length && this.valleyLowTime >= 4.5) {
      this.score += 900;
      this._setStage(MISSION_STAGE.RETURN);
    }
  }

  handleFlightEvent(type, payload = {}) {
    if (!this.active || this.complete) return;
    if (type === "touchdown" && [MISSION_STAGE.RETURN, MISSION_STAGE.LANDING].includes(this.stage)) {
      this.touchdown = { ...payload };
      if (this.stage !== MISSION_STAGE.LANDING) this._setStage(MISSION_STAGE.LANDING);
      const landingBonus = payload.onRunway
        ? Math.max(0, 1500 - payload.verticalSpeed * 120 - payload.bankDegrees * 18)
        : 350;
      this.score += Math.round(landingBonus);
      this._emit("landing-roll", { ...payload, score: this.score });
    }
  }

  _finishMission() {
    if (this.complete) return;
    this.complete = true;
    this.stage = MISSION_STAGE.COMPLETE;
    this.score += this.touchdown?.onRunway ? 1000 : 250;
    this._refreshVisuals();
    this._emit("mission-complete", this.status);
  }

  _setStage(stage) {
    if (this.stage === stage) return;
    this.stage = stage;
    this._refreshVisuals();
    this._emit("mission-update", this.status);
  }

  _refreshVisuals() {
    for (const checkpoint of this.checkpoints) {
      const isCurrent = this.stage === MISSION_STAGE.CHECKPOINTS && checkpoint.index === this.checkpointIndex;
      const isNearFuture = this.stage === MISSION_STAGE.CHECKPOINTS && checkpoint.index > this.checkpointIndex && checkpoint.index <= this.checkpointIndex + 2;
      checkpoint.mesh.visible = isCurrent || isNearFuture;
      checkpoint.core.visible = isCurrent;
      checkpoint.mesh.material = checkpoint.passed
        ? this.ringMaterials.passed
        : isCurrent
          ? this.ringMaterials.current
          : this.ringMaterials.future;
    }

    for (const gate of this.valleyGates) {
      const current = this.stage === MISSION_STAGE.VALLEY && gate.index === this.valleyGateIndex;
      const next = this.stage === MISSION_STAGE.VALLEY && gate.index === this.valleyGateIndex + 1;
      gate.mesh.visible = current || next;
      gate.mesh.material = current ? this.ringMaterials.valleyCurrent : this.ringMaterials.valley;
    }

    this.approachBeacon.visible = this.stage === MISSION_STAGE.RETURN;
    this.runwayBeacon.visible = this.stage === MISSION_STAGE.LANDING;
  }

  _animateVisuals(elapsed) {
    const checkpoint = this.checkpoints[this.checkpointIndex];
    if (this.stage === MISSION_STAGE.CHECKPOINTS && checkpoint) {
      const pulse = 1 + Math.sin(elapsed * 3.2) * 0.055;
      checkpoint.mesh.scale.setScalar(pulse);
      checkpoint.core.rotation.z = elapsed * 1.35;
    }
    const gate = this.valleyGates[this.valleyGateIndex];
    if (this.stage === MISSION_STAGE.VALLEY && gate) {
      const pulse = 1 + Math.sin(elapsed * 2.4) * 0.04;
      gate.mesh.scale.setScalar(pulse);
    }
    if (this.approachBeacon.visible) this.approachBeacon.rotation.y = elapsed * 0.18;
    if (this.runwayBeacon.visible) this.runwayBeacon.rotation.y = -elapsed * 0.18;
  }

  get targetPosition() {
    switch (this.stage) {
      case MISSION_STAGE.TAKEOFF:
        return this.checkpoints[0].position;
      case MISSION_STAGE.CLIMB:
        return this.checkpoints[0].position;
      case MISSION_STAGE.CHECKPOINTS:
        return this.checkpoints[this.checkpointIndex]?.position ?? null;
      case MISSION_STAGE.VALLEY:
        return this.valleyGates[this.valleyGateIndex]?.position ?? this.valleyGates.at(-1).position;
      case MISSION_STAGE.RETURN:
        return APPROACH_POINT;
      case MISSION_STAGE.LANDING:
        return RUNWAY_TARGET;
      default:
        return null;
    }
  }

  get progress() {
    switch (this.stage) {
      case MISSION_STAGE.TAKEOFF:
        return 0.05;
      case MISSION_STAGE.CLIMB:
        return 0.18;
      case MISSION_STAGE.CHECKPOINTS:
        return 0.24 + (this.checkpointIndex / this.checkpoints.length) * 0.42;
      case MISSION_STAGE.VALLEY:
        return 0.67 + (this.valleyGateIndex / this.valleyGates.length) * 0.14;
      case MISSION_STAGE.RETURN:
        return 0.84;
      case MISSION_STAGE.LANDING:
        return 0.94;
      case MISSION_STAGE.COMPLETE:
        return 1;
      default:
        return 0;
    }
  }

  get instructions() {
    switch (this.stage) {
      case MISSION_STAGE.TAKEOFF:
        return {
          title: "沿跑道加速并起飞",
          hint: "油门推至 100%，达到 110 km/h 后轻拉摇杆",
        };
      case MISSION_STAGE.CLIMB:
        return {
          title: "爬升至离地 145 米",
          hint: "保持速度，避免持续大角度抬头",
        };
      case MISSION_STAGE.CHECKPOINTS:
        return {
          title: `穿过检查点 ${Math.min(this.checkpointIndex + 1, 8)} / 8`,
          hint: "顺序穿环；滚转后稍微拉杆完成协调转弯",
        };
      case MISSION_STAGE.VALLEY:
        return {
          title: `低空穿越山谷 ${Math.min(this.valleyGateIndex + 1, 3)} / 3`,
          hint: `保持离地 25–175 米 · 低空计时 ${this.valleyLowTime.toFixed(1)} / 4.5 秒`,
        };
      case MISSION_STAGE.RETURN:
        return {
          title: "返回机场北侧进近点",
          hint: "逐步减油，转向跑道并下降至约 120 米",
        };
      case MISSION_STAGE.LANDING:
        return {
          title: "对准跑道并安全停稳",
          hint: "接地前保持机翼水平，垂直速度低于 5 m/s",
        };
      case MISSION_STAGE.COMPLETE:
        return { title: "任务完成", hint: "飞机已安全停稳" };
      default:
        return { title: "训练飞行", hint: "" };
    }
  }

  get status() {
    return {
      stage: this.stage,
      stageNumber: STAGE_NUMBER[this.stage],
      checkpointIndex: this.checkpointIndex,
      checkpointCount: this.checkpoints.length,
      valleyGateIndex: this.valleyGateIndex,
      valleyLowTime: this.valleyLowTime,
      score: this.score,
      routeDeviationTime: this.routeDeviationTime,
      touchdown: this.touchdown,
      complete: this.complete,
      progress: this.progress,
      instructions: this.instructions,
      targetPosition: this.targetPosition,
    };
  }

  _emit(type, payload) {
    try {
      this.onEvent(type, payload);
    } catch (error) {
      console.warn("Mission event handler failed:", type, error);
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((object) => {
      object.geometry?.dispose?.();
    });
    for (const material of Object.values(this.ringMaterials)) material.dispose();
  }
}

export const missionRoute = Object.freeze({ CHECKPOINT_LAYOUT, VALLEY_LAYOUT, APPROACH_POINT, RUNWAY_TARGET });

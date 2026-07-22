import * as THREE from "./vendor/three.module.min.js";
import { FlightPhysics } from "./flightPhysics.js";
import { createAirplane, createWorld, QUALITY_PRESETS } from "./world.js";
import { MissionSystem } from "./missions.js";
import { TouchControls } from "./touchControls.js";
import { FlightAudio } from "./audio.js";
import { GameUI } from "./ui.js";
import { FlightEffects } from "./effects.js";

const clamp = THREE.MathUtils.clamp;
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const CAMERA_MODES = ["chase", "cockpit", "cinematic"];
const CAMERA_LABELS = { chase: "追尾", cockpit: "座舱", cinematic: "电影" };

class SkylineFlightMobile {
  constructor() {
    this.canvas = document.querySelector("#game-canvas");
    this.mode = "loading";
    this.paused = true;
    this.finished = false;
    this.elapsed = 0;
    this.lastTime = performance.now();
    this.cameraModeIndex = 0;
    this.cameraBlend = 1;
    this.boundVisibilityPause = false;
    this.hudTimer = 0;
    this.finishTimer = 0;
    this.performanceWindow = 0;
    this.performanceFrames = 0;
    this.autoQualityReduced = false;
    this.orientationPaused = false;
    this.runtimeErrorCount = 0;
    this.wakeLock = null;
    this.quality = this._initialQuality();
    this.muted = readSetting("skyline-flight-muted", "0") === "1";
    this.stats = this._freshStats();

    this.ui = new GameUI({
      onStart: () => this.startFlight(),
      onResume: () => this.resume(),
      onRestart: () => this.restart(),
      onHome: () => this.home(),
      onMute: () => this.toggleMute(),
      onQuality: () => this.cycleQuality(),
    });

    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: this.quality !== "low", powerPreference: "high-performance", alpha: false });
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.06;
      this.renderer.setSize(window.innerWidth, window.innerHeight, false);
      this.renderer.shadowMap.autoUpdate = true;

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(62, Math.max(1, window.innerWidth / window.innerHeight), 0.18, 7000);
      this.world = createWorld(this.scene, this.renderer, this.quality);
      this.airplane = createAirplane();
      this.scene.add(this.airplane.group);
      this.effects = new FlightEffects(this.scene, QUALITY_PRESETS.high.particles);
      this.audio = new FlightAudio();
      this.audio.setMuted(this.muted);

      this.physics = new FlightPhysics({
        getTerrainHeight: this.world.getTerrainHeight,
        getSurface: this.world.getSurface,
        getTerrainSlope: this.world.getTerrainSlope,
        checkObstacle: this.world.checkObstacle,
        onEvent: (type, payload) => this._onFlightEvent(type, payload),
      });
      this.mission = new MissionSystem(this.scene, {
        getTerrainHeight: this.world.getTerrainHeight,
        onEvent: (type, payload) => this._onMissionEvent(type, payload),
      });
      this.controls = new TouchControls({
        onCamera: () => this.cycleCamera(),
        onPause: () => this.pause(),
        onRestart: () => this.restart(),
        onMute: () => this.toggleMute(),
        onQuality: () => this.cycleQuality(),
      });

      this.cameraPosition = new THREE.Vector3();
      this.cameraLook = new THREE.Vector3();
      this.desiredCamera = new THREE.Vector3();
      this.desiredLook = new THREE.Vector3();
      this.temp = new THREE.Vector3();
      this.temp2 = new THREE.Vector3();
      this._applyQuality();
      this._syncAircraft();
      this._resetCamera(true);
      this._bindLifecycle();
      this._resize();
      this.canvas.addEventListener("webglcontextlost", (event) => {
        event.preventDefault();
        if (this.mode === "playing") this.pause("图形画面暂时中断，已安全暂停。");
        this.ui.toast("浏览器正在恢复 3D 画面", 2200);
      });
      this.canvas.addEventListener("webglcontextrestored", () => {
        this._applyQuality();
        this._resize();
        this.ui.toast("3D 画面已恢复");
      });
      this.ui.setMuted(this.muted);
      this.ui.setQuality(this.quality);
      this.ui.hideLoading();
      this.mode = "menu";
      requestAnimationFrame((time) => this._frame(time));
    } catch (error) {
      console.error("Skyline Flight initialization failed", error);
      this.ui.hideLoading();
      this.ui.fatal("浏览器未能建立 WebGL 3D 画面。请关闭省电模式、释放其他网页后重新加载，或改用新版 Safari / Chrome。");
    }
  }

  _initialQuality() {
    const saved = readSetting("skyline-flight-quality", "");
    if (QUALITY_PRESETS[saved]) return saved;
    const memory = navigator.deviceMemory || 4;
    const cores = navigator.hardwareConcurrency || 4;
    return memory <= 3 || cores <= 4 ? "low" : memory >= 8 && cores >= 8 ? "high" : "medium";
  }

  _freshStats() {
    return {
      flightTime: 0, checkpoints: 0, maxAltitude: 0, maxSpeedKmh: 0,
      stallCount: 0, collisionCount: 0, stableTime: 0, lowFlightTime: 0,
      liveBonus: 0, totalScore: 0, grade: "D", landingEvaluation: "尚未降落",
    };
  }

  _bindLifecycle() {
    window.addEventListener("resize", () => this._resize(), { passive: true });
    window.addEventListener("orientationchange", () => setTimeout(() => this._resize(), 120), { passive: true });
    document.addEventListener("visibilitychange", () => {
      this.controls.cancelTransientInputs();
      if (document.hidden && this.mode === "playing") {
        this.boundVisibilityPause = true;
        this.pause("切换到后台时已自动暂停。");
      }
    });
    window.addEventListener("pagehide", () => {
      this.controls.cancelTransientInputs();
      this.audio.suspend();
    });
    window.addEventListener("pageshow", () => { this.lastTime = performance.now(); });
  }

  async _requestImmersiveMode() {
    try { if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.({ navigationUI: "hide" }); } catch {}
    try { await screen.orientation?.lock?.("landscape"); } catch {}
  }

  async startFlight() {
    await this._requestImmersiveMode();
    await this.audio.unlock();
    this.restart();
    this._requestWakeLock();
  }

  restart() {
    if (!this.physics) return;
    this.finished = false;
    this.finishTimer = 0;
    this.elapsed = 0;
    this.stats = this._freshStats();
    this.physics.reset();
    this.mission.reset();
    this.effects.reset();
    this.controls.reset();
    this.controls.enable();
    this.mission.start(this.physics.position);
    this.mode = "playing";
    this.paused = false;
    this.cameraModeIndex = 0;
    this.cameraBlend = 1;
    this.ui.setCameraLabel(CAMERA_LABELS.chase);
    this.ui.showPlaying();
    this._syncAircraft();
    this._resetCamera(true);
    this.lastTime = performance.now();
    this.audio.resume();
    this._resize();
  }

  pause(reason) {
    if (this.mode !== "playing" || this.finished) return;
    this.paused = true;
    this.mode = "paused";
    this.controls.disable();
    this.physics.clearTransientControls();
    this.ui.showPause(reason);
    this.audio.suspend();
  }

  resume() {
    if (this.mode !== "paused") return;
    this.paused = false;
    this.mode = "playing";
    this.controls.enable();
    this.ui.hidePause();
    this.lastTime = performance.now();
    this.audio.resume();
    this._requestWakeLock();
  }

  home() {
    this.paused = true;
    this.mode = "menu";
    this.finished = false;
    this.controls.disable();
    this.controls.reset();
    this.physics.reset();
    this.mission.reset();
    this.effects.reset();
    this._syncAircraft();
    this._resetCamera(true);
    this.ui.showStart();
    this.audio.suspend();
    this._releaseWakeLock();
  }

  cycleCamera() {
    if (this.mode !== "playing") return;
    this.cameraModeIndex = (this.cameraModeIndex + 1) % CAMERA_MODES.length;
    this.cameraBlend = 0;
    const mode = CAMERA_MODES[this.cameraModeIndex];
    this.ui.setCameraLabel(CAMERA_LABELS[mode]);
    this.ui.toast(`视角：${CAMERA_LABELS[mode]}`);
  }

  cycleQuality() {
    const levels = ["low", "medium", "high"];
    this.quality = levels[(levels.indexOf(this.quality) + 1) % levels.length];
    writeSetting("skyline-flight-quality", this.quality);
    this._applyQuality();
    this.ui.setQuality(this.quality);
    this.ui.toast(`画质：${QUALITY_PRESETS[this.quality].label}`);
  }

  _applyQuality() {
    const preset = this.world.applyQuality(this.quality, this.camera);
    this.effects.setQuality(preset.particles);
    this.airplane.setShadow(preset.shadow);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  toggleMute() {
    this.muted = !this.muted;
    writeSetting("skyline-flight-muted", this.muted ? "1" : "0");
    this.audio.setMuted(this.muted);
    if (!this.muted) this.audio.resume();
    this.ui.setMuted(this.muted);
    this.ui.toast(this.muted ? "声音已关闭" : "声音已开启");
  }

  _frame(now) {
    const raw = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = clamp(Number.isFinite(raw) ? raw : 0, 0, 0.05);

    try {
      if (!this.paused && this.mode === "playing") this._update(dt);
      else if (this.physics) {
        if (this.mode === "menu") this.elapsed += Math.min(dt, 0.025) * 0.28;
        this.world.update(Math.min(dt, 0.025), this.elapsed, this.physics.position);
        this._updateCamera(Math.min(dt, 0.025));
      }
      if (this.renderer && this.scene && this.camera) this.renderer.render(this.scene, this.camera);
      this.runtimeErrorCount = 0;
    } catch (error) {
      this.runtimeErrorCount += 1;
      console.error("Skyline Flight recovered a frame error", error);
      this.controls?.cancelTransientInputs();
      if (this.mode === "playing") this.pause("检测到运行异常，飞行已安全暂停。");
      if (this.runtimeErrorCount === 1) this.ui?.toast("已保护飞行状态，可继续或重新开始", 2400);
    }
    requestAnimationFrame((time) => this._frame(time));
  }

  _update(dt) {
    this.elapsed += dt;
    const inputs = this.controls.update(dt);
    this.physics.setControls(inputs);
    const flight = this.physics.update(dt);
    this.mission.update(dt, flight, this.elapsed);
    this._syncAircraft();
    this.airplane.propeller.rotation.z += dt * (14 + flight.throttleSpool * 125);
    this.world.update(dt, this.elapsed, flight.position);
    this.effects.update(dt, this.elapsed, flight);
    this.audio.update(dt, flight, true);
    this._updateCamera(dt);
    this._updateStats(dt, flight);
    this._trackPerformance(dt);

    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.085;
      this.ui.updateHUD(flight, this.mission, this.stats);
      this.ui.updateTargetIndicator(this.camera, this.mission.targetPosition, flight.position);
    }
  }

  _syncAircraft() {
    const flight = this.physics.snapshot;
    this.airplane.group.position.copy(flight.position);
    this.airplane.group.quaternion.copy(flight.orientation);
  }

  _updateCamera(dt) {
    const flight = this.physics.snapshot;
    const mode = CAMERA_MODES[this.cameraModeIndex];
    const speedFactor = clamp(flight.speed / 70, 0, 1);
    let fov = 62;

    if (mode === "cockpit") {
      this.desiredCamera.copy(flight.position).addScaledVector(flight.up, 0.66).addScaledVector(flight.forward, 0.85);
      this.desiredLook.copy(flight.position).addScaledVector(flight.forward, 95).addScaledVector(flight.up, 0.7);
      fov = 72;
    } else if (mode === "cinematic") {
      this.desiredCamera.copy(flight.position).addScaledVector(flight.right, 31).addScaledVector(flight.forward, -37).addScaledVector(WORLD_UP, 15);
      this.desiredLook.copy(flight.position).addScaledVector(flight.forward, 11).addScaledVector(WORLD_UP, 2);
      fov = 56;
    } else {
      const distance = 17 + speedFactor * 14;
      this.desiredCamera.copy(flight.position).addScaledVector(flight.forward, -distance).addScaledVector(WORLD_UP, 6 + speedFactor * 3.2);
      this.desiredLook.copy(flight.position).addScaledVector(flight.forward, 15 + speedFactor * 9).addScaledVector(WORLD_UP, 1.7);
      fov = 59 + speedFactor * 9;
    }

    this.world.clampCameraHeight(this.desiredCamera, mode === "cockpit" ? 0.6 : 2.8);
    this.cameraBlend = Math.min(1, this.cameraBlend + dt * 2.6);
    const positionSmoothing = mode === "cockpit" ? 16 : mode === "cinematic" ? 1.65 : 3.3;
    const lookSmoothing = mode === "cockpit" ? 18 : 4.4;
    const blendPosition = 1 - Math.exp(-positionSmoothing * dt * (0.45 + this.cameraBlend * 0.55));
    const blendLook = 1 - Math.exp(-lookSmoothing * dt);
    this.cameraPosition.lerp(this.desiredCamera, blendPosition);
    this.cameraLook.lerp(this.desiredLook, blendLook);
    this.world.clampCameraHeight(this.cameraPosition, mode === "cockpit" ? 0.5 : 2.5);
    this.camera.position.copy(this.cameraPosition);
    this.camera.lookAt(this.cameraLook);
    if (mode === "cockpit") {
      this.camera.quaternion.slerp(flight.orientation, 1 - Math.exp(-11 * dt));
    }
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 3.8);
    this.camera.updateProjectionMatrix();
  }

  _resetCamera(instant) {
    const flight = this.physics.snapshot;
    this.desiredCamera.copy(flight.position).addScaledVector(flight.forward, -20).addScaledVector(WORLD_UP, 7);
    this.desiredLook.copy(flight.position).addScaledVector(flight.forward, 15).addScaledVector(WORLD_UP, 1.5);
    if (instant) {
      this.cameraPosition.copy(this.desiredCamera);
      this.cameraLook.copy(this.desiredLook);
      this.camera.position.copy(this.cameraPosition);
      this.camera.lookAt(this.cameraLook);
    }
  }

  _updateStats(dt, flight) {
    this.stats.flightTime = this.elapsed;
    this.stats.maxAltitude = Math.max(this.stats.maxAltitude, flight.altitude);
    this.stats.maxSpeedKmh = Math.max(this.stats.maxSpeedKmh, flight.speedKmh);
    this.stats.checkpoints = this.mission.checkpointIndex;
    const stable = !flight.stall && Math.abs(flight.bankDegrees) < 18 && Math.abs(flight.pitchDegrees) < 13 && Math.abs(flight.verticalSpeed) < 6;
    if (stable) this.stats.stableTime += dt;
    if (!flight.grounded && flight.agl > 22 && flight.agl < 155) this.stats.lowFlightTime += dt;
    this.stats.liveBonus = Math.min(1800, this.stats.stableTime * 6) + Math.min(900, this.stats.lowFlightTime * 4);
  }

  _onFlightEvent(type, payload = {}) {
    this.mission?.handleFlightEvent(type, payload);
    if (type === "stall-enter") { this.stats.stallCount += 1; this.audio?.tone(230, 0.2, 0.07, "square"); }
    if (type === "takeoff") { this.ui?.toast("离地 · 保持速度并爬升"); }
    if (type === "touchdown") {
      this.stats.landingEvaluation = payload.onRunway
        ? payload.verticalSpeed < 2.1 && payload.bankDegrees < 7 ? "柔和着陆" : payload.safe ? "安全着陆" : "重着陆"
        : payload.fieldLanding ? "跑道外迫降" : "重着陆";
      this.ui?.toast(this.stats.landingEvaluation);
    }
    if (type === "collision" || type === "damage") {
      if (type === "collision") this.stats.collisionCount += 1;
      this.audio?.collision();
      if (this.effects && this.physics) this.effects.collision(this.physics.position, this.physics.velocity, payload.severe);
      if (payload.reason) this.ui?.toast(payload.reason);
    }
    if (type === "recovered") this.ui?.toast(payload.reason || "飞行状态已恢复");
    if (type === "crash") this._finish(false, payload.reason || "飞机坠毁");
  }

  _onMissionEvent(type, payload = {}) {
    if (type === "checkpoint") { this.stats.checkpoints = payload.index + 1; this.audio?.checkpoint(); this.ui?.toast(`检查点 ${payload.index + 1} / 8`); safeVibrate([14, 18, 14]); }
    if (type === "valley-gate") { this.audio?.checkpoint(); this.ui?.toast(`山谷航点 ${payload.index + 1} / 3`); }
    if (type === "mission-update") { this.audio?.taskUpdate(); }
    if (type === "mission-complete") this._finish(true, "安全返航并停稳");
  }

  _finish(success, reason) {
    if (this.finished) return;
    this.finished = true;
    this.controls.disable();
    this.physics.clearTransientControls();
    if (!success) {
      this.stats.collisionCount += 1;
      this.audio.crash();
      this.effects.crash(this.physics.position, this.physics.velocity);
    } else this.audio.complete();

    const missionScore = this.mission.score || 0;
    const timeBonus = success ? Math.max(0, 2400 - this.elapsed * 4) : 0;
    const stability = Math.min(1800, this.stats.stableTime * 6);
    const low = Math.min(1000, this.stats.lowFlightTime * 4);
    const condition = this.physics.damage * 10;
    const penalties = this.stats.stallCount * 230 + this.stats.collisionCount * 420 + this.mission.routeDeviationTime * 5;
    this.stats.totalScore = Math.max(0, Math.round(missionScore + timeBonus + stability + low + condition - penalties));
    this.stats.grade = !success ? "D" : this.stats.totalScore >= 12800 ? "S" : this.stats.totalScore >= 10300 ? "A" : this.stats.totalScore >= 8000 ? "B" : this.stats.totalScore >= 6000 ? "C" : "D";
    this.finishTimer = window.setTimeout(() => {
      this.mode = success ? "complete" : "crashed";
      this.paused = true;
      this.ui.showResult(this.stats, success, reason);
      this.audio.suspend();
    }, success ? 450 : 900);
  }

  _resize() {
    if (!this.renderer || !this.camera) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.lastTime = performance.now();
    const portrait = height > width;
    if (portrait && this.mode === "playing") {
      this.orientationPaused = true;
      this.pause("已为屏幕旋转暂停，恢复横屏后会自动继续。");
    } else if (!portrait && this.orientationPaused && this.mode === "paused") {
      this.orientationPaused = false;
      this.resume();
    }
  }

  _trackPerformance(dt) {
    if (this.autoQualityReduced || this.mode !== "playing" || dt <= 0) return;
    this.performanceWindow += dt;
    this.performanceFrames += 1;
    if (this.performanceWindow < 7) return;
    const fps = this.performanceFrames / this.performanceWindow;
    this.performanceWindow = 0;
    this.performanceFrames = 0;
    if (fps < 30 && this.quality !== "low") {
      const levels = ["low", "medium", "high"];
      this.quality = levels[Math.max(0, levels.indexOf(this.quality) - 1)];
      this.autoQualityReduced = true;
      writeSetting("skyline-flight-quality", this.quality);
      this._applyQuality();
      this.ui.setQuality(this.quality);
      this.ui.toast(`持续低帧率，已自动切换到${QUALITY_PRESETS[this.quality].label}画质`, 2600);
    }
  }

  async _requestWakeLock() {
    try { this.wakeLock = await navigator.wakeLock?.request?.("screen"); } catch { this.wakeLock = null; }
  }

  async _releaseWakeLock() {
    try { await this.wakeLock?.release?.(); } catch {}
    this.wakeLock = null;
  }
}

function readSetting(key, fallback) {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

function writeSetting(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

function safeVibrate(pattern) {
  try { navigator.vibrate?.(pattern); } catch {}
}

const uiPreviewMode = new URLSearchParams(window.location.search).get("ui-preview");
if (uiPreviewMode) {
  const previewUI = new GameUI();
  previewUI.setQuality("medium");
  previewUI.setMuted(false);
  if (uiPreviewMode === "game") {
    document.querySelector("#loading-screen").style.display = "none";
    previewUI.showPlaying();
    previewUI.updateHUD(
      { speedKmh: 146, altitude: 238, verticalSpeed: 2.4, headingDegrees: 318, damage: 87, stall: false, grounded: false, agl: 96, outOfBounds: false },
      { status: { stageNumber: 3, instructions: { title: "穿过检查点 4 / 8", hint: "顺序穿环；滚转后稍微拉杆完成协调转弯" }, progress: 0.47, score: 4680 } },
      { liveBonus: 620 },
    );
  } else if (uiPreviewMode === "result") {
    document.querySelector("#loading-screen").style.display = "none";
    previewUI.showResult({ totalScore: 14280, grade: "A", flightTime: 356, checkpoints: 8, maxAltitude: 668, maxSpeedKmh: 286, stallCount: 1, collisionCount: 0, landingEvaluation: "平稳着陆" }, true, "安全返航并停稳");
  } else {
    previewUI.hideLoading();
  }
} else {
  new SkylineFlightMobile();
}

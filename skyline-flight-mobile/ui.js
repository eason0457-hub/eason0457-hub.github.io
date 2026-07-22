import * as THREE from "./vendor/three.module.min.js";
import { QUALITY_PRESETS } from "./world.js";

const safeNumber = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;
const clamp = THREE.MathUtils.clamp;

export class GameUI {
  constructor({
    onStart,
    onResume,
    onRestart,
    onHome,
    onMute,
    onQuality,
  } = {}) {
    this.callbacks = { onStart, onResume, onRestart, onHome, onMute, onQuality };
    this.shell = document.querySelector("#game-shell");
    this.screens = {
      loading: document.querySelector("#loading-screen"),
      start: document.querySelector("#start-screen"),
      tutorial: document.querySelector("#tutorial-screen"),
      pause: document.querySelector("#pause-screen"),
      result: document.querySelector("#result-screen"),
      fatal: document.querySelector("#fatal-error"),
    };
    this.elements = {
      speed: document.querySelector("#hud-speed"),
      altitude: document.querySelector("#hud-altitude"),
      vspeed: document.querySelector("#hud-vspeed"),
      heading: document.querySelector("#hud-heading"),
      cardinal: document.querySelector("#hud-heading-cardinal"),
      stage: document.querySelector("#hud-stage"),
      mission: document.querySelector("#hud-mission"),
      missionHint: document.querySelector("#hud-mission-hint"),
      missionProgress: document.querySelector("#hud-mission-progress"),
      score: document.querySelector("#hud-score"),
      healthText: document.querySelector("#hud-health-text"),
      healthBar: document.querySelector("#hud-health-bar"),
      stallWarning: document.querySelector("#stall-warning"),
      terrainWarning: document.querySelector("#terrain-warning"),
      boundaryWarning: document.querySelector("#boundary-warning"),
      indicator: document.querySelector("#target-indicator"),
      targetDistance: document.querySelector("#target-distance"),
      cameraLabel: document.querySelector("#camera-label"),
      qualityLabels: [...document.querySelectorAll("[data-quality-label]")],
      muteLabels: [...document.querySelectorAll("[data-mute-label]")],
      muteIcon: document.querySelector("#mute-icon"),
      pauseReason: document.querySelector("#pause-reason"),
      toast: document.querySelector("#toast"),
      errorMessage: document.querySelector("#fatal-error-message"),
    };
    this.result = {
      kicker: document.querySelector("#result-kicker"),
      title: document.querySelector("#result-title"),
      reason: document.querySelector("#result-reason"),
      grade: document.querySelector("#result-grade"),
      score: document.querySelector("#result-score"),
      time: document.querySelector("#result-time"),
      checkpoints: document.querySelector("#result-checkpoints"),
      maxAltitude: document.querySelector("#result-max-alt"),
      maxSpeed: document.querySelector("#result-max-speed"),
      stalls: document.querySelector("#result-stalls"),
      collisions: document.querySelector("#result-collisions"),
      landing: document.querySelector("#result-landing"),
    };
    this._projected = new THREE.Vector3();
    this._cameraToTarget = new THREE.Vector3();
    this._cameraDirection = new THREE.Vector3();
    this.toastTimer = 0;
    this.currentMode = "loading";
    this._bindMenuButtons();
  }

  _bindMenuButtons() {
    const listen = (selector, callback) => {
      document.querySelector(selector)?.addEventListener("click", (event) => {
        event.preventDefault();
        callback?.();
      });
    };
    listen("#start-button", this.callbacks.onStart);
    listen("#tutorial-button", () => this.showTutorial());
    listen("#tutorial-close", () => this.showStart());
    listen("#tutorial-start", this.callbacks.onStart);
    listen("#resume-button", this.callbacks.onResume);
    listen("#pause-restart-button", this.callbacks.onRestart);
    listen("#home-button", this.callbacks.onHome);
    listen("#result-restart-button", this.callbacks.onRestart);
    listen("#result-home-button", this.callbacks.onHome);
    listen("#menu-mute-button", this.callbacks.onMute);
    listen("#menu-quality-button", this.callbacks.onQuality);
  }

  hideLoading() {
    this.screens.loading.classList.add("is-leaving");
    setTimeout(() => {
      this.screens.loading.classList.remove("screen--visible", "is-visible");
      this.screens.loading.style.display = "none";
      if (this.currentMode === "loading") this.showStart();
    }, 350);
  }

  _hideScreens() {
    for (const screen of Object.values(this.screens)) {
      if (screen !== this.screens.loading) screen.classList.remove("is-visible");
    }
  }

  showStart() {
    this.currentMode = "start";
    this._hideScreens();
    this.shell.classList.remove("is-playing");
    this.screens.start.classList.add("is-visible");
  }

  showTutorial() {
    this.currentMode = "tutorial";
    this._hideScreens();
    this.shell.classList.remove("is-playing");
    this.screens.tutorial.classList.add("is-visible");
  }

  showPlaying() {
    this.currentMode = "playing";
    this._hideScreens();
    this.shell.classList.add("is-playing");
  }

  showPause(reason = "所有飞行物理与操控都已冻结。") {
    this.currentMode = "pause";
    this.elements.pauseReason.textContent = reason;
    this.screens.pause.classList.add("is-visible");
  }

  hidePause() {
    this.screens.pause.classList.remove("is-visible");
    this.currentMode = "playing";
  }

  showResult(stats, success = false, reason = "") {
    this.currentMode = success ? "complete" : "crashed";
    this.shell.classList.remove("is-playing");
    this._hideScreens();
    this.screens.result.classList.add("is-visible");
    this.result.kicker.textContent = success ? "MISSION COMPLETE" : "FLIGHT TERMINATED";
    this.result.title.textContent = success ? "训练航线完成" : "飞机坠毁";
    this.result.reason.textContent = reason || (success ? "任务完成，欢迎返回机场。" : "本次飞行已经结束。");
    this.result.grade.textContent = stats.grade;
    this.result.grade.style.color = this._gradeColor(stats.grade);
    this.result.grade.style.borderColor = this._gradeColor(stats.grade);
    this.result.score.textContent = Math.round(safeNumber(stats.totalScore)).toLocaleString("zh-CN");
    this.result.time.textContent = formatTime(stats.flightTime);
    this.result.checkpoints.textContent = `${safeNumber(stats.checkpoints)} / 8`;
    this.result.maxAltitude.textContent = `${Math.round(safeNumber(stats.maxAltitude))} m`;
    this.result.maxSpeed.textContent = `${Math.round(safeNumber(stats.maxSpeedKmh))} km/h`;
    this.result.stalls.textContent = String(safeNumber(stats.stallCount));
    this.result.collisions.textContent = String(safeNumber(stats.collisionCount));
    this.result.landing.textContent = stats.landingEvaluation || (success ? "安全停稳" : "未完成降落");
  }

  updateHUD(flight, mission, stats) {
    const speed = Math.round(clamp(safeNumber(flight.speedKmh), 0, 999));
    const altitude = Math.round(clamp(safeNumber(flight.altitude), -99, 9999));
    const vertical = clamp(safeNumber(flight.verticalSpeed), -99, 99);
    const heading = Math.round(((safeNumber(flight.headingDegrees) % 360) + 360) % 360);
    this.elements.speed.textContent = String(speed).padStart(3, "0");
    this.elements.altitude.textContent = String(Math.max(0, altitude)).padStart(3, "0");
    this.elements.vspeed.textContent = `${vertical >= 0 ? "+" : ""}${vertical.toFixed(1)}`;
    this.elements.heading.textContent = `${String(heading).padStart(3, "0")}°`;
    this.elements.cardinal.textContent = headingCardinal(heading);

    const status = mission.status ?? mission;
    this.elements.stage.textContent = `阶段 ${safeNumber(status.stageNumber, 1)} / 6`;
    this.elements.mission.textContent = status.instructions?.title ?? "训练飞行";
    this.elements.missionHint.textContent = status.instructions?.hint ?? "";
    this.elements.missionProgress.style.width = `${clamp(safeNumber(status.progress), 0, 1) * 100}%`;
    this.elements.score.textContent = String(Math.max(0, Math.round(safeNumber(status.score) + safeNumber(stats?.liveBonus)))).padStart(5, "0");

    const damage = clamp(safeNumber(flight.damage, 100), 0, 100);
    this.elements.healthText.textContent = `${Math.round(damage)}%`;
    this.elements.healthBar.style.transform = `scaleX(${damage / 100})`;
    this.elements.healthBar.style.filter = damage < 35 ? "hue-rotate(145deg)" : "none";

    this.elements.stallWarning.classList.toggle("is-visible", Boolean(flight.stall));
    const terrainDanger = !flight.grounded && flight.agl < Math.max(18, -vertical * 3.1) && vertical < -2;
    this.elements.terrainWarning.classList.toggle("is-visible", terrainDanger && !flight.stall);
    this.elements.boundaryWarning.classList.toggle("is-visible", Boolean(flight.outOfBounds));
  }

  updateTargetIndicator(camera, target, aircraftPosition) {
    const indicator = this.elements.indicator;
    if (!target || !camera || !aircraftPosition || this.currentMode !== "playing") {
      indicator.classList.remove("is-visible");
      return;
    }

    this._cameraToTarget.copy(target).sub(camera.position);
    camera.getWorldDirection(this._cameraDirection);
    const inFront = this._cameraToTarget.dot(this._cameraDirection) > 0;
    this._projected.copy(target).project(camera);
    let x = this._projected.x;
    let y = this._projected.y;
    const onScreen = inFront && Math.abs(x) < 0.78 && Math.abs(y) < 0.66 && this._projected.z < 1;
    if (onScreen) {
      indicator.classList.remove("is-visible");
      return;
    }

    if (!inFront) {
      x = -x;
      y = -y;
      if (Math.abs(x) < 0.01 && Math.abs(y) < 0.01) y = -1;
    }
    const angle = Math.atan2(y, x);
    const width = window.innerWidth;
    const height = window.innerHeight;
    const marginX = Math.max(58, width * 0.09);
    const marginY = Math.max(50, height * 0.14);
    const centerX = width / 2;
    const centerY = height / 2;
    const radiusX = centerX - marginX;
    const radiusY = centerY - marginY;
    const screenX = centerX + Math.cos(angle) * radiusX;
    const screenY = centerY - Math.sin(angle) * radiusY;
    indicator.style.left = `${screenX}px`;
    indicator.style.top = `${screenY}px`;
    indicator.style.setProperty("--indicator-angle", `${-angle * 180 / Math.PI + 90}deg`);
    this.elements.targetDistance.textContent = formatDistance(aircraftPosition.distanceTo(target));
    indicator.classList.add("is-visible");
  }

  setCameraLabel(label) {
    this.elements.cameraLabel.textContent = label;
  }

  setQuality(level) {
    const label = QUALITY_PRESETS[level]?.label ?? "中";
    for (const element of this.elements.qualityLabels) element.textContent = label;
  }

  setMuted(muted) {
    for (const element of this.elements.muteLabels) element.textContent = muted ? "关" : "开";
    this.elements.muteIcon.textContent = muted ? "×" : "◖";
  }

  toast(message, duration = 1800) {
    window.clearTimeout(this.toastTimer);
    this.elements.toast.textContent = message;
    this.elements.toast.classList.add("is-visible");
    this.toastTimer = window.setTimeout(() => this.elements.toast.classList.remove("is-visible"), duration);
  }

  fatal(message) {
    this.currentMode = "fatal";
    this._hideScreens();
    this.shell.classList.remove("is-playing");
    this.elements.errorMessage.textContent = message;
    this.screens.fatal.classList.add("is-visible");
  }

  _gradeColor(grade) {
    return ({ S: "#b4fff7", A: "#75f3e6", B: "#d8ed9a", C: "#ffca61", D: "#ff7180" })[grade] ?? "#eafcff";
  }
}

export function formatTime(seconds) {
  const safe = Math.max(0, Math.floor(safeNumber(seconds)));
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function formatDistance(meters) {
  const safe = Math.max(0, safeNumber(meters));
  return safe >= 1000 ? `${(safe / 1000).toFixed(1)} km` : `${Math.round(safe)} m`;
}

function headingCardinal(degrees) {
  const labels = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return labels[Math.round(degrees / 45) % 8];
}

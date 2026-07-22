const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const damp = (value, target, smoothing, dt) => value + (target - value) * (1 - Math.exp(-smoothing * dt));

/** Pointer-event based controls keep each finger independent and captured. */
export class TouchControls {
  constructor({
    root = document,
    onCamera,
    onPause,
    onRestart,
    onMute,
    onQuality,
  } = {}) {
    this.root = root;
    this.callbacks = { onCamera, onPause, onRestart, onMute, onQuality };
    this.enabled = false;
    this.state = {
      pitch: 0,
      roll: 0,
      rudder: 0,
      throttle: 0,
    };

    this.joystickPointer = null;
    this.throttlePointer = null;
    this.joystickRaw = { x: 0, y: 0 };
    this.joystickActive = false;
    this.rudderLeftPointers = new Set();
    this.rudderRightPointers = new Set();
    this.listeners = [];

    this.elements = {
      shell: root.querySelector("#game-shell"),
      joystickZone: root.querySelector("#joystick-zone"),
      joystickKnob: root.querySelector("#joystick-knob"),
      throttleZone: root.querySelector("#throttle-zone"),
      throttleTrack: root.querySelector(".throttle-track"),
      throttleFill: root.querySelector("#throttle-fill"),
      throttleKnob: root.querySelector("#throttle-knob"),
      throttleValue: root.querySelector("#throttle-value"),
      rudderLeft: root.querySelector("#rudder-left"),
      rudderRight: root.querySelector("#rudder-right"),
      camera: root.querySelector("#camera-button"),
      pause: root.querySelector("#pause-button"),
      restart: root.querySelector("#restart-button"),
      mute: root.querySelector("#mute-button"),
      quality: root.querySelector("#quality-button"),
    };

    this._bindControls();
    this.setThrottle(0, false);
  }

  _listen(target, type, handler, options) {
    target?.addEventListener(type, handler, options);
    this.listeners.push([target, type, handler, options]);
  }

  _bindControls() {
    const { joystickZone, throttleZone, rudderLeft, rudderRight } = this.elements;

    this._listen(joystickZone, "pointerdown", (event) => {
      if (!this.enabled || this.joystickPointer !== null) return;
      event.preventDefault();
      this.joystickPointer = event.pointerId;
      this.joystickActive = true;
      joystickZone.setPointerCapture?.(event.pointerId);
      joystickZone.classList.add("is-active");
      this._updateJoystick(event);
      this._haptic(7);
    });
    this._listen(joystickZone, "pointermove", (event) => {
      if (event.pointerId !== this.joystickPointer) return;
      event.preventDefault();
      this._updateJoystick(event);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      this._listen(joystickZone, type, (event) => {
        if (event.pointerId !== this.joystickPointer) return;
        this.joystickPointer = null;
        this.joystickActive = false;
        joystickZone.classList.remove("is-active");
      });
    }

    this._listen(throttleZone, "pointerdown", (event) => {
      if (!this.enabled || this.throttlePointer !== null) return;
      event.preventDefault();
      this.throttlePointer = event.pointerId;
      throttleZone.setPointerCapture?.(event.pointerId);
      throttleZone.classList.add("is-active");
      this._updateThrottle(event);
      this._haptic(6);
    });
    this._listen(throttleZone, "pointermove", (event) => {
      if (event.pointerId !== this.throttlePointer) return;
      event.preventDefault();
      this._updateThrottle(event);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      this._listen(throttleZone, type, (event) => {
        if (event.pointerId !== this.throttlePointer) return;
        this.throttlePointer = null;
        throttleZone.classList.remove("is-active");
      });
    }

    this._bindRudderButton(rudderLeft, this.rudderLeftPointers);
    this._bindRudderButton(rudderRight, this.rudderRightPointers);

    this._bindAction(this.elements.camera, "onCamera");
    this._bindAction(this.elements.pause, "onPause");
    this._bindAction(this.elements.restart, "onRestart");
    this._bindAction(this.elements.mute, "onMute");
    this._bindAction(this.elements.quality, "onQuality");

    const prevent = (event) => event.preventDefault();
    this._listen(this.elements.shell, "contextmenu", prevent);
    this._listen(this.elements.shell, "dragstart", prevent);
    this._listen(this.elements.shell, "gesturestart", prevent, { passive: false });
    this._listen(this.elements.shell, "gesturechange", prevent, { passive: false });
    this._listen(this.elements.shell, "gestureend", prevent, { passive: false });
    this._listen(this.elements.shell, "touchmove", prevent, { passive: false });
    this._listen(window, "blur", () => this.cancelTransientInputs());
    this._listen(document, "visibilitychange", () => {
      if (document.hidden) this.cancelTransientInputs();
    });
  }

  _bindRudderButton(button, pointerSet) {
    this._listen(button, "pointerdown", (event) => {
      if (!this.enabled) return;
      event.preventDefault();
      pointerSet.add(event.pointerId);
      button.setPointerCapture?.(event.pointerId);
      button.classList.add("is-active");
      this._haptic(6);
    });

    const release = (event) => {
      pointerSet.delete(event.pointerId);
      if (pointerSet.size === 0) button.classList.remove("is-active");
    };
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) this._listen(button, type, release);
  }

  _bindAction(button, callbackName) {
    this._listen(button, "click", (event) => {
      event.preventDefault();
      if (!this.enabled && !["onMute", "onQuality"].includes(callbackName)) return;
      this._haptic(8);
      this.callbacks[callbackName]?.();
    });
  }

  _updateJoystick(event) {
    const rect = this.elements.joystickZone.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const maxRadius = Math.min(rect.width, rect.height) * 0.34;
    let x = event.clientX - centerX;
    let y = event.clientY - centerY;
    const distance = Math.hypot(x, y);
    if (distance > maxRadius) {
      x = (x / distance) * maxRadius;
      y = (y / distance) * maxRadius;
    }
    this.joystickRaw.x = x / maxRadius;
    this.joystickRaw.y = y / maxRadius;
    this._renderJoystick(this.joystickRaw.x, this.joystickRaw.y);
  }

  _updateThrottle(event) {
    const rect = this.elements.throttleTrack.getBoundingClientRect();
    const inset = Math.min(16, rect.height * 0.08);
    const value = 1 - (event.clientY - rect.top - inset) / Math.max(1, rect.height - inset * 2);
    this.setThrottle(clamp(value, 0, 1));
  }

  _shapeAxis(value) {
    const deadZone = 0.045;
    const absolute = Math.abs(value);
    if (absolute <= deadZone) return 0;
    const normalized = (absolute - deadZone) / (1 - deadZone);
    return Math.sign(value) * (0.72 * normalized + 0.28 * normalized * normalized);
  }

  update(dt) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.05);
    if (this.joystickActive) {
      this.state.roll = this._shapeAxis(this.joystickRaw.x);
      // Screen-down is pull-back (positive pitch); screen-up is push-forward.
      this.state.pitch = this._shapeAxis(this.joystickRaw.y);
    } else {
      this.state.roll = damp(this.state.roll, 0, 8.5, safeDt);
      this.state.pitch = damp(this.state.pitch, 0, 8.5, safeDt);
      this.joystickRaw.x = damp(this.joystickRaw.x, 0, 10.5, safeDt);
      this.joystickRaw.y = damp(this.joystickRaw.y, 0, 10.5, safeDt);
      if (Math.abs(this.state.roll) < 0.002) this.state.roll = 0;
      if (Math.abs(this.state.pitch) < 0.002) this.state.pitch = 0;
      this._renderJoystick(this.joystickRaw.x, this.joystickRaw.y);
    }

    const rudderTarget = (this.rudderRightPointers.size > 0 ? 1 : 0) - (this.rudderLeftPointers.size > 0 ? 1 : 0);
    this.state.rudder = damp(this.state.rudder, rudderTarget, rudderTarget === 0 ? 7 : 13, safeDt);
    if (Math.abs(this.state.rudder) < 0.002) this.state.rudder = 0;
    return this.state;
  }

  _renderJoystick(x, y) {
    const maxPercent = 68;
    this.elements.joystickKnob.style.transform = `translate(calc(-50% + ${x * maxPercent}%), calc(-50% + ${y * maxPercent}%))`;
  }

  setThrottle(value, vibrate = false) {
    const next = clamp(Number.isFinite(value) ? value : 0, 0, 1);
    const previousStep = Math.round(this.state.throttle * 10);
    this.state.throttle = next;
    const percentage = Math.round(next * 100);
    this.elements.throttleValue.textContent = String(percentage);
    this.elements.throttleFill.style.height = `${percentage}%`;
    this.elements.throttleKnob.style.bottom = `${percentage}%`;
    if (vibrate && previousStep !== Math.round(next * 10)) this._haptic(4);
  }

  enable() {
    this.enabled = true;
  }

  disable() {
    this.enabled = false;
    this.cancelTransientInputs();
  }

  reset({ keepThrottle = false } = {}) {
    this.cancelTransientInputs();
    if (!keepThrottle) this.setThrottle(0);
    this.state.pitch = 0;
    this.state.roll = 0;
    this.state.rudder = 0;
    this.joystickRaw.x = 0;
    this.joystickRaw.y = 0;
    this._renderJoystick(0, 0);
  }

  cancelTransientInputs() {
    this.joystickPointer = null;
    this.throttlePointer = null;
    this.joystickActive = false;
    this.rudderLeftPointers.clear();
    this.rudderRightPointers.clear();
    this.elements.joystickZone.classList.remove("is-active");
    this.elements.throttleZone.classList.remove("is-active");
    this.elements.rudderLeft.classList.remove("is-active");
    this.elements.rudderRight.classList.remove("is-active");
    this.state.pitch = 0;
    this.state.roll = 0;
    this.state.rudder = 0;
    this.joystickRaw.x = 0;
    this.joystickRaw.y = 0;
    this._renderJoystick(0, 0);
  }

  _haptic(duration) {
    try {
      navigator.vibrate?.(duration);
    } catch {
      // Vibration is optional and absent on iOS Safari.
    }
  }

  destroy() {
    for (const [target, type, handler, options] of this.listeners) target?.removeEventListener(type, handler, options);
    this.listeners.length = 0;
  }
}

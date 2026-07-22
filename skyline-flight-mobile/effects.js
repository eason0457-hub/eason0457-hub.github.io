import * as THREE from "./vendor/three.module.min.js";

export class FlightEffects {
  constructor(scene, maxParticles = 110) {
    this.scene = scene;
    this.maxParticles = maxParticles;
    this.activeLimit = maxParticles;
    this.positions = new Float32Array(maxParticles * 3);
    this.colors = new Float32Array(maxParticles * 3);
    this.velocities = Array.from({ length: maxParticles }, () => new THREE.Vector3());
    this.ages = new Float32Array(maxParticles);
    this.lifetimes = new Float32Array(maxParticles);
    this.types = new Uint8Array(maxParticles);
    this.cursor = 0;
    this.smokeTimer = 0;
    this.tempPosition = new THREE.Vector3();
    this.tempVelocity = new THREE.Vector3();
    this.tempOffset = new THREE.Vector3();

    for (let i = 0; i < maxParticles; i += 1) this._hideParticle(i);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(this.colors, 3));
    const material = new THREE.PointsMaterial({
      size: 3.2,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      vertexColors: true,
      blending: THREE.NormalBlending,
    });
    this.particles = new THREE.Points(geometry, material);
    this.particles.name = "Pooled smoke and sparks";
    this.particles.frustumCulled = false;
    scene.add(this.particles);

    this._createTrails();
  }

  _createTrails() {
    this.trailLength = 38;
    this.trailSampleTimer = 0;
    this.trailPositions = [new Float32Array(this.trailLength * 3), new Float32Array(this.trailLength * 3)];
    this.trailPoints = [[], []];
    this.trails = [];
    const material = new THREE.LineBasicMaterial({ color: 0xe1fff9, transparent: true, opacity: 0.2, depthWrite: false });
    for (let side = 0; side < 2; side += 1) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(this.trailPositions[side], 3));
      geometry.setDrawRange(0, 0);
      const line = new THREE.Line(geometry, material.clone());
      line.frustumCulled = false;
      line.visible = false;
      line.name = side === 0 ? "Left wingtip trail" : "Right wingtip trail";
      this.scene.add(line);
      this.trails.push(line);
    }
  }

  setQuality(particleLimit) {
    this.activeLimit = Math.max(24, Math.min(this.maxParticles, particleLimit));
    this.trailLengthActive = particleLimit < 60 ? 22 : particleLimit < 90 ? 31 : 38;
  }

  update(dt, elapsed, flight) {
    let changed = false;
    for (let i = 0; i < this.activeLimit; i += 1) {
      if (this.ages[i] < 0) continue;
      this.ages[i] += dt;
      if (this.ages[i] >= this.lifetimes[i]) {
        this._hideParticle(i);
        changed = true;
        continue;
      }

      const offset = i * 3;
      const velocity = this.velocities[i];
      if (this.types[i] === 1) velocity.y += 4.2 * dt;
      else velocity.y -= 9.2 * dt;
      velocity.multiplyScalar(Math.exp(-dt * (this.types[i] === 1 ? 0.62 : 1.4)));
      this.positions[offset] += velocity.x * dt;
      this.positions[offset + 1] += velocity.y * dt;
      this.positions[offset + 2] += velocity.z * dt;
      const life = 1 - this.ages[i] / this.lifetimes[i];
      if (this.types[i] === 1) {
        this.colors[offset] = 0.2 + life * 0.18;
        this.colors[offset + 1] = 0.22 + life * 0.16;
        this.colors[offset + 2] = 0.23 + life * 0.14;
      } else {
        this.colors[offset] = 1;
        this.colors[offset + 1] = 0.18 + life * 0.62;
        this.colors[offset + 2] = 0.05;
      }
      changed = true;
    }

    if (flight && !flight.crashed && flight.damage < 68) {
      this.smokeTimer -= dt;
      if (this.smokeTimer <= 0) {
        this.smokeTimer = 0.1 + flight.damage / 100 * 0.12;
        this.tempPosition.copy(flight.position).addScaledVector(flight.forward, -2.4);
        this.tempVelocity.copy(flight.velocity).multiplyScalar(0.12).addScaledVector(flight.up, 1.3);
        this.spawn(this.tempPosition, this.tempVelocity, 1, 1.5 + Math.random() * 1.1);
      }
    }

    if (changed) {
      this.particles.geometry.attributes.position.needsUpdate = true;
      this.particles.geometry.attributes.color.needsUpdate = true;
    }
    if (flight) this._updateTrails(dt, elapsed, flight);
  }

  _updateTrails(dt, elapsed, flight) {
    const visible = !flight.grounded && !flight.crashed && flight.speed > 53;
    for (const trail of this.trails) trail.visible = visible;
    if (!visible) {
      this.trailPoints[0].length = 0;
      this.trailPoints[1].length = 0;
      return;
    }

    this.trailSampleTimer -= dt;
    if (this.trailSampleTimer > 0) return;
    this.trailSampleTimer = 0.065;

    for (let side = 0; side < 2; side += 1) {
      this.tempOffset.set(side === 0 ? -4.3 : 4.3, 0, 0.1).applyQuaternion(flight.orientation);
      const point = flight.position.clone().add(this.tempOffset);
      this.trailPoints[side].unshift(point);
      this.trailPoints[side].length = Math.min(this.trailPoints[side].length, this.trailLengthActive);
      const buffer = this.trailPositions[side];
      for (let i = 0; i < this.trailPoints[side].length; i += 1) {
        const item = this.trailPoints[side][i];
        buffer[i * 3] = item.x;
        buffer[i * 3 + 1] = item.y;
        buffer[i * 3 + 2] = item.z;
      }
      this.trails[side].geometry.setDrawRange(0, this.trailPoints[side].length);
      this.trails[side].geometry.attributes.position.needsUpdate = true;
      this.trails[side].material.opacity = 0.09 + Math.sin(elapsed * 2 + side) * 0.025 + (flight.speed - 53) * 0.006;
    }
  }

  spawn(position, velocity, type = 0, lifetime = 1.2) {
    const index = this.cursor % this.activeLimit;
    this.cursor = (this.cursor + 1) % this.activeLimit;
    const offset = index * 3;
    this.positions[offset] = position.x;
    this.positions[offset + 1] = position.y;
    this.positions[offset + 2] = position.z;
    this.velocities[index].copy(velocity);
    this.ages[index] = 0;
    this.lifetimes[index] = lifetime;
    this.types[index] = type;
    if (type === 1) {
      this.colors[offset] = 0.38;
      this.colors[offset + 1] = 0.38;
      this.colors[offset + 2] = 0.38;
    } else {
      this.colors[offset] = 1;
      this.colors[offset + 1] = 0.72;
      this.colors[offset + 2] = 0.1;
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.color.needsUpdate = true;
  }

  collision(position, inheritedVelocity, severe = false) {
    const count = severe ? Math.min(34, this.activeLimit) : Math.min(12, this.activeLimit);
    for (let i = 0; i < count; i += 1) {
      this.tempVelocity
        .set((Math.random() - 0.5) * 18, 4 + Math.random() * 15, (Math.random() - 0.5) * 18)
        .addScaledVector(inheritedVelocity, 0.08);
      this.tempPosition.copy(position).add(this.tempOffset.set((Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3));
      this.spawn(this.tempPosition, this.tempVelocity, i % 4 === 0 ? 1 : 0, 0.7 + Math.random() * 1.5);
    }
  }

  crash(position, inheritedVelocity) {
    this.collision(position, inheritedVelocity, true);
    const smokeCount = Math.min(18, Math.floor(this.activeLimit / 3));
    for (let i = 0; i < smokeCount; i += 1) {
      this.tempVelocity.set((Math.random() - 0.5) * 6, 3 + Math.random() * 7, (Math.random() - 0.5) * 6);
      this.tempPosition.copy(position).add(this.tempOffset.set((Math.random() - 0.5) * 4, Math.random() * 2, (Math.random() - 0.5) * 4));
      this.spawn(this.tempPosition, this.tempVelocity, 1, 1.8 + Math.random() * 2.3);
    }
  }

  reset() {
    for (let i = 0; i < this.maxParticles; i += 1) this._hideParticle(i);
    for (const points of this.trailPoints) points.length = 0;
    for (const trail of this.trails) {
      trail.visible = false;
      trail.geometry.setDrawRange(0, 0);
    }
    this.particles.geometry.attributes.position.needsUpdate = true;
    this.particles.geometry.attributes.color.needsUpdate = true;
  }

  _hideParticle(index) {
    const offset = index * 3;
    this.positions[offset] = 0;
    this.positions[offset + 1] = -9999;
    this.positions[offset + 2] = 0;
    this.ages[index] = -1;
    this.lifetimes[index] = 0;
  }
}

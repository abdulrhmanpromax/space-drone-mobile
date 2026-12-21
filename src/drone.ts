import * as THREE from 'three';
import { droneAudio } from './audio';
import type { TacticalTarget } from './world';
import type { FlightMode } from './types';

export interface DroneInputState {
  forward: number;
  steerX: number;
  liftY: number;
  mode: FlightMode;
}

interface RotorAssembly {
  blades: THREE.Group;
  disc: THREE.Mesh;
  spinSign: number;
}

interface ActiveMissile {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  target: TacticalTarget | null;
  life: number;
}

interface SmokePuff {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

function createCarbonWeaveTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#181c22';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 8) {
    for (let x = 0; x < size; x += 8) {
      const checker = ((x + y) / 8) % 2 === 0;
      ctx.fillStyle = checker ? '#232933' : '#14181e';
      ctx.fillRect(x, y, 7, 7);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

export class TacticalDrone {
  public readonly root = new THREE.Group();
  public readonly bodyTilt = new THREE.Group();
  public readonly fpvAnchor = new THREE.Object3D();

  public readonly position = new THREE.Vector3(0, 1.5, 10);
  public readonly velocity = new THREE.Vector3();
  public yaw = 0;
  public pitch = 0;
  public roll = 0;
  public speed = 0;
  public cameraRecoil = 0;

  public missilesAvailable = 4;
  public readonly maxMissiles = 4;
  private reloadTimer = 0;
  private fireCooldown = 0;

  private readonly rackMissiles: THREE.Group[] = [];
  private readonly activeMissiles: ActiveMissile[] = [];
  private readonly smokePuffs: SmokePuff[] = [];
  private readonly rotors: RotorAssembly[] = [];
  private readonly tailStrobeMat: THREE.MeshBasicMaterial;
  private readonly statusLedMat: THREE.MeshBasicMaterial;
  private readonly downwashRing: THREE.Mesh;
  private readonly scene: THREE.Scene;

  private readonly smokeGeo = new THREE.SphereGeometry(0.22, 7, 6);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    scene.add(this.root);
    this.root.add(this.bodyTilt);
    this.root.position.copy(this.position);

    const carbonTex = createCarbonWeaveTexture();
    const carbonMat = new THREE.MeshStandardMaterial({
      map: carbonTex,
      roughness: 0.36,
      metalness: 0.45,
    });
    const compositeMat = new THREE.MeshStandardMaterial({
      color: 0x3b424c,
      roughness: 0.42,
      metalness: 0.32,
    });
    const aluminumMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.25,
      metalness: 0.88,
    });
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xb45309,
      roughness: 0.3,
      metalness: 0.9,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x091524,
      roughness: 0.06,
      metalness: 0.95,
    });

    // 1. Main Tactical Composite Fuselage
    const lowerHull = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.16, 1.05), carbonMat);
    lowerHull.castShadow = true;
    this.bodyTilt.add(lowerHull);

    // Tapered aerodynamic upper cowling
    const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.11, 0.84), compositeMat);
    upperDeck.position.set(0, 0.12, -0.02);
    upperDeck.castShadow = true;
    this.bodyTilt.add(upperDeck);

    // Nose cone fairing
    const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.24, 0.26, 8), compositeMat);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 0.02, -0.62);
    nose.castShadow = true;
    this.bodyTilt.add(nose);

    // Top GNSS Satellite Dome + Dual Whip Antennas
    const gpsDome = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.055, 16), compositeMat);
    gpsDome.position.set(0, 0.2, 0.08);
    this.bodyTilt.add(gpsDome);

    for (const ax of [-0.14, 0.14]) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.012, 0.28, 6), carbonMat);
      ant.position.set(ax, 0.28, 0.34);
      ant.rotation.x = -0.25;
      ant.rotation.z = ax < 0 ? 0.18 : -0.18;
      this.bodyTilt.add(ant);
    }

    // 2. Front EO/IR Optical Gimbal Turret
    const turretHousing = new THREE.Mesh(new THREE.SphereGeometry(0.145, 18, 14), aluminumMat);
    turretHousing.position.set(0, -0.11, -0.42);
    turretHousing.castShadow = true;
    this.bodyTilt.add(turretHousing);

    const opticalBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.11, 16), glassMat);
    opticalBarrel.rotation.x = Math.PI / 2;
    opticalBarrel.position.set(0, -0.11, -0.53);
    this.bodyTilt.add(opticalBarrel);

    const laserDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.02, 10),
      new THREE.MeshBasicMaterial({ color: 0xef4444 }),
    );
    laserDot.position.set(0.04, -0.11, -0.586);
    laserDot.rotation.y = Math.PI;
    this.bodyTilt.add(laserDot);

    this.fpvAnchor.position.set(0, 0.02, -0.62);
    this.bodyTilt.add(this.fpvAnchor);

    // 3. Landing Skids with Carbon Struts
    for (const sx of [-0.32, 0.32]) {
      const skid = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.92, 8), carbonMat);
      skid.rotation.x = Math.PI / 2;
      skid.position.set(sx, -0.24, 0);
      this.bodyTilt.add(skid);

      for (const sz of [-0.26, 0.26]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.24, 6), aluminumMat);
        leg.position.set(sx * 0.88, -0.14, sz);
        leg.rotation.z = sx < 0 ? 0.26 : -0.26;
        this.bodyTilt.add(leg);
      }
    }

    // 4. Tail Status LED & Strobe
    this.statusLedMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const statusBar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.04), this.statusLedMat);
    statusBar.position.set(0, 0.04, 0.53);
    this.bodyTilt.add(statusBar);

    this.tailStrobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const tailStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), this.tailStrobeMat);
    tailStrobe.position.set(0, 0.19, 0.42);
    this.bodyTilt.add(tailStrobe);

    // 5. 4 Swept Carbon Arms + Copper Brushless Motors + 3-Blade Propellers + Aviation Nav Lights
    const arms: Array<[number, number, number, number]> = [
      [-0.64, -0.56, 1, 0xef4444],  // Front-Left (Port Red)
      [0.64, -0.56, -1, 0x22c55e],  // Front-Right (Starboard Green)
      [-0.64, 0.56, -1, 0xef4444],  // Rear-Left (Port Red)
      [0.64, 0.56, 1, 0x22c55e],    // Rear-Right (Starboard Green)
    ];

    const bladeGeo = new THREE.BoxGeometry(0.34, 0.008, 0.055);
    bladeGeo.translate(0.17, 0, 0);
    const propMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.35, metalness: 0.2 });

    for (const [ax, az, spinSign, navHex] of arms) {
      const len = Math.hypot(ax, az);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, len, 10), carbonMat);
      arm.position.set(ax * 0.5, 0.04, az * 0.5);
      arm.rotation.x = Math.PI / 2;
      arm.rotation.z = -Math.atan2(ax, az);
      arm.castShadow = true;
      this.bodyTilt.add(arm);

      // CNC clamp & motor bell
      const motorStator = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.072, 0.06, 14), copperMat);
      motorStator.position.set(ax, 0.075, az);
      this.bodyTilt.add(motorStator);

      const motorCap = new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.074, 0.04, 14), aluminumMat);
      motorCap.position.set(ax, 0.115, az);
      motorCap.castShadow = true;
      this.bodyTilt.add(motorCap);

      // Aviation Wingtip Nav Light
      const navLight = new THREE.Mesh(
        new THREE.SphereGeometry(0.026, 8, 8),
        new THREE.MeshBasicMaterial({ color: navHex }),
      );
      navLight.position.set(ax, 0.02, az);
      this.bodyTilt.add(navLight);

      // 3-Blade Propeller
      const blades = new THREE.Group();
      blades.position.set(ax, 0.15, az);
      for (let b = 0; b < 3; b++) {
        const blade = new THREE.Mesh(bladeGeo, propMat);
        blade.rotation.y = (b * Math.PI * 2) / 3;
        blade.rotation.x = 0.14;
        blades.add(blade);
      }
      this.bodyTilt.add(blades);

      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(0.34, 24),
        new THREE.MeshBasicMaterial({
          color: 0xcbd5e1,
          transparent: true,
          opacity: 0.15,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(ax, 0.152, az);
      this.bodyTilt.add(disc);

      this.rotors.push({ blades, disc, spinSign });
    }

    // 6. Under-Wing Weapon Pylons + 4 Mounted Micro-Missiles
    const pylonSlots: Array<[number, number]> = [
      [-0.28, -0.14],
      [0.28, -0.14],
      [-0.36, -0.14],
      [0.36, -0.14],
    ];
    for (const [px, py] of pylonSlots) {
      const m = this.createMissileMesh();
      m.position.set(px, py, 0);
      this.bodyTilt.add(m);
      this.rackMissiles.push(m);
    }

    // Ground rotor downwash ring
    this.downwashRing = new THREE.Mesh(
      new THREE.RingGeometry(0.65, 1.05, 28),
      new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.downwashRing.rotation.x = -Math.PI / 2;
    scene.add(this.downwashRing);
  }

  private createMissileMesh(): THREE.Group {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.35, metalness: 0.4 });
    const noseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25, metalness: 0.7 });
    const bandMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.42, 10), bodyMat);
    body.rotation.x = Math.PI / 2;

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.11, 10), noseMat);
    nose.rotation.x = -Math.PI / 2;
    nose.position.z = -0.265;

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.029, 0.04, 10), bandMat);
    band.rotation.x = Math.PI / 2;
    band.position.z = -0.14;

    // 4 Tail Fins
    const finGeo = new THREE.BoxGeometry(0.09, 0.005, 0.07);
    const fin1 = new THREE.Mesh(finGeo, noseMat);
    fin1.position.z = 0.16;
    const fin2 = new THREE.Mesh(finGeo, noseMat);
    fin2.rotation.z = Math.PI / 2;
    fin2.position.z = 0.16;

    g.add(body, nose, band, fin1, fin2);
    return g;
  }

  public fireMissile(lockedTarget: TacticalTarget | null): boolean {
    if (this.fireCooldown > 0 || this.missilesAvailable <= 0) return false;

    const idx = this.maxMissiles - this.missilesAvailable;
    this.missilesAvailable--;
    this.fireCooldown = 0.32;
    this.reloadTimer = 1.65;

    // Hide the launched missile on the pylon rack
    if (this.rackMissiles[idx]) {
      this.rackMissiles[idx].visible = false;
    }

    const startWorld = new THREE.Vector3();
    if (this.rackMissiles[idx]) {
      this.rackMissiles[idx].getWorldPosition(startWorld);
    } else {
      startWorld.copy(this.position);
    }

    const missile = this.createMissileMesh();
    missile.scale.setScalar(1.45);
    missile.position.copy(startWorld);

    // Exhaust glow cone
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.055, 0.32, 8),
      new THREE.MeshBasicMaterial({ color: 0xfdba74 }),
    );
    flame.rotation.x = -Math.PI / 2;
    flame.position.z = 0.34;
    missile.add(flame);

    const forward = new THREE.Vector3(0, -0.05, -1).applyQuaternion(this.bodyTilt.getWorldQuaternion(new THREE.Quaternion())).normalize();
    missile.lookAt(startWorld.clone().add(forward));
    this.scene.add(missile);

    const launchSpeed = Math.max(115, this.speed + 90);
    this.activeMissiles.push({
      mesh: missile,
      pos: startWorld.clone(),
      vel: forward.multiplyScalar(launchSpeed),
      target: lockedTarget,
      life: 0,
    });

    this.cameraRecoil = 0.18;
    droneAudio.playMissileLaunch();
    return true;
  }

  public resetToBase(): void {
    this.position.set(0, 1.5, 10);
    this.velocity.set(0, 0, 0);
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this.speed = 0;
    this.missilesAvailable = this.maxMissiles;
    for (const r of this.rackMissiles) r.visible = true;
    this.root.position.copy(this.position);
    this.root.rotation.set(0, 0, 0);
    this.bodyTilt.rotation.set(0, 0, 0);
  }

  /**
   * Used on Phone VR client to smoothly follow Mac's authoritative drone pose & step missiles.
   */
  public syncRemoteState(
    dt: number,
    elapsed: number,
    tx: number,
    ty: number,
    tz: number,
    tyaw: number,
    tpitch: number,
    troll: number,
    tspeed: number,
    snap: boolean,
    terrainHeightAt: (x: number, z: number) => number,
    onMissileImpact: (impactPos: THREE.Vector3) => void,
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    if (snap) {
      this.position.set(tx, ty, tz);
      this.yaw = tyaw;
      this.pitch = tpitch;
      this.roll = troll;
    } else {
      const alpha = Math.min(1, clampedDt * 20);
      this.position.lerp(new THREE.Vector3(tx, ty, tz), alpha);
      // Shortest-angle yaw interpolation
      let dyaw = ((tyaw - this.yaw + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      this.yaw += dyaw * alpha;
      this.pitch = THREE.MathUtils.lerp(this.pitch, tpitch, alpha);
      this.roll = THREE.MathUtils.lerp(this.roll, troll, alpha);
    }
    this.speed = tspeed;

    const bob = Math.sin(elapsed * 3.0) * 0.035;
    this.root.position.set(this.position.x, this.position.y + bob, this.position.z);
    this.root.rotation.set(0, this.yaw, 0);
    this.bodyTilt.rotation.set(this.pitch, 0, this.roll, 'YXZ');

    for (const r of this.rotors) {
      r.blades.rotation.y += r.spinSign * 36 * clampedDt;
    }

    this.stepMissilesOnly(clampedDt, terrainHeightAt, onMissileImpact);
  }

  private stepMissilesOnly(
    clampedDt: number,
    terrainHeightAt: (x: number, z: number) => number,
    onMissileImpact: (impactPos: THREE.Vector3) => void,
  ): void {
    for (let i = this.activeMissiles.length - 1; i >= 0; i--) {
      const m = this.activeMissiles[i];
      m.life += clampedDt;

      if (m.target && !m.target.destroyed) {
        const desiredDir = m.target.position.clone().sub(m.pos).normalize();
        const curSpeed = m.vel.length();
        const curDir = m.vel.clone().normalize();
        curDir.lerp(desiredDir, Math.min(1, clampedDt * 6.5)).normalize();
        m.vel.copy(curDir.multiplyScalar(curSpeed));
      } else {
        m.vel.y -= 2.2 * clampedDt;
      }

      m.pos.addScaledVector(m.vel, clampedDt);
      m.mesh.position.copy(m.pos);
      m.mesh.lookAt(m.pos.clone().add(m.vel));

      if (Math.random() < 0.85) {
        const puff = new THREE.Mesh(
          this.smokeGeo,
          new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.62 }),
        );
        puff.position.copy(m.pos);
        this.scene.add(puff);
        this.smokePuffs.push({ mesh: puff, life: 0, maxLife: 0.75 });
      }

      const hitGround = m.pos.y <= terrainHeightAt(m.pos.x, m.pos.z) + 0.35;
      const hitTarget = m.target && !m.target.destroyed && m.pos.distanceTo(m.target.position) < 3.6;

      if (hitGround || hitTarget || m.life > 4.2) {
        onMissileImpact(m.pos.clone());
        this.scene.remove(m.mesh);
        this.activeMissiles.splice(i, 1);
      }
    }

    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const sp = this.smokePuffs[i];
      sp.life += clampedDt;
      const t = sp.life / sp.maxLife;
      sp.mesh.scale.setScalar(1 + t * 2.6);
      (sp.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - t) * 0.6);
      if (sp.life >= sp.maxLife) {
        this.scene.remove(sp.mesh);
        (sp.mesh.material as THREE.Material).dispose();
        this.smokePuffs.splice(i, 1);
      }
    }
  }

  public update(
    dt: number,
    elapsed: number,
    input: DroneInputState,
    terrainHeightAt: (x: number, z: number) => number,
    checkObstaclePush: (pos: THREE.Vector3, radius: number) => THREE.Vector3 | null,
    onMissileImpact: (impactPos: THREE.Vector3) => void,
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    this.fireCooldown = Math.max(0, this.fireCooldown - clampedDt);
    this.cameraRecoil = Math.max(0, this.cameraRecoil - clampedDt * 1.4);

    // Automatic Missile Rack Reload
    if (this.missilesAvailable < this.maxMissiles) {
      this.reloadTimer -= clampedDt;
      if (this.reloadTimer <= 0) {
        this.missilesAvailable++;
        this.reloadTimer = 1.45;
        const slotIdx = this.maxMissiles - this.missilesAvailable;
        if (this.rackMissiles[slotIdx]) this.rackMissiles[slotIdx].visible = true;
      }
    }

    // 1. Yaw & Space Flight Velocity (fast & nimble across 2,800m sector)
    const maxYawRate = input.mode === 'turbo' ? 2.1 : 1.75;
    this.yaw -= input.steerX * maxYawRate * clampedDt;

    const fwdDir = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    let targetSpeed = 0;
    if (input.mode === 'cruise') targetSpeed = 42;
    else if (input.mode === 'turbo') targetSpeed = 86;
    else if (input.mode === 'hover') targetSpeed = 0;
    else targetSpeed = input.forward * 48;

    const targetVy = input.mode === 'hover' ? input.liftY * 14 : input.liftY * 32;
    const targetVel = new THREE.Vector3(fwdDir.x * targetSpeed, targetVy, fwdDir.z * targetSpeed);

    const accel = input.mode === 'hover' ? 7.5 : 4.8;
    this.velocity.lerp(targetVel, Math.min(1, clampedDt * accel));
    this.position.addScaledVector(this.velocity, clampedDt);

    // 2. Massive 2,600m Space Sector Boundary
    const distFromOrigin = Math.hypot(this.position.x, this.position.z + 200);
    if (distFromOrigin > 1180) {
      const pull = (distFromOrigin - 1180) * 0.5;
      this.position.x -= (this.position.x / distFromOrigin) * pull * clampedDt * 6;
      this.position.z -= ((this.position.z + 200) / distFromOrigin) * pull * clampedDt * 6;
    }

    // 3. Carrier Deck Landing Pad + Open Space Vertical Envelope (-260m..+260m)
    const onCarrierDeck = Math.abs(this.position.x) < 11.2 && this.position.z > -9.5 && this.position.z < 25.5 && this.position.y > -1.0 && this.position.y < 3.0;
    if (onCarrierDeck && this.position.y < 1.1) {
      this.position.y = 1.1;
      if (this.velocity.y < 0) this.velocity.y = 0;
    }
    this.position.y = THREE.MathUtils.clamp(this.position.y, -260, 260);
    const groundY = onCarrierDeck ? 0 : -400;

    const push = checkObstaclePush(this.position, 1.0);
    if (push) {
      this.position.add(push);
      this.velocity.multiplyScalar(0.65);
    }

    // 4. Attitude Pitch & Bank
    const forwardVel = this.velocity.x * fwdDir.x + this.velocity.z * fwdDir.z;
    const targetPitch = -THREE.MathUtils.clamp(forwardVel / 75, -0.45, 1) * 0.36;
    const targetRoll = -input.steerX * 0.52;

    this.pitch = THREE.MathUtils.lerp(this.pitch, targetPitch, Math.min(1, clampedDt * 7.5));
    this.roll = THREE.MathUtils.lerp(this.roll, targetRoll, Math.min(1, clampedDt * 7.5));

    const bob = Math.sin(elapsed * 3.0) * 0.035;
    this.root.position.set(this.position.x, this.position.y + bob, this.position.z);
    this.root.rotation.set(0, this.yaw, 0);
    this.bodyTilt.rotation.set(this.pitch, 0, this.roll, 'YXZ');
    this.speed = this.velocity.length();

    // 5. Rotors, Strobe, Downwash
    const statusHex =
      input.mode === 'turbo'
        ? 0xf472b6
        : input.mode === 'hover'
          ? 0xfbbf24
          : input.mode === 'standby'
            ? 0x34d399
            : 0x38bdf8;
    this.statusLedMat.color.setHex(statusHex);
    const strobeOn = Math.sin(elapsed * 11) > 0.72;
    this.tailStrobeMat.color.setHex(strobeOn ? 0xffffff : 0x334155);

    const rpm = 28 + Math.abs(forwardVel) * 1.15 + Math.max(0, input.liftY) * 10;
    for (const r of this.rotors) {
      r.blades.rotation.y += r.spinSign * rpm * clampedDt;
      (r.disc.material as THREE.MeshBasicMaterial).opacity = Math.min(0.28, 0.12 + rpm * 0.0025);
    }

    const agl = this.position.y - groundY;
    if (agl < 6.0) {
      const k = 1 - agl / 6.0;
      this.downwashRing.position.set(this.position.x, groundY + 0.08, this.position.z);
      this.downwashRing.scale.setScalar(0.95 + Math.sin(elapsed * 20) * 0.12 + k * 0.5);
      (this.downwashRing.material as THREE.MeshBasicMaterial).opacity = k * 0.22;
    } else {
      (this.downwashRing.material as THREE.MeshBasicMaterial).opacity = 0;
    }

    // 6. Step Active Guided Missiles & Exhaust Smoke
    for (let i = this.activeMissiles.length - 1; i >= 0; i--) {
      const m = this.activeMissiles[i];
      m.life += clampedDt;

      // Proportional steering toward locked target
      if (m.target && !m.target.destroyed) {
        const desiredDir = m.target.position.clone().sub(m.pos).normalize();
        const curSpeed = m.vel.length();
        const curDir = m.vel.clone().normalize();
        curDir.lerp(desiredDir, Math.min(1, clampedDt * 6.5)).normalize();
        m.vel.copy(curDir.multiplyScalar(curSpeed));
      } else {
        m.vel.y -= 2.2 * clampedDt;
      }

      m.pos.addScaledVector(m.vel, clampedDt);
      m.mesh.position.copy(m.pos);
      m.mesh.lookAt(m.pos.clone().add(m.vel));

      // Exhaust smoke puff
      if (Math.random() < 0.85) {
        const puff = new THREE.Mesh(
          this.smokeGeo,
          new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.62 }),
        );
        puff.position.copy(m.pos);
        this.scene.add(puff);
        this.smokePuffs.push({ mesh: puff, life: 0, maxLife: 0.75 });
      }

      // Impact check (target proximity or max flight time)
      const hitGround = m.pos.y <= terrainHeightAt(m.pos.x, m.pos.z) + 0.35;
      const hitTarget = m.target && !m.target.destroyed && m.pos.distanceTo(m.target.position) < 8.5;

      if (hitGround || hitTarget || m.life > 6.5) {
        onMissileImpact(m.pos.clone());
        this.scene.remove(m.mesh);
        this.activeMissiles.splice(i, 1);
      }
    }

    // Step smoke trail
    for (let i = this.smokePuffs.length - 1; i >= 0; i--) {
      const sp = this.smokePuffs[i];
      sp.life += clampedDt;
      const t = sp.life / sp.maxLife;
      sp.mesh.scale.setScalar(1 + t * 2.6);
      (sp.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, (1 - t) * 0.6);
      if (sp.life >= sp.maxLife) {
        this.scene.remove(sp.mesh);
        (sp.mesh.material as THREE.Material).dispose();
        this.smokePuffs.splice(i, 1);
      }
    }
  }
}

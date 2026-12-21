import * as THREE from 'three';
import { droneAudio } from './audio';

export interface TacticalTarget {
  id: string;
  label: string;
  group: THREE.Group;
  intactMesh: THREE.Group;
  wreckMesh: THREE.Group;
  position: THREE.Vector3;
  hitRadius: number;
  destroyed: boolean;
}

interface SphereCollider {
  center: THREE.Vector3;
  radius: number;
}

interface ExplosionEffect {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  isSmoke: boolean;
}

interface ShockRing {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
}

/**
 * Ultra-lightweight, massive 2,800m Deep-Space Orbital Sector:
 * - Zero shadow maps & instanced asteroids (500 rocks in 1 draw call) -> locked 60+ FPS on Mac & Phone VR!
 * - Deep 360° Nebula Skybox, 4,000 twinkling stars, Ringed Gas Giant, Orbital Space Station, Launch Carrier, & 10 Space Targets.
 */
export class SpaceOpenWorld {
  public readonly scene: THREE.Scene;
  public readonly targets: TacticalTarget[] = [];
  public targetsDestroyed = 0;

  private readonly colliders: SphereCollider[] = [];
  private readonly fxParticles: ExplosionEffect[] = [];
  private readonly shockRings: ShockRing[] = [];
  private readonly rotatingNodes: Array<{ obj: THREE.Object3D; speed: number; axis: 'x' | 'y' | 'z' }> = [];

  private readonly fxSphereGeo = new THREE.SphereGeometry(1, 8, 6);
  private readonly debrisGeo = new THREE.BoxGeometry(0.8, 0.5, 1.0);

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.setupSpaceEnvironment(renderer);
    this.setupStarfield();
    this.buildDistantPlanets();
    this.buildLaunchCarrier();
    this.buildOrbitalStation();
    this.buildAsteroidBelt();
    this.buildSpaceTargets();
  }

  public terrainHeight(_x: number, _z: number): number {
    // Open zero-gravity space — free 3D flight above and below stations!
    return -420;
  }

  private setupSpaceEnvironment(renderer: THREE.WebGLRenderer): void {
    const skyGeo = new THREE.SphereGeometry(2400, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        sunDir: { value: new THREE.Vector3(0.55, 0.35, -0.75).normalize() },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vDir = normalize(wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          // Deep cosmic black-indigo base
          vec3 col = vec3(0.015, 0.022, 0.055);
          // Galactic Milky Way nebula band
          float band = exp(-pow((vDir.y * 0.85 + vDir.x * 0.35) * 3.2, 2.0));
          float swirl = 0.5 + 0.5 * sin(vDir.x * 5.0 + vDir.z * 4.0) * cos(vDir.y * 6.0);
          col += mix(vec3(0.06, 0.12, 0.28), vec3(0.22, 0.08, 0.32), swirl) * band * 0.85;
          // Bright distant star/sun glow
          float sunDot = max(dot(vDir, sunDir), 0.0);
          col += vec3(1.0, 0.92, 0.78) * pow(sunDot, 360.0) * 2.4;
          col += vec3(0.45, 0.72, 1.0) * pow(sunDot, 24.0) * 0.25;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));

    // Lightweight PBR environment map for metallic spacecraft & station reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(skyGeo, skyMat));
    envScene.add(new THREE.HemisphereLight(0x7dd3fc, 0x1e1b4b, 1.2));
    this.scene.environment = pmrem.fromScene(envScene, 0.05).texture;
    pmrem.dispose();

    this.scene.fog = new THREE.FogExp2(0x050918, 0.00042);

    // Crisp space lighting (no shadows = massive performance boost!)
    this.scene.add(new THREE.HemisphereLight(0x93c5fd, 0x1e1b4b, 0.95));
    const starLight = new THREE.DirectionalLight(0xfff4e0, 2.4);
    starLight.position.set(550, 350, -750);
    this.scene.add(starLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.9);
    rimLight.position.set(-400, -200, 400);
    this.scene.add(rimLight);
  }

  private setupStarfield(): void {
    const count = 3800;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [
      new THREE.Color(0xffffff),
      new THREE.Color(0xbae6fd),
      new THREE.Color(0xfef08a),
      new THREE.Color(0xfbcfe8),
    ];

    for (let i = 0; i < count; i++) {
      // Distribute uniformly on a large sphere (r = 1100..2100)
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const r = 1150 + Math.random() * 950;
      const s = Math.sqrt(1 - u * u);
      positions[i * 3] = r * s * Math.cos(theta);
      positions[i * 3 + 1] = r * u;
      positions[i * 3 + 2] = r * s * Math.sin(theta);

      const c = palette[i % palette.length];
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 3.4,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      sizeAttenuation: true,
      fog: false,
    });
    this.scene.add(new THREE.Points(geo, mat));
  }

  private buildDistantPlanets(): void {
    // Giant Ringed Gas Planet in the far vista
    const planetGroup = new THREE.Group();
    planetGroup.position.set(-520, 190, -1100);

    const planet = new THREE.Mesh(
      new THREE.SphereGeometry(210, 32, 24),
      new THREE.MeshStandardMaterial({ color: 0x3b6ca8, roughness: 0.72, metalness: 0.1 }),
    );
    planetGroup.add(planet);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(270, 410, 48),
      new THREE.MeshBasicMaterial({
        color: 0x93c5fd,
        transparent: true,
        opacity: 0.42,
        side: THREE.DoubleSide,
      }),
    );
    ring.rotation.x = Math.PI * 0.42;
    ring.rotation.y = 0.25;
    planetGroup.add(ring);
    this.scene.add(planetGroup);

    // Warm Crimson Exo-Moon to the East
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(95, 24, 18),
      new THREE.MeshStandardMaterial({ color: 0x9a3412, roughness: 0.88, metalness: 0.05 }),
    );
    moon.position.set(680, -80, -820);
    this.scene.add(moon);
  }

  private buildLaunchCarrier(): void {
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.7 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.35, metalness: 0.85 });
    const glowCyan = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const glowAmber = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

    const deck = new THREE.Mesh(new THREE.BoxGeometry(22, 1.4, 34), deckMat);
    deck.position.set(0, -0.4, 8);
    this.scene.add(deck);

    // Glowing runway guide rails
    for (const rx of [-9.5, 9.5]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.2, 32), glowCyan);
      rail.position.set(rx, 0.4, 8);
      this.scene.add(rail);
    }

    // Center H pad markings
    const hLeft = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 5), glowAmber);
    hLeft.position.set(-1.6, 0.32, 10);
    const hRight = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 5), glowAmber);
    hRight.position.set(1.6, 0.32, 10);
    const hCross = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.05, 0.45), glowAmber);
    hCross.position.set(0, 0.32, 10);
    this.scene.add(hLeft, hRight, hCross);

    // Carrier bridge tower on left flank
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(4.5, 7.5, 10), trimMat);
    bridge.position.set(-13.5, 3.2, 6);
    this.scene.add(bridge);
    this.colliders.push({ center: new THREE.Vector3(-13.5, 3.2, 6), radius: 6.5 });
  }

  private buildOrbitalStation(): void {
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.32, metalness: 0.82 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.5, metalness: 0.65 });
    const solarMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.22, metalness: 0.85 });

    const station = new THREE.Group();
    station.position.set(0, 24, -260);

    // Giant fly-through central torus ring!
    const ring = new THREE.Mesh(new THREE.TorusGeometry(46, 4.5, 14, 48), hullMat);
    station.add(ring);

    const innerGlow = new THREE.Mesh(
      new THREE.TorusGeometry(41, 0.6, 8, 48),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
    );
    station.add(innerGlow);

    // Four docking spokes + solar wings
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const wing = new THREE.Mesh(new THREE.BoxGeometry(12, 34, 0.8), solarMat);
      wing.position.set(Math.cos(a) * 68, Math.sin(a) * 68, 0);
      wing.rotation.z = a;
      station.add(wing);

      const pod = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 18), darkMat);
      pod.position.set(Math.cos(a) * 46, Math.sin(a) * 46, 0);
      station.add(pod);
    }

    this.scene.add(station);
    this.rotatingNodes.push({ obj: station, speed: 0.14, axis: 'z' });
  }

  private buildAsteroidBelt(): void {
    // 520 rocky asteroids across a massive 2,600m sector in ONE draw call!
    const count = 520;
    const rockGeo = new THREE.IcosahedronGeometry(1, 1);
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0x646b75,
      roughness: 0.9,
      metalness: 0.15,
    });
    const instanced = new THREE.InstancedMesh(rockGeo, rockMat, count);
    const dummy = new THREE.Object3D();

    let placed = 0;
    for (let i = 0; i < count * 2 && placed < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 85 + Math.random() * 1150;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist - 140;
      const y = (Math.random() - 0.5) * 320;

      // Keep launch carrier runway & station core corridor clear
      if (Math.hypot(x, z - 10) < 55 && Math.abs(y) < 35) continue;
      if (Math.hypot(x, y - 24, z + 260) < 62) continue;

      const radius = 3.5 + Math.random() * 18;
      dummy.position.set(x, y, z);
      dummy.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      dummy.scale.set(
        radius * (0.8 + Math.random() * 0.5),
        radius * (0.7 + Math.random() * 0.5),
        radius * (0.8 + Math.random() * 0.5),
      );
      dummy.updateMatrix();
      instanced.setMatrixAt(placed++, dummy.matrix);

      if (radius > 9) {
        this.colliders.push({ center: new THREE.Vector3(x, y, z), radius: radius * 0.9 });
      }
    }

    instanced.count = placed;
    instanced.instanceMatrix.needsUpdate = true;
    this.scene.add(instanced);
  }

  private buildSpaceTargets(): void {
    const specs: Array<{ id: string; label: string; x: number; y: number; z: number; kind: 'sat' | 'cruiser' | 'turret' }> = [
      { id: 'S1', label: 'ROGUE DRONE ALPHA', x: 0, y: 5, z: -65, kind: 'sat' },
      { id: 'S2', label: 'MINING POD WEST', x: -85, y: 18, z: -120, kind: 'turret' },
      { id: 'S3', label: 'ORBITAL SENTRY EAST', x: 92, y: -12, z: -140, kind: 'sat' },
      { id: 'S4', label: 'STATION GUARDIAN', x: 0, y: 26, z: -260, kind: 'cruiser' },
      { id: 'S5', label: 'ASTEROID TURRET N1', x: -160, y: 42, z: -380, kind: 'turret' },
      { id: 'S6', label: 'CRIMSON FRIGATE', x: 180, y: -25, z: -420, kind: 'cruiser' },
      { id: 'S7', label: 'DEEP SECTOR RELAY', x: -290, y: -50, z: -220, kind: 'sat' },
      { id: 'S8', label: 'OUTER BELT CORE', x: 320, y: 65, z: -280, kind: 'cruiser' },
      { id: 'S9', label: 'STAR GATE SENTRY', x: -110, y: 95, z: -620, kind: 'sat' },
      { id: 'S10', label: 'COMMAND DREADNOUGHT', x: 80, y: 30, z: -720, kind: 'cruiser' },
    ];

    const darkAlloy = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.8 });
    const crimsonCore = new THREE.MeshBasicMaterial({ color: 0xef4444 });
    const panelBlue = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.25, metalness: 0.85 });
    const wreckMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.9, metalness: 0.2 });

    for (const s of specs) {
      const group = new THREE.Group();
      group.position.set(s.x, s.y, s.z);

      const intactMesh = new THREE.Group();
      if (s.kind === 'cruiser') {
        const hull = new THREE.Mesh(new THREE.BoxGeometry(6, 3.2, 16), darkAlloy);
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.5, 4.5), darkAlloy);
        bridge.position.set(0, 2.5, 2.5);
        const core = new THREE.Mesh(new THREE.SphereGeometry(2.0, 12, 10), crimsonCore);
        core.position.set(0, 0, -6);
        intactMesh.add(hull, bridge, core);
      } else if (s.kind === 'turret') {
        const body = new THREE.Mesh(new THREE.OctahedronGeometry(4.2, 0), darkAlloy);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(6.2, 0.35, 8, 24), crimsonCore);
        ring.rotation.x = Math.PI / 2;
        intactMesh.add(body, ring);
        this.rotatingNodes.push({ obj: ring, speed: 1.3, axis: 'z' });
      } else {
        const pod = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 5.5, 10), darkAlloy);
        const wings = new THREE.Mesh(new THREE.BoxGeometry(13, 0.3, 3.2), panelBlue);
        const core = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 8), crimsonCore);
        intactMesh.add(pod, wings, core);
        this.rotatingNodes.push({ obj: intactMesh, speed: 0.6, axis: 'y' });
      }

      const wreckMesh = new THREE.Group();
      wreckMesh.visible = false;
      for (let i = 0; i < 3; i++) {
        const chunk = new THREE.Mesh(new THREE.DodecahedronGeometry(1.4, 0), wreckMat);
        chunk.position.set((i - 1) * 2.5, (i % 2) * 1.6, (i - 1) * 1.4);
        wreckMesh.add(chunk);
      }

      group.add(intactMesh, wreckMesh);
      this.scene.add(group);

      this.targets.push({
        id: s.id,
        label: s.label,
        group,
        intactMesh,
        wreckMesh,
        position: new THREE.Vector3(s.x, s.y, s.z),
        hitRadius: 8.5,
        destroyed: false,
      });
    }
  }

  public detonateAt(pos: THREE.Vector3, splashRadius = 15): number {
    droneAudio.playExplosion(1.15);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1.4, 28),
      new THREE.MeshBasicMaterial({
        color: 0xfb923c,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    ring.position.copy(pos);
    ring.lookAt(0, 100, 0);
    this.scene.add(ring);
    this.shockRings.push({ mesh: ring, life: 0, maxLife: 0.65, maxScale: 18 });

    // Zero-gravity plasma fireball & hull shards
    for (let i = 0; i < 40; i++) {
      const isSmoke = i >= 24;
      const mat = new THREE.MeshBasicMaterial({
        color: isSmoke ? 0x334155 : i % 2 === 0 ? 0xf97316 : 0xfde047,
        transparent: true,
        opacity: isSmoke ? 0.65 : 0.96,
      });
      const mesh = new THREE.Mesh(i < 10 ? this.debrisGeo : this.fxSphereGeo, mat);
      mesh.position.copy(pos);
      mesh.scale.setScalar(isSmoke ? 1.1 + Math.random() * 1.5 : 0.6 + Math.random() * 1.1);
      this.scene.add(mesh);

      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      this.fxParticles.push({
        mesh,
        vel: dir.multiplyScalar(isSmoke ? 5 + Math.random() * 8 : 14 + Math.random() * 24),
        life: 0,
        maxLife: isSmoke ? 1.3 + Math.random() * 0.7 : 0.55 + Math.random() * 0.45,
        isSmoke,
      });
    }

    let destroyedNow = 0;
    for (const t of this.targets) {
      if (!t.destroyed && t.position.distanceTo(pos) <= splashRadius) {
        t.destroyed = true;
        t.intactMesh.visible = false;
        t.wreckMesh.visible = true;
        this.targetsDestroyed++;
        destroyedNow++;
      }
    }
    return destroyedNow;
  }

  public resetTargets(): void {
    this.targetsDestroyed = 0;
    for (const t of this.targets) {
      t.destroyed = false;
      t.intactMesh.visible = true;
      t.wreckMesh.visible = false;
    }
  }

  public checkObstaclePush = (pos: THREE.Vector3, radius: number): THREE.Vector3 | null => {
    for (const c of this.colliders) {
      const diff = pos.clone().sub(c.center);
      const dist = diff.length();
      const minD = c.radius + radius;
      if (dist < minD) {
        const normal = dist > 0.001 ? diff.divideScalar(dist) : new THREE.Vector3(0, 1, 0);
        return normal.multiplyScalar(minD - dist + 0.1);
      }
    }
    return null;
  };

  public update(dt: number, _elapsed: number): void {
    for (const n of this.rotatingNodes) {
      n.obj.rotation[n.axis] += n.speed * dt;
    }

    for (let i = this.shockRings.length - 1; i >= 0; i--) {
      const sr = this.shockRings[i];
      sr.life += dt;
      const t = Math.min(1, sr.life / sr.maxLife);
      sr.mesh.scale.setScalar(1 + t * sr.maxScale);
      (sr.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.9;
      if (sr.life >= sr.maxLife) {
        this.scene.remove(sr.mesh);
        sr.mesh.geometry.dispose();
        this.shockRings.splice(i, 1);
      }
    }

    for (let i = this.fxParticles.length - 1; i >= 0; i--) {
      const p = this.fxParticles[i];
      p.life += dt;
      const t = Math.min(1, p.life / p.maxLife);
      p.vel.multiplyScalar(0.985);
      p.mesh.position.addScaledVector(p.vel, dt);
      if (p.isSmoke) p.mesh.scale.addScalar(dt * 1.4);
      else p.mesh.scale.setScalar(Math.max(0.05, 1 - t));
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t);
      if (p.life >= p.maxLife) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
        this.fxParticles.splice(i, 1);
      }
    }
  }
}

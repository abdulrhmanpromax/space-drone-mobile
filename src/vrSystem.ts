import * as THREE from 'three';
import type { TacticalTarget } from './world';
import type { FlightMode } from './types';

export interface GamepadInput {
  connected: boolean;
  steerX: number;
  liftY: number;
  forward: number;
  firePressed: boolean;
  brakeHeld: boolean;
  turboHeld: boolean;
}

/**
 * Handles cross-platform 360° VR headset orientation (iOS/Android DeviceOrientationEvent + Desktop mouse/keys),
 * stereoscopic Side-by-Side (SBS) rendering, 3D in-world HUD + Gaze Auto-Lock, and Bluetooth VR Gamepads.
 */
export class VRSystem {
  public enabled = false;
  public gyroActive = false;
  public pureFpv = false;
  public ipd = 0.064;
  public gazeLockProgress = 0;

  // Head look offsets relative to drone forward
  public headYawOffset = 0;
  public headPitch = 0;
  public headRoll = 0;

  private baseYawOffset: number | null = null;
  private rawAlpha = 0;
  private rawBeta = Math.PI / 2;
  private rawGamma = 0;
  private screenAngleRad = 0;

  private readonly stereoCam = new THREE.StereoCamera();
  private readonly zee = new THREE.Vector3(0, 0, 1);
  private readonly upY = new THREE.Vector3(0, 1, 0);
  private readonly euler = new THREE.Euler();
  private readonly q0 = new THREE.Quaternion();
  private readonly q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -90 deg around X
  private readonly qYawAlign = new THREE.Quaternion();
  private readonly deviceQuat = new THREE.Quaternion();
  private readonly targetEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly tmpFwd = new THREE.Vector3();

  // 3D Stereoscopic Cockpit HUD (visible cleanly to both eyes)
  public readonly cockpitGroup = new THREE.Group();
  private readonly hudCanvas: HTMLCanvasElement;
  private readonly hudCtx: CanvasRenderingContext2D;
  private readonly hudTexture: THREE.CanvasTexture;
  private readonly hudPanel: THREE.Mesh;

  // 3D Gaze Reticle + Progress Ring + Target Box
  public readonly gazeRig = new THREE.Group();
  private readonly gazeRingGeo: THREE.RingGeometry;
  private readonly gazeProgressMesh: THREE.Mesh;
  private readonly targetBracket3D: THREE.Group;

  private prevGamepadFire = false;
  private lastHudUpdate = 0;

  constructor(scene: THREE.Scene) {
    this.stereoCam.eyeSep = this.ipd;

    // 1. 3D Curved Visor HUD Panel (anchored slightly below center view in drone frame)
    this.hudCanvas = document.createElement('canvas');
    this.hudCanvas.width = 640;
    this.hudCanvas.height = 180;
    this.hudCtx = this.hudCanvas.getContext('2d')!;
    this.hudTexture = new THREE.CanvasTexture(this.hudCanvas);
    this.hudTexture.colorSpace = THREE.SRGBColorSpace;

    this.hudPanel = new THREE.Mesh(
      new THREE.PlaneGeometry(1.9, 0.54),
      new THREE.MeshBasicMaterial({
        map: this.hudTexture,
        transparent: true,
        opacity: 0.94,
        depthTest: false,
      }),
    );
    this.hudPanel.position.set(0, -0.68, -1.85);
    this.hudPanel.rotation.x = -0.22;
    this.hudPanel.renderOrder = 999;
    this.cockpitGroup.add(this.hudPanel);
    this.cockpitGroup.visible = false;
    scene.add(this.cockpitGroup);

    // 2. 3D Gaze Reticle (follows pilot head gaze at 4m depth so eyes fuse comfortably)
    const dot = new THREE.Mesh(
      new THREE.CircleGeometry(0.014, 16),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, depthTest: false }),
    );
    const outer = new THREE.Mesh(
      new THREE.RingGeometry(0.055, 0.068, 32),
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthTest: false,
      }),
    );
    this.gazeRingGeo = new THREE.RingGeometry(0.072, 0.095, 32, 1, Math.PI / 2, 0.01);
    this.gazeProgressMesh = new THREE.Mesh(
      this.gazeRingGeo,
      new THREE.MeshBasicMaterial({
        color: 0xef4444,
        side: THREE.DoubleSide,
        depthTest: false,
      }),
    );
    this.gazeProgressMesh.visible = false;
    this.gazeRig.add(dot, outer, this.gazeProgressMesh);
    this.gazeRig.renderOrder = 1000;
    this.gazeRig.visible = false;
    scene.add(this.gazeRig);

    // 3. 3D Target Lock Bracket in World Space (so both eyes see exact depth on target!)
    this.targetBracket3D = new THREE.Group();
    const boxMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const bracket = new THREE.Mesh(new THREE.RingGeometry(2.8, 3.25, 4), boxMat);
    bracket.rotation.z = Math.PI / 4;
    this.targetBracket3D.add(bracket);
    this.targetBracket3D.renderOrder = 998;
    this.targetBracket3D.visible = false;
    scene.add(this.targetBracket3D);

    this.onDeviceOrientation = this.onDeviceOrientation.bind(this);
    this.onScreenOrientation = this.onScreenOrientation.bind(this);
  }

  public async enableVR(pureFpv = false, disableGyro = false): Promise<void> {
    this.enabled = true;
    this.pureFpv = pureFpv;
    this.cockpitGroup.visible = !pureFpv;
    this.gazeRig.visible = !pureFpv;
    if (pureFpv) this.targetBracket3D.visible = false;
    this.baseYawOffset = null;

    if (!disableGyro && typeof DeviceOrientationEvent !== 'undefined') {
      // Request iOS 13+ DeviceOrientation permission inside user tap
      const devOrient = DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof devOrient?.requestPermission === 'function') {
        try {
          const res = await devOrient.requestPermission();
          if (res === 'granted') {
            this.attachGyroListeners();
          }
        } catch {
          // Fallback smoothly to fixed forward view
        }
      } else {
        this.attachGyroListeners();
      }
    }

    // Fire-and-forget fullscreen & landscape lock so UI transitions never stall
    try {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.().catch(() => {});
      }
    } catch {
      // Ignore
    }
    try {
      const orient = screen.orientation as unknown as { lock?: (mode: string) => Promise<void> };
      void orient?.lock?.('landscape')?.catch(() => {});
    } catch {
      // Orientation lock optional
    }
  }

  public disableVR(): void {
    this.enabled = false;
    this.cockpitGroup.visible = false;
    this.gazeRig.visible = false;
    this.targetBracket3D.visible = false;
    this.gazeLockProgress = 0;
    this.headYawOffset = 0;
    this.headPitch = 0;
    this.headRoll = 0;
    this.detachGyroListeners();

    try {
      if (document.fullscreenElement) {
        void document.exitFullscreen?.();
      }
    } catch {
      // Ignore
    }
  }

  public recenterHead(): void {
    this.baseYawOffset = null;
    this.headYawOffset = 0;
    this.headPitch = 0;
    this.headRoll = 0;
  }

  public setIpd(mm: number): void {
    this.ipd = THREE.MathUtils.clamp(mm / 1000, 0.05, 0.075);
    this.stereoCam.eyeSep = this.ipd;
  }

  private attachGyroListeners(): void {
    window.addEventListener('deviceorientation', this.onDeviceOrientation);
    window.addEventListener('orientationchange', this.onScreenOrientation);
    this.onScreenOrientation();
  }

  private detachGyroListeners(): void {
    window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    window.removeEventListener('orientationchange', this.onScreenOrientation);
    this.gyroActive = false;
  }

  private onScreenOrientation(): void {
    const angle = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0) as number;
    this.screenAngleRad = THREE.MathUtils.degToRad(angle);
  }

  private onDeviceOrientation(e: DeviceOrientationEvent): void {
    if (e.alpha === null || e.beta === null || e.gamma === null) return;
    this.gyroActive = true;
    this.rawAlpha = THREE.MathUtils.degToRad(e.alpha);
    this.rawBeta = THREE.MathUtils.degToRad(e.beta);
    this.rawGamma = THREE.MathUtils.degToRad(e.gamma);
  }

  /**
   * Gimbal-lock-free landscape/portrait quaternion head orientation.
   * Converts raw sensor Euler to world quaternion FIRST, then calibrates horizontal yaw!
   */
  public getHeadQuaternion(droneYaw: number): THREE.Quaternion {
    if (this.gyroActive) {
      this.euler.set(this.rawBeta, this.rawAlpha, -this.rawGamma, 'YXZ');
      this.deviceQuat.setFromEuler(this.euler);
      this.deviceQuat.multiply(this.q1);
      this.q0.setFromAxisAngle(this.zee, -this.screenAngleRad);
      this.deviceQuat.multiply(this.q0);

      // Compute horizontal yaw of current phone orientation without gimbal lock
      this.tmpFwd.set(0, 0, -1).applyQuaternion(this.deviceQuat);
      const currentYaw = Math.atan2(-this.tmpFwd.x, -this.tmpFwd.z);
      if (this.baseYawOffset === null) {
        this.baseYawOffset = currentYaw;
      }

      // Align phone starting heading -> droneYaw, preserving full 360° pitch/roll/yaw!
      this.qYawAlign.setFromAxisAngle(this.upY, droneYaw - this.baseYawOffset);
      const finalQuat = this.qYawAlign.clone().multiply(this.deviceQuat);

      this.targetEuler.setFromQuaternion(finalQuat, 'YXZ');
      let dy = this.targetEuler.y - droneYaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      this.headYawOffset = dy;
      this.headPitch = THREE.MathUtils.clamp(this.targetEuler.x, -1.1, 1.1);
      this.headRoll = THREE.MathUtils.clamp(this.targetEuler.z, -0.5, 0.5);

      return finalQuat;
    }

    const e = new THREE.Euler(this.headPitch, droneYaw + this.headYawOffset, 0, 'YXZ');
    return new THREE.Quaternion().setFromEuler(e);
  }

  public addDesktopLook(dx: number, dy: number): void {
    this.headYawOffset = THREE.MathUtils.clamp(this.headYawOffset - dx, -Math.PI, Math.PI);
    this.headPitch = THREE.MathUtils.clamp(this.headPitch - dy, -1.05, 1.05);
  }

  public pollGamepad(): GamepadInput {
    const pads = navigator.getGamepads?.() ?? [];
    const pad = pads.find((p) => p && p.connected);
    if (!pad) {
      this.prevGamepadFire = false;
      return {
        connected: false,
        steerX: 0,
        liftY: 0,
        forward: 0,
        firePressed: false,
        brakeHeld: false,
        turboHeld: false,
      };
    }

    const dead = (v: number) => (Math.abs(v) < 0.16 ? 0 : v);
    const ax0 = dead(pad.axes[0] ?? 0);
    const ax1 = dead(pad.axes[1] ?? 0);
    const ax3 = dead(pad.axes[3] ?? 0);

    const fireBtn = Boolean(pad.buttons[0]?.pressed || pad.buttons[7]?.pressed || pad.buttons[5]?.pressed);
    const firePressed = fireBtn && !this.prevGamepadFire;
    this.prevGamepadFire = fireBtn;

    return {
      connected: true,
      steerX: ax0,
      liftY: Math.abs(ax3) > 0.1 ? -ax3 : -ax1,
      forward: ax1 < -0.15 ? -ax1 : 0,
      firePressed,
      brakeHeld: Boolean(pad.buttons[1]?.pressed || pad.buttons[6]?.pressed),
      turboHeld: Boolean(pad.buttons[2]?.pressed || pad.buttons[4]?.pressed),
    };
  }

  public update3DHud(
    nowMs: number,
    dronePos: THREE.Vector3,
    droneYaw: number,
    headCamPos: THREE.Vector3,
    headCamQuat: THREE.Quaternion,
    lockedTarget: TacticalTarget | null,
    gazeProgress: number,
    speedKmh: number,
    altM: number,
    targetsDestroyed: number,
    totalTargets: number,
    missilesAvailable: number,
    mode: FlightMode,
    controlSource: string,
  ): void {
    if (!this.enabled || this.pureFpv) return;

    // Anchor 3D cockpit visor gently to drone yaw & position
    this.cockpitGroup.position.copy(headCamPos);
    this.cockpitGroup.rotation.set(0, droneYaw, 0);

    // Anchor 3D Gaze Reticle 4.2m directly ahead of pilot's eye line
    const lookDir = new THREE.Vector3(0, 0, -1).applyQuaternion(headCamQuat);
    this.gazeRig.position.copy(headCamPos).addScaledVector(lookDir, 4.2);
    this.gazeRig.quaternion.copy(headCamQuat);

    // Update circular Gaze Auto-Fire progress ring
    if (gazeProgress > 0.03) {
      this.gazeProgressMesh.visible = true;
      this.gazeProgressMesh.geometry.dispose();
      this.gazeProgressMesh.geometry = new THREE.RingGeometry(
        0.074,
        0.098,
        32,
        1,
        Math.PI / 2,
        -gazeProgress * Math.PI * 2,
      );
    } else {
      this.gazeProgressMesh.visible = false;
    }

    // 3D Target Lock Bracket in world space
    if (lockedTarget && !lockedTarget.destroyed) {
      this.targetBracket3D.visible = true;
      this.targetBracket3D.position.copy(lockedTarget.position);
      this.targetBracket3D.lookAt(headCamPos);
      const scale = Math.max(0.65, dronePos.distanceTo(lockedTarget.position) / 38);
      this.targetBracket3D.scale.setScalar(scale);
    } else {
      this.targetBracket3D.visible = false;
    }

    // Redraw 3D visor canvas at ~12Hz to save mobile GPU/CPU
    if (nowMs - this.lastHudUpdate < 85) return;
    this.lastHudUpdate = nowMs;

    const ctx = this.hudCtx;
    const w = this.hudCanvas.width;
    const h = this.hudCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Translucent curved tactical glass frame
    ctx.fillStyle = 'rgba(8, 14, 26, 0.72)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(10, 10, w - 20, h - 20, 22);
    ctx.fill();
    ctx.stroke();

    // Left: Speed & Altitude
    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 18px monospace';
    ctx.fillText('SPEED', 34, 48);
    ctx.fillText('ALTITUDE', 34, 114);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px monospace';
    ctx.fillText(`${speedKmh} km/h`, 34, 84);
    ctx.fillText(`${altM.toFixed(1)} m`, 34, 148);

    // Center: Mode & Control Source
    ctx.textAlign = 'center';
    const modeColor =
      mode === 'turbo' ? '#f472b6' : mode === 'hover' ? '#fbbf24' : '#34d399';
    ctx.fillStyle = modeColor;
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText(mode.toUpperCase(), w / 2, 62);

    ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText(controlSource, w / 2, 95);

    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 15px sans-serif';
    ctx.fillText('LOOK AT TARGET TO AUTO-FIRE', w / 2, 138);

    // Right: Targets & Missiles
    ctx.textAlign = 'right';
    ctx.fillStyle = '#f87171';
    ctx.font = 'bold 18px monospace';
    ctx.fillText('TARGETS', w - 34, 48);
    ctx.fillText('MISSILES', w - 34, 114);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px monospace';
    ctx.fillText(`${targetsDestroyed} / ${totalTargets}`, w - 34, 84);
    ctx.fillText(`${missilesAvailable} / 4`, w - 34, 148);
    ctx.textAlign = 'left';

    this.hudTexture.needsUpdate = true;
  }

  public renderStereo(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    mainCam: THREE.PerspectiveCamera,
  ): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const halfW = Math.floor(w / 2);

    // Ensure mainCam aspect & world matrix are synced before StereoCamera computes L/R eyes
    mainCam.aspect = halfW / h;
    mainCam.updateProjectionMatrix();
    mainCam.updateMatrixWorld(true);
    this.stereoCam.update(mainCam);

    renderer.setScissorTest(true);

    // Left Eye
    renderer.setViewport(0, 0, halfW, h);
    renderer.setScissor(0, 0, halfW, h);
    renderer.render(scene, this.stereoCam.cameraL);

    // Right Eye
    renderer.setViewport(halfW, 0, w - halfW, h);
    renderer.setScissor(halfW, 0, w - halfW, h);
    renderer.render(scene, this.stereoCam.cameraR);

    renderer.setScissorTest(false);
  }
}

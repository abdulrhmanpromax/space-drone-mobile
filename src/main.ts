import * as THREE from 'three';
import './style.css';
import { SpaceOpenWorld, type TacticalTarget } from './world';
import { TacticalDrone, type DroneInputState } from './drone';
import { MobileTouchControls } from './touchControls';
import { PS4ControllerManager } from './ps4Controller';
import { VRSystem } from './vrSystem';
import { droneAudio } from './audio';
import type { CameraMode, FlightMode } from './types';

function main(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudEl = document.getElementById('hud') as HTMLDivElement;
  const vrOverlay = document.getElementById('vr-overlay') as HTMLDivElement;
  const modePill = document.getElementById('mode-pill') as HTMLDivElement;
  const modeLabel = document.getElementById('mode-label') as HTMLSpanElement;
  const targetsCounter = document.getElementById('targets-counter') as HTMLElement;
  const missilePips = document.querySelectorAll<HTMLSpanElement>('#missile-bars .msl-pip');
  const targetLockBox = document.getElementById('target-lock-box') as HTMLDivElement;
  const lockLabel = document.getElementById('lock-label') as HTMLDivElement;
  const missionBanner = document.getElementById('mission-banner') as HTMLDivElement;
  const teleSpeed = document.getElementById('tele-speed') as HTMLElement;
  const teleAlt = document.getElementById('tele-alt') as HTMLElement;

  const btnVr = document.getElementById('btn-vr') as HTMLButtonElement;
  const btnVrExit = document.getElementById('btn-vr-exit') as HTMLButtonElement;
  const btnView = document.getElementById('btn-view') as HTMLButtonElement;
  const btnReset = document.getElementById('btn-reset') as HTMLButtonElement;
  const btnPlayAgain = document.getElementById('btn-play-again') as HTMLButtonElement;
  const btnSound = document.getElementById('btn-sound') as HTMLButtonElement;
  const rotateHint = document.getElementById('rotate-hint') as HTMLDivElement | null;
  const btnDismissRotate = document.getElementById('btn-dismiss-rotate') as HTMLButtonElement | null;
  if (btnDismissRotate && rotateHint) {
    const dismiss = () => rotateHint.classList.add('dismissed');
    btnDismissRotate.addEventListener('click', dismiss);
    btnDismissRotate.addEventListener('touchend', dismiss);
  }

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    try {
      renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
    } catch {
      document.body.innerHTML = '<div style="display:grid;place-items:center;height:100vh;padding:24px;text-align:center;color:#f8fafc;background:#050811;font-family:sans-serif"><div><h2>تعذّر تشغيل WebGL على هذا الجهاز</h2><p>تأكد من تحديث متصفح Chrome أو Android System WebView ثم أعد المحاولة.</p></div></div>';
      return;
    }
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.15, 3600);

  const world = new SpaceOpenWorld(scene, renderer);
  const drone = new TacticalDrone(scene);
  drone.resetToBase();
  const touch = new MobileTouchControls();
  const ps4 = new PS4ControllerManager();
  const vr = new VRSystem(scene);

  let cameraMode: CameraMode = 'chase';
  const camPos = new THREE.Vector3(0, 4.2, 16.5);
  const camLookAt = new THREE.Vector3(0, 2.0, 0);
  camera.position.copy(camPos);
  camera.lookAt(camLookAt);

  const keys = new Set<string>();
  let lockedTarget: TacticalTarget | null = null;
  let prevLockedId: string | null = null;

  function unlockAudio(): void {
    droneAudio.unlock();
  }
  window.addEventListener('pointerdown', unlockAudio, { once: true });

  function cycleCamera(): void {
    droneAudio.playUiBeep(720);
    const order: CameraMode[] = ['chase', 'fpv', 'cinematic'];
    cameraMode = order[(order.indexOf(cameraMode) + 1) % order.length];
  }

  function resetMission(): void {
    droneAudio.playUiBeep(540);
    drone.resetToBase();
    world.resetTargets();
    missionBanner.classList.add('hidden');
  }

  function enterVR(): void {
    unlockAudio();
    hudEl.classList.add('hidden');
    vrOverlay.classList.remove('hidden');
    camera.fov = 74;
    camera.updateProjectionMatrix();
    void vr.enableVR(true, true);
  }

  function exitVR(): void {
    vr.disableVR();
    vrOverlay.classList.add('hidden');
    hudEl.classList.remove('hidden');
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.fov = 66;
    camera.updateProjectionMatrix();
  }

  btnVr.addEventListener('click', enterVR);
  btnVrExit.addEventListener('click', exitVR);
  btnView.addEventListener('click', cycleCamera);
  btnReset.addEventListener('click', resetMission);
  btnPlayAgain.addEventListener('click', resetMission);
  btnSound.addEventListener('click', () => {
    droneAudio.muted = !droneAudio.muted;
    btnSound.textContent = droneAudio.muted ? '🔇' : '🔊';
  });

  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'Space') {
      e.preventDefault();
      drone.fireMissile(lockedTarget);
    } else if (e.code === 'KeyR') resetMission();
    else if (e.code === 'KeyV') cycleCamera();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));

  window.addEventListener('resize', () => {
    if (!vr.enabled) {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
    }
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Register offline PWA service worker
  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http') && !window.location.hostname.includes('androidplatform')) {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  const lockProjVec = new THREE.Vector3();
  const fpvWorldPos = new THREE.Vector3();
  const fpvWorldQuat = new THREE.Quaternion();

  function updateTargetLock(sightDir: THREE.Vector3, sightOrigin: THREE.Vector3): void {
    let best: TacticalTarget | null = null;
    let bestScore = Infinity;

    for (const t of world.targets) {
      if (t.destroyed) continue;
      const toTarget = t.position.clone().sub(sightOrigin);
      const dist = toTarget.length();
      if (dist > 780 || dist < 4) continue;
      const dot = toTarget.normalize().dot(sightDir);
      if (dot < 0.72) continue;
      const score = dist * (1.25 - dot);
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }

    lockedTarget = best;
    if (!best) {
      prevLockedId = null;
      targetLockBox.classList.add('hidden');
      return;
    }

    if (best.id !== prevLockedId) {
      prevLockedId = best.id;
      droneAudio.playLockBeep();
    }

    if (vr.enabled) {
      targetLockBox.classList.add('hidden');
      return;
    }

    lockProjVec.copy(best.position).project(camera);
    if (lockProjVec.z > 1) {
      targetLockBox.classList.add('hidden');
      return;
    }

    const sx = (lockProjVec.x * 0.5 + 0.5) * window.innerWidth;
    const sy = (-lockProjVec.y * 0.5 + 0.5) * window.innerHeight;
    const dist = Math.round(drone.position.distanceTo(best.position));

    targetLockBox.classList.remove('hidden');
    targetLockBox.style.left = `${sx}px`;
    targetLockBox.style.top = `${sy}px`;
    lockLabel.textContent = `${best.id} • ${dist}m`;
  }

  let lastTime = performance.now();

  function animate(now: number): void {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    const elapsed = now / 1000;

    const t = touch.poll();
    const pad = ps4.poll();

    if (t.firePressed || pad.firePressed) {
      unlockAudio();
      drone.fireMissile(lockedTarget);
    }
    if (pad.cameraPressed) cycleCamera();
    if (pad.resetPressed) resetMission();

    let kbForward = 0;
    let kbSteer = 0;
    let kbLift = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) kbForward += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) kbForward -= 0.7;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) kbSteer -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) kbSteer += 1;
    if (keys.has('KeyE')) kbLift += 1;
    if (keys.has('KeyQ')) kbLift -= 1;

    const useTouch = Math.abs(t.forward) > 0.01 || Math.abs(t.steerX) > 0.01 || Math.abs(t.liftY) > 0.01 || t.turbo || t.brake;
    const usePad = pad.connected && (Math.abs(pad.forward) > 0.01 || Math.abs(pad.steerX) > 0.01 || Math.abs(pad.liftY) > 0.01 || pad.turbo || pad.brake);

    let input: DroneInputState;
    if (useTouch) {
      const mode: FlightMode = t.brake ? 'hover' : t.turbo ? 'turbo' : Math.abs(t.forward) > 0.05 ? 'cruise' : 'standby';
      input = { forward: t.brake ? 0 : t.forward, steerX: t.steerX, liftY: t.liftY, mode };
    } else if (usePad) {
      const mode: FlightMode = pad.brake ? 'hover' : pad.turbo ? 'turbo' : Math.abs(pad.forward) > 0.05 ? 'cruise' : 'standby';
      input = { forward: pad.brake ? 0 : pad.forward, steerX: pad.steerX, liftY: pad.liftY, mode };
    } else {
      const mode: FlightMode = kbForward > 0 ? 'cruise' : 'standby';
      input = { forward: kbForward, steerX: kbSteer, liftY: kbLift, mode };
    }

    drone.update(
      dt,
      elapsed,
      input,
      (x, z) => world.terrainHeight(x, z),
      world.checkObstaclePush,
      (impactPos) => {
        world.detonateAt(impactPos, 15);
        if (world.targetsDestroyed >= world.targets.length) {
          missionBanner.classList.remove('hidden');
        }
      },
    );
    drone.root.updateMatrixWorld(true);
    drone.root.visible = cameraMode !== 'fpv';
    world.update(dt, elapsed);

    const fwd = new THREE.Vector3(-Math.sin(drone.yaw), 0, -Math.cos(drone.yaw));
    const targetFov = input.mode === 'turbo' ? 78 : 66 + Math.min(8, drone.speed * 0.14);
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 6));
    camera.updateProjectionMatrix();

    if (cameraMode === 'fpv' && !vr.enabled) {
      drone.fpvAnchor.getWorldPosition(fpvWorldPos);
      drone.fpvAnchor.getWorldQuaternion(fpvWorldQuat);
      camera.position.copy(fpvWorldPos);
      camera.quaternion.copy(fpvWorldQuat);
    } else {
      const dist = cameraMode === 'cinematic' ? 8.2 : 5.4;
      const height = cameraMode === 'cinematic' ? 2.6 : 1.95;
      const desiredPos = drone.position
        .clone()
        .addScaledVector(fwd, -dist - drone.cameraRecoil * 1.4)
        .add(new THREE.Vector3(0, height, 0));

      camPos.lerp(desiredPos, Math.min(1, dt * 7.5));
      const lookTarget = drone.position.clone().addScaledVector(fwd, 12.0).add(new THREE.Vector3(0, 0.25, 0));
      camLookAt.lerp(lookTarget, Math.min(1, dt * 9.5));

      camera.position.copy(camPos);
      camera.lookAt(camLookAt);
    }

    updateTargetLock(fwd.clone().normalize(), drone.position);

    if (vr.enabled) vr.renderStereo(renderer, scene, camera);
    else renderer.render(scene, camera);

    const thrNorm = Math.min(1.25, 0.24 + drone.speed / 65 + Math.max(0, input.liftY) * 0.28);
    droneAudio.updateFlightAudio(thrNorm, Math.min(1, drone.speed / 85), input.mode === 'turbo');

    if (!vr.enabled) {
      modePill.className = `glass-pill mode-${input.mode}`;
      modeLabel.textContent = input.mode === 'turbo' ? 'TURBO' : input.mode === 'hover' ? 'BRAKE' : input.mode === 'cruise' ? 'FLY' : 'READY';
      targetsCounter.textContent = `${world.targetsDestroyed}/${world.targets.length}`;
      missilePips.forEach((pip, idx) => pip.classList.toggle('ready', idx < drone.missilesAvailable));
      teleSpeed.textContent = String(Math.round(drone.speed * 3.6));
      teleAlt.textContent = String(Math.round(drone.position.y));
    }
  }

  requestAnimationFrame(animate);
}

main();

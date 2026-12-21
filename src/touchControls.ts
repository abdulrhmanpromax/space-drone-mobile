export interface TouchControlState {
  forward: number;
  steerX: number;
  liftY: number;
  turbo: boolean;
  brake: boolean;
  firePressed: boolean;
}

/**
 * Multi-touch mobile game controls:
 * - Left Virtual Thumbstick: Forward/Back + Turn Left/Right (smooth radial deadzone)
 * - Right Action Cluster: Climb ▲ / Dive ▼, Turbo ⚡, Brake ■, Fire Missile 🚀
 */
export class MobileTouchControls {
  private readonly stickBase: HTMLElement;
  private readonly stickThumb: HTMLElement;
  private stickPointerId: number | null = null;
  private stickCenterX = 0;
  private stickCenterY = 0;
  private maxRadius = 46;

  public forward = 0;
  public steerX = 0;
  public climbHeld = false;
  public diveHeld = false;
  public turboHeld = false;
  public brakeHeld = false;
  private fireQueued = false;

  constructor() {
    this.stickBase = document.getElementById('touch-stick-base')!;
    this.stickThumb = document.getElementById('touch-stick-thumb')!;

    this.bindStick();
    this.bindHoldButton('btn-touch-up', (v) => (this.climbHeld = v));
    this.bindHoldButton('btn-touch-down', (v) => (this.diveHeld = v));
    this.bindHoldButton('btn-touch-turbo', (v) => (this.turboHeld = v));
    this.bindHoldButton('btn-touch-brake', (v) => (this.brakeHeld = v));

    const fireBtn = document.getElementById('btn-touch-fire');
    if (fireBtn) {
      const triggerFire = (e: Event) => {
        e.preventDefault();
        this.fireQueued = true;
        fireBtn.classList.add('pressed');
      };
      const clearFire = () => fireBtn.classList.remove('pressed');
      fireBtn.addEventListener('pointerdown', triggerFire);
      fireBtn.addEventListener('touchstart', triggerFire, { passive: false });
      fireBtn.addEventListener('pointerup', clearFire);
      fireBtn.addEventListener('pointercancel', clearFire);
      fireBtn.addEventListener('pointerleave', clearFire);
      fireBtn.addEventListener('touchend', clearFire);
    }
  }

  private bindHoldButton(id: string, setter: (active: boolean) => void): void {
    const el = document.getElementById(id);
    if (!el) return;
    const on = (e: Event) => {
      e.preventDefault();
      setter(true);
      el.classList.add('pressed');
    };
    const off = () => {
      setter(false);
      el.classList.remove('pressed');
    };
    el.addEventListener('pointerdown', on);
    el.addEventListener('touchstart', on, { passive: false });
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
    el.addEventListener('touchend', off);
    el.addEventListener('touchcancel', off);
  }

  private bindStick(): void {
    this.stickBase.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.stickPointerId !== null) return;
      this.stickPointerId = e.pointerId;
      try {
        this.stickBase.setPointerCapture(e.pointerId);
      } catch {
        // Ignore on WebViews that restrict pointer capture
      }
      const rect = this.stickBase.getBoundingClientRect();
      this.stickCenterX = rect.left + rect.width / 2;
      this.stickCenterY = rect.top + rect.height / 2;
      this.maxRadius = rect.width * 0.36;
      this.updateStick(e.clientX, e.clientY);
    });

    this.stickBase.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();
      this.updateStick(e.clientX, e.clientY);
    });

    const release = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      this.stickPointerId = null;
      this.forward = 0;
      this.steerX = 0;
      this.stickThumb.style.transform = 'translate(0px, 0px)';
    };
    this.stickBase.addEventListener('pointerup', release);
    this.stickBase.addEventListener('pointercancel', release);
  }

  private updateStick(clientX: number, clientY: number): void {
    let dx = clientX - this.stickCenterX;
    let dy = clientY - this.stickCenterY;
    const dist = Math.hypot(dx, dy);
    if (dist > this.maxRadius) {
      dx = (dx / dist) * this.maxRadius;
      dy = (dy / dist) * this.maxRadius;
    }

    this.stickThumb.style.transform = `translate(${dx}px, ${dy}px)`;

    const nx = dx / this.maxRadius;
    const ny = dy / this.maxRadius;
    const mag = Math.hypot(nx, ny);
    const dead = 0.12;
    if (mag <= dead) {
      this.steerX = 0;
      this.forward = 0;
    } else {
      const scaled = (Math.min(1, mag) - dead) / (1 - dead);
      const curved = Math.pow(scaled, 1.25) / mag;
      this.steerX = nx * curved;
      this.forward = -ny * curved;
    }
  }

  public poll(): TouchControlState {
    const firePressed = this.fireQueued;
    this.fireQueued = false;

    let liftY = 0;
    if (this.climbHeld) liftY += 1;
    if (this.diveHeld) liftY -= 1;

    return {
      forward: this.turboHeld ? Math.max(1.2, this.forward) : this.forward,
      steerX: this.steerX,
      liftY,
      turbo: this.turboHeld,
      brake: this.brakeHeld,
      firePressed,
    };
  }
}

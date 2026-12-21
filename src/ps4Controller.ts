export interface PS4State {
  connected: boolean;
  name: string;
  /** Left stick [-1..1] after tare + radial deadzone */
  lx: number;
  ly: number;
  /** Right stick [-1..1] after tare + radial deadzone */
  rx: number;
  ry: number;
  /** Analog trigger values [0..1] */
  l2: number;
  r2: number;
  /** Action states */
  forward: number;
  steerX: number;
  liftY: number;
  turbo: boolean;
  brake: boolean;
  firePressed: boolean;
  cameraPressed: boolean;
  resetPressed: boolean;
  calibratePressed: boolean;
}

/**
 * Dedicated PS4 DualShock 4 Bluetooth Gamepad driver for macOS browsers.
 * Fixes common analog stick drift/off-center issues with:
 * 1. Automatic resting-offset tare on connect + manual recalibration (OPTIONS / K).
 * 2. True 2D circular radial deadzone (0.14) with smooth cubic precision curve.
 * 3. Unified handling for both 'standard' and raw macOS HID DualShock 4 mappings.
 */
export class PS4ControllerManager {
  private tare: [number, number, number, number] = [0, 0, 0, 0];
  private hasAutoTared = false;
  private prevButtons: boolean[] = [];

  public connected = false;
  public controllerName = '';

  constructor() {
    window.addEventListener('gamepadconnected', (e) => {
      this.connected = true;
      this.controllerName = e.gamepad.id;
      this.hasAutoTared = false;
    });
    window.addEventListener('gamepaddisconnected', () => {
      const pads = navigator.getGamepads?.() ?? [];
      const active = pads.find((p) => p && p.connected);
      this.connected = Boolean(active);
      this.controllerName = active?.id ?? '';
      if (!active) this.hasAutoTared = false;
    });
  }

  public tareSticks(): boolean {
    const pad = this.getActiveGamepad();
    if (!pad) return false;
    const raw = this.readRawSticks(pad);
    // Only tare if sticks are reasonably near neutral (< 0.42) so holding a stick doesn't break center
    for (let i = 0; i < 4; i++) {
      this.tare[i] = Math.abs(raw[i]) < 0.42 ? raw[i] : 0;
    }
    this.hasAutoTared = true;
    return true;
  }

  private getActiveGamepad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    // Prefer DualShock / Wireless Controller if multiple pads exist
    let fallback: Gamepad | null = null;
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const id = p.id.toLowerCase();
      if (id.includes('054c') || id.includes('dualshock') || id.includes('wireless controller') || id.includes('ps4')) {
        return p;
      }
      if (!fallback) fallback = p;
    }
    return fallback;
  }

  private readRawSticks(pad: Gamepad): [number, number, number, number] {
    // Standard mapping: axes[0..3] = LX, LY, RX, RY
    // Raw DualShock HID on some Safari builds can place RY at axes[5]
    const lx = pad.axes[0] ?? 0;
    const ly = pad.axes[1] ?? 0;
    const rx = pad.axes[2] ?? 0;
    const ry = pad.mapping === 'standard' ? (pad.axes[3] ?? 0) : (pad.axes[5] ?? pad.axes[3] ?? 0);
    return [lx, ly, rx, ry];
  }

  private applyRadialDeadzone(x: number, y: number, deadzone = 0.14): [number, number] {
    const mag = Math.hypot(x, y);
    if (mag <= deadzone) return [0, 0];
    const clampedMag = Math.min(1, mag);
    const norm = (clampedMag - deadzone) / (1 - deadzone);
    // Smooth precision curve: gentle near center, full power at rim
    const curved = Math.pow(norm, 1.45);
    const scale = curved / (mag || 1);
    return [x * scale, y * scale];
  }

  private isPressed(pad: Gamepad, idx: number): boolean {
    const btn = pad.buttons[idx];
    return Boolean(btn && (btn.pressed || btn.value > 0.5));
  }

  private justPressed(pad: Gamepad, idx: number): boolean {
    const cur = this.isPressed(pad, idx);
    const prev = this.prevButtons[idx] ?? false;
    return cur && !prev;
  }

  public poll(): PS4State {
    const pad = this.getActiveGamepad();
    if (!pad) {
      this.connected = false;
      this.controllerName = '';
      this.prevButtons = [];
      return {
        connected: false,
        name: '',
        lx: 0,
        ly: 0,
        rx: 0,
        ry: 0,
        l2: 0,
        r2: 0,
        forward: 0,
        steerX: 0,
        liftY: 0,
        turbo: false,
        brake: false,
        firePressed: false,
        cameraPressed: false,
        resetPressed: false,
        calibratePressed: false,
      };
    }

    this.connected = true;
    this.controllerName = pad.id;

    if (!this.hasAutoTared) {
      this.tareSticks();
    }

    const raw = this.readRawSticks(pad);
    const [lx, ly] = this.applyRadialDeadzone(raw[0] - this.tare[0], raw[1] - this.tare[1], 0.14);
    const [rx, ry] = this.applyRadialDeadzone(raw[2] - this.tare[2], raw[3] - this.tare[3], 0.14);

    // L2 / R2 analog triggers (standard buttons 6/7, or fallback axis 3/4 in non-standard HID)
    let l2 = pad.buttons[6]?.value ?? 0;
    let r2 = pad.buttons[7]?.value ?? 0;
    if (pad.mapping !== 'standard' && pad.axes.length >= 5) {
      if (l2 === 0 && pad.axes[3] !== undefined) l2 = Math.max(0, (pad.axes[3] + 1) * 0.5);
      if (r2 === 0 && pad.axes[4] !== undefined) r2 = Math.max(0, (pad.axes[4] + 1) * 0.5);
    }

    const l1 = this.isPressed(pad, 4);
    const r1 = this.isPressed(pad, 5);
    const cross = this.isPressed(pad, 0);
    const circle = this.isPressed(pad, 1);
    const square = this.isPressed(pad, 2);
    const triangle = this.isPressed(pad, 3);

    // Calibrate button: OPTIONS (9) or PS / Touchpad (16/17)
    const calibratePressed = this.justPressed(pad, 9) || this.justPressed(pad, 17);
    if (calibratePressed) {
      this.tareSticks();
    }

    const firePressed = this.justPressed(pad, 0) || this.justPressed(pad, 5); // Cross or R1
    const cameraPressed = this.justPressed(pad, 1); // Circle
    const resetPressed = this.justPressed(pad, 8) || this.justPressed(pad, 13); // Share or D-Pad Down

    // Intuitive Dual-Stick Flight:
    // Left Stick Y = Forward/Back (-ly), Left Stick X + Right Stick X = Smooth Turn
    // Right Stick Y (-ry) OR L1(+)/L2(-) = Climb/Descend
    // R2 Trigger (>0.2) or Triangle = Turbo Boost
    const turbo = r2 > 0.25 || triangle;
    const brake = square;

    let forward = -ly;
    if (turbo && forward >= 0) {
      forward = Math.max(forward, 0.7 + r2 * 0.8);
    }

    const steerX = Math.max(-1, Math.min(1, lx + rx * 0.75));
    let liftY = -ry;
    if (l1) liftY = Math.max(liftY, 0.85);
    if (l2 > 0.2 && !square) liftY = Math.min(liftY, -l2 * 0.85);

    // Save button snapshot for rising-edge detection next frame
    this.prevButtons = pad.buttons.map((b) => Boolean(b && (b.pressed || b.value > 0.5)));
    void circle;
    void r1;
    void cross;

    return {
      connected: true,
      name: pad.id,
      lx,
      ly,
      rx,
      ry,
      l2,
      r2,
      forward,
      steerX,
      liftY,
      turbo,
      brake,
      firePressed,
      cameraPressed,
      resetPressed,
      calibratePressed,
    };
  }
}

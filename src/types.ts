export type FlightMode = 'cruise' | 'hover' | 'turbo' | 'standby';

export type CameraMode = 'chase' | 'fpv' | 'cinematic';

export interface TargetInfo {
  id: string;
  label: string;
  position: { x: number; y: number; z: number };
  destroyed: boolean;
}

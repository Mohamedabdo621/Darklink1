export type CameraFacing = 'back' | 'front';
export type CameraFlash = 'off' | 'auto' | 'on';
export interface CapturedPhoto { uri: string; width: number; height: number }
export interface CameraPreviewHandle {
  takePhoto: () => Promise<CapturedPhoto | null>;
  focus: (x: number, y: number) => void;
}
export interface CameraPreviewProps {
  facing: CameraFacing;
  flash: CameraFlash;
  retryKey: number;
  onReady: () => void;
  onError: (message: string) => void;
}
export interface CameraPermissionState {
  granted: boolean;
  canAskAgain: boolean;
  requestPermission: () => Promise<boolean>;
}

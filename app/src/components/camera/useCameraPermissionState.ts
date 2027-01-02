import { useCameraPermission } from 'react-native-vision-camera';
import type { CameraPermissionState } from './types';
export function useCameraPermissionState(): CameraPermissionState {
  const permission = useCameraPermission();
  return {
    granted: permission.hasPermission,
    canAskAgain: permission.canRequestPermission,
    requestPermission: permission.requestPermission,
  };
}

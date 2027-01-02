import { useCameraPermissions } from 'expo-camera';
import type { CameraPermissionState } from './types';
export function useCameraPermissionState(): CameraPermissionState {
  const [permission, request] = useCameraPermissions();
  return {
    granted: !!permission?.granted,
    canAskAgain: permission?.canAskAgain ?? true,
    requestPermission: async () => (await request()).granted,
  };
}

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { StyleSheet } from 'react-native';
import {
  Camera,
  useCameraDevice,
  usePhotoOutput,
  type CameraRef,
} from 'react-native-vision-camera';
import type { CameraPreviewHandle, CameraPreviewProps } from './types';

/** VisionCamera native preview — photo only, no video output is attached. */
export const CameraPreview = forwardRef<CameraPreviewHandle, CameraPreviewProps>(
  function CameraPreview({ facing, flash, retryKey, onReady, onError }, ref) {
    const device = useCameraDevice(facing);
    const photoOutput = usePhotoOutput({
      containerFormat: 'jpeg',
      quality: 0.95,
      qualityPrioritization: 'quality',
    });
    const cameraRef = useRef<CameraRef>(null);
    const outputs = useMemo(() => [photoOutput], [photoOutput]);

    useEffect(() => {
      if (!device) {
        const id = setTimeout(() => onError('no-camera-device'), 2500);
        return () => clearTimeout(id);
      }
    }, [device, facing, retryKey, onError]);

    useImperativeHandle(ref, () => ({
      takePhoto: async () => {
        const photo = await photoOutput.capturePhotoToFile(
          { flashMode: device?.hasFlash ? flash : 'off', enableShutterSound: true },
          {},
        );
        return {
          uri: photo.filePath.startsWith('file://') ? photo.filePath : `file://${photo.filePath}`,
          width: photo.width,
          height: photo.height,
        };
      },
      focus: (x, y) => {
        cameraRef.current?.focusTo({ x, y }).catch(() => {});
      },
    }), [device?.hasFlash, flash, photoOutput]);

    if (!device) return null;
    return (
      <Camera
        key={`${facing}-${retryKey}`}
        ref={cameraRef}
        style={styles.camera}
        device={device}
        outputs={outputs}
        isActive
        resizeMode="cover"
        enableNativeZoomGesture
        onPreviewStarted={onReady}
        onStarted={onReady}
        onError={(error) => onError(error.message)}
      />
    );
  },
);
const styles = StyleSheet.create({ camera: { flex: 1 } });

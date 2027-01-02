import React, { forwardRef, useImperativeHandle, useRef } from 'react';
import { StyleSheet } from 'react-native';
import { CameraView } from 'expo-camera';
import type { CameraPreviewHandle, CameraPreviewProps } from './types';

/** Web fallback only; Android/iOS use VisionCamera. */
export const CameraPreview = forwardRef<CameraPreviewHandle, CameraPreviewProps>(
  function CameraPreview({ facing, flash, retryKey, onReady, onError }, ref) {
    const cameraRef = useRef<CameraView>(null);
    useImperativeHandle(ref, () => ({
      takePhoto: async () => {
        const photo = await cameraRef.current?.takePictureAsync({ quality: 0.95, exif: false });
        return photo ? { uri: photo.uri, width: photo.width, height: photo.height } : null;
      },
      focus: () => {},
    }), []);
    return (
      <CameraView
        key={retryKey}
        ref={cameraRef}
        style={styles.camera}
        facing={facing}
        flash={flash}
        onCameraReady={onReady}
        onMountError={(event) => onError(event.message)}
      />
    );
  },
);
const styles = StyleSheet.create({ camera: { flex: 1 } });

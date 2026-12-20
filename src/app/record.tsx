// iOS/Android recording with the phone camera.
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Body, Button, Segmented } from '@/components/ui';
import { setPending } from '@/state/pending';
import { useSetup } from '@/state/setup';
import { C } from '@/theme';

type Phase = 'idle' | 'countdown' | 'recording' | 'saving';

export default function Record() {
  const [permission, requestPermission] = useCameraPermissions();
  const [setup] = useSetup();
  const cam = useRef<CameraView>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [count, setCount] = useState(0);
  const [delay, setDelay] = useState<'3' | '5' | '10'>('5');
  const [length, setLength] = useState<'6' | '10' | '20'>('10');
  const [ready, setReady] = useState(false);
  const insets = useSafeAreaInsets();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  if (!permission) return <View style={styles.fill} />;
  if (!permission.granted) {
    return (
      <View style={[styles.fill, styles.center, { padding: 24, gap: 16 }]}>
        <Body>Swing Corrector needs your camera to record swings. Videos stay on your phone.</Body>
        <Button label="Allow camera" onPress={requestPermission} />
        <Button label="Back" kind="secondary" onPress={() => router.back()} />
      </View>
    );
  }

  const record = async () => {
    if (!cam.current) return;
    setPhase('recording');
    let left = Number(length);
    setCount(left);
    timer.current = setInterval(() => {
      left -= 1;
      setCount(left);
      if (left <= 0) {
        if (timer.current) clearInterval(timer.current);
        cam.current?.stopRecording();
      }
    }, 1000);
    try {
      const res = await cam.current.recordAsync({ maxDuration: Number(length) + 1 });
      if (timer.current) clearInterval(timer.current);
      if (!res?.uri) {
        setPhase('idle');
        return;
      }
      setPhase('saving');
      setPending({ input: { uri: res.uri, mime: 'video/mp4' }, setup });
      router.replace('/process');
    } catch {
      setPhase('idle');
    }
  };

  const start = () => {
    let left = Number(delay);
    setCount(left);
    setPhase('countdown');
    timer.current = setInterval(() => {
      left -= 1;
      setCount(left);
      if (left <= 0) {
        if (timer.current) clearInterval(timer.current);
        record();
      }
    }, 1000);
  };

  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    if (phase === 'recording') cam.current?.stopRecording();
    else setPhase('idle');
  };

  return (
    <View style={styles.fill}>
      <CameraView
        ref={cam}
        style={StyleSheet.absoluteFill}
        facing="back"
        mode="video"
        mute
        videoQuality="1080p"
        onCameraReady={() => setReady(true)}
      />
      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => (phase === 'idle' ? router.back() : stop())} style={styles.close}>
          <Text style={styles.closeText}>{phase === 'idle' ? 'Close' : 'Cancel'}</Text>
        </Pressable>
        <Text style={styles.hint}>
          {setup.view === 'face-on' ? 'Face-on: square to your chest, hip height' : 'Down the line: behind you, pointed at the target'}
        </Text>
      </View>

      {(phase === 'countdown' || phase === 'recording') && (
        <View style={[styles.center, StyleSheet.absoluteFill]} pointerEvents="none">
          <Text style={[styles.count, phase === 'recording' && { color: C.bad, fontSize: 40 }]}>
            {phase === 'recording' ? `● REC ${count}s` : count}
          </Text>
        </View>
      )}

      <View style={[styles.bottom, { paddingBottom: insets.bottom + 16 }]}>
        {phase === 'idle' && (
          <>
            <View style={styles.optRow}>
              <Text style={styles.optLabel}>Delay</Text>
              <Segmented value={delay} onChange={setDelay} options={[{ value: '3', label: '3s' }, { value: '5', label: '5s' }, { value: '10', label: '10s' }]} />
            </View>
            <View style={styles.optRow}>
              <Text style={styles.optLabel}>Length</Text>
              <Segmented value={length} onChange={setLength} options={[{ value: '6', label: '6s' }, { value: '10', label: '10s' }, { value: '20', label: '20s' }]} />
            </View>
          </>
        )}
        <Pressable
          disabled={!ready || phase === 'saving'}
          onPress={phase === 'idle' ? start : stop}
          style={[styles.shutter, phase !== 'idle' && styles.shutterOn]}>
          <View style={[styles.shutterInner, phase !== 'idle' && styles.shutterInnerOn]} />
        </Pressable>
        <Text style={styles.hintSmall}>
          {phase === 'idle' ? 'Press, walk to the ball, and swing when recording starts. Several swings in one recording are split up for you.' : ''}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
  center: { alignItems: 'center', justifyContent: 'center' },
  top: { position: 'absolute', left: 0, right: 0, top: 0, paddingHorizontal: 16, gap: 8 },
  close: { alignSelf: 'flex-start', backgroundColor: '#0008', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  closeText: { color: '#fff', fontWeight: '700' },
  hint: { color: '#fff', backgroundColor: '#0008', padding: 8, borderRadius: 8, alignSelf: 'flex-start' },
  hintSmall: { color: '#fffc', textAlign: 'center', fontSize: 13, paddingHorizontal: 24 },
  count: { color: '#fff', fontSize: 120, fontWeight: '900', textShadowColor: '#000', textShadowRadius: 12 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', gap: 12, backgroundColor: '#0006', paddingTop: 12 },
  optRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  optLabel: { color: '#fff', fontWeight: '700', width: 52 },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterOn: { borderColor: C.bad },
  shutterInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: C.bad },
  shutterInnerOn: { width: 30, height: 30, borderRadius: 6 },
});

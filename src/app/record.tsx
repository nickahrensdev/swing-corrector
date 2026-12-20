// iOS/Android recording with the phone camera.
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAnalyzer } from '@/components/AnalyzerHost';
import { formatTime, LastSwing, SessionStats } from '@/components/SessionStats';
import { Body, Button, Segmented } from '@/components/ui';
import { setPending } from '@/state/pending';
import { addSessionPiece, SESSION_PIECE_SECONDS, startSession, stopSessionRecording } from '@/state/session';
import { useSetup } from '@/state/setup';
import { C } from '@/theme';

type Phase = 'idle' | 'countdown' | 'recording' | 'saving';
type Length = '10' | '20' | 'session';

export default function Record() {
  useKeepAwake();
  const [permission, requestPermission] = useCameraPermissions();
  const [setup] = useSetup();
  const analyzer = useAnalyzer();
  const cam = useRef<CameraView>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [count, setCount] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [delay, setDelay] = useState<'3' | '5' | '10'>('5');
  const [length, setLength] = useState<Length>('session');
  const [ready, setReady] = useState(false);
  const insets = useSafeAreaInsets();
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopping = useRef(false);

  useEffect(
    () => () => {
      if (timer.current) clearInterval(timer.current);
    },
    [],
  );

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

  const session = length === 'session';

  const recordClip = async () => {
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
      if (!res?.uri || stopping.current) {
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

  // Records back-to-back pieces until stopped; each piece is analyzed in the background.
  const recordSession = async () => {
    startSession(analyzer, setup);
    setPhase('recording');
    const began = Date.now();
    timer.current = setInterval(() => setElapsed(Math.round((Date.now() - began) / 1000)), 1000);
    while (!stopping.current && cam.current) {
      try {
        const res = await cam.current.recordAsync({ maxDuration: SESSION_PIECE_SECONDS });
        if (res?.uri) addSessionPiece({ uri: res.uri, mime: 'video/mp4' });
      } catch {
        break;
      }
    }
    if (timer.current) clearInterval(timer.current);
    stopSessionRecording();
    router.replace('/');
  };

  const start = () => {
    stopping.current = false;
    let left = Number(delay);
    setCount(left);
    setPhase('countdown');
    timer.current = setInterval(() => {
      left -= 1;
      setCount(left);
      if (left <= 0) {
        if (timer.current) clearInterval(timer.current);
        if (session) recordSession();
        else recordClip();
      }
    }, 1000);
  };

  const stop = () => {
    if (phase === 'countdown') {
      if (timer.current) clearInterval(timer.current);
      setPhase('idle');
      return;
    }
    stopping.current = session;
    cam.current?.stopRecording();
  };

  return (
    <View style={styles.fill}>
      <CameraView
        ref={cam}
        style={StyleSheet.absoluteFill}
        facing="back"
        mode="video"
        mute
        videoQuality={session ? '720p' : '1080p'}
        onCameraReady={() => setReady(true)}
      />
      <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => (phase === 'idle' ? router.back() : stop())} style={styles.close}>
          <Text style={styles.closeText}>{phase === 'idle' ? 'Close' : session && phase === 'recording' ? 'End session' : 'Cancel'}</Text>
        </Pressable>
        <Text style={styles.hint}>
          {setup.view === 'face-on' ? 'Face-on: square to your chest, hip height' : 'Down the line: behind you, pointed at the target'}
        </Text>
      </View>

      {phase === 'countdown' && (
        <View style={[styles.center, StyleSheet.absoluteFill]} pointerEvents="none">
          <Text style={styles.count}>{count}</Text>
        </View>
      )}
      {phase === 'recording' && !session && (
        <View style={[styles.center, StyleSheet.absoluteFill]} pointerEvents="none">
          <Text style={[styles.count, { color: C.bad, fontSize: 40 }]}>● REC {count}s</Text>
        </View>
      )}
      {phase === 'recording' && session && (
        <View style={styles.sessionTag} pointerEvents="none">
          <Text style={styles.rec}>● {formatTime(elapsed)}</Text>
          <SessionStats compact />
        </View>
      )}
      {phase === 'recording' && session && (
        <View style={styles.lastWrap} pointerEvents="none">
          <LastSwing />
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
              <Segmented<Length>
                value={length}
                onChange={setLength}
                options={[
                  { value: 'session', label: 'Whole session' },
                  { value: '10', label: '10s' },
                  { value: '20', label: '20s' },
                ]}
              />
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
          {phase !== 'idle'
            ? session
              ? 'Keep hitting. Each swing is cut out and analyzed while you practice. Press stop when you are done.'
              : ''
            : session
              ? 'Leave the phone recording for your whole session. Each swing is found, cut out and analyzed on its own.'
              : 'Press, walk to the ball, and swing when recording starts.'}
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
  sessionTag: { position: 'absolute', right: 16, top: 120, backgroundColor: '#000a', padding: 10, borderRadius: 10, gap: 4, alignItems: 'flex-end' },
  lastWrap: { position: 'absolute', left: 16, top: 200 },
  rec: { color: C.bad, fontWeight: '900', fontSize: 22, fontVariant: ['tabular-nums'] },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', gap: 12, backgroundColor: '#0006', paddingTop: 12 },
  optRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  optLabel: { color: '#fff', fontWeight: '700', width: 52 },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterOn: { borderColor: C.bad },
  shutterInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: C.bad },
  shutterInnerOn: { width: 30, height: 30, borderRadius: 6 },
});

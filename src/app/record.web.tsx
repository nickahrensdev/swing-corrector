// Web recording with the browser camera (MediaRecorder).
import { useKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useAnalyzer } from '@/components/AnalyzerHost';
import { formatTime, LastSwing, SessionStats } from '@/components/SessionStats';
import { Body, Button, Segmented } from '@/components/ui';
import { setPending } from '@/state/pending';
import { addSessionPiece, SESSION_PIECE_SECONDS, startSession, stopSessionRecording } from '@/state/session';
import { useSetup } from '@/state/setup';
import { C } from '@/theme';

type Phase = 'idle' | 'countdown' | 'recording';
type Length = '10' | '20' | 'session';

function pickMime() {
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return types.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t)) ?? '';
}

export default function RecordWeb() {
  useKeepAwake();
  const [setup] = useSetup();
  const analyzer = useAnalyzer();
  const [elapsed, setElapsed] = useState(0);
  const stopping = useRef(false);
  const pieceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const [error, setError] = useState<string | null>(() =>
    typeof navigator !== 'undefined' && !navigator.mediaDevices ? 'This browser cannot record video. Choose a video instead.' : null,
  );
  const [phase, setPhase] = useState<Phase>('idle');
  const [count, setCount] = useState(0);
  const [delay, setDelay] = useState<'3' | '5' | '10'>('5');
  const [length, setLength] = useState<Length>('session');
  const session = length === 'session';
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');

  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      ?.getUserMedia({
        audio: false,
        video: { facingMode: facing, frameRate: { ideal: 60 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      })
      .then((stream) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => undefined);
        }
      })
      .catch(() => setError('The camera is not available. Allow camera access in your browser, or choose a video instead.'));
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (timer.current) clearInterval(timer.current);
      if (pieceTimer.current) clearTimeout(pieceTimer.current);
    };
  }, [facing]);

  const record = () => {
    const stream = streamRef.current;
    if (!stream) return;
    const mime = pickMime();
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 12_000_000 } : undefined);
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
    rec.onstop = () => {
      const blob = new Blob(parts, { type: rec.mimeType || 'video/webm' });
      if (blob.size === 0) return setPhase('idle');
      setPending({ input: { blob, mime: blob.type }, setup });
      router.replace('/process');
    };
    recRef.current = rec;
    rec.start(250);
    setPhase('recording');
    let left = Number(length);
    setCount(left);
    timer.current = setInterval(() => {
      left -= 1;
      setCount(left);
      if (left <= 0) {
        if (timer.current) clearInterval(timer.current);
        rec.state !== 'inactive' && rec.stop();
      }
    }, 1000);
  };

  // Records back-to-back pieces until stopped; each piece is analyzed in the background.
  const recordSession = () => {
    const stream = streamRef.current;
    if (!stream) return;
    startSession(analyzer, setup);
    setPhase('recording');
    const began = Date.now();
    timer.current = setInterval(() => setElapsed(Math.round((Date.now() - began) / 1000)), 1000);
    const mime = pickMime();
    const next = () => {
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined);
      const parts: Blob[] = [];
      rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
      rec.onstop = () => {
        const blob = new Blob(parts, { type: rec.mimeType || 'video/webm' });
        if (blob.size) addSessionPiece({ blob, mime: blob.type });
        if (stopping.current) {
          if (timer.current) clearInterval(timer.current);
          stopSessionRecording();
          router.replace('/');
        } else next();
      };
      recRef.current = rec;
      rec.start(1000);
      pieceTimer.current = setTimeout(() => rec.state !== 'inactive' && rec.stop(), SESSION_PIECE_SECONDS * 1000);
    };
    next();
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
        else record();
      }
    }, 1000);
  };

  const stop = () => {
    if (phase === 'countdown') {
      if (timer.current) clearInterval(timer.current);
      setPhase('idle');
      return;
    }
    if (!session && timer.current) clearInterval(timer.current);
    stopping.current = session;
    if (pieceTimer.current) clearTimeout(pieceTimer.current);
    if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
    else setPhase('idle');
  };

  return (
    <View style={styles.fill}>
      <video ref={videoRef} muted playsInline style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />
      <View style={styles.top}>
        <Pressable onPress={() => (phase === 'idle' ? router.back() : stop())} style={styles.close}>
          <Text style={styles.closeText}>{phase === 'idle' ? 'Close' : session && phase === 'recording' ? 'End session' : 'Cancel'}</Text>
        </Pressable>
        {phase === 'idle' && (
          <Pressable onPress={() => setFacing(facing === 'environment' ? 'user' : 'environment')} style={styles.close}>
            <Text style={styles.closeText}>Flip camera</Text>
          </Pressable>
        )}
      </View>
      {error && (
        <View style={[StyleSheet.absoluteFill, styles.center, { padding: 24, gap: 16, backgroundColor: C.bg }]}>
          <Body>{error}</Body>
          <Button label="Back" kind="secondary" onPress={() => router.back()} />
        </View>
      )}
      {(phase === 'countdown' || (phase === 'recording' && !session)) && (
        <View style={[StyleSheet.absoluteFill, styles.center]} pointerEvents="none">
          <Text style={[styles.count, phase === 'recording' && { color: C.bad, fontSize: 40 }]}>
            {phase === 'recording' ? `● REC ${count}s` : count}
          </Text>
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
      <View style={styles.bottom}>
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
        <Pressable onPress={phase === 'idle' ? start : stop} style={[styles.shutter, phase !== 'idle' && { borderColor: C.bad }]}>
          <View style={[styles.shutterInner, phase !== 'idle' && { width: 30, height: 30, borderRadius: 6 }]} />
        </Pressable>
        <Text style={styles.hintSmall}>
          {setup.view === 'face-on' ? 'Face-on: camera square to your chest at hip height.' : 'Down the line: camera behind you, pointed at the target.'}{' '}
          {session ? 'Leave it recording for your whole session. Each swing is cut out and analyzed while you practice.' : ''}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
  center: { alignItems: 'center', justifyContent: 'center' },
  top: { position: 'absolute', left: 16, right: 16, top: 16, flexDirection: 'row', justifyContent: 'space-between' },
  close: { backgroundColor: '#0008', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  closeText: { color: '#fff', fontWeight: '700' },
  count: { color: '#fff', fontSize: 120, fontWeight: '900' },
  sessionTag: { position: 'absolute', right: 16, top: 70, backgroundColor: '#000a', padding: 10, borderRadius: 10, gap: 4, alignItems: 'flex-end' },
  lastWrap: { position: 'absolute', left: 16, top: 150 },
  rec: { color: C.bad, fontWeight: '900', fontSize: 22 },
  bottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', gap: 12, backgroundColor: '#0006', padding: 16 },
  optRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  optLabel: { color: '#fff', fontWeight: '700', width: 52 },
  hintSmall: { color: '#fffc', textAlign: 'center', fontSize: 13 },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: C.bad },
});

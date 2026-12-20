import { useEvent } from 'expo';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Polyline } from 'react-native-svg';

import { poseAt } from '@/analysis/geometry';
import { SKELETON_EDGES, SKELETON_POINTS, type PhaseName, type SwingAnalysis } from '@/analysis/types';
import { C } from '@/theme';

const SPEEDS = [1, 0.5, 0.25, 0.1];
const PHASES: { key: PhaseName; label: string }[] = [
  { key: 'address', label: 'Address' },
  { key: 'top', label: 'Top' },
  { key: 'impact', label: 'Impact' },
  { key: 'finish', label: 'Finish' },
];
const LEFT_SIDE = new Set([11, 13, 15, 23, 25, 27, 29, 31]);

export function SwingPlayer({
  uri,
  analysis,
  clip,
  leadIsLeft,
}: {
  uri: string;
  analysis: SwingAnalysis;
  clip: { start: number; end: number };
  leadIsLeft: boolean;
}) {
  const player = useVideoPlayer(uri, (p) => {
    p.muted = true;
    p.loop = false;
    p.playbackRate = 0.25;
    p.preservesPitch = false;
    p.timeUpdateEventInterval = 0;
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const [t, setT] = useState(clip.start);
  const [rate, setRateState] = useState(0.25);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [layers, setLayers] = useState({ skeleton: true, hands: true, tracer: true, club: true });
  const barWidth = useRef(1);
  const start = clip.start;
  const end = clip.end;

  // Start at the beginning of this swing.
  useEffect(() => {
    const sub = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay' && player.currentTime < start) setTime(player, start);
    });
    setTime(player, start);
    return () => sub.remove();
  }, [player, start]);

  // Read the playhead every animation frame so the overlay stays in sync.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const now = player.currentTime;
      if (now >= end - 0.01 && player.playing) {
        setTime(player, start);
      }
      setT(now);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, start, end]);

  const frameStep = 1 / Math.max(1, analysis.fps);
  const seek = (time: number) => {
    player.pause();
    setTime(player, Math.max(start, Math.min(end, time)));
    setT(player.currentTime);
  };
  const setSpeed = (r: number) => {
    setRateState(r);
    setRate(player, r);
  };

  // Where the video is drawn inside the view (contentFit contain).
  const rect = useMemo(() => {
    const ar = analysis.width / analysis.height;
    if (!box.w || !box.h) return { x: 0, y: 0, w: 0, h: 0 };
    if (box.w / box.h > ar) {
      const w = box.h * ar;
      return { x: (box.w - w) / 2, y: 0, w, h: box.h };
    }
    const h = box.w / ar;
    return { x: 0, y: (box.h - h) / 2, w: box.w, h };
  }, [box, analysis.width, analysis.height]);

  const px = (x: number) => rect.x + x * rect.w;
  const py = (y: number) => rect.y + y * rect.h;
  const pose = layers.skeleton ? poseAt(analysis.frames, t) : null;
  const projected = analysis.ballDetected === false;
  const club = analysis.club && analysis.club.coverage > 0 ? analysis.club : null;
  // Shaft line: from the hands along the nearest tracked shaft direction.
  // The shaft is most reliable at address and from the top through the finish; mid-backswing it is
  // often edge-on or lost against the background, so it is not drawn there.
  const shaftShown = (time: number) => time <= analysis.phases.takeaway + 0.05 || time >= analysis.phases.top - 0.05;
  const shaftLine = (() => {
    if (!club || !layers.club || !shaftShown(t)) return null;
    const lm = poseAt(analysis.frames, t);
    if (!lm) return null;
    let best: { t: number; angle: number | null } | null = null;
    for (const f of club.frames) {
      if (f.angle === null) continue;
      if (!best || Math.abs(f.t - t) < Math.abs(best.t - t)) best = f;
    }
    if (!best || best.angle === null || Math.abs(best.t - t) > 0.05) return null;
    const hx = ((lm[15].x + lm[16].x) / 2) * analysis.width;
    const hy = ((lm[15].y + lm[16].y) / 2) * analysis.height;
    return {
      x1: hx / analysis.width,
      y1: hy / analysis.height,
      x2: (hx + Math.cos(best.angle) * club.lengthPx) / analysis.width,
      y2: (hy + Math.sin(best.angle) * club.lengthPx) / analysis.height,
    };
  })();
  const headTrail = club && layers.club ? club.head.filter((p) => p.t <= t && p.t >= analysis.phases.top - 0.05) : [];
  const handTrail = layers.hands ? analysis.handPath.filter((p) => p.t <= t) : [];
  const impact = analysis.phases.impact;
  // Compress the whole modeled flight into the time left in the clip after impact.
  const flightShown = (() => {
    if (!layers.tracer || t < impact || !analysis.tracer.length) return [];
    const span = Math.max(0.3, end - impact - 0.15);
    const k = Math.min(1, (t - impact) / span);
    const n = Math.max(2, Math.ceil(analysis.tracer.length * k));
    return analysis.tracer.slice(0, n);
  })();

  const onBar = (e: GestureResponderEvent) => {
    const f = Math.max(0, Math.min(1, e.nativeEvent.locationX / barWidth.current));
    seek(start + f * (end - start));
  };

  return (
    <View style={{ gap: 10 }}>
      <View
        style={[styles.stage, { aspectRatio: analysis.width / analysis.height }]}
        onLayout={(e: LayoutChangeEvent) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
        {/* A <video> on the web ignores left/right/top/bottom, so give it an explicit size or it shows at its own pixel size. */}
        {/* playsInline keeps an iPhone from opening its own full-screen player, which hides the overlay. */}
        <VideoView player={player} style={styles.video} contentFit="contain" nativeControls={false} playsInline />
        <Svg style={StyleSheet.absoluteFill} width={box.w} height={box.h} pointerEvents="none">
          {handTrail.length > 1 && (
            <Polyline
              points={handTrail.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')}
              stroke={C.hand}
              strokeWidth={3}
              strokeOpacity={0.9}
              fill="none"
              strokeLinejoin="round"
            />
          )}
          {flightShown.length > 1 && (
            <>
              <Polyline
                points={flightShown.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')}
                stroke={C.tracer}
                strokeWidth={7}
                strokeOpacity={0.25}
                fill="none"
                strokeLinecap="round"
              />
              <Polyline
                points={flightShown.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')}
                stroke={C.tracer}
                strokeWidth={3}
                strokeDasharray={projected ? '8 6' : undefined}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}
          {headTrail.length > 1 && (
            <Polyline
              points={headTrail.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')}
              stroke="#E879F9"
              strokeWidth={2}
              strokeOpacity={0.9}
              fill="none"
            />
          )}
          {shaftLine && (
            <Line
              x1={px(shaftLine.x1)}
              y1={py(shaftLine.y1)}
              x2={px(shaftLine.x2)}
              y2={py(shaftLine.y2)}
              stroke="#E879F9"
              strokeWidth={4}
              strokeLinecap="round"
            />
          )}
          {pose &&
            SKELETON_EDGES.map(([a, b]) => {
              const p = pose[a];
              const q = pose[b];
              if (!p || !q || p.v < 0.3 || q.v < 0.3) return null;
              const lead = LEFT_SIDE.has(a) === leadIsLeft && LEFT_SIDE.has(b) === leadIsLeft;
              const both = LEFT_SIDE.has(a) !== LEFT_SIDE.has(b);
              return (
                <Line
                  key={`${a}-${b}`}
                  x1={px(p.x)}
                  y1={py(p.y)}
                  x2={px(q.x)}
                  y2={py(q.y)}
                  stroke={both ? '#FFFFFF' : lead ? C.lead : C.trail}
                  strokeWidth={3}
                  strokeLinecap="round"
                />
              );
            })}
          {pose &&
            SKELETON_POINTS.map((i) => {
              const p = pose[i];
              if (!p || p.v < 0.3) return null;
              return <Circle key={i} cx={px(p.x)} cy={py(p.y)} r={i === 0 ? 6 : 4} fill="#FFFFFF" stroke="#000" strokeWidth={1} />;
            })}
        </Svg>
        <View style={styles.timeTag} pointerEvents="none">
          <Text style={styles.timeText}>
            {(t - start).toFixed(2)}s · {rate === 1 ? '1×' : `${rate}×`}
          </Text>
        </View>
      </View>

      <View
        style={styles.bar}
        onLayout={(e) => (barWidth.current = e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={onBar}
        onResponderMove={onBar}>
        <View style={[styles.barFill, { width: `${((t - start) / Math.max(0.01, end - start)) * 100}%` }]} />
        {PHASES.map((ph) => (
          <View
            key={ph.key}
            pointerEvents="none"
            style={[styles.tick, { left: `${((analysis.phases[ph.key] - start) / Math.max(0.01, end - start)) * 100}%` }]}
          />
        ))}
      </View>

      <View style={styles.row}>
        <Ctl label="◀︎ Frame" onPress={() => seek(t - frameStep)} />
        <Ctl label={isPlaying ? 'Pause' : 'Play'} primary onPress={() => (isPlaying ? player.pause() : player.play())} />
        <Ctl label="Frame ▶︎" onPress={() => seek(t + frameStep)} />
      </View>
      <View style={styles.row}>
        {SPEEDS.map((s) => (
          <Ctl key={s} label={s === 1 ? '1×' : `${s}×`} on={rate === s} onPress={() => setSpeed(s)} />
        ))}
      </View>
      <View style={styles.row}>
        {PHASES.map((ph) => (
          <Ctl key={ph.key} label={ph.label} onPress={() => seek(analysis.phases[ph.key])} />
        ))}
      </View>
      <View style={styles.row}>
        <Ctl label="Skeleton" on={layers.skeleton} onPress={() => setLayers({ ...layers, skeleton: !layers.skeleton })} />
        <Ctl label="Hand path" on={layers.hands} onPress={() => setLayers({ ...layers, hands: !layers.hands })} />
        {club && <Ctl label="Club" on={layers.club} onPress={() => setLayers({ ...layers, club: !layers.club })} />}
        {analysis.tracer.length > 0 && (
          <Ctl label={projected ? 'Projected tracer' : 'Tracer'} on={layers.tracer} onPress={() => setLayers({ ...layers, tracer: !layers.tracer })} />
        )}
      </View>
    </View>
  );
}

// Player setters live outside the component so the React Compiler does not treat them as render-time mutations.
function setTime(p: VideoPlayer, time: number) {
  p.currentTime = time;
}
function setRate(p: VideoPlayer, r: number) {
  p.playbackRate = r;
}

function Ctl({ label, onPress, on, primary }: { label: string; onPress: () => void; on?: boolean; primary?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.ctl,
        on && styles.ctlOn,
        primary && styles.ctlPrimary,
        pressed && { opacity: 0.7 },
      ]}>
      <Text style={[styles.ctlText, primary && { color: '#05210F' }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stage: { width: '100%', maxHeight: 620, backgroundColor: '#000', borderRadius: 16, overflow: 'hidden' },
  video: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  timeTag: { position: 'absolute', right: 10, top: 10, backgroundColor: '#000a', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  timeText: { color: '#fff', fontVariant: ['tabular-nums'], fontWeight: '700' },
  bar: { height: 28, borderRadius: 8, backgroundColor: C.cardAlt, overflow: 'hidden', justifyContent: 'center' },
  barFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: C.accentDim },
  tick: { position: 'absolute', top: 4, bottom: 4, width: 2, backgroundColor: C.tracer },
  row: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  ctl: {
    flexGrow: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: C.cardAlt,
    borderWidth: 1,
    borderColor: C.border,
    alignItems: 'center',
  },
  ctlOn: { backgroundColor: C.accentDim, borderColor: C.accent },
  ctlPrimary: { backgroundColor: C.accent, borderColor: C.accent },
  ctlText: { color: C.text, fontWeight: '700' },
});

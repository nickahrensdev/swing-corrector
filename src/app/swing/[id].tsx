import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { club } from '@/analysis/clubs';
import { analyzeRecord } from '@/analysis/pipeline';
import type { SwingAnalysis, SwingRecord } from '@/analysis/types';
import { useAnalyzer } from '@/components/AnalyzerHost';
import { FlightChart } from '@/components/FlightChart';
import { MetricGrid } from '@/components/Metrics';
import { SwingPlayer } from '@/components/SwingPlayer';
import { Body, Button, Card, H2, Label, Progress } from '@/components/ui';
import * as store from '@/storage/storage';
import { C, maxWidth } from '@/theme';

export default function SwingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const client = useAnalyzer();
  const [rec, setRec] = useState<SwingRecord | null>(null);
  const [analysis, setAnalysis] = useState<SwingAnalysis | null>(null);
  const [uri, setUri] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ text: string; p?: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [siblings, setSiblings] = useState<{ prev?: string; next?: string }>({});

  useEffect(() => {
    let alive = true;
    (async () => {
      const r = await store.getSwing(id);
      if (!alive) return;
      if (!r) return setMissing(true);
      setRec(r);
      if (r.sessionId) {
        const same = (await store.listSwings()).filter((x) => x.sessionId === r.sessionId).sort((a, b) => a.createdAt - b.createdAt);
        const i = same.findIndex((x) => x.id === r.id);
        if (alive) setSiblings({ prev: same[i - 1]?.id, next: same[i + 1]?.id });
      }
      try {
        const src = await store.getVideoSource(r.videoKey);
        if (alive) setUri(src.uri);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
      const a = await store.loadAnalysis(r.id);
      if (alive) setAnalysis(a);
    })().catch((e) => alive && setError(String(e?.message ?? e)));
    return () => {
      alive = false;
    };
  }, [id]);

  const analyze = async () => {
    if (!rec) return;
    setError(null);
    try {
      const a = await analyzeRecord(client, rec, (text, p) => setBusy({ text, p }));
      setAnalysis(a);
      setRec(await store.getSwing(rec.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!rec) return;
    const go = async () => {
      await store.deleteSwing(rec.id);
      router.replace('/');
    };
    if (Platform.OS === 'web') {
      if (window.confirm('Delete this swing?')) await go();
      return;
    }
    Alert.alert('Delete this swing?', 'The video and analysis are removed from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void go() },
    ]);
  };

  if (missing) {
    return (
      <View style={styles.center}>
        <Body>This swing is not saved on this device.</Body>
        <Button label="Back to my swings" kind="secondary" onPress={() => router.replace('/')} />
      </View>
    );
  }
  if (!rec) return <View style={styles.center}><Progress text="Loading" /></View>;

  const spec = club(rec.setup.club);
  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={styles.content}>
      <Stack.Screen options={{ title: rec.title }} />
      {analysis && uri ? (
        <SwingPlayer
          uri={uri}
          analysis={analysis}
          clip={rec.clip}
          leadIsLeft={rec.setup.handedness === 'right'}
        />
      ) : (
        <Card>
          {busy ? (
            <Progress text={busy.text} value={busy.p} />
          ) : (
            <>
              <Body>{rec.status === 'failed' ? `The last try did not work: ${rec.error ?? 'unknown error'}` : 'This swing has not been analyzed yet.'}</Body>
              <Button label="Analyze this swing" onPress={analyze} />
            </>
          )}
        </Card>
      )}
      {error && <Text style={{ color: C.bad }}>{error}</Text>}
      {(siblings.prev || siblings.next) && (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button
            label="◀︎ Previous swing"
            kind="secondary"
            style={{ flex: 1 }}
            disabled={!siblings.prev}
            onPress={() => siblings.prev && router.replace({ pathname: '/swing/[id]', params: { id: siblings.prev } })}
          />
          <Button
            label="Next swing ▶︎"
            kind="secondary"
            style={{ flex: 1 }}
            disabled={!siblings.next}
            onPress={() => siblings.next && router.replace({ pathname: '/swing/[id]', params: { id: siblings.next } })}
          />
        </View>
      )}

      {analysis && (
        <>
          {qualityWarning(analysis) && (
            <Card style={{ borderColor: C.warn }}>
              <Text style={{ color: C.warn, fontWeight: '800', fontSize: 16 }}>Rough numbers for this video</Text>
              <Body muted>{qualityWarning(analysis)}</Body>
            </Card>
          )}
          <Card>
            <H2>What to work on</H2>
            {analysis.faults.map((f) => (
              <View key={f.title} style={{ gap: 2 }}>
                <Text style={{ color: f.severity === 'warn' ? C.warn : C.text, fontWeight: '700', fontSize: 15 }}>{f.title}</Text>
                <Body muted>{f.detail}</Body>
              </View>
            ))}
          </Card>

          <Card>
            <H2>Swing</H2>
            <Body muted>
              {rec.setup.view === 'face-on' ? 'Face-on' : 'Down the line'} · {spec.name} ·{' '}
              {rec.setup.handedness === 'right' ? 'right-handed' : 'left-handed'}. Tap a number for details.
            </Body>
            <MetricGrid metrics={analysis.swingMetrics} />
            <Body muted>{clubNote(analysis)}</Body>
          </Card>

          {analysis.ballDetected === false ? (
            <Card>
              <H2>No ball detected</H2>
              <Body muted>
                {analysis.ball.address
                  ? 'A ball was sitting there but it did not move, so this looks like a practice swing.'
                  : 'No ball was found in the video, so this is treated as a practice swing.'}{' '}
                Here is where this swing would likely have sent a ball, worked out from your hand speed and typical numbers
                for a {spec.name.toLowerCase()}. The phone cannot see the club face or path, so the projection always flies
                straight, and the distance is a rough guess.
              </Body>
              <MetricGrid metrics={analysis.ballMetrics} />
              <Label>Projected flight</Label>
              <FlightChart flight={analysis.flight} projected />
            </Card>
          ) : (
            <Card>
              <H2>Ball</H2>
              <MetricGrid metrics={analysis.ballMetrics} />
              <Label>Modeled flight</Label>
              <FlightChart flight={analysis.flight} />
              <Body muted>
                {analysis.ball.address
                  ? analysis.ball.flight.length
                    ? `The ball was found at address and seen in ${analysis.ball.flight.length} frame${analysis.ball.flight.length > 1 ? 's' : ''} after impact.`
                    : 'The ball was found at address but not seen in flight. At normal frame rates it is usually gone in one frame.'
                  : 'The ball was not found in the video, so the tracer starts from an estimated ball position.'}{' '}
                Club and ball speed, spin and distance are estimates from your body motion and typical values for a{' '}
                {spec.name.toLowerCase()}. A single phone camera cannot measure club path, face angle or spin.
              </Body>
            </Card>
          )}

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button label="Analyze again" kind="secondary" style={{ flex: 1 }} onPress={() => { setAnalysis(null); analyze(); }} />
            <Button label="Delete swing" kind="danger" style={{ flex: 1 }} onPress={remove} />
          </View>
        </>
      )}
    </ScrollView>
  );
}

/** Explains when the video is too small for reliable numbers, and how to get a full-size one. */
function qualityWarning(a: SwingAnalysis): string | null {
  const small = Math.min(a.width, a.height) < 480;
  const tiny = a.pxPerM < 150;
  if (!small && !tiny) return null;
  const size = `${a.width}×${a.height} pixels`;
  const parts = [
    small
      ? `This video is only ${size}, so the body points jump around and the club can't be seen.`
      : `You take up a small part of this ${size} video, so the body points jump around and the club can't be seen.`,
    small
      ? 'An iPhone can shrink a video when you pick it from Photos in the browser. To keep it full size, record in the app, or in Photos tap Share, then Save to Files, and choose the video from Files here.'
      : 'Stand closer to the camera so you fill most of the frame.',
    'Keep the phone still on something steady until the swing is over.',
  ];
  return parts.join(' ');
}

function clubNote(a: SwingAnalysis) {
  if (a.clubSkipped === 'not-found') {
    return 'The club was not tracked: the shaft could not be picked out clearly at address, so no club line or club numbers are shown. A plain background behind the club and good light help.';
  }
  if (a.clubSkipped === 'too-small') return 'The club was not tracked: you are too small in this video for the shaft to show up.';
  const c = a.club;
  if (!c) return 'The club was not tracked for this swing. Analyze it again to try.';
  const pct = Math.round(c.coverage * 100);
  if (c.coverage < 0.35) {
    return `The club shaft was only found in ${pct}% of frames, so no club numbers are shown. A plain background, good light and slow-motion video help.`;
  }
  return `The club shaft (pink) was found in ${pct}% of frames${c.fps >= 100 ? `, sampled at about ${Math.round(c.fps)} frames a second around impact` : ''}. Check that the pink line sits on your shaft before trusting the club numbers.${c.fps < 100 ? ' Film face-on in slow motion to also measure club speed from the club.' : ''}`;
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14, width: '100%', maxWidth, alignSelf: 'center', paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, backgroundColor: C.bg },
});

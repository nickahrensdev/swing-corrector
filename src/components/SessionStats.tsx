import { StyleSheet, Text, View } from 'react-native';

import { dismissSession, useSession } from '@/state/session';
import { C } from '@/theme';
import { Button, Card, H2 } from './ui';

export function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** Live progress of the current practice session. */
export function SessionStats({ compact }: { compact?: boolean }) {
  const s = useSession();
  if (!s) return null;
  const pending = s.swingsFound - s.swingsAnalyzed - s.swingsFailed;
  const busy = s.piecesDone < s.piecesRecorded || pending > 0;
  if (compact) {
    return (
      <Text style={styles.compact}>
        {s.swingsFound} swing{s.swingsFound === 1 ? '' : 's'} found · {s.swingsAnalyzed} analyzed
      </Text>
    );
  }
  const done = !s.recording && !busy;
  return (
    <Card>
      <H2>{s.recording ? 'Session recording' : done ? 'Session analyzed' : 'Analyzing your session'}</H2>
      <View style={styles.row}>
        <Stat label="Swings found" value={s.swingsFound} />
        <Stat label="Analyzed" value={s.swingsAnalyzed} />
        {s.swingsFailed > 0 && <Stat label="Could not analyze" value={s.swingsFailed} />}
      </View>
      {!done && <Text style={styles.status}>{busy ? s.status : 'Waiting for the next piece of video'}</Text>}
      {s.error && <Text style={{ color: C.warn }}>{s.error}</Text>}
      {!s.recording && !done && (
        <Text style={styles.status}>Keep the app open until this finishes. Analyzed swings show up below as they are done.</Text>
      )}
      {done && <Button label="Hide" kind="secondary" onPress={dismissSession} />}
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <View style={{ alignItems: 'flex-start', minWidth: 90 }}>
      <Text style={styles.value}>{value}</Text>
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  compact: { color: '#fff', fontWeight: '700' },
  row: { flexDirection: 'row', gap: 16, flexWrap: 'wrap' },
  value: { color: C.text, fontSize: 26, fontWeight: '800' },
  label: { color: C.sub, fontSize: 12 },
  status: { color: C.sub, fontSize: 13 },
});

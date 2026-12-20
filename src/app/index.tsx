import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { SwingRecord } from '@/analysis/types';
import { SessionStats } from '@/components/SessionStats';
import { Body, Button, Card, H1 } from '@/components/ui';
import { useSession } from '@/state/session';
import { deleteSession, listSwings } from '@/storage/storage';
import { C, maxWidth, R } from '@/theme';

type Row = { kind: 'session'; id: string; startedAt: number; count: number } | { kind: 'swing'; swing: SwingRecord };

export default function Home() {
  const [swings, setSwings] = useState<SwingRecord[] | null>(null);
  const insets = useSafeAreaInsets();
  const session = useSession();

  const refresh = useCallback(() => {
    listSwings()
      .then(setSwings)
      .catch(() => setSwings([]));
  }, []);
  useFocusEffect(refresh);
  // Show new swings as the running session analyzes them.
  const progress = session ? session.swingsAnalyzed + session.swingsFailed + session.swingsFound : 0;
  useEffect(() => {
    if (progress) refresh();
  }, [progress, refresh]);

  // Swings from one practice session sit together under a session header.
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    let current: string | undefined;
    for (const sw of swings ?? []) {
      if (sw.sessionId && sw.sessionId !== current) {
        const count = (swings ?? []).filter((x) => x.sessionId === sw.sessionId).length;
        out.push({ kind: 'session', id: sw.sessionId, startedAt: sw.sessionStartedAt ?? sw.createdAt, count });
      }
      current = sw.sessionId;
      out.push({ kind: 'swing', swing: sw });
    }
    return out;
  }, [swings]);

  const removeSession = (id: string) => {
    const go = () => deleteSession(id).then(refresh);
    if (Platform.OS === 'web') {
      if (window.confirm('Delete this whole session?')) void go();
      return;
    }
    Alert.alert('Delete this whole session?', 'All its swings and videos are removed from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void go() },
    ]);
  };

  return (
    <FlatList
      style={{ backgroundColor: C.bg }}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
      data={rows}
      keyExtractor={(r) => (r.kind === 'session' ? `session-${r.id}` : r.swing.id)}
      ListHeaderComponent={
        <View style={{ gap: 16, marginBottom: 8 }}>
          <Card>
            <H1>Fix your swing, one swing at a time</H1>
            <Body muted>
              Set your phone up, hit a shot, and get a slow-motion replay with a skeleton overlay, a shot tracer and
              numbers for your body and the ball.
            </Body>
            <Button label="Record or analyze swings" onPress={() => router.push('/new')} />
          </Card>
          <SessionStats />
          {swings && swings.length > 0 && <Text style={styles.section}>Your swings</Text>}
        </View>
      }
      ListEmptyComponent={
        swings ? (
          <Body muted>No swings yet. Your recordings stay on this device.</Body>
        ) : undefined
      }
      renderItem={({ item }) =>
        item.kind === 'session' ? (
          <SessionHeader startedAt={item.startedAt} count={item.count} onDelete={() => removeSession(item.id)} />
        ) : (
          <SwingRow swing={item.swing} />
        )
      }
      ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
    />
  );
}

function SwingRow({ swing }: { swing: SwingRecord }) {
  const date = new Date(swing.createdAt);
  const s = swing.summary;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/swing/[id]', params: { id: swing.id } })}
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.rowTitle}>{swing.title}</Text>
        <Text style={styles.rowSub}>
          {date.toLocaleDateString()} {date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} ·{' '}
          {swing.setup.view === 'face-on' ? 'Face-on' : 'Down the line'}
        </Text>
      </View>
      {swing.status === 'analyzed' && s ? (
        <View style={styles.stats}>
          <Stat label="Tempo" value={s.tempo ? `${s.tempo.toFixed(1)}:1` : '–'} />
          {s.noBall ? (
            <>
              <Stat label="Ball" value="None" />
              <Stat label="Proj. carry" value={s.carryYd ? `~${Math.round(s.carryYd)}` : '–'} />
            </>
          ) : (
            <>
              <Stat label="Club" value={s.clubSpeedMph ? `${Math.round(s.clubSpeedMph)}` : '–'} />
              <Stat label="Carry" value={s.carryYd ? `${Math.round(s.carryYd)}` : '–'} />
            </>
          )}
        </View>
      ) : (
        <Text style={[styles.rowSub, swing.status === 'failed' && { color: C.bad }]}>
          {swing.status === 'failed' ? 'Failed' : 'Not analyzed'}
        </Text>
      )}
    </Pressable>
  );
}

function SessionHeader({ startedAt, count, onDelete }: { startedAt: number; count: number; onDelete: () => void }) {
  const d = new Date(startedAt);
  return (
    <View style={styles.sessionHeader}>
      <Text style={styles.sessionTitle}>
        Session · {d.toLocaleDateString()} {d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {count} swing
        {count === 1 ? '' : 's'}
      </Text>
      <Pressable onPress={onDelete} hitSlop={8}>
        <Text style={styles.sessionDelete}>Delete</Text>
      </Pressable>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ alignItems: 'center', minWidth: 48 }}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 0, width: '100%', maxWidth, alignSelf: 'center' },
  section: { color: C.sub, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6, fontSize: 13 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: R.md,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.border,
  },
  sessionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  sessionTitle: { color: C.accent, fontWeight: '800', fontSize: 14, flexShrink: 1 },
  sessionDelete: { color: C.bad, fontWeight: '700', fontSize: 13 },
  rowTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  rowSub: { color: C.sub, fontSize: 13 },
  stats: { flexDirection: 'row', gap: 8 },
  statValue: { color: C.text, fontWeight: '800', fontSize: 16 },
  statLabel: { color: C.muted, fontSize: 11 },
});

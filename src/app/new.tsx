import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { CLUBS } from '@/analysis/clubs';
import type { CameraView, ClubId, Handedness } from '@/analysis/types';
import { Body, Button, Card, Label, Segmented } from '@/components/ui';
import { setPending } from '@/state/pending';
import { useSetup } from '@/state/setup';
import { C, maxWidth } from '@/theme';

export default function NewSwing() {
  const [setup, setSetup] = useSetup();
  const [heightText, setHeightText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const heightLabel = heightText ?? formatHeight(setup.heightM);

  const chooseVideo = async () => {
    setError(null);
    if (Platform.OS === 'web') {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'video/*';
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return;
        setPending({ input: { blob: file, mime: file.type }, setup });
        router.replace('/process');
      };
      input.click();
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsEditing: false,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
    });
    if (res.canceled || !res.assets?.[0]) return;
    setPending({ input: { uri: res.assets[0].uri, mime: res.assets[0].mimeType ?? 'video/mp4' }, setup });
    router.replace('/process');
  };

  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={styles.content}>
      <Card>
        <Label>Club</Label>
        <Segmented<ClubId>
          value={setup.club}
          options={CLUBS.map((c) => ({ value: c.id, label: c.name }))}
          onChange={(club) => setSetup({ ...setup, club })}
        />
        <Label>Camera position</Label>
        <Segmented<CameraView>
          value={setup.view}
          options={[
            { value: 'face-on', label: 'Face-on' },
            { value: 'down-the-line', label: 'Down the line' },
          ]}
          onChange={(view) => setSetup({ ...setup, view })}
        />
        <Label>You swing</Label>
        <Segmented<Handedness>
          value={setup.handedness}
          options={[
            { value: 'right', label: 'Right-handed' },
            { value: 'left', label: 'Left-handed' },
          ]}
          onChange={(handedness) => setSetup({ ...setup, handedness })}
        />
        <Label>Your height</Label>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <TextInput
            value={heightLabel}
            onChangeText={(t) => {
              setHeightText(t);
              const m = parseHeight(t);
              if (m) setSetup({ ...setup, heightM: m });
            }}
            onBlur={() => setHeightText(null)}
            style={styles.input}
            placeholder={`5'10" or 178 cm`}
            placeholderTextColor={C.muted}
          />
          <Text style={{ color: C.sub }}>Used to turn pixels into real distances.</Text>
        </View>
      </Card>

      <Card>
        <Label>Set up your phone</Label>
        {setup.view === 'face-on' ? (
          <Body>
            Stand the phone about 3 to 4 meters (10 to 13 ft) in front of you, square to your chest, at about hip height.
            Keep your whole body, the club and the ball in frame.
          </Body>
        ) : (
          <Body>
            Stand the phone about 3 to 4 meters (10 to 13 ft) behind you, on your target line, at about hip height, pointed
            at the target. Keep your whole body and the ball in frame.
          </Body>
        )}
        <Body muted>
          Use a tripod or lean the phone on something steady, and record in good light. For the best ball and club data,
          film with the slow-motion mode in your phone&apos;s camera and then choose that video here.
        </Body>
      </Card>

      {error && <Text style={{ color: C.bad }}>{error}</Text>}
      <Button label="Record" onPress={() => router.push('/record')} />
      <Body muted>
        Choose Whole session on the next screen to leave the camera running while you practice. Each swing is cut out and
        analyzed on its own while you keep hitting.
      </Body>
      <Button label="Choose a video" kind="secondary" onPress={() => chooseVideo().catch((e) => setError(String(e?.message ?? e)))} />
    </ScrollView>
  );
}

function formatHeight(m: number) {
  const totalIn = Math.round(m / 0.0254);
  return `${Math.floor(totalIn / 12)}'${totalIn % 12}"`;
}

/** Accepts 5'10", 5 10, 178 cm, 178 or 1.78. */
function parseHeight(t: string): number | null {
  const s = t.trim().toLowerCase();
  const ft = s.match(/^(\d)\s*(?:'|ft|\s)\s*(\d{1,2})?\s*(?:"|in)?$/);
  if (ft) {
    const inches = Number(ft[1]) * 12 + Number(ft[2] ?? 0);
    const m = inches * 0.0254;
    return m > 1.2 && m < 2.3 ? m : null;
  }
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return null;
  const m = n > 3 ? n / 100 : n;
  return m > 1.2 && m < 2.3 ? m : null;
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14, width: '100%', maxWidth: maxWidth, alignSelf: 'center', paddingBottom: 40 },
  input: {
    minWidth: 110,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: C.cardAlt,
    color: C.text,
    borderWidth: 1,
    borderColor: C.border,
    fontSize: 16,
  },
});

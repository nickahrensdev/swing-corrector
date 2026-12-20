import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { AnalyzerProvider } from '@/components/AnalyzerHost';
import { C } from '@/theme';

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: C.bg, card: C.bg, text: C.text, primary: C.accent, border: C.border },
};

export default function RootLayout() {
  return (
    <ThemeProvider value={theme}>
      <AnalyzerProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: C.bg },
            headerTintColor: C.text,
            headerShadowVisible: false,
            contentStyle: { backgroundColor: C.bg },
          }}>
          <Stack.Screen name="index" options={{ title: 'Swing Corrector' }} />
          <Stack.Screen name="new" options={{ title: 'New swing' }} />
          <Stack.Screen name="record" options={{ title: 'Record', headerShown: false }} />
          <Stack.Screen name="process" options={{ title: 'Analyzing', headerBackVisible: false }} />
          <Stack.Screen name="swing/[id]" options={{ title: 'Swing' }} />
        </Stack>
      </AnalyzerProvider>
    </ThemeProvider>
  );
}

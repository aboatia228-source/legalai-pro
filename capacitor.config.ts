import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor shell for the Android build.
 *
 * The SPA is the same bundle the EXE serves (webDir: dist). On the phone there
 * is no embedded Node server, so every /api call is rewritten to the office hub
 * (see src/lib/hubEndpoint.ts): the phone talks to the hub over Tailscale.
 *
 * cleartext/allowMixedContent are on because the hub is reached over HTTP inside
 * the private Tailscale network (http://100.x.x.x:3000), not over the internet.
 */
const config: CapacitorConfig = {
  appId: 'com.legalai.pro',
  appName: 'LegalAI Pro',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#030712',
  },
  plugins: {
    // All fetch/XHR to the office hub go through Android's native HTTP stack
    // instead of the WebView, so neither CORS nor mixed-content rules apply.
    // WebSockets are not covered by this plugin (the live assistant path stays
    // a normal WebSocket).
    CapacitorHttp: {
      enabled: true,
    },
  },
  server: {
    // The app itself is served from http://localhost inside the WebView, so calls to
    // the office hub (plain http on the private network) are same-scheme and the
    // WebView has no mixed content to block. localhost stays a secure context, so the
    // camera and the QR scanner keep working.
    androidScheme: 'http',
    cleartext: true,
  },
};

export default config;

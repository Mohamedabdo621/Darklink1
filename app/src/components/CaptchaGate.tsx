import React, { useMemo } from 'react';
import { View } from 'react-native';
import { WebView } from 'react-native-webview';
import { captchaConfig } from '../lib/captcha';
import { useTheme } from '../contexts/ThemeContext';

/**
 * بوابة CAPTCHA: بتظهر بس لو مفتاح الموقع متظبط في الإعدادات،
 * وبتسلّم التوكن للأب (بيتبعت مع طلب Supabase Auth وبيتتحقق
 * منه خادميًا). انتهاء/خطأ = توكن فاضي، والأب بيمنع الإرسال.
 */
export function CaptchaGate({
  onToken,
}: {
  onToken: (token: string | null) => void;
}) {
  const { colors } = useTheme();
  const config = captchaConfig();

  const html = useMemo(() => {
    if (!config) return '';
    const dark = colors.bg.toLowerCase() < '#888888';
    if (config.provider === 'hcaptcha') {
      return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<script src="https://js.hcaptcha.com/1/api.js" async defer></script></head>
<body style="margin:0;display:flex;justify-content:center;background:transparent">
<div class="h-captcha" data-sitekey="${config.siteKey}" data-theme="${dark ? 'dark' : 'light'}"
 data-callback="done" data-expired-callback="gone" data-error-callback="gone"></div>
<script>
function done(t){window.ReactNativeWebView.postMessage(JSON.stringify({token:t}))}
function gone(){window.ReactNativeWebView.postMessage(JSON.stringify({token:null}))}
</script></body></html>`;
    }
    return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script></head>
<body style="margin:0;display:flex;justify-content:center;background:transparent">
<div class="cf-turnstile" data-sitekey="${config.siteKey}" data-theme="${dark ? 'dark' : 'light'}"
 data-callback="done" data-expired-callback="gone" data-error-callback="gone"></div>
<script>
function done(t){window.ReactNativeWebView.postMessage(JSON.stringify({token:t}))}
function gone(){window.ReactNativeWebView.postMessage(JSON.stringify({token:null}))}
</script></body></html>`;
  }, [config, colors.bg]);

  if (!config) return null;
  return (
    <View style={{ height: 78, marginVertical: 8, overflow: 'hidden' }}>
      <WebView
        source={{ html }}
        originWhitelist={['https://*']}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        style={{ backgroundColor: 'transparent' }}
        onMessage={(e) => {
          try {
            const data = JSON.parse(e.nativeEvent.data) as {
              token?: unknown;
            };
            onToken(typeof data.token === 'string' ? data.token : null);
          } catch {
            onToken(null);
          }
        }}
        onError={() => onToken(null)}
      />
    </View>
  );
}

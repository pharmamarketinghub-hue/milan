// Adds the native screen-share code, permissions, service, deps and signing to the generated Android project.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const app = path.join(root, 'android', 'app');
const pkgDir = path.join(app, 'src', 'main', 'java', 'com', 'hoomie', 'app');
fs.mkdirSync(pkgDir, { recursive: true });
for (const f of ['MainActivity.java', 'ScreenSharePlugin.java', 'ScreenShareService.java']) {
  fs.copyFileSync(path.join(root, 'native', f), path.join(pkgDir, f));
}
// Remove a Kotlin MainActivity if the template generated one
const kt = path.join(pkgDir, 'MainActivity.kt');
if (fs.existsSync(kt)) fs.unlinkSync(kt);

// Manifest
const mf = path.join(app, 'src', 'main', 'AndroidManifest.xml');
let m = fs.readFileSync(mf, 'utf8');
const perms = [
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
  'android.permission.ACCESS_NOTIFICATION_POLICY',
];
const permXml = perms.filter((p) => !m.includes(`"${p}"`)).map((p) => `    <uses-permission android:name="${p}" />`).join('\n');
m = m.replace(/(\s*)<application/, `\n${permXml}\n$1<application`);
m = m.replace('</application>', `    <service android:name=".ScreenShareService" android:exported="false" android:foregroundServiceType="mediaProjection|microphone" />\n    </application>`);
// AdMob app id (Google's public TEST id until admob-app-id.txt holds the real one)
const admobId = fs.readFileSync(path.join(root, 'admob-app-id.txt'), 'utf8').trim();
if (!m.includes('com.google.android.gms.ads.APPLICATION_ID')) m = m.replace('</application>', `    <meta-data android:name="com.google.android.gms.ads.APPLICATION_ID" android:value="${admobId}" />\n    </application>`);
if (!m.includes('android.permission.INTERNET')) m = m.replace(/(\s*)<application/, `\n    <uses-permission android:name="android.permission.INTERNET" />$1<application`);
// Deep link back from Chrome after Google sign-in
if (!m.includes('android:scheme="hoomie"')) m = m.replace(/(<activity[\s\S]*?MainActivity[\s\S]*?)(<\/activity>)/, `$1    <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="hoomie" android:host="auth" />
            </intent-filter>
        $2`);
// Picture-in-picture: Hoomie floats over other apps while you share your screen
if (!m.includes('supportsPictureInPicture')) m = m.replace(/<activity([^>]*?)android:name="([^"]*MainActivity)"/, '<activity$1android:name="$2" android:supportsPictureInPicture="true" android:resizeableActivity="true"');
if (!m.includes('hardwareAccelerated')) m = m.replace('<application', '<application android:hardwareAccelerated="true"');
// more memory for big movie files
if (!m.includes('largeHeap')) m = m.replace('<application', '<application android:largeHeap="true"');
fs.writeFileSync(mf, m);

// Gradle: deps + fixed signing key (so updates install over the old app)
const bg = path.join(app, 'build.gradle');
let g = fs.readFileSync(bg, 'utf8');
if (!g.includes('androidx.webkit:webkit')) g = g.replace(/dependencies\s*\{/, `dependencies {\n    implementation "androidx.webkit:webkit:$rootProject.ext.androidxWebkitVersion"`);
const run = process.env.GITHUB_RUN_NUMBER || '1';
g = g.replace(/versionCode\s+\d+/, `versionCode ${run}`).replace(/versionName\s+"[^"]*"/, `versionName "1.0.${run}"`);
const signing = `
    signingConfigs {
        milan {
            storeFile file("../../milan.keystore")
            storePassword "milan123"
            keyAlias "milan"
            keyPassword "milan123"
        }
    }`;
g = g.replace(/android\s*\{/, (s) => s + signing);
g = g.replace(/buildTypes\s*\{/, `buildTypes {\n        debug {\n            signingConfig signingConfigs.milan\n        }`);
fs.writeFileSync(bg, g);
console.log('patched');

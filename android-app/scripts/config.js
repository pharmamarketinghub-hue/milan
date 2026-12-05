// Writes capacitor.config.json using the server URL in server-url.txt
const fs = require('fs');
const path = require('path');
const url = fs.readFileSync(path.join(__dirname, '..', 'server-url.txt'), 'utf8').trim().replace(/\/+$/, '');
const host = new URL(url).host;
const config = {
  appId: 'com.hoomie.app',
  appName: 'Hoomie',
  webDir: 'www',
  server: { url, androidScheme: 'https', allowNavigation: [host, '*.youtube.com', '*.google.com'], errorPath: 'error.html' },
  android: { backgroundColor: '#000000', webContentsDebuggingEnabled: true, appendUserAgent: 'HoomieApp' },
};
fs.writeFileSync(path.join(__dirname, '..', 'capacitor.config.json'), JSON.stringify(config, null, 2));
console.log('capacitor.config.json ->', url);

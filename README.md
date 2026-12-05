# Hoomie – Watch Together. Feel Closer.

Dosto ke saath YouTube, YT Music, apni files aur screen share – sab ek room mein, sync mein.

## Features (Phase 1)
- **YouTube + YT Music sync** – har user ka video seedha YouTube se HD mein chalta hai, server sirf play/pause/seek bhejta hai. Kam internet par bhi smooth.
- **Queue** – agla gaana/video line mein lagao, khatam hote hi apne aap chalega.
- **Naam se search** (optional, `YT_API_KEY` lagane par).
- **Direct video links** – `.mp4`, `.webm`, `.m3u8` (live/HLS) bhi.
- **📁 File sync** – sabke paas same movie ho to har koi apni file chalata hai, app sync rakhta hai. Original quality, internet kharch lagbhag zero.
- **📡 File stream** – sirf aapke paas file hai to sabko live dikhao.
- **🖥 Screen share** – koi bhi website / Chrome tab, awaaz ke saath, 1080p30 / 1080p60 / data-saver.
- **🎤 Voice + 📷 video chat**, bolne wale ka green border.
- **💬 Chat, emoji reactions**, WhatsApp par invite.
- **👑 Host lock** – sirf host play/pause kar sake.
- **🐢 Low data mode** – slow internet wale ko halki quality bheji jaati hai.
- Signup nahi, download nahi. Max 12 log per room (badal sakte hain: `MAX_USERS`).

## Limits (sach bata raha hoon)
- Netflix / Prime / Hotstar jaise DRM apps screen share mein **kaale** dikhte hain – ye har app mein hota hai.
- Screen share / file stream ki quality **share karne wale ki upload speed** par depend karti hai.
- Kuch YouTube videos ke owner ne embed band kiya hota hai – wo skip ho jaate hain (unke liye screen share use karein).
- Screen share mobile browser se nahi hota – computer par Chrome/Edge chahiye. Dekhna mobile par chalta hai.

## Free mein online kaise karein (Render.com)
1. GitHub par account banao → **New repository** → naam `milan` → is folder ki saari files upload karo (`node_modules` chhod ke).
2. https://render.com par GitHub se login karo → **New → Web Service** → `milan` repo chuno.
3. Settings: Runtime **Node**, Build `npm install`, Start `npm start`, Plan **Free** → **Deploy**.
4. 2–3 minute mein link milega jaise `https://milan-xxxx.onrender.com` – kholo, room banao, link dosto ko bhejo.

> Free plan 15 minute khaali rehne par so jaata hai; pehli baar kholne par ~50 second lagte hain. Baad mein ₹600–700/mahine ka plan ya apna VPS.

## Zaroori: TURN server (Jio / Airtel mobile data ke liye)
Bina TURN ke kuch networks par voice/video/screen share connect nahi hota (YouTube sync phir bhi chalega).
Cloudflare ka TURN free tier mein aata hai:
1. https://dash.cloudflare.com → account banao → **Realtime → TURN Server → Create**.
2. Jo **Turn Token ID** aur **API Token** mile, unhe Render me **Environment** mein daalo:
   - `CF_TURN_KEY_ID` = Turn Token ID
   - `CF_TURN_API_TOKEN` = API Token
3. Save → service apne aap restart hogi.

(Koi aur TURN ho to: `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`.)

## Optional: naam se gaana search
Google Cloud Console → naya project → **YouTube Data API v3** enable → **Credentials → API key** → Render me `YT_API_KEY` daalo. (Free quota ~100 search/din.)

## Apne computer par chalana
```
npm install
npm start
```
phir `http://localhost:3000` kholo.

## 📱 Android app
- Download: `/app` (website par) ya GitHub Releases → **Hoomie.apk**.
- App website hi kholta hai, saath mein **phone ki screen + doosre apps ki awaaz** share karne ka native feature.
- Har baar `android-app/` badalne par GitHub Actions naya APK bana deta hai.
- Server ka address `android-app/server-url.txt` mein hai.

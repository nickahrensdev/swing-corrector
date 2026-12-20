# Swing Corrector

A React Native (Expo) app that records a golf swing with your phone and breaks it down:

- **Record a whole practice session.** Choose *Whole session*, leave the phone recording and keep hitting. The app records in 30-second pieces, finds every swing in each piece, cuts it out and analyzes it on its own while you practice. The latest swing's tempo, club speed, carry and main fault show on the recording screen about half a minute after you hit it. Swings from a session are grouped together, with previous/next buttons to step through them.
- **Record or import** a single swing. Several swings in one imported video are also split up and analyzed one by one.
- **Slow-motion playback** at 1×, ½×, ¼× and 0.1×, frame-by-frame stepping, a scrubber, and jump buttons for address, top, impact and finish.
- **Stick-figure overlay**: a pose skeleton (MediaPipe Pose, 33 keypoints) drawn on the video, lead side in green and trail side in blue, plus the path your hands take.
- **Shot tracer** drawn on the video from the ball's position, using a modeled ball flight.
- **Swing metrics**: tempo, backswing and downswing time, hand speed, shoulder and hip turn, X-factor, lead arm at the top, head movement, spine tilt and posture change, knee flex, hip sway and slide, finish balance (face-on), early extension (down the line).
- **Ball metrics**: club speed, ball speed, smash factor, launch, spin, carry, total and peak height, plus a side-view flight chart.
- **What to work on**: plain-language notes when a number is outside the usual range.
- **Club tracking (experimental).** The app looks for the club shaft around your hands in every frame and draws it in pink with the club head's path. When it finds the shaft often enough it adds: from down the line, your shaft plane at address and your downswing plane (steeper = over the top, flatter = from the inside); from face-on, shaft lean at impact and, with slow-motion video, club speed measured from the club head itself. Check that the pink line sits on your shaft before trusting these numbers.
- **Practice swings work too.** Swings are found from your hand speed, not the ball. If no ball is found, or the ball never leaves its spot, the swing is marked *No ball detected*. Instead of ball numbers it shows a **projected** shot: club speed, projected carry, total and peak height, and a dashed straight tracer, all from your hand speed and typical numbers for the club. Direction can't be projected because the phone can't see the club face or path. All the body analysis still applies.

Golf first; baseball is planned next.

## What is measured and what is estimated

Every number in the app is tagged **Measured** or **Estimated**.

| | How | Reliability |
|---|---|---|
| Swing timing and tempo | Pose keypoints over time | Good at 60 fps; better with slow-motion video |
| Angles (lead arm, spine, knee) | 2D keypoints | Good, but a 2D view of a 3D body. Camera angle matters |
| Distances (head, hips) and hand speed | Keypoints, scaled from your height | Fair; a wrong height setting skews them |
| Shoulder and hip turn, X-factor | How wide the shoulders/hips look on camera | Estimate |
| Club speed | Hand speed times a club-length factor; measured from the tracked club head in face-on slow-motion video | Estimate unless marked Measured |
| Shaft plane, downswing plane, shaft lean | Tracked club shaft | Measured when the shaft is found; experimental |
| Ball speed, launch | Club speed × typical smash factor, typical launch. If the ball is seen leaving in a face-on video, launch (and sometimes speed) are measured from it | Estimate unless marked Measured |
| Spin | Typical for the club | Estimate; a phone camera cannot see spin |
| Carry, total, apex, tracer | Ball-flight model (drag + lift), no wind, sea level, no side spin | Estimate |

A single phone camera can't measure face angle, exact club path, attack angle, spin or curve, so the tracer always flies straight. The downswing plane only shows the tendency of your path.
Filming in your phone's slow-motion mode (120 or 240 fps) and importing the clip gives much better timing and a better chance of seeing the ball.

## Session mode notes

- The screen stays awake while recording. Keep the app open until the session finishes analyzing; analyzed swings appear on the home screen as they finish.
- Pieces with no swing in them are deleted automatically. Pieces with swings are kept so you can replay them, at roughly 60 to 90 MB per minute at 720p. Delete a session from the home screen to free space.
- Practice swings count as swings too.
- There is a gap of a fraction of a second between pieces. A swing that lands exactly on a piece boundary can be cut short.
- On phones the analyzer reads each video straight from disk. If that is not allowed on a device, it falls back to passing the video to the analyzer in chunks, which is slower.

## Camera setup

- **Face-on**: 3 to 4 m (10 to 13 ft) in front of you, square to your chest, hip height.
- **Down the line**: 3 to 4 m behind you on the target line, hip height, pointed at the target.
- Whole body, club and ball in frame. Use a tripod and good light.

## Running it

```bash
npm install
npm start          # then open in Expo Go, an iOS/Android simulator, or press w for web
npm run web        # web only
npm run typecheck
npm run lint
npm test           # swing analysis checks on a synthetic swing
```

Everything used here ships in Expo Go (camera, video, WebView, SVG, file system, image picker), so no custom native build is needed to try it.

## How it works

- `src/analysis/analyzerHtml.ts`: a small web page that runs **MediaPipe Pose Landmarker** (loaded from the jsDelivr CDN, model from Google's storage) on the video frame by frame, and finds the ball with pixel analysis. On web it runs in a hidden iframe; on iOS and Android in a hidden WebView. The phone needs internet the first time to download the model.
- `src/analysis/analyze.ts`: turns keypoints into swing phases, metrics, the hand path, the tracer and coaching notes. Pure TypeScript.
- `src/analysis/flight.ts`: the ball-flight model.
- `src/storage/`: videos and results stay on the device (app documents folder on phones, IndexedDB in the browser). Nothing is uploaded.

## Web version on GitHub Pages

`.github/workflows/deploy-web.yml` builds the web app and publishes it to GitHub Pages on every push to `main`. The app is built for the path `/swing-corrector` (`experiments.baseUrl` in `app.json`). Pages must be set to deploy from **GitHub Actions** in the repository settings, and on a free GitHub plan Pages only works for public repositories.

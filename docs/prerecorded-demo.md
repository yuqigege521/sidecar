# Prerecorded, automatic conversation demo

## User experience

- An example chat opens when its area first enters the viewport.
- Each prerecorded line finishes, then a short loading bar precedes the next
  line. The simulated user also has a prerecorded voice: it is not input from
  the visitor or a claim about a real microphone.
- Successive lines and their memories/reference annotations remain in the chat.
  Scrolling away does not restart the sequence. A fresh page load starts over;
  no local/session-storage completion flag suppresses a subsequent visit.
- Three explicit scenario choices remain available. Choosing one deliberately
  replaces the current sequence and automatically plays that example.
- Native audio completion drives each next line, not a guessed narration
  duration. The intended transition is 1.1 s before a simulated user reply and
  750 ms before another companion line. Network start-up and media duration may
  add real latency.
- The visitor can pause the current recording or the inter-line timer, continue,
  and read the complete text without hearing anything. The feed scrolls inside
  its own chat panel; it does not steal document focus or force page scrolling.

## Speech and honesty

Audio was generated through the app's AssemblyAI-compatible TTS route and saved
as 22 checked-in WAV files with a hash manifest. The generation script requires
an explicitly supplied provider deployment key, does not receive a visitor
identity, and skips files whose recorded text hash already matches. It is a
reproducible authoring step, not a per-visitor or per-scroll model call.

The demo reads only the public WAVs and locale/local clock. It performs no real
memory lookup, live model, per-visitor TTS or live search. The search/legal
notice reference links are real, but an example search tag does not claim that
clicking play performed a live query. Images and described memories are scripted.

The local static page loads no sound eagerly and requests no microphone. An
initial intersection attempts audible playback; browser autoplay policy can
reject it because scrolling is not guaranteed to grant sound permission. If so,
a visible one-time **enable sound and auto-play** action avoids pretending that
a silent blocked request played. That single explicit gesture continues the
whole sequence instead of requiring a click on every sentence.

If a recording genuinely fails, the text stays available and the UI says the
audio failed before continuing with the text rather than claiming playback.
The text transcript is available independently as well. Reduced-motion styles
remove card/message entrance motion and replace the timed loading animation
with a static indicator; this visual preference does not silently disable audio.

## Local reproduction and verification

- `node scripts/generate-demo-audio.mjs` regenerates authoring assets only when
  explicitly supplied a TTS deployment key. Do not run this in production on
  each user visit.
- `public/demo/manifest.json` maps the source lines, file names and SHA-256
  audio digests. `node scripts/verify-demo-assets.cjs https://outgoing-mouse-31.convex.site/`
  checks MIME types and hashes on the published assets.
- `npm run e2e:audio-demo` starts a local server, scrolls the demo into view in
  Chrome and checks real media progress before each subsequent line is reached.
  A **page-only playback-policy adapter** forces an initial permission rejection;
  a real button click then delegates to native playback. This does not fake
  media-ended events or prove that every browser allows audible autoplay after
  a scroll. `--live` runs the same flow on the original public deployment.
  The final handoff follows the actual local nickname or existing external
  sign-in route; no credential is copied or bypassed.
- `DemoShowcase.test.tsx` mocks the Media API and IntersectionObserver at the
  boundary to test the sequence, pause/resume timers, explicit sound unlock,
  scenario choice, empty-to-full visible lines, audio failure and cancellation
  on unmount. These are controls tests, not a substitute for real WAV playback.
- Inspect the resulting desktop/mobile images. The mobile check loads again at
  the new viewport rather than using a potentially stale resized render.

The validated implementation is deployed at https://outgoing-mouse-31.convex.site/.
Automatic playback, mobile visibility, inherited gate/language flows and all
22 published audio hashes have been checked live. The original browser suite
now uses `e2e/.out/browser` for its isolated temporary output, rather than
deleting the audio demo's screenshot directory. Passing CI is verified separately
for each actual commit.

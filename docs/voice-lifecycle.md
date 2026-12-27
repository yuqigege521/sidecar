# Voice input, cancellation and one-reply guarantees

## Ending voice

`SessionView` owns the speech-enabled state. Starting voice or deliberately sending a
new question enables it; explicitly ending voice disables it immediately.

- `VoiceChatPanel` invalidates pending reconnects, stops the microphone tracks,
  clears the pending transcript, stops the current audio and closes the audio
  context. Unmount and ending the whole conversation use the same cancellation path.
- `Feed` stops playback and remembers the old assistant remark IDs. A response
  that was already being generated cannot resume audio later, including when a
  new input re-enables output. Only a new reply is spoken.
- This is an audio-control action, not data deletion. Text already submitted may
  still receive a text-only response; ending voice does not erase a conversation,
  previously submitted screenshots or existing memories.

## Noise and acknowledgement handling

The streaming socket passes AssemblyAI's documented `vad_threshold=0.35`
(the provider default is 0.2). It detects speech, not whether a sound was a cough.
Protocol and parameter reference:
https://www.assemblyai.com/docs/streaming/api-spec/streaming-websocket

`TurnAggregator` additionally inspects finalized `Turn.words` evidence. Only a
standalone short acknowledgement (yes / 是 / 是的 / 对 / okay, etc.) is ignored
when **all** of these conditions hold:

- each word has finite timing and confidence evidence;
- the sum of word durations is below 600 ms;
- every word confidence is below 0.5.

High-confidence short answers, sentence continuations, longer utterances, partials
and responses with missing or incomplete evidence remain valid input. The filter
is not a claim that every cough is recognized correctly. The existing filler and
speaker-echo suppression remains in place. The provider's confidence metadata is
not persisted by this change.

## Idempotent direct turns

Each `SessionView.sendUserText` call generates an opaque `crypto.randomUUID()`.
The request-id carries no transcript, audio or image. `sidecar:ask` accepts it as
an optional backwards-compatible `clientRequestId`.

`users:markUserMessage` atomically inserts the user remark once, using the
`remarks.by_session_request` index with `(sessionId, clientRequestId)`. A redelivery
of the same request returns early without another user row, frame association or
model call. A deliberately repeated question has a different UUID and remains a
legitimate new turn. There is no text-content deduplication heuristic.

The returned user-message ID is passed into the reply action, whose history is
anchored to that row. Fast subsequent input therefore cannot silently become the
context of an earlier reply. Single-use request images still become durable before
the model is scheduled; migrations of legacy rows require no required new field.

## Evidence boundary

- The convex request-deduplication tests exercise concurrent and distinct inputs
  through a deterministic model boundary; no external model is called.
- Component tests feed exact-confidence protocol turns and stop/re-enable flows
  against real React state and real player orchestration.
- The existing browser voice suite supplies explicit protocol fixtures and checks
  microphone/reconnection cancellation without opening an OS microphone stream.
- Deterministic tests are not a privacy-reviewed real audio sample. Real hardware,
  room acoustics and a user's cough or speech remain product-evaluation scope.

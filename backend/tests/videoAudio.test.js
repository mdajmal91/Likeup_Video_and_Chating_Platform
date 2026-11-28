import test from "node:test";
import assert from "node:assert/strict";
import { getCloudinaryPlaybackUrl } from "../utils/videoPlayback.js";
import { detectAudioTrackPresence, getPreferredMediaMuted, pauseOtherVideos, savePreferredMediaMuted } from "../../frontend/src/utils/mediaAudio.js";

test("normal video playback defaults to sound while reel autoplay can request muted", () => {
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() {} };
  try {
    assert.equal(getPreferredMediaMuted(false), false);
    assert.equal(getPreferredMediaMuted(true), true);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test("sound preference persists only the explicit selected mute state", () => {
  const previous = globalThis.localStorage;
  const values = new Map();
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  try {
    savePreferredMediaMuted(false);
    assert.equal(getPreferredMediaMuted(true), false);
    savePreferredMediaMuted(true);
    assert.equal(getPreferredMediaMuted(false), true);
  } finally {
    if (previous === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previous;
  }
});

test("audio track detection reports true, false, and unknown without guessing", () => {
  assert.equal(detectAudioTrackPresence({ audioTracks: { length: 1 } }), true);
  assert.equal(detectAudioTrackPresence({ mozHasAudio: false }), false);
  assert.equal(detectAudioTrackPresence({}), null);
});

test("starting a video pauses other active video elements", () => {
  const previous = globalThis.document;
  const active = { paused: false, pause() { this.paused = true; } };
  const other = { paused: false, pause() { this.paused = true; } };
  const alreadyPaused = { paused: true, pause() { throw new Error("Paused videos should not be touched."); } };
  globalThis.document = { querySelectorAll: () => [active, other, alreadyPaused] };
  try {
    pauseOtherVideos(active);
    assert.equal(active.paused, false);
    assert.equal(other.paused, true);
    assert.equal(alreadyPaused.paused, true);
  } finally {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
});

test("Cloudinary proxy playback requests H.264 and AAC while other storage URLs stay original", () => {
  const cloudinary = "https://res.cloudinary.com/demo/video/upload/v123/sample.mov";
  const compatible = getCloudinaryPlaybackUrl(cloudinary);
  assert.match(compatible, /vc_h264:high,ac_aac:128000,f_mp4/);
  assert.equal(getCloudinaryPlaybackUrl(compatible), compatible);
  const r2 = "https://cdn.example.test/videos/sample.webm";
  assert.equal(getCloudinaryPlaybackUrl(r2), r2);
});

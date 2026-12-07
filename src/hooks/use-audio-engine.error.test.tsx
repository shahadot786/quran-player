import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayerStore } from "@/stores/player-store";
import { makeTrack } from "@/test/fixtures";
import { resetStores } from "@/test/reset-stores";

const holder = vi.hoisted(() => ({ audio: null as HTMLAudioElement | null }));
vi.mock("@/lib/audio", () => ({ getAudio: () => holder.audio }));

import { useAudioEngine } from "./use-audio-engine";

const NETWORK_ERROR = 2;
const ABORTED = 1;

function createAudio() {
  const clock = { time: 30, paused: true, duration: 600, rate: 1 };
  const audio = new Audio();
  let error: { code: number } | null = null;

  Object.defineProperties(audio, {
    currentTime: { get: () => clock.time, set: (value: number) => void (clock.time = value), configurable: true },
    paused: { get: () => clock.paused, configurable: true },
    duration: { get: () => clock.duration, configurable: true },
    playbackRate: { get: () => clock.rate, set: (value: number) => void (clock.rate = value), configurable: true },
    src: { get: () => "https://server.example/alafasy/002.mp3", set: () => undefined, configurable: true },
    error: { get: () => error, configurable: true },
  });

  audio.play = vi.fn(() => {
    clock.paused = false;
    return Promise.resolve();
  });
  audio.pause = vi.fn(() => {
    clock.paused = true;
  });
  audio.load = vi.fn();
  return { audio, clock, setError: (code: number) => void (error = { code }) };
}

type Fake = ReturnType<typeof createAudio>;
let fake: Fake;
let retry: () => void;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date", "performance"] });
  fake = createAudio();
  holder.audio = fake.audio;
  resetStores();
  retry = vi.fn();
  usePlayerStore.setState({ queue: [makeTrack({ surah: 2 })], index: 0, isPlaying: true, retry });
});

afterEach(() => vi.useRealTimers());

function fail(code = NETWORK_ERROR) {
  fake.setError(code);
  fake.audio.dispatchEvent(new Event("error"));
}

describe("recovering from a dropped stream", () => {
  it("retries the same track instead of raising the error toast", () => {
    const onError = vi.fn();
    renderHook(() => useAudioEngine(onError));

    fail();

    expect(onError).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().status).toBe("loading");
    vi.advanceTimersByTime(1000);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("gives up after a few failed retries and reports the error once", () => {
    const onError = vi.fn();
    renderHook(() => useAudioEngine(onError));

    fail();
    vi.advanceTimersByTime(1000);
    fail();
    vi.advanceTimersByTime(2000);
    fail();
    vi.advanceTimersByTime(3000);
    expect(onError).not.toHaveBeenCalled();

    fail();
    vi.advanceTimersByTime(10_000);

    expect(retry).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(usePlayerStore.getState()).toMatchObject({ status: "error", isPlaying: false });
  });

  it("ignores the abort that comes with changing the source", () => {
    const onError = vi.fn();
    renderHook(() => useAudioEngine(onError));

    fail(ABORTED);
    vi.advanceTimersByTime(10_000);

    expect(retry).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("does not start playing again after the listener paused", () => {
    const onError = vi.fn();
    usePlayerStore.setState({ isPlaying: false });
    renderHook(() => useAudioEngine(onError));

    fail();
    vi.advanceTimersByTime(10_000);

    expect(retry).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
  });
});

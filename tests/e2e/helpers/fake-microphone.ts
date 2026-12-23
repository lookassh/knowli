import type { Page } from "@playwright/test";

/**
 * Deterministyczny mikrofon (wspólny dla speech-recording-ux i speców Kid UI): zgoda nadana, strumień
 * liczy zatrzymane ścieżki, MediaRecorder oddaje krótki WebM, a Web Audio
 * dekoduje go do 2 s ciszy — bez zależności od urządzenia hosta CI.
 * `permission: "prompt"` wyłącza auto-próbę mowy, `deny` odrzuca prośbę o zgodę,
 * a `hold` wstrzymuje ją do `releaseMicrophone`; `level` to głośność (0 = cisza),
 * którą test zmienia w trakcie przez `window.__kidMicLevel`. WebM niesie czas trwania: serwer odrzuca nagranie bez niego.
 */
export async function installFakeMicrophone(page: Page, options: { permission?: "granted" | "prompt"; deny?: boolean; hold?: boolean; level?: number } = {}): Promise<void> {
  await page.addInitScript(({ permission = "granted", deny = false, hold = false, level = 0.05 }) => {
    const state = window as unknown as { __microphoneTrackStops?: number };
    state.__microphoneTrackStops = 0;
    Object.defineProperty(navigator, "permissions", {
      configurable: true,
      value: { query: async () => ({ state: permission }) },
    });
    const track = { kind: "audio", stop: () => { state.__microphoneTrackStops = (state.__microphoneTrackStops ?? 0) + 1; }, addEventListener: () => undefined };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => {
      if (hold) {
        hold = false;
        await new Promise<void>((resolve) => { (window as unknown as { __releaseMicrophone?: () => void }).__releaseMicrophone = resolve; });
      }
      if (deny) throw new DOMException("Permission denied", "NotAllowedError");
      return stream;
    } } });
    class FakeMediaRecorder {
      static isTypeSupported(type: string): boolean { return type.includes("webm"); }
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      start(): void { this.state = "recording"; }
      stop(): void {
        this.state = "inactive";
        const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0x8c, 0x15, 0x49, 0xa9, 0x66, 0x87, 0x44, 0x89, 0x84, 0x44, 0x7a, 0x00, 0x00]);
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob([webm]) });
          this.onstop?.();
        });
      }
    }
    (window as unknown as { MediaRecorder: typeof FakeMediaRecorder }).MediaRecorder = FakeMediaRecorder;
    const decoded = (length: number, sampleRate: number) => ({
      duration: length / sampleRate, length, sampleRate, numberOfChannels: 1, getChannelData: () => new Float32Array(length),
    });
    class FakeAudioContext {
      readonly state = "running";
      async decodeAudioData(): Promise<AudioBuffer> { return decoded(96_000, 48_000) as unknown as AudioBuffer; }
      createMediaStreamSource() { return { connect: () => undefined }; }
      createAnalyser() { return { fftSize: 256, getFloatTimeDomainData: (samples: Float32Array) => samples.fill((window as unknown as { __kidMicLevel?: number }).__kidMicLevel ?? level), disconnect: () => undefined }; }
      async close(): Promise<void> {}
    }
    class FakeOfflineAudioContext {
      readonly destination = {};
      constructor(readonly channels: number, readonly length: number, readonly sampleRate: number) {}
      createBufferSource() { return { buffer: null as AudioBuffer | null, connect: () => undefined, start: () => undefined }; }
      async startRendering(): Promise<AudioBuffer> { return decoded(this.length, this.sampleRate) as unknown as AudioBuffer; }
    }
    Object.defineProperty(window, "AudioContext", { configurable: true, value: FakeAudioContext });
    Object.defineProperty(window, "OfflineAudioContext", { configurable: true, value: FakeOfflineAudioContext });
  }, options);
}

/** Kończy prośbę o zgodę wstrzymaną przez `hold`. */
export async function releaseMicrophone(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { __releaseMicrophone: () => void }).__releaseMicrophone());
}

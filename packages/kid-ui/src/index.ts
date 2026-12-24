export { KidApp } from "./KidApp";
export { createKidApiClient, isNetworkError, KidApiError, type KidClientOptions } from "./api/client";
export type { KidApi } from "./api/KidApi";
export { BrowserRecorder, BrowserAudioPlayer, createBrowserMedia, MAX_RECORDING_MS } from "./media/browser";
export { SLOW_PLAYBACK_RATE } from "./media/platform";
export type { AudioPlaybackOptions, AudioPlayer, PlatformMedia, RecordedAudio, RecorderOptions, SpeechRecorder } from "./media/platform";
export type { PlatformNavigation, SystemBack } from "./system-back";
export {
  createBrowserPreferences,
  createMemoryPreferences,
  MIC_DENIED_KEY,
  type LocalPreferences,
} from "./storage";
export {
  LearningSessionController,
  type KidScreen,
  type LearningScreen,
  type LearningSessionDeps,
  type SentenceRate,
} from "./session/session-controller";
export { useLearningSession } from "./session/useLearningSession";
export { Visual } from "./visuals/Visual";
export {
  computeMockTestScore,
  MOCK_TEST_SOLUTION_ICONS,
  mockTestResultBadgeClass,
  mockTestResultBadgeLabel,
  mockTestScoreTone,
  mockTestSolutionDetail,
  mockTestWordStatus,
  type MockTestResultView,
  type MockTestScore,
  type MockTestScoreTone,
  type MockTestSolutionDetail,
  type MockTestWordStatus,
} from "./screens/mock-test-score";
export {
  computeLessonMockScore,
  lessonMockOutcomeStatus,
  type LessonMockStatus,
} from "./screens/lesson-mock-score";

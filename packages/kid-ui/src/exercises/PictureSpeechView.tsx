import { messages } from "@learning/contracts";
import { ListenButton } from "../components/ListenButton";
import { ExerciseFrame } from "./ExerciseFrame";
import { MeaningVisualView } from "../visuals/MeaningVisualView";
import { MicDeniedNotice, SpeechRecordButton } from "./SpeechRecordButton";
import type { ExerciseProps } from "./types";
import { TechnicalNextButton } from "./TechnicalNextButton";

export function PictureSpeechView(props: ExerciseProps) {
  const { task, busy, mediaUrl, micAvailable, recordingPhase, automaticRecording, microphoneReady, inputLevel, recordingNotice, technicalRecordingIssue, recordingMode, dock, handlers } = props;
  if (task.prompt.kind !== "picture_speech") return null;
  const captureBlocksActions = busy || (recordingPhase !== "idle" && !automaticRecording);
  return <ExerciseFrame
      dock={dock}
    task={task}
    content={<>
      <MeaningVisualView visual={task.prompt.visual} mediaUrl={mediaUrl} />
      {/* Odsłuch pod obrazkiem, jak w PictureRecallView; panel wyniku go blokuje. */}
      {task.prompt.audioAssetId && <ListenButton size="lg" data-testid="kid-play" disabled={captureBlocksActions || dock !== undefined} onClick={handlers.onPlay} aria-label={messages.kid.listen} />}
      {micAvailable ? <SpeechRecordButton phase={recordingPhase} ready={microphoneReady} disabled={busy} level={inputLevel} notice={recordingNotice} mode={recordingMode} onPrepare={handlers.onPrepareRecording} onStart={handlers.onRecord} onStop={handlers.onStopRecording} onCancel={handlers.onCancelRecording} /> : <MicDeniedNotice notice={recordingNotice} />}
    </>}
    actions={!micAvailable && <TechnicalNextButton disabled={captureBlocksActions} onSkip={handlers.onSkip} />}
    secondaryActions={micAvailable && technicalRecordingIssue && <div className="kid-secondary-actions"><TechnicalNextButton secondary disabled={captureBlocksActions} onSkip={handlers.onSkip} /></div>}
  />;
}

import { messages } from "@learning/contracts";
import { KidIcon } from "../components/KidIcon";
import { ListenButton } from "../components/ListenButton";
import { ExerciseFrame } from "./ExerciseFrame";
import { MeaningVisualView } from "../visuals/MeaningVisualView";
import { MicDeniedNotice, SpeechRecordButton } from "./SpeechRecordButton";
import type { ExerciseProps } from "./types";
import { ActionButton } from "../components/ActionButton";
import { TechnicalNextButton } from "./TechnicalNextButton";

export function PictureRecallView({ task, busy, mediaUrl, micAvailable, micDenied, recordingPhase, microphoneReady, inputLevel, recordingNotice, technicalRecordingIssue, recordingMode, tapToRecord, dock, handlers, mockTest }: ExerciseProps) {
  if (task.prompt.kind !== "picture_recall") return null;
  // Odsłuch stoi w materiale, więc panel wyniku go nie odmontowuje: po ostatniej
  // próbie serwer odrzuciłby autoryzację odsłuchu, dlatego panel go blokuje.
  return <ExerciseFrame task={task}
      actionLayout={!mockTest && !micAvailable ? "inline" : "stacked"}
      dock={dock}
    content={<>
      <div className="kid-picture-listen">
        <MeaningVisualView visual={task.prompt.visual} mediaUrl={mediaUrl} />
        <ListenButton size="lg" disabled={busy || dock !== undefined} onClick={handlers.onPlay} aria-label={messages.kid.listen} />
      </div>
      {micAvailable && <SpeechRecordButton phase={recordingPhase} ready={microphoneReady} disabled={busy} level={inputLevel} notice={recordingNotice} mode={recordingMode} tapToRecord={tapToRecord} onPrepare={handlers.onPrepareRecording} onStart={handlers.onRecord} onHandsFree={handlers.onHandsFreeRecording} onStop={handlers.onStopRecording} onCancel={handlers.onCancelRecording} />}
      <MicDeniedNotice notice={!micAvailable && micDenied ? messages.kid.micDenied : null} />
    </>}
    actions={!mockTest && !micAvailable && <TechnicalNextButton disabled={busy || recordingPhase !== "idle"} onSkip={handlers.onSkip} />}
    secondaryActions={<div className="kid-secondary-actions">
      <ActionButton priority="secondary" fullWidth={false} size="sm" type="button" data-testid="kid-not-remember" disabled={busy || recordingPhase !== "idle"} onClick={handlers.onNotRemember}><KidIcon name="question" />{messages.kid.mockTestNotRemember}</ActionButton>
      {!mockTest && micAvailable && technicalRecordingIssue && <TechnicalNextButton secondary disabled={busy || recordingPhase !== "idle"} onSkip={handlers.onSkip} />}
    </div>} />;
}

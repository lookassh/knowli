import { messages } from "@learning/contracts";
import { ListenButton } from "../components/ListenButton";
import { Visual } from "../visuals/Visual";
import { ExerciseFrame } from "./ExerciseFrame";
import { MicDeniedNotice, SpeechRecordButton } from "./SpeechRecordButton";
import type { ExerciseProps } from "./types";
import { wordLocale } from "./word-locale";
import { TechnicalNextButton } from "./TechnicalNextButton";

/**
 * Ćwiczenie wymowy (SPEC §12.6): dziecko widzi angielskie słowo, może
 * usłyszeć wzorzec (oczekiwana część nauki — §13.2), potem je wypowiada.
 * Przy problemie z mikrofonem dostępna jest neutralna kontynuacja bez oceny
 * (SPEC §15.3); bez mikrofonu jest główną akcją, a odsłuch stoi pod słowem.
 */
export function SpeechView(props: ExerciseProps) {
  const { task, busy, recordingPhase, automaticRecording, microphoneReady, inputLevel, recordingNotice, technicalRecordingIssue, recordingMode, micAvailable, micDenied, mediaUrl, dock, handlers } = props;
  if (task.prompt.kind !== "speech") {
    return null;
  }
  const captureBlocksActions = busy || (recordingPhase !== "idle" && !automaticRecording);
  const listen = task.prompt.audioAssetId !== null && (
    <ListenButton data-testid="kid-play" aria-label={messages.kid.listen} disabled={captureBlocksActions} onClick={handlers.onPlay} />
  );
  return (
    <ExerciseFrame
      dock={dock}
      task={task}
      content={(
        <>
          {task.prompt.visualType === "image" && task.prompt.imageAssetId !== null ? (
            <img
              className="kid-illustration"
              data-testid="kid-illustration"
              src={mediaUrl(task.prompt.imageAssetId)}
              alt={task.prompt.text}
              lang={wordLocale(task.prompt)}
            />
          ) : (
            <Visual
              text={task.prompt.text}
              visualType={task.prompt.visualType}
              visualData={task.prompt.visualData}
            />
          )}
          <p className="kid-word" data-testid="kid-target" lang={wordLocale(task.prompt)}>{task.prompt.text}</p>
          {micAvailable ? (
            <div className="kid-speech-recording-slot">
              <SpeechRecordButton
                phase={recordingPhase}
                ready={microphoneReady}
                disabled={busy}
                level={inputLevel}
                notice={recordingNotice}
                mode={recordingMode}
                onPrepare={handlers.onPrepareRecording}
                onStart={handlers.onRecord}
                onStop={handlers.onStopRecording}
                onCancel={handlers.onCancelRecording}
              />
            </div>
          ) : (
            <>
              {listen}
              <MicDeniedNotice notice={micDenied ? messages.kid.micDenied : null} />
            </>
          )}
        </>
      )}
      actions={micAvailable
        ? <div className="kid-speech-actions">{listen}</div>
        : <TechnicalNextButton disabled={captureBlocksActions} onSkip={handlers.onSkip} />}
      secondaryActions={micAvailable && technicalRecordingIssue && <div className="kid-secondary-actions">
        <TechnicalNextButton secondary disabled={captureBlocksActions} onSkip={handlers.onSkip} />
      </div>}
    />
  );
}

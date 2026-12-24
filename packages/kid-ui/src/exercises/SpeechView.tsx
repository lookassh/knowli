import { messages } from "@learning/contracts";
import { ListenButton } from "../components/ListenButton";
import { Visual } from "../visuals/Visual";
import { ExerciseFrame } from "./ExerciseFrame";
import { MicDeniedNotice, SpeechRecordButton } from "./SpeechRecordButton";
import type { ExerciseProps } from "./types";
import { wordLocale } from "./word-locale";
import { TechnicalNextButton } from "./TechnicalNextButton";
import { textFit } from "./text-fit";

/**
 * Ćwiczenie wymowy (SPEC §12.6): dziecko widzi angielskie słowo, może
 * usłyszeć wzorzec (oczekiwana część nauki — §13.2), potem je wypowiada.
 * Przy problemie z mikrofonem dostępna jest neutralna kontynuacja bez oceny
 * (SPEC §15.3); bez mikrofonu jest główną akcją. Odsłuch zawsze stoi przy słowie.
 */
export function SpeechView(props: ExerciseProps) {
  const { task, busy, recordingPhase, automaticRecording, microphoneReady, inputLevel, recordingNotice, technicalRecordingIssue, recordingMode, tapToRecord, micAvailable, micDenied, mediaUrl, dock, handlers } = props;
  if (task.prompt.kind !== "speech") {
    return null;
  }
  const captureBlocksActions = busy || (recordingPhase !== "idle" && !automaticRecording);
  return (
    <ExerciseFrame
      dock={dock}
      task={task}
      content={(
        <>
          <div className="kid-picture-listen">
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
            <p className="kid-word" style={textFit(task.prompt.text)} data-testid="kid-target" lang={wordLocale(task.prompt)}>{task.prompt.text}</p>
            {/* Jak w PictureSpeechView: panel wyniku blokuje odsłuch. */}
            {task.prompt.audioAssetId !== null && (
              <ListenButton data-testid="kid-play" aria-label={messages.kid.listen} disabled={captureBlocksActions || dock !== undefined} onClick={handlers.onPlay} />
            )}
          </div>
          {micAvailable && (
            <SpeechRecordButton
              phase={recordingPhase}
              ready={microphoneReady}
              disabled={busy}
              level={inputLevel}
              notice={recordingNotice}
              mode={recordingMode}
              tapToRecord={tapToRecord}
              onPrepare={handlers.onPrepareRecording}
              onStart={handlers.onRecord}
              onHandsFree={handlers.onHandsFreeRecording}
              onStop={handlers.onStopRecording}
              onCancel={handlers.onCancelRecording}
            />
          )}
          <MicDeniedNotice notice={!micAvailable && micDenied ? messages.kid.micDenied : null} />
        </>
      )}
      actions={!micAvailable && <TechnicalNextButton disabled={captureBlocksActions} onSkip={handlers.onSkip} />}
      secondaryActions={!micAvailable ? undefined : technicalRecordingIssue && <div className="kid-secondary-actions">
        <TechnicalNextButton secondary disabled={captureBlocksActions} onSkip={handlers.onSkip} />
      </div>}
    />
  );
}

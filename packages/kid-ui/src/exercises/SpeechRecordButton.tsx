import { useEffect, useReducer, useRef } from "react";
import { messages } from "@learning/contracts";
import type { RecordingModeDto } from "@learning/contracts";
import { KidIcon } from "../components/KidIcon";
import { SoundRing } from "../motion/SoundRing";
import { reduceRecordingGesture, type GestureOwner, type GestureState } from "./recording-gesture";

type RecordingPhase = "idle" | "preparing" | "starting" | "recording" | "stopping";

export interface SpeechRecordButtonProps {
  phase: RecordingPhase;
  ready: boolean;
  disabled: boolean;
  level: number | null;
  notice?: string | null;
  mode: RecordingModeDto;
  /** Dziecko nie przeczyta „przytrzymaj”: krótkie dotknięcie zaczyna nagranie, a następne je kończy. Przytrzymanie działa jak zwykle. */
  tapToRecord?: boolean | undefined;
  /** Dyktowanie odpowiedzi lekcji: teksty mówią o odpowiedzi i o tym, jak skończyć (bez „Nagraj”/„przytrzymaj”). */
  dictation?: boolean;
  /** Dyktowanie zastąpi odpowiedź, która już jest w polu (poprawka): przycisk mówi „od nowa”. */
  dictateAgain?: boolean;
  onPrepare(): void;
  onStart(): void;
  /** Tylko przy `tapToRecord`: nagranie trwa, choć nikt nie trzyma przycisku. */
  onHandsFree?: (() => void) | undefined;
  onStop(): void;
  onCancel(): void;
}

/** Krótsze naciśnięcie to dotknięcie, nie przytrzymanie. */
const TAP_MS = 500;

const initialGesture: GestureState = { owner: null, active: false };

function keyOwner(key: string): GestureOwner | null {
  if (key === " " || key === "Spacebar") return { kind: "key", key: "Space" };
  if (key === "Enter") return { kind: "key", key: "Enter" };
  return null;
}

/** Takes the place of the record control once the microphone is gone. Always mounted: a live region has to exist before its text. */
export function MicDeniedNotice({ notice }: { notice: string | null }) {
  return <p className="kid-record-status" role="status" data-testid="kid-mic-denied-notice">{notice}</p>;
}

/** Shared hold-to-speak control with an accessible click/toggle alternative. */
export function SpeechRecordButton({ phase, ready, disabled, level, notice = null, mode, tapToRecord = false, dictation = false, dictateAgain = false, onPrepare, onStart, onHandsFree, onStop, onCancel }: SpeechRecordButtonProps) {
  const [gesture, dispatch] = useReducer(
    (state: GestureState, event: Parameters<typeof reduceRecordingGesture>[1]) => reduceRecordingGesture(state, event).state,
    initialGesture,
  );
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const pressedAtRef = useRef(0);
  const blocked = disabled || (phase !== "idle" && phase !== "recording");

  useEffect(() => {
    if (phase === "idle") dispatch({ type: "settled" });
  }, [phase]);

  function act(event: Parameters<typeof reduceRecordingGesture>[1]): void {
    const staleAfterIdle = event.type === "start" && phaseRef.current === "idle" && gesture.active;
    const currentGesture = staleAfterIdle ? initialGesture : gesture;
    const result = reduceRecordingGesture(currentGesture, event);
    if (staleAfterIdle) dispatch({ type: "settled" });
    dispatch(event);
    if (result.action === "start") onStart();
    else if (result.action === "stop") onStop();
    else if (result.action === "cancel") onCancel();
  }

  function begin(owner: GestureOwner): void {
    if (blocked || phaseRef.current !== "idle") return;
    if (!ready) {
      onPrepare();
      return;
    }
    act({ type: "start", owner });
  }

  function release(owner: GestureOwner): void {
    act({ type: "release", owner });
  }

  function cancel(owner?: GestureOwner): void {
    act({ type: "cancel", ...(owner === undefined ? {} : { owner }) });
  }

  function ownsGesture(pointerId: number): boolean {
    return gesture.owner?.kind === "pointer" && gesture.owner.id === pointerId;
  }

  /** Nagranie zostaje bez właściciela, jak po starcie automatycznym: kończy je następne dotknięcie. */
  function letGo(): void {
    dispatch({ type: "settled" });
    onHandsFree?.();
  }

  function toggle(): void {
    if (blocked) return;
    if (phase === "idle") pressedAtRef.current = Date.now();
    // Jak w trybie „przytrzymaj”: drugie z dwóch szybkich dotknięć nie kończy nagrania.
    else if (tapToRecord && Date.now() - pressedAtRef.current < TAP_MS) return;
    // Automatyczny start nie ma właściciela gestu. Pierwszy klik zatrzymuje
    // rzeczywiście trwające nagranie, zamiast ponownie żądać startu.
    if (phase === "recording" && !gesture.active) {
      onStop();
      return;
    }
    if (phase === "idle" && !ready) {
      onPrepare();
      return;
    }
    if (phase === "idle" || phase === "recording") act({ type: "toggle" });
    if (tapToRecord && phase === "idle") onHandsFree?.();
  }

  const levelValue = level === null ? null : Math.round(Math.max(0, Math.min(1, level)) * 100);
  const nativeDisabled = disabled || (phase !== "idle" && phase !== "recording" && phase !== "starting");
  // Po starcie automatycznym albo kliknięciem nikt nie trzyma przycisku: kończy dotknięcie, także w trybie „przytrzymaj”.
  const finish = messages.kid.recordingFinish[mode === "hold" && gesture.owner !== null ? "hold" : "toggle"];
  const status = phase === "preparing" || phase === "starting" ? messages.kid.recordingStarting
    : phase === "recording" ? dictation ? messages.kid.recordingListen : finish
      : phase === "stopping" ? dictation ? messages.kid.dictationRecognizing : messages.kid.recordingFinishing
        : ready || dictation ? null : messages.kid.recordingPermission[mode];
  const wordLabel = mode === "hold" ? messages.kid.recordHold : messages.kid.record;
  const dictationLabel = dictateAgain ? messages.kid.dictationAgain : messages.kid.dictationRecord;
  const label = phase === "recording" ? dictation ? messages.kid.dictationStop : messages.kid.recordingListen
    : !ready && phase === "idle" ? messages.kid.recordingEnableMic
      : dictation ? dictationLabel : wordLabel;

  return (
    <div className="kid-record-controls" data-testid="kid-record-controls">
      <button
        type="button"
        className="kid-primary kid-record-button"
        data-testid="kid-record"
        data-ready={ready}
        data-phase={phase}
        data-sound-active={phase === "recording" || undefined}
        aria-pressed={phase === "recording"}
        disabled={nativeDisabled}
        aria-disabled={blocked && phase !== "starting"}
        onPointerDown={(event) => {
          if (mode === "hold" && !disabled && !gesture.active &&
              (event.pointerType !== "mouse" || event.button === 0) &&
              (phase === "starting" || phase === "recording")) {
            event.preventDefault();
            // Drugie z dwóch szybkich dotknięć nie kończy tego, co zaczęło pierwsze.
            if (tapToRecord && (phase === "starting" || Date.now() - pressedAtRef.current < TAP_MS)) return;
            if (phase === "starting") onCancel();
            else onStop();
            return;
          }
          if (mode !== "hold" || blocked || gesture.active || (event.pointerType === "mouse" && event.button !== 0)) return;
          event.preventDefault();
          if (!ready) {
            onPrepare();
            return;
          }
          try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* capture may be unavailable in a test host */ }
          pressedAtRef.current = Date.now();
          begin({ kind: "pointer", id: event.pointerId });
        }}
        onPointerUp={(event) => {
          if (mode !== "hold") return;
          // Puszczenie, zanim włączy się mikrofon, też zostawia nagranie: nie ma jeszcze czego kończyć.
          if (tapToRecord && ownsGesture(event.pointerId) && (phase === "starting" || Date.now() - pressedAtRef.current < TAP_MS)) letGo();
          else release({ kind: "pointer", id: event.pointerId });
        }}
        onPointerCancel={(event) => {
          if (mode !== "hold") return;
          // Dotyk zabrany przez system: dziecko, które nie czyta, nie dowiedziałoby się, że nagranie przepadło.
          if (tapToRecord && ownsGesture(event.pointerId)) letGo();
          else cancel({ kind: "pointer", id: event.pointerId });
        }}
        onLostPointerCapture={(event) => {
          if (mode === "hold") cancel({ kind: "pointer", id: event.pointerId });
        }}
        onKeyDown={(event) => {
          if (mode !== "hold") return;
          const owner = keyOwner(event.key);
          if (!owner) return;
          event.preventDefault();
          // Autostart nie należy do gestu klawisza: puszczenie Space/Enter
          // nie może przypadkiem zamienić ciszy w wysłaną próbę.
          if (phase !== "idle") return;
          if (!ready && phase === "idle") {
            if (!event.repeat) onPrepare();
            return;
          }
          act({ type: "start", owner, repeat: event.repeat });
        }}
        onKeyUp={(event) => {
          if (mode !== "hold") return;
          const owner = keyOwner(event.key);
          if (owner) {
            event.preventDefault();
            release(owner);
          }
        }}
        onBlur={() => {
          if (gesture.owner?.kind === "key") cancel(gesture.owner);
        }}
        onKeyDownCapture={(event) => {
          if (event.key === "Escape" && (gesture.active || phase === "starting" || phase === "recording")) {
            event.preventDefault();
            if (gesture.active) act({ type: "escape" });
            else onCancel();
          }
        }}
        onClick={(event) => {
          event.preventDefault();
          // `detail` 0: a click without a pointer or a key of ours (switch, screen reader), which cannot hold.
          if (mode === "toggle" || event.detail === 0) toggle();
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <KidIcon name="microphone" />
        <span>{label}</span>
        {phase === "recording" && <SoundRing testId="kid-recording-ring" />}
      </button>
      {(notice ?? status) !== null && <p className="kid-record-status" role="status" data-testid="kid-record-status">{notice ?? status}</p>}
      {levelValue !== null && phase === "recording" && (
        <div className="kid-input-level" data-testid="kid-input-level" role="meter" aria-label={messages.kid.recordingLevel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={levelValue}>
          <span style={{ transform: `scaleX(${levelValue / 100})` }} />
        </div>
      )}
    </div>
  );
}

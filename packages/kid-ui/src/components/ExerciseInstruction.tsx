import type { ReactNode, Ref } from "react";
import { messages } from "@learning/contracts";
import { ProfileAvatar } from "../illustrations/ProfileAvatar";
import { ListenButton } from "./ListenButton";
import { SoundRing } from "../motion/SoundRing";
import { lineFit } from "../exercises/text-fit";
import classes from "./ExerciseInstruction.module.css";

export interface ExerciseInstructionAudio {
  onPlay: () => void;
  disabled: boolean;
  ref?: Ref<HTMLButtonElement>;
  /** Nagranie gra teraz: pierścień dźwięku i `data-sound-active` jak w `GuidanceButton`. */
  playing?: boolean;
  /** Własna etykieta dostępności (domyślnie `messages.kid.listen`). */
  label?: string;
  /** Przycisk wyróżniony (dziecko ma go nacisnąć, np. zablokowane autoodtwarzanie). */
  attention?: boolean;
}

/** Powyżej tylu znaków polecenie obok zwierzaka ma na telefonie wiersz więcej niż bez niego, więc zwierzak oddaje mu
 * miejsce przy pisaniu (klawiatura zmniejsza okno) i w niskim oknie, a w wysokim dopiero powyżej `VERY_LONG_INSTRUCTION`. */
const LONG_INSTRUCTION = 50;
const VERY_LONG_INSTRUCTION = 100;

/** Głośnik bodźca większy niż zwykły odsłuch; w niskim oknie token wraca do 48 px. */
const SPEAKER_SIZE = { width: "var(--kid-task-speaker)", height: "var(--kid-task-speaker)" };

/** Instrukcja zadania w dymku zwierzaka z profilu dziecka, opcjonalny odsłuch bodźca przez
 * kontroler sesji (z przodu) i opcjonalny odsłuch samej instrukcji (`guidance`, za tekstem). */
export function ExerciseInstruction({ instruction, avatarKey, audio, guidance }: {
  instruction: string;
  avatarKey?: string | undefined;
  audio?: ExerciseInstructionAudio;
  guidance?: ReactNode;
}) {
  return (
    <header className={`kid-exercise-instruction ${classes.root}`} data-testid="kid-instruction" data-long={instruction.length > VERY_LONG_INSTRUCTION ? "very" : instruction.length > LONG_INSTRUCTION || undefined}>
      <div className={`kid-exercise-instruction-icon ${classes.pet}`} aria-hidden="true"><ProfileAvatar avatarKey={avatarKey} /></div>
      {audio && (
        <ListenButton ref={audio.ref} disabled={audio.disabled} onClick={audio.onPlay}
          aria-label={audio.label ?? messages.kid.listen} data-testid="kid-play" className={classes.speaker} style={SPEAKER_SIZE}
          data-sound-active={audio.playing || undefined} data-attention={audio.attention || undefined}>
          {audio.playing && <SoundRing />}
        </ListenButton>
      )}
      {/* Cel fokusu po powrocie do zadania bez pola do pisania (`LearnScreen`). */}
      <span className={classes.text} style={lineFit(instruction)} data-testid="kid-instruction-text" tabIndex={-1}>{instruction}</span>
      {guidance}
    </header>
  );
}

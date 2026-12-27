import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type Ref } from "react";
import { messages, type KidDeckDto, type UiAudioAnyKey } from "@learning/contracts";
import { GuidanceButton } from "../components/GuidanceButton";
import { MicrophoneSettingsButton } from "../components/MicrophoneSettingsButton";
import { KidIcon } from "../components/KidIcon";
import { ActionButton } from "../components/ActionButton";
import { Chip } from "../components/Chip";
import { EndSessionConfirm } from "../components/EndSessionConfirm";
import { RowList, RowListItem } from "../components/RowList";
import { EmptyScene } from "../illustrations/EmptyScene";
import { ProfileAvatar } from "../illustrations/ProfileAvatar";
import { format, pluralForm } from "../format";
import { KidScreen } from "../layout/KidScreen";
import { formatDeckTestDate, groupDecks, isStartedDeck } from "./deck-presentation";
import { MASTERY_STAR_MAX, starsForFraction } from "./stars";
import { MeaningVisualView } from "../visuals/MeaningVisualView";
import { useAutoFocus } from "./useAutoFocus";
import { useSystemBack } from "../system-back";
import { m } from "motion/react";
import { kidCoverHoverScale, kidEntranceAnimate, kidEntranceInitial, kidSpringGentle, kidStaggerDelay } from "../motion/kid-motion";

function wordCount(count: number): string {
  return `${count} ${pluralForm(count, [messages.kid.wordSingular, messages.kid.wordFew, messages.kid.wordMany])}`;
}

/** Opis zestawu pod tytułem: liczba słów albo przedmiot lekcji. */
function deckMeta(deck: KidDeckDto): string {
  return deck.kind === "lesson" && deck.subjectTitle
    ? format(messages.kid.lessonSubjectLabel, { subject: deck.subjectTitle })
    : wordCount(deck.itemCount);
}

export function hasCover(deck: KidDeckDto): boolean {
  return Boolean(deck.coverAssetId || deck.coverVisual);
}

export function DeckCover({ deck, mediaUrl, canHover = false }: { deck: KidDeckDto; mediaUrl: (assetId: string) => string; canHover?: boolean }) {
  if (deck.coverAssetId) {
    return <m.img className="kid-deck-cover" src={mediaUrl(deck.coverAssetId)} alt="" data-testid="kid-deck-cover" whileHover={canHover ? { scale: kidCoverHoverScale } : undefined} transition={kidSpringGentle} />;
  }
  return deck.coverVisual ? <MeaningVisualView visual={deck.coverVisual} mediaUrl={mediaUrl} /> : null;
}

function DeckStars({ deck }: { deck: KidDeckDto }) {
  const stars = starsForFraction(deck.independentlyRecalledCount, deck.itemCount);
  return (
    <p className="kid-deck-stars" data-testid="kid-deck-stars" role="img" aria-label={format(messages.kid.deckStarsLabel, { n: stars })}>
      {"★".repeat(stars)}{"☆".repeat(MASTERY_STAR_MAX - stars)}
    </p>
  );
}

function DeckTestDate({ deck }: { deck: KidDeckDto }) {
  const date = formatDeckTestDate(deck.testDate, new Date().getFullYear());
  return date === null ? null : (
    <Chip tone="warm" icon="calendar" className="kid-deck-test-date" data-testid="kid-deck-test-date">{`${messages.kid.testDateLabel}: ${date.replaceAll(" ", "\u00a0")}`}</Chip>
  );
}

/** Z DOM, nie z refa: Motion podpina ref tylko przy montowaniu, więc przycisk, który dopiero stał się pierwszy, by go nie dostał. */
function focusFirstMainAction(): void {
  document.querySelector<HTMLElement>(".kid-deck-actions button")?.focus({ preventScroll: true });
}

/** Ekran wyboru zestawu: zaczęty i polecane jako duże karty, pozostałe w jednej liście z podziałem na wiersze. */
export function DeckScreen({
  decks,
  childName,
  avatarKey,
  todayActivitySeconds,
  mediaUrl,
  microphone,
  micDenied,
  onToggleMicrophone,
  onStart,
  onMockTest,
  onEndActive,
  onSwitchProfile,
  headerActions,
  onGuidance,
  hasGuidance = () => false,
  endVoice,
}: {
  decks: KidDeckDto[];
  childName: string;
  avatarKey?: string;
  todayActivitySeconds?: number;
  mediaUrl?: (assetId: string) => string;
  microphone: boolean;
  micDenied: boolean;
  onToggleMicrophone: (on: boolean) => void;
  onStart: (deckId: string) => void;
  onMockTest?: (deckId: string) => void;
  onEndActive?: (deck: KidDeckDto) => void;
  /** Shown only when another profile exists: a mistaken profile tap must not force learning on a sibling's account. */
  onSwitchProfile?: () => void;
  headerActions?: ReactNode;
  onGuidance?: (key: UiAudioAnyKey) => Promise<void>;
  /** Czy jest nagranie dodane po pierwszym wdrożeniu; bez niego nie ma głośnika. */
  hasGuidance?: (key: UiAudioAnyKey) => boolean;
  /** Pytanie o koniec na głos, tylko dla dziecka, które nie czyta. */
  endVoice?: { onPlay: () => Promise<void>; onStop: () => void };
}) {
  const groups = groupDecks(decks);
  const resolveMediaUrl = mediaUrl ?? ((id: string) => `/api/v1/media/${id}`);
  const firstButtonRef = useAutoFocus<HTMLButtonElement>(true);
  const minutesToday = Math.floor((todayActivitySeconds ?? 0) / 60);
  const cardSections = [
    { kind: "started", title: messages.kid.startedTitle, decks: groups.started },
    { kind: "recommended", title: messages.kid.recommendedTitle, decks: groups.recommended },
  ].filter((section) => section.decks.length > 0);
  // Pytanie pamięta swój zestaw: odświeżenie listy może w tym czasie zabrać mu zaczętą sesję.
  const [askedDeck, setAskedDeck] = useState<KidDeckDto | null>(null);
  // Dziecko ma najwyżej jedną aktywną sesję, więc jeden przycisk do oddania fokusu.
  const endButtonRef = useRef<HTMLButtonElement>(null);
  const guidanceKey = decks.length > 0 ? "deck_select" : hasGuidance("ask_parent_deck") ? "ask_parent_deck" : null;
  const guidance = onGuidance && guidanceKey && <GuidanceButton audioKey={guidanceKey} onPlay={onGuidance} testId="kid-deck-guidance" />;
  // Nagranie pyta o zestaw, więc przy kartkówce głosu nie ma.
  const endVoiceOf = (deck: KidDeckDto | null) => deck?.activeSession?.mode === "mock_test" ? undefined : endVoice?.onPlay;
  const onAskEnd = onEndActive && ((deck: KidDeckDto) => { setAskedDeck(deck); void endVoiceOf(deck)?.(); });
  const dismissEndQuestion = () => {
    setAskedDeck(null);
    endVoice?.onStop();
    if (endButtonRef.current) endButtonRef.current.focus({ preventScroll: true });
    else focusFirstMainAction();
  };
  useSystemBack(askedDeck ? dismissEndQuestion : onSwitchProfile ?? null);
  // Zmiana zaczętej sesji przebudowuje karty: fokus z przycisku, który zniknął, przechodzi na pierwszą główną akcję.
  const focusedBefore = typeof document === "undefined" ? null : document.activeElement;
  useEffect(() => {
    if (focusedBefore && !focusedBefore.isConnected) focusFirstMainAction();
  }, [groups.started[0]?.activeSession?.sessionId]);

  const greeting = (
    <>
      {childName && <span className="kid-inline-avatar"><ProfileAvatar avatarKey={avatarKey} size={40} /></span>}
      <span className="kid-deck-profile__text">
        {childName && <span className="kid-greeting">{format(messages.kid.greeting, { name: childName })}</span>}
        {childName && onSwitchProfile && " "}
        {onSwitchProfile && <span className="kid-deck-profile__switch">{messages.kid.switchProfile}</span>}
      </span>
    </>
  );

  return (
    <KidScreen role="main" className="kid-screen kid-deck-screen" data-testid="kid-deck-screen">
      <KidScreen.Header>
        <header className="kid-deck-header">
          <div className="kid-deck-header__row">
            <div className="kid-greeting-row">
              {onSwitchProfile
                ? <ActionButton variant="text" size="sm" fullWidth={false} className="kid-deck-profile" data-testid="kid-switch-profile" onClick={onSwitchProfile}>{greeting}</ActionButton>
                : greeting}
            </div>
            {headerActions}
          </div>
          <div className="kid-deck-header__row">
            <div className="kid-deck-header__title">
              <h1>{messages.kid.decksTitle}</h1>
              {minutesToday > 0 && <p className="kid-daily-activity" data-testid="kid-daily-activity">
                {format(pluralForm(minutesToday, [messages.kid.kidDailyActivityOne, messages.kid.kidDailyActivityFew, messages.kid.kidDailyActivityMany]), { n: minutesToday })}
              </p>}
            </div>
            <div className="kid-deck-screen__header-actions">
              {/* Bez zestawów katalog nagrań bywa spóźniony: głośnik czeka na zajętym miejscu, więc nie rusza tytułu ani mikrofonu. */}
              {guidance || (decks.length === 0 && <span className="kid-guidance-slot" />)}
              <MicrophoneSettingsButton microphone={microphone} micDenied={micDenied} onToggleMicrophone={onToggleMicrophone} />
            </div>
          </div>
        </header>
      </KidScreen.Header>
      <KidScreen.Content className="kid-deck-content">
        {decks.length === 0 ? (
          <div className="kid-deck-empty">
            <EmptyScene className="kid-deck-empty__scene" />
            <p className="kid-hint" data-testid="kid-no-decks"><KidIcon name="book" />{messages.kid.noDecksAskParent}</p>
          </div>
        ) : (
          <>
            {cardSections.map((section, sectionIndex) => (
              <section key={section.kind} aria-label={section.title} data-kind={section.kind}>
                <ul className="kid-deck-list">
                  {section.decks.map((deck, index) => (
                    <DeckCard
                      key={deck.deckId}
                      deck={deck}
                      mediaUrl={resolveMediaUrl}
                      onStart={onStart}
                      onMockTest={onMockTest}
                      onAskEnd={onAskEnd}
                      buttonRef={sectionIndex === 0 && index === 0 ? firstButtonRef : undefined}
                      endButtonRef={endButtonRef}
                      index={sectionIndex * groups.started.length + index}
                      sectionLabel={section.title}
                      sectionTestId={index === 0 ? `kid-section-${section.kind}` : undefined}
                    />
                  ))}
                </ul>
              </section>
            ))}
            {groups.other.length > 0 && (
              <section aria-label={messages.kid.otherDecksTitle} data-kind="other">
                <h2 className="kid-deck-group-title" data-testid="kid-section-other">{messages.kid.otherDecksTitle}</h2>
                <RowList className="kid-deck-rows">
                  {groups.other.map((deck, index) => (
                    <DeckRow
                      key={deck.deckId}
                      deck={deck}
                      mediaUrl={resolveMediaUrl}
                      onStart={onStart}
                      onMockTest={onMockTest}
                      buttonRef={cardSections.length === 0 && index === 0 ? firstButtonRef : undefined}
                    />
                  ))}
                </RowList>
              </section>
            )}
          </>
        )}
        <EndSessionConfirm
          open={askedDeck !== null}
          mockTest={askedDeck?.activeSession?.mode === "mock_test"}
          fromList
          busy={false}
          onContinue={() => { setAskedDeck(null); if (askedDeck) onStart(askedDeck.deckId); }}
          onEnd={() => { setAskedDeck(null); if (askedDeck) onEndActive?.(askedDeck); }}
          onSpeak={endVoiceOf(askedDeck)}
          onDismiss={dismissEndQuestion}
        />
      </KidScreen.Content>
    </KidScreen>
  );
}

interface DeckActionProps {
  deck: KidDeckDto;
  onStart: (deckId: string) => void;
  onMockTest?: (deckId: string) => void;
  onAskEnd?: (deck: KidDeckDto) => void;
  buttonRef?: Ref<HTMLButtonElement>;
  endButtonRef?: Ref<HTMLButtonElement>;
}

/**
 * Dotknięcie karty albo wiersza zaczyna naukę tak jak główny przycisk. To ułatwienie dla palca:
 * klawiatura i czytnik ekranu mają tylko przyciski, a pas wokół słabszej akcji nie zaczyna niczego.
 */
function startOnTap(start: () => void) {
  return (event: MouseEvent) => {
    if ((event.target as Element).closest("button, .kid-deck-secondary") === null) start();
  };
}

function DeckActions({ deck, onStart, onMockTest, onAskEnd, buttonRef, endButtonRef, inRow = false, leading = false }: DeckActionProps & {
  inRow?: boolean;
  /** Tylko pierwsza karta ma wypełniony przycisk: na ekranie wyróżnia się jeden krok. */
  leading?: boolean;
}) {
  const started = isStartedDeck(deck);
  const startLabel = started ? messages.kid.resumeSession : messages.kid.deckStart;
  return (
    <div className="kid-deck-actions">
      <ActionButton ref={buttonRef} variant={leading ? "filled" : "tonal"} size={inRow ? "sm" : "lg"} fullWidth={!inRow} data-testid={started ? "kid-resume-session" : "kid-deck"} aria-label={`${startLabel}: ${deck.title}`} onClick={() => onStart(deck.deckId)}>
        {startLabel}
        <span className="kid-visually-hidden">{deck.title}</span>
        <KidIcon name="arrow-right" />
      </ActionButton>
      {started && onAskEnd && (
        <div className="kid-deck-secondary">
          <ActionButton ref={endButtonRef} variant="tonal" size="sm" fullWidth={false} data-testid="kid-end-active-session" aria-label={`${messages.kid.endSession}: ${deck.title}`} onClick={() => onAskEnd(deck)}>
            <KidIcon name="close" />
            {messages.kid.endSession}
          </ActionButton>
        </div>
      )}
      {!started && !deck.resumeOnly && deck.mockTestAvailable && onMockTest && (
        <div className="kid-deck-secondary">
          <ActionButton variant="text" size="sm" fullWidth={false} data-testid="kid-mock-start" aria-label={`${messages.kid.mockTest}: ${deck.title}`} onClick={() => onMockTest(deck.deckId)}>
            {messages.kid.mockTest}
          </ActionButton>
        </div>
      )}
    </div>
  );
}

/** Duża karta zestawu zaczętego albo polecanego; `sectionLabel` to etykieta sekcji wewnątrz karty. */
export function DeckCard({ mediaUrl, index = 0, sectionLabel, sectionTestId, ...actions }: DeckActionProps & {
  mediaUrl: (assetId: string) => string;
  index?: number;
  sectionLabel?: string;
  /** Tylko pierwsza karta w grupie niesie nagłówek sekcji; pozostałe pokazują ten sam napis jako zwykły tekst. */
  sectionTestId?: string;
}) {
  const { deck, onStart } = actions;
  // Cover zoom is a Motion effect, but only precise pointers get hover.
  const [canHover] = useState(() => typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  return (
    <m.li initial={kidEntranceInitial} animate={kidEntranceAnimate} whileHover={{ y: -4 }} transition={{ ...kidSpringGentle, delay: kidStaggerDelay(index) }}>
      <article className="kid-deck-card kid-deck-tappable" data-testid="kid-deck-card" data-deck-id={deck.deckId} data-kind={deck.kind ?? "vocabulary"} onClick={startOnTap(() => onStart(deck.deckId))}>
        {sectionLabel && (sectionTestId
          ? <h2 className="kid-deck-card__label" data-testid={sectionTestId}>{sectionLabel}</h2>
          : <p className="kid-deck-card__label">{sectionLabel}</p>)}
        <div className="kid-deck-card__details">
          <DeckCover deck={deck} mediaUrl={mediaUrl} canHover={canHover} />
          <div className="kid-deck-card__info">
            <h3 className="kid-deck-card__title" data-testid="kid-deck-title">{deck.title}</h3>
            <p className="kid-deck-card__description" data-testid="kid-deck-meta">{deckMeta(deck)}</p>
            <DeckStars deck={deck} />
            <DeckTestDate deck={deck} />
          </div>
        </div>
        <DeckActions {...actions} leading={index === 0} />
      </article>
    </m.li>
  );
}

/** Wiersz zestawu z listy „Wszystkie zestawy”: te same akcje co na karcie, ale niższe i obok siebie, żeby lista dała się przejrzeć. */
export function DeckRow({ mediaUrl, ...actions }: DeckActionProps & { mediaUrl: (assetId: string) => string }) {
  const { deck, onStart } = actions;
  return (
    <RowListItem
      className="kid-deck-row kid-deck-tappable"
      data-testid="kid-deck-card"
      data-deck-id={deck.deckId}
      data-kind={deck.kind ?? "vocabulary"}
      onClick={startOnTap(() => onStart(deck.deckId))}
      leading={hasCover(deck) ? <DeckCover deck={deck} mediaUrl={mediaUrl} /> : null}
      title={<h3 className="kid-deck-row__title" data-testid="kid-deck-title">{deck.title}</h3>}
      description={
        <>
          <p className="kid-deck-row__description" data-testid="kid-deck-meta">{deckMeta(deck)}</p>
          <div className="kid-deck-row__progress">
            <DeckStars deck={deck} />
            <DeckTestDate deck={deck} />
          </div>
        </>
      }
      actions={<DeckActions {...actions} inRow />}
    />
  );
}

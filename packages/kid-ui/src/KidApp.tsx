"use client";

import { useEffect, useState, type ReactNode } from "react";
import { messages, type UiAudioAnyKey } from "@learning/contracts";
import type { KidApi } from "./api/KidApi";
import type { PlatformMedia } from "./media/platform";
import { NavigationContext, useSystemBack, type PlatformNavigation, type SystemBack } from "./system-back";
import type { KidScreen as KidScreenState, LearningSessionController } from "./session/session-controller";
import { DeckCover, DeckScreen, hasCover } from "./screens/DeckScreen";
import { LearnScreen } from "./screens/LearnScreen";
import { ExerciseAvatarContext } from "./exercises/exercise-guidance";
import { ProfileScreen } from "./screens/ProfileScreen";
import { SummaryScreen } from "./screens/SummaryScreen";
import { MockTestReadyScreen, MockTestSummaryScreen, SessionConflictScreen } from "./screens/MockTestSummaryScreen";
import { LessonMockTestSummaryScreen } from "./screens/LessonMockTestSummaryScreen";
import { useAutoFocus } from "./screens/useAutoFocus";
import { useLearningSession } from "./session/useLearningSession";
import type { LocalPreferences } from "./storage";
import { KidPage } from "./layout/KidPage";
import { GuidanceButton } from "./components/GuidanceButton";
import { KidIcon } from "./components/KidIcon";
import { KidThemeProvider } from "./theme/KidThemeProvider";
import { LazyMotion, MotionConfig, domAnimation, m } from "motion/react";
import { ScreenTransition } from "./motion/ScreenTransition";
import { kidLoadingDotAnimate, kidLoadingDotTransition } from "./motion/kid-motion";
import { ActionButton, ActionLink } from "./components/ActionButton";
import { KidScreen } from "./layout/KidScreen";

export interface ParentLinkConfig {
  label: string;
  href: string;
}

/**
 * Przenośny interfejs dziecka (plan zadania 9): KidApp({api, media, storage, navigation}).
 * Nie importuje Next.js ani kodu serwerowego — host web przekazuje klienta
 * HTTP z baseUrl, adaptery przeglądarkowe i pamięć lokalną; przyszły host
 * Capacitor podmieni wyłącznie te zależności.
 */
export function KidApp({
  api,
  media,
  storage,
  initialChildId,
  parentLink,
  headerActions,
  navigation,
}: {
  api: KidApi;
  media: PlatformMedia;
  storage: LocalPreferences;
  initialChildId?: string;
  parentLink?: ParentLinkConfig;
  headerActions?: ReactNode;
  navigation?: PlatformNavigation;
}) {
  return (
    <NavigationContext value={navigation ?? null}>
    <KidThemeProvider>
      <MotionConfig reducedMotion="user">
        <LazyMotion features={domAnimation}>
          <KidAppContent
        api={api}
        media={media}
        storage={storage}
        {...(initialChildId === undefined ? {} : { initialChildId })}
        {...(parentLink === undefined ? {} : { parentLink })}
        {...(headerActions === undefined ? {} : { headerActions })}
          />
        </LazyMotion>
      </MotionConfig>
    </KidThemeProvider>
    </NavigationContext>
  );
}

/** „Wstecz” na ekranach bez własnego stanu; `undefined` = ekran woła `useSystemBack` sam (pytanie o koniec, akcja w toku). */
function screenBack(screen: KidScreenState, controller: LearningSessionController): SystemBack | undefined {
  switch (screen.kind) {
    case "loading":
      return "hold";
    case "profile":
      return null;
    case "initError": {
      const exit = controller.initErrorExit();
      return exit && (() => leaveInitError(exit, controller));
    }
    case "summary":
    case "mockTestSummary":
    case "lessonMockTestSummary":
      return () => void controller.backToDecks();
    case "deck":
    case "learning":
    case "mockTestReady":
    case "sessionConflict":
      return undefined;
  }
}

function leaveInitError(exit: "decks" | "profiles", controller: LearningSessionController): void {
  void (exit === "decks" ? controller.backToDecks() : controller.switchProfile());
}

function InitErrorScreen({ screen, controller, actions }: { screen: Extract<KidScreenState, { kind: "initError" }>; controller: LearningSessionController; actions?: ReactNode }) {
  const mainRef = useAutoFocus();
  const exit = controller.initErrorExit();
  // Bez ponowienia zostaje tylko początek albo koniec sesji odrzucony przez serwer.
  const canRetry = screen.offline || screen.retryAndExit || exit !== "decks";
  const message = !canRetry && (screen.message === messages.errors.internal || screen.message === messages.errors.conflict) ? messages.kid.failedGoBack : screen.message;
  const back = exit && (
    <ActionButton type="button" {...(canRetry ? { variant: "outlined" as const } : { className: "kid-primary", ref: mainRef })} data-testid={exit === "decks" ? "kid-back-decks" : "kid-switch-profile"} onClick={() => leaveInitError(exit, controller)}>
      <KidIcon name={exit === "decks" ? "chevron-left" : "arrow-right"} />
      {exit === "decks" ? messages.kid.backToDecks : messages.kid.switchProfile}
    </ActionButton>
  );
  return (
    <KidScreen role="main" className="kid-screen kid-init-error-screen">
      {actions && <KidScreen.Header><header className="kid-top-bar">{actions}</header></KidScreen.Header>}
      <KidScreen.Content><p className="kid-hint" data-testid="kid-init-error" role="alert">{message}</p></KidScreen.Content>
      <KidScreen.Actions secondary={canRetry ? back : undefined}>
        {canRetry ? (
          <ActionButton ref={mainRef} type="button" className="kid-primary" data-testid="kid-retry" onClick={() => void controller.retry()}>
            <KidIcon name="retry" />
            {messages.kid.offlineRetry}
          </ActionButton>
        ) : back}
      </KidScreen.Actions>
    </KidScreen>
  );
}

/**
 * Ponowienie dla strony z serwera, której skrypty nie doszły albo się nie uruchomiły: nie ma wtedy
 * żadnego kodu, więc pokazuje je sam CSS po 15 s (`.kid-start-stalled`), a odnośnik do tego samego adresu wczytuje stronę od nowa (bez nowego wpisu w historii).
 * „Chwilka…” musi być widoczna już w HTML z serwera: daje to poza startowa panelu (`still` w `ScreenTransition`),
 * nie `initial={false}` na `AnimatePresence`, które zatrzymuje też wszystkie animacje w środku.
 */
function StartStalled() {
  return (
    <div className="kid-start-stalled" data-testid="kid-start-stalled">
      <p className="kid-hint" role="alert">{messages.kid.startStalled}</p>
      <ActionLink href="">
        <KidIcon name="retry" />
        {messages.kid.offlineRetry}
      </ActionLink>
    </div>
  );
}

/** Bouncing dots next to the loading message; the text stays the accessible status. */
function LoadingDots() {
  return (
    <span aria-hidden="true" data-testid="kid-loading-dots">
      {[0, 1, 2].map((index) => (
        <m.span
          key={index}
          animate={kidLoadingDotAnimate}
          transition={kidLoadingDotTransition(index)}
          style={{ display: "inline-block" }}
        >
          {" •"}
        </m.span>
      ))}
    </span>
  );
}

function KidAppContent({
  api,
  media,
  storage,
  initialChildId,
  parentLink,
  headerActions,
}: {
  api: KidApi;
  media: PlatformMedia;
  storage: LocalPreferences;
  initialChildId?: string;
  parentLink?: ParentLinkConfig;
  headerActions?: ReactNode;
}) {
  const { controller, screen } = useLearningSession({
    api,
    media,
    storage,
    ...(initialChildId === undefined ? {} : { initialChildId }),
  });

  useSystemBack(screenBack(screen, controller));

  const [started, setStarted] = useState(false);
  useEffect(() => setStarted(true), []);

  const actions = headerActions ?? (parentLink ? (
    <a href={parentLink.href} className="kid-parent-link" data-testid="kid-parent-link">
      {parentLink.label}
    </a>
  ) : undefined);

  switch (screen.kind) {
    case "loading":
      return (
        <KidPage mode="flow">
          <ScreenTransition screenId={screen.kind} still={!started}>
            <KidScreen role="main" className="kid-screen">
              <KidScreen.Content><p className="kid-hint" role="status">{messages.kid.loading}<LoadingDots /></p></KidScreen.Content>
              {!started && <KidScreen.Actions><StartStalled /></KidScreen.Actions>}
            </KidScreen>
          </ScreenTransition>
        </KidPage>
      );
    case "initError":
      return (
        <KidPage mode="flow">
          <ScreenTransition screenId={screen.kind}>
            <InitErrorScreen screen={screen} controller={controller} actions={actions} />
          </ScreenTransition>
        </KidPage>
      );
    case "profile":
      return (
        <KidPage mode="flow">
          <ScreenTransition screenId={screen.kind}>
            <ProfileScreen
              profiles={screen.profiles}
              onSelect={(childId) => void controller.selectProfile(childId)}
              headerActions={actions}
              onGuidance={(key: UiAudioAnyKey) => controller.playGuidance(key)}
            />
          </ScreenTransition>
        </KidPage>
      );
    case "deck": {
      const profile = screen.profiles.find(({ childId }) => childId === screen.childId);
      return (
        <KidPage mode="flow">
          {/* The started session can change in place (return to the page, microphone switch): another card slides under the finger. */}
          <ScreenTransition screenId={screen.kind} guardKey={screen.decks.map((deck) => deck.activeSession?.sessionId ?? "").join()}>
            <DeckScreen
              decks={screen.decks}
              childName={profile?.displayName ?? ""}
              avatarKey={profile?.avatarKey}
              todayActivitySeconds={profile?.todayActivitySeconds}
              mediaUrl={(assetId) => controller.mediaUrl(assetId)}
              microphone={screen.microphone}
              micDenied={screen.micDenied}
              onToggleMicrophone={(on) => controller.setMicrophone(on)}
              onStart={(deckId) => void controller.startLearning(deckId)}
              onMockTest={(deckId) => void controller.startMockTest(deckId)}
              onEndActive={(deck) => void controller.endActiveSession(deck)}
              onSwitchProfile={screen.profiles.length > 1 ? () => void controller.switchProfile() : undefined}
              headerActions={actions}
              onGuidance={(key: UiAudioAnyKey) => controller.playGuidance(key)}
              hasGuidance={(key) => controller.hasGuidance(key)}
              {...(profile?.canRead === false && controller.hasGuidance("end_set_question")
                ? { endVoice: { onPlay: () => controller.speakEndQuestion(), onStop: () => controller.stopGuidance() } } : {})}
            />
          </ScreenTransition>
        </KidPage>
      );
    }
    case "learning":
      return <KidPage mode="session"><ExerciseAvatarContext.Provider value={controller.avatarKeyOf(screen.session.childId)}><LearnScreen screen={screen} controller={controller} /></ExerciseAvatarContext.Provider></KidPage>;
    case "mockTestReady":
      return <KidPage mode="flow"><ScreenTransition screenId={screen.kind}><MockTestReadyScreen session={screen.session} onStart={() => controller.beginMockTest()} onCancel={() => controller.cancelMockTest()} /></ScreenTransition></KidPage>;
    case "mockTestSummary":
      return <KidPage mode="flow"><ScreenTransition screenId={screen.kind}><MockTestSummaryScreen summary={screen.summary} activity={controller.getActivityResult()} detailsLoading={screen.detailsLoading ?? false} detailsError={screen.detailsError ?? false} onRetryDetails={() => controller.retryMockTestSummaryDetails()} onPlay={(taskId, onStarted) => controller.playMockTestSolution(taskId, onStarted)} timedOut={screen.timedOut} onPractice={() => controller.learnAgain()} onChooseDeck={() => controller.backToDecks()} onSwitchProfile={controller.hasManyProfiles() ? () => controller.switchProfile() : undefined} /></ScreenTransition></KidPage>;
    case "lessonMockTestSummary":
      return <KidPage mode="flow"><ScreenTransition screenId={screen.kind}><LessonMockTestSummaryScreen summary={screen.summary} activity={controller.getActivityResult()} detailsLoading={screen.detailsLoading ?? false} detailsError={screen.detailsError ?? false} onRetryDetails={() => controller.retryMockTestSummaryDetails()} timedOut={screen.timedOut} onPractice={() => controller.learnAgain()} onChooseDeck={() => controller.backToDecks()} onSwitchProfile={controller.hasManyProfiles() ? () => controller.switchProfile() : undefined} /></ScreenTransition></KidPage>;
    case "sessionConflict":
      return <KidPage mode="flow"><ScreenTransition screenId={screen.kind}><SessionConflictScreen title={screen.active.title} mockTest={screen.active.activeSession?.mode === "mock_test"} cover={hasCover(screen.active) ? <DeckCover deck={screen.active} mediaUrl={(assetId) => controller.mediaUrl(assetId)} /> : undefined} onResume={() => controller.resumeConflictingSession()} onClose={() => controller.closeConflictingSession()} onBack={() => controller.backToDecks()} /></ScreenTransition></KidPage>;
    case "summary":
      return (
        <KidPage mode="flow">
          <ScreenTransition screenId={screen.kind}>
            <SummaryScreen
              summary={screen.summary}
              finished={screen.finished}
              allDone={screen.allDone}
              timeLimitReached={screen.timeLimitReached}
              profiles={screen.profiles}
              avatarKey={screen.profiles.find((profile) => profile.childId === screen.childId)?.avatarKey}
              onChooseDeck={() => void controller.backToDecks()}
              onSwitchProfile={() => void controller.switchProfile()}
              guidance={<GuidanceButton audioKey={screen.allDone ? "summary_all_done" : "summary"} onPlay={(key) => controller.playGuidance(key)} testId="kid-summary-guidance" />}
            />
          </ScreenTransition>
        </KidPage>
      );
  }
}

import type { PlatformNavigation, SystemBack } from "@learning/kid-ui";

const GUARD = "umiemBack";

function onGuard(): boolean {
  return (window.history.state as Record<string, unknown> | null)?.[GUARD] === true;
}

/**
 * „Wstecz” przeglądarki nad jednym wpisem-strażnikiem: gdy ekran ma akcję, nad wpisem aplikacji leży
 * drugi, z tym samym adresem i znacznikiem w `history.state`. „Wstecz” schodzi z niego, adapter woła
 * akcję i wraca na strażnika przez `history.go(1)`. Nowy `pushState` byłby tu bez gestu, a wpisy
 * dodane bez gestu Chrome przeskakuje, więc drugie „Wstecz” z rzędu wyrzuciłoby dziecko z aplikacji.
 * Z tego samego powodu pierwszy wpis czeka na dotknięcie. Na ekranie bez akcji strażnika nie ma.
 * Po przeładowaniu w sesji strażnik z poprzedniego dokumentu jest przejmowany, nie dokładany.
 *
 * Przyjęte okno: drugie „Wstecz”, zanim strażnik wróci (kilkanaście milisekund, dłużej na zablokowanej
 * stronie), może wyjść z aplikacji. Przepada wtedy tylko niewysłany szkic albo nagranie: sesję
 * i zapisane odpowiedzi trzyma serwer.
 *
 * Stan routera Next.js zostaje nietknięty: jego `pushState` sam kopiuje swoje dane do naszego wpisu,
 * a przejście między wpisami o tym samym adresie i drzewie niczego nie pobiera.
 */
export function createBrowserNavigation(): PlatformNavigation & { attach(): () => void } {
  let back: SystemBack = "hold";
  /** Od „Wstecz” albo naszego przejścia do zdarzenia, które je kończy: historia jest w drodze. */
  let moving = false;
  let returning: ReturnType<typeof setTimeout> | undefined;
  /** Dziecko dotknęło już tej strony. */
  let touched = false;

  function go(delta: 1 | -1): void {
    moving = true;
    window.history.go(delta);
  }

  /** Strażnik na wierzchu dokładnie wtedy, gdy ekran ma akcję; `"hold"` zostawia, co jest. */
  function align(): void {
    if (moving || back === "hold" || onGuard() === (back !== null)) return;
    if (back === null) go(-1);
    else if (touched) window.history.pushState({ [GUARD]: true }, "");
  }

  function onGesture(): void {
    touched = true;
    align();
  }

  function onPopState(): void {
    if (moving || onGuard()) {
      moving = false;
      align();
      return;
    }
    moving = true;
    // Po zdarzeniu React pokazał już ekran po akcji, więc wiadomo, czy strażnik jest nadal potrzebny.
    returning = setTimeout(() => {
      moving = false;
      if (back !== null) go(1);
    }, 0);
    if (typeof back === "function") back();
  }

  function onPageShow(event: PageTransitionEvent): void {
    if (!event.persisted) return;
    // Strona wróciła z pamięci przeglądarki: przejście przerwane jej opuszczeniem już się nie skończy,
    // a zaległy powrót na strażnika zostawiłby `moving` na stałe i połknął następne „Wstecz”.
    clearTimeout(returning);
    moving = false;
    align();
  }

  return {
    setBack(next) {
      back = next;
      align();
    },
    attach() {
      window.addEventListener("popstate", onPopState);
      window.addEventListener("pageshow", onPageShow);
      window.addEventListener("click", onGesture);
      window.addEventListener("keydown", onGesture);
      return () => {
        window.removeEventListener("popstate", onPopState);
        window.removeEventListener("pageshow", onPageShow);
        window.removeEventListener("click", onGesture);
        window.removeEventListener("keydown", onGesture);
      };
    },
  };
}

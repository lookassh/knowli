import { useImperativeHandle, useLayoutEffect, useRef, type Ref, type RefObject } from "react";

/**
 * Klawiatury Androida potrafią pominąć `autocomplete="off"` i podpowiedzieć całe słowo.
 * Pole, które choć raz było hasłem, Chromium zgłasza im jako „widoczne hasło”:
 * zwykle bez podpowiedzi, a litery zostają widoczne. Tylko w aplikacji Android
 * (WebView, `wv` w user agencie), bo Chrome ma własny menedżer haseł. Autouzupełnianie
 * Androida też widzi tu hasło: czy proponuje zapis albo wpis, pokaże dopiero telefon.
 */
export function useNoKeyboardSuggestions(ref: Ref<HTMLInputElement> | undefined): RefObject<HTMLInputElement | null> {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!);
  // Przed fokusem, który widoki ustawiają w `useEffect`: klawiatura czyta rodzaj pola przy otwarciu.
  useLayoutEffect(() => {
    if (!input.current || !/; wv\)/.test(navigator.userAgent)) return;
    const { type } = input.current;
    input.current.type = "password";
    input.current.type = type;
  }, []);
  return input;
}

import type { SessionSummaryDto } from "@learning/contracts";

/**
 * Czy wolno powiedzieć „Wszystkie zadania zrobione!”: lekcja doszła do końca, a ocenę ma każde zadanie
 * z planu. `taskBudget` sesji to liczba ocenianych zadań planu, bez kart, historyjki i „Skróć odpowiedź”
 * (`practiced` też ich nie liczy). Liczba wydanych zadań nie wystarcza: po limicie czasu historyjka
 * domyka lekcję, z której wyszła tylko część planu.
 */
export function lessonAllDone(summary: SessionSummaryDto, finished: boolean, taskBudget: number): boolean {
  const practiced = summary.objectives?.reduce((sum, objective) => sum + objective.practiced, 0) ?? 0;
  return finished && practiced > 0 && practiced >= taskBudget;
}

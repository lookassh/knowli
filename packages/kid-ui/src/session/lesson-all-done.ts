import type { SessionSummaryDto } from "@learning/contracts";

/**
 * Czy wolno powiedzieć „Wszystkie zadania zrobione!”: lekcja doszła do końca planu, a każde wydane zadanie
 * dostało ocenę. Pominięte jej nie ma, więc zdanie nie pada; zadanie „Skróć odpowiedź” też nie wchodzi do
 * `practiced`, dlatego taka lekcja zostaje przy zwykłym pożegnaniu.
 */
export function lessonAllDone(summary: SessionSummaryDto, finished: boolean): boolean {
  const practiced = summary.objectives?.reduce((sum, objective) => sum + objective.practiced, 0) ?? 0;
  return finished && practiced > 0 && practiced >= summary.assessedTasksIssued;
}

import { messages } from "@learning/contracts";
import { pluralForm } from "../format";

export function formatVisualCountLabel(count: number): string {
  return `${count} ${pluralForm(count, [messages.kid.visualItemSingular, messages.kid.visualItemFew, messages.kid.visualItemMany])}`;
}

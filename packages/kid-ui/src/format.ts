/** Podstawianie {pole} w stałych komunikatach z katalogu messages. */
export function format(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

/** Polska odmiana rzeczownika po liczbie: 1 słowo, 2 słowa, 5 słów. */
export function pluralForm(n: number, [one, few, many]: readonly [one: string, few: string, many: string]): string {
  const rule = new Intl.PluralRules("pl-PL").select(n);
  return rule === "one" ? one : rule === "few" ? few : many;
}

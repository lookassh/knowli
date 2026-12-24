import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as contracts from "./index";

const publicContract = contracts as unknown as Record<string, unknown>;

describe("publiczny kontrakt wskazówek Kid UI", () => {
  it("eksportuje walidowany katalog 17 stałych kluczy audio", () => {
    const keySchema = publicContract.UiAudioKeySchema as { options: string[]; safeParse(value: unknown): { success: boolean } };
    const dtoSchema = publicContract.UiAudioCatalogDtoSchema as { safeParse(value: unknown): { success: boolean } };
    expect(keySchema.options).toHaveLength(17);
    expect(dtoSchema.safeParse({ ready: false, assets: {} }).success).toBe(true);
    expect(dtoSchema.safeParse({ ready: true, assets: { correct: "not-a-uuid" } }).success).toBe(false);
  });

  it("nowe nagrania jadą obok katalogu: stara karta czyta nową odpowiedź, a nowa starą", () => {
    // Kształt schematu sprzed `extraAssets`, zapisany wprost: taki ma karta otwarta przed wdrożeniem.
    const oldSchema = z.object({ ready: z.boolean(), assets: z.partialRecord(contracts.UiAudioKeySchema, z.uuid()) });
    const id = "11111111-1111-4111-8111-111111111111";
    const response = contracts.UiAudioCatalogDtoSchema.parse({ ready: true, assets: { summary: id }, extraAssets: { recognition: id } });
    expect(response.extraAssets).toEqual({ recognition: id });
    expect(oldSchema.parse(response)).toEqual({ ready: true, assets: { summary: id } });
    // W `assets` ten sam klucz unieważniłby starej karcie cały katalog.
    expect(oldSchema.safeParse({ ready: true, assets: { recognition: id } }).success).toBe(false);
    expect(contracts.UiAudioCatalogDtoSchema.parse({ ready: true, assets: { summary: id } }).extraAssets).toBeUndefined();
    // Klucz dodany kiedyś później nie zabierze głosu dzisiejszej karcie.
    expect(contracts.UiAudioCatalogDtoSchema.safeParse({ ready: true, assets: {}, extraAssets: { added_later: id } }).success).toBe(true);
  });
});

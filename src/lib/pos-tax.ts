import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { roomTypesTable } from "@/db/schema";
import { calculateVat } from "@/lib/pricing";
import { setting } from "@/lib/settings";

export async function calculatePosTax(amount: number) {
  const [roomType] = await db
    .select({ taxRateBp: roomTypesTable.taxRateBp })
    .from(roomTypesTable)
    .where(eq(roomTypesTable.isActive, true))
    .orderBy(asc(roomTypesTable.name))
    .limit(1);
  const taxRateBp = roomType?.taxRateBp ?? 1750;
  if (!Number.isSafeInteger(taxRateBp) || taxRateBp < 0 || taxRateBp > 10_000) {
    throw new Error("The configured POS VAT rate must be between 0% and 100%.");
  }
  const taxInclusive = (await setting("PRICE_TAX_MODE")) !== "exclusive";
  return { ...calculateVat(amount, taxRateBp, taxInclusive), taxRateBp, taxInclusive };
}

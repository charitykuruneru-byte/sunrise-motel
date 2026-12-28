import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { and, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { menuItemsTable, quoteRequestsTable, roomTypeRatesTable, roomTypesTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { calculateStayQuote, nightsBetween, type NightlyLine } from "@/lib/pricing";
import { calculatePosTax } from "@/lib/pos-tax";
import { setting } from "@/lib/settings";
import { malawiDatePart, malawiYear, nowDate } from "@/lib/time";
import { revalidateLiveContent } from "@/lib/revalidate";
import { corporateQuoteReceivedEmail } from "@/lib/mail";
import { notifyByEmail } from "@/lib/notify";

export const dynamic = "force-dynamic";

type QuoteRoomRequest = { roomTypeId: string; quantity: number; guestsPerRoom: number };
type QuoteMealRequest = { mealPeriod: "breakfast" | "lunch" | "dinner"; menuItemId: string; servingsPerDay: number };
type QuoteLineItem =
  | {
      kind: "room";
      roomTypeId: string;
      roomType: string;
      quantity: number;
      guestsPerRoom: number;
      nights: number;
      nightlySubtotalPerRoom: number;
      subtotalPerRoom: number;
      taxPerRoom: number;
      totalPerRoom: number;
      subtotal: number;
      taxAmount: number;
      total: number;
      nightlyRates: NightlyLine[];
    }
  | {
      kind: "meal";
      menuItemId: string;
      mealPeriod: QuoteMealRequest["mealPeriod"];
      name: string;
      quantity: number;
      servingsPerDay: number;
      nights: number;
      unitPrice: number;
      subtotal: number;
      taxAmount: number;
      taxRateBp: number;
      total: number;
    };

function isQuoteRoomRequest(value: unknown): value is QuoteRoomRequest {
  if (!value || typeof value !== "object") return false;
  const room = value as Record<string, unknown>;
  return typeof room.roomTypeId === "string" &&
    Number.isInteger(Number(room.quantity)) &&
    Number.isInteger(Number(room.guestsPerRoom));
}

function validDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00+02:00`);
  return !Number.isNaN(date.getTime()) && malawiDatePart(date) === value;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      companyName?: string;
      contactName?: string;
      contactEmail?: string;
      contactPhone?: string;
      checkIn?: string;
      checkOut?: string;
      rooms?: QuoteRoomRequest[];
      meals?: QuoteMealRequest[];
      notes?: string;
    };
    const companyName = typeof body.companyName === "string" ? body.companyName.trim() : "";
    const contactName = typeof body.contactName === "string" ? body.contactName.trim() : "";
    const contactEmail = typeof body.contactEmail === "string" ? body.contactEmail.trim() : "";
    const contactPhone = typeof body.contactPhone === "string" ? body.contactPhone.trim() : "";
    const checkIn = typeof body.checkIn === "string" ? body.checkIn.trim() : "";
    const checkOut = typeof body.checkOut === "string" ? body.checkOut.trim() : "";
    const notes = typeof body.notes === "string" ? body.notes.trim() : "";
    const rawRooms: unknown[] = Array.isArray(body.rooms) ? body.rooms : [];
    if (rawRooms.length < 1 || rawRooms.length > 20 || !rawRooms.every(isQuoteRoomRequest)) {
      return NextResponse.json({ error: "Choose at least one valid room type and enter a room and guest count." }, { status: 400 });
    }
    const rooms = rawRooms;
    const roomsCount = rooms.reduce((sum, room) => sum + Number(room.quantity || 0), 0);
    const guestsCount = rooms.reduce((sum, room) => sum + Number(room.quantity || 0) * Number(room.guestsPerRoom || 0), 0);

    if (contactName.length < 2 || contactName.length > 160) {
      return NextResponse.json({ error: "Enter the contact person's name." }, { status: 400 });
    }
    if (companyName.length < 2 || companyName.length > 180) {
      return NextResponse.json({ error: "Enter the company or organisation that will be billed." }, { status: 400 });
    }
    if (!contactEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      return NextResponse.json({ error: "Enter a valid company billing email address." }, { status: 400 });
    }
    if (companyName.length > 180 || contactEmail.length > 180 || contactPhone.length > 40 || notes.length > 2000) {
      return NextResponse.json({ error: "One or more fields exceed the allowed length." }, { status: 400 });
    }
    if (!validDate(checkIn) || !validDate(checkOut) || checkIn < malawiDatePart(nowDate()) || checkOut <= checkIn) {
      return NextResponse.json({ error: "Choose valid future arrival and departure dates." }, { status: 400 });
    }
    const nights = nightsBetween(checkIn, checkOut);
    if (nights < 1 || nights > 365) {
      return NextResponse.json({ error: "Stay length must be between 1 and 365 nights." }, { status: 400 });
    }
    if (roomsCount < 1 || roomsCount > 40 ||
        rooms.some((room) => !room.roomTypeId || !Number.isInteger(Number(room.quantity)) || Number(room.quantity) < 1 || Number(room.quantity) > 40 ||
          !Number.isInteger(Number(room.guestsPerRoom)) || Number(room.guestsPerRoom) < 1 || Number(room.guestsPerRoom) > 20)) {
      return NextResponse.json({ error: "Choose at least one room type and enter a valid room and guest count." }, { status: 400 });
    }
    if (guestsCount > 200) return NextResponse.json({ error: "Guest count is above the maximum for an inquiry." }, { status: 400 });
    const rawMeals: unknown[] = Array.isArray(body.meals) ? body.meals : [];
    if (rawMeals.length > 3 || rawMeals.some((value) => {
      if (!value || typeof value !== "object") return true;
      const meal = value as Record<string, unknown>;
      return !["breakfast", "lunch", "dinner"].includes(String(meal.mealPeriod)) ||
        typeof meal.menuItemId !== "string" ||
        !Number.isSafeInteger(meal.servingsPerDay) ||
        Number(meal.servingsPerDay) < 1 || Number(meal.servingsPerDay) > 200;
    })) {
      return NextResponse.json({ error: "Choose valid meal options and servings per day." }, { status: 400 });
    }
    const meals = rawMeals as QuoteMealRequest[];
    if (new Set(meals.map((meal) => meal.mealPeriod)).size !== meals.length) {
      return NextResponse.json({ error: "Choose no more than one meal option for each meal period." }, { status: 400 });
    }

    const roomIds = [...new Set(rooms.map((room) => room.roomTypeId))];
    const roomTypes = await db.select().from(roomTypesTable)
      .where(and(inArray(roomTypesTable.id, roomIds), sql`${roomTypesTable.isActive} = true`));
    if (roomTypes.length !== roomIds.length) {
      return NextResponse.json({ error: "One of the selected room types is no longer available for quoting. Refresh and try again." }, { status: 400 });
    }
    const rates = await db.select().from(roomTypeRatesTable)
      .where(and(inArray(roomTypeRatesTable.roomTypeId, roomIds), sql`${roomTypeRatesTable.isActive} = true`));
    const taxInclusive = (await setting("PRICE_TAX_MODE")) !== "exclusive";

    const lineItems: QuoteLineItem[] = rooms.map((requested) => {
      const room = roomTypes.find((item) => item.id === requested.roomTypeId);
      if (!room) throw new Error("A requested room type disappeared while calculating the quote.");
      const quote = calculateStayQuote({
        room,
        rates: rates.filter((rate) => rate.roomTypeId === room.id),
        checkIn,
        checkOut,
        guests: Number(requested.guestsPerRoom),
        taxInclusive,
      });
      if (!quote.meetsMinimumNights) {
        throw new Error(`${room.name} requires at least ${quote.minimumNights} night(s).`);
      }
      return {
        kind: "room" as const,
        roomTypeId: room.id,
        roomType: room.name,
        quantity: Number(requested.quantity),
        guestsPerRoom: Number(requested.guestsPerRoom),
        nights: quote.nights,
        nightlySubtotalPerRoom: quote.nightlySubtotal,
        subtotalPerRoom: quote.subtotal,
        taxPerRoom: quote.taxAmount,
        totalPerRoom: quote.total,
        subtotal: quote.subtotal * Number(requested.quantity),
        taxAmount: quote.taxAmount * Number(requested.quantity),
        total: quote.total * Number(requested.quantity),
        nightlyRates: quote.nightly,
      };
    });
    const menuItems = meals.length
      ? await db.select().from(menuItemsTable).where(inArray(menuItemsTable.id, meals.map((meal) => meal.menuItemId)))
      : [];
    if (menuItems.length !== new Set(meals.map((meal) => meal.menuItemId)).size) {
      return NextResponse.json({ error: "One of the selected meals is no longer available. Refresh and try again." }, { status: 400 });
    }
    const mealLines = await Promise.all(meals.map(async (requested) => {
      const item = menuItems.find((menuItem) => menuItem.id === requested.menuItemId);
      const breakfastOnly = item?.category.toLowerCase().includes("breakfast") || item?.name.toLowerCase().includes("breakfast");
      if (!item || !item.isAvailable ||
          (item.mealPeriod && item.mealPeriod !== requested.mealPeriod) ||
          (breakfastOnly && requested.mealPeriod !== "breakfast")) {
        throw new Error(`The selected ${requested.mealPeriod} item is no longer available.`);
      }
      const quantity = requested.servingsPerDay * nights;
      const baseAmount = item.price * quantity;
      const tax = await calculatePosTax(baseAmount);
      return {
        kind: "meal" as const,
        menuItemId: item.id,
        mealPeriod: requested.mealPeriod,
        name: item.name,
        quantity,
        servingsPerDay: requested.servingsPerDay,
        nights,
        unitPrice: item.price,
        subtotal: baseAmount,
        taxAmount: tax.taxAmount,
        taxRateBp: tax.taxRateBp,
        total: tax.totalAmount,
      };
    }));
    lineItems.push(...mealLines);
    const subtotal = lineItems.reduce((sum, line) => sum + line.subtotal, 0);
    const taxAmount = lineItems.reduce((sum, line) => sum + line.taxAmount, 0);
    const totalAmount = lineItems.reduce((sum, line) => sum + line.total, 0);
    const id = randomUUID();
    const quoteNumber = `QT-${malawiYear(nowDate())}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const availabilityNote = "Indicative estimate only. Availability is not guaranteed and no rooms are held by this inquiry. Final pricing and room availability require motel confirmation.";
    const validUntil = new Date(nowDate().getTime() + 14 * 24 * 60 * 60 * 1000);
    const [quote] = await db.insert(quoteRequestsTable).values({
      id,
      quoteNumber,
      companyName: companyName || null,
      contactName,
      contactEmail: contactEmail || null,
      contactPhone: contactPhone || null,
      checkIn,
      checkOut,
      roomsCount,
      guestsCount,
      roomLinesJson: JSON.stringify(lineItems),
      subtotal,
      taxAmount,
      totalAmount,
      taxInclusive,
      availabilityNote,
      notes: notes || null,
      status: "requested",
      validUntil,
      createdById: null,
    }).returning();

    revalidateLiveContent();
    await logAudit({
      action: "quote.requested",
      entity: "quote",
      entityId: id,
      reference: quoteNumber,
      summary: `${contactName} requested a ${roomsCount}-room group estimate for ${checkIn} to ${checkOut}.`,
      actor: "guest",
      actorLabel: companyName || contactName,
      actorEmail: contactEmail || undefined,
      ip: clientIp(request),
      metadata: { roomsCount, guestsCount, totalAmount },
    });

    const email = corporateQuoteReceivedEmail({
      companyName,
      contactName,
      quoteNumber,
      checkIn,
      checkOut,
      nights,
      roomsCount,
      guestsCount,
      validUntil,
      items: lineItems.map((line) => ({
        description: line.kind === "room"
          ? `${line.quantity} × ${line.roomType} room${line.quantity === 1 ? "" : "s"} · ${line.guestsPerRoom} guest${line.guestsPerRoom === 1 ? "" : "s"} per room · ${line.nights} night${line.nights === 1 ? "" : "s"}`
          : `${line.mealPeriod[0].toUpperCase()}${line.mealPeriod.slice(1)} · ${line.name} · ${line.servingsPerDay} serving${line.servingsPerDay === 1 ? "" : "s"} per day`,
        amount: line.subtotal,
      })),
      subtotal,
      taxAmount,
      totalAmount,
      taxInclusive,
    });
    const emailSubject = `Sunrise Motel — corporate request ${quoteNumber} received`;
    const emailOutcome = await notifyByEmail({
      to: contactEmail,
      subject: emailSubject,
      html: email.html,
      text: email.text,
      template: "corporate_quote_received",
      logBody: `Corporate request ${quoteNumber} receipt email ${companyName ? `for ${companyName}` : ""}.`,
    });
    return NextResponse.json({
      quote,
      estimate: { lineItems, subtotal, taxAmount, totalAmount, taxInclusive },
      availabilityNote,
      confirmationEmailSent: emailOutcome.sent,
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && /requires at least|selected .* item is no longer available/.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Corporate quote request failed:", error);
    return NextResponse.json({ error: "Could not save your quote inquiry. Please try again or contact the motel." }, { status: 500 });
  }
}

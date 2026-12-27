import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { and, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { quoteRequestsTable, roomTypeRatesTable, roomTypesTable } from "@/db/schema";
import { clientIp, logAudit } from "@/lib/audit";
import { calculateStayQuote, nightsBetween } from "@/lib/pricing";
import { setting } from "@/lib/settings";
import { malawiDatePart, malawiYear, nowDate } from "@/lib/time";
import { revalidateLiveContent } from "@/lib/revalidate";

export const dynamic = "force-dynamic";

type QuoteRoomRequest = { roomTypeId: string; quantity: number; guestsPerRoom: number };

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
    if (!contactEmail && !contactPhone) {
      return NextResponse.json({ error: "Provide an email address or phone number so we can respond." }, { status: 400 });
    }
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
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

    const roomIds = [...new Set(rooms.map((room) => room.roomTypeId))];
    const roomTypes = await db.select().from(roomTypesTable)
      .where(and(inArray(roomTypesTable.id, roomIds), sql`${roomTypesTable.isActive} = true`));
    if (roomTypes.length !== roomIds.length) {
      return NextResponse.json({ error: "One of the selected room types is no longer available for quoting. Refresh and try again." }, { status: 400 });
    }
    const rates = await db.select().from(roomTypeRatesTable)
      .where(and(inArray(roomTypeRatesTable.roomTypeId, roomIds), sql`${roomTypeRatesTable.isActive} = true`));
    const taxInclusive = (await setting("PRICE_TAX_MODE")) !== "exclusive";

    const lineItems = rooms.map((requested) => {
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

    return NextResponse.json({ quote, estimate: { lineItems, subtotal, taxAmount, totalAmount, taxInclusive }, availabilityNote }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && /requires at least/.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Group quote request failed:", error);
    return NextResponse.json({ error: "Could not save your quote inquiry. Please try again or contact the motel." }, { status: 500 });
  }
}

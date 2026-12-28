import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getAdministratorContactEmail } from "@/lib/admin-contact";
import { contactInquiryEmail } from "@/lib/mail";
import { notifyByEmail } from "@/lib/notify";

export const dynamic = "force-dynamic";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Enter your contact details and message." }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const senderName = typeof input.name === "string" ? input.name.trim() : "";
    const senderEmail = typeof input.email === "string" ? input.email.trim() : "";
    const senderPhone = typeof input.phone === "string" ? input.phone.trim() : "";
    const enquiryType = input.enquiryType === "company" ? "company" : input.enquiryType === "personal" ? "personal" : null;
    const companyName = typeof input.companyName === "string" ? input.companyName.trim() : "";
    const message = typeof input.message === "string" ? input.message.trim() : "";

    if (typeof input.website === "string" && input.website.trim()) {
      return NextResponse.json({ error: "Please complete the form normally." }, { status: 400 });
    }
    if (!enquiryType) return NextResponse.json({ error: "Choose personal or company enquiry." }, { status: 400 });
    if (senderName.length < 2 || senderName.length > 120) {
      return NextResponse.json({ error: "Enter your name (2–120 characters)." }, { status: 400 });
    }
    if (!EMAIL_PATTERN.test(senderEmail) || senderEmail.length > 180) {
      return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
    }
    if (senderPhone.length > 40 || /[\u0000-\u001f]/.test(senderPhone)) {
      return NextResponse.json({ error: "Enter a valid phone number, up to 40 characters." }, { status: 400 });
    }
    if (enquiryType === "company" && (companyName.length < 2 || companyName.length > 180)) {
      return NextResponse.json({ error: "Enter the company or organisation name." }, { status: 400 });
    }
    if (enquiryType === "personal" && companyName.length > 180) {
      return NextResponse.json({ error: "Company name must be 180 characters or fewer." }, { status: 400 });
    }
    if (message.length < 15 || message.length > 4000) {
      return NextResponse.json({ error: "Write a message between 15 and 4,000 characters." }, { status: 400 });
    }

    const recipient = await getAdministratorContactEmail();
    if (!recipient) {
      return NextResponse.json({ error: "Our contact email is not available right now. Please call or message the front desk." }, { status: 503 });
    }
    const reference = `WEB-${randomUUID().slice(0, 8).toUpperCase()}`;
    const email = contactInquiryEmail({
      reference,
      senderName,
      senderEmail,
      senderPhone,
      enquiryType,
      companyName: enquiryType === "company" ? companyName : "",
      message,
    });
    const subject = `Sunrise Motel website enquiry · ${reference}`;
    const outcome = await notifyByEmail({
      to: recipient,
      replyTo: senderEmail,
      subject,
      html: email.html,
      text: email.text,
      template: "website_contact",
      logBody: email.text,
    });
    if (!outcome.sent) {
      return NextResponse.json({
        error: "We couldn't deliver your message just now. Please call or message the front desk and quote this reference.",
        reference,
      }, { status: 502 });
    }
    return NextResponse.json({ success: true, reference }, { status: 201 });
  } catch (error) {
    console.error("Website contact enquiry failed:", error);
    return NextResponse.json({ error: "We couldn't send your message. Please try again or contact the front desk." }, { status: 500 });
  }
}

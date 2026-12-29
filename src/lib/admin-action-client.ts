"use client";

import { requestActionGuide } from "@/components/admin/action-guides";

type ActionGuide = {
  title: string;
  description: string;
  confirmLabel?: string;
  alwaysConfirm?: boolean;
};

function requestBody(body: BodyInit | null | undefined): Record<string, unknown> {
  if (typeof body !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function describeAction(path: string, method: string, body: Record<string, unknown>): ActionGuide {
  const action = typeof body.action === "string" ? body.action : "";

  if (path === "/api/admin/hospitality-sales" && method === "POST") {
    const guides: Record<string, ActionGuide> = {
      "open-shift": {
        title: "Open this hospitality shift?",
        description: "This creates the dated food and bar shift ledger and records its opening cash. A shift can be opened only once per business date.",
        confirmLabel: "Open shift",
      },
      "record-sale": {
        title: "Record this food or bar transaction?",
        description: "This saves itemized sales and tender records. Customer credit and family-use charges are explicitly excluded from collected cash.",
        confirmLabel: "Record transaction",
      },
      "record-payment": {
        title: "Record this old-bill payment?",
        description: "This permanently records funds received today and applies them to the selected older customer balance.",
        confirmLabel: "Record payment",
      },
      "record-expense": {
        title: "Record this shift expense?",
        description: "This records the amount, payment method and responsible staff member. Pending approval is excluded from the cash balance; documented emergency expenses are counted and flagged.",
        confirmLabel: "Record expense",
      },
      "review-expense": {
        title: "Review this shift expense?",
        description: "This approves or rejects the expense and changes whether it affects shift reconciliation.",
        confirmLabel: "Save expense decision",
        alwaysConfirm: true,
      },
      "add-family-member": {
        title: "Add this family member?",
        description: "This adds the person to the register used to attribute family-use food and bar charges.",
        confirmLabel: "Add family member",
      },
      "deactivate-family-member": {
        title: "Remove this family member from the active register?",
        description: "They will no longer be available for new family-use entries. Their past purchases and monthly reports will be retained.",
        confirmLabel: "Remove from register",
        alwaysConfirm: true,
      },
      "reactivate-family-member": {
        title: "Restore this family member to the active register?",
        description: "They will be available for new family-use entries again. Their existing history will remain unchanged.",
        confirmLabel: "Restore member",
        alwaysConfirm: true,
      },
      "close-shift": {
        title: "Close and reconcile this shift?",
        description: "This locks the shift's sales entry, saves counted cash and declared payment/receipt totals, and records the person handing over. Review all figures before continuing.",
        confirmLabel: "Close shift",
        alwaysConfirm: true,
      },
      "save-shift-checks": {
        title: "Save these declared shift figures?",
        description: "This saves the cash count, MRA receipts, and cashbook total to the open shift without closing it. The saved figures are included in the audit trail.",
        confirmLabel: "Save declared figures",
      },
    };
    return guides[action] ?? {
      title: "Save this hospitality ledger change?",
      description: "This records a financial transaction in the dated shift ledger and audit trail.",
      confirmLabel: "Save ledger change",
    };
  }

  if (path === "/api/admin/quotes" && method === "POST") {
    return {
      title: "Create this pro-forma invoice?",
      description: "This creates one invoice containing the accepted quote's room categories, room counts, stay dates, and totals. It does not create a booking, reserve rooms, record payment, or email the customer.",
      confirmLabel: "Create pro-forma invoice",
    };
  }
  if (path === "/api/admin/quotes" && method === "PATCH" && action === "email_invoice") {
    const invoiceNumber = typeof body.invoiceNumber === "string" ? ` ${body.invoiceNumber}` : "";
    const recipient = typeof body.recipientEmail === "string" ? ` to ${body.recipientEmail}` : " to the corporate billing email";
    return {
      title: `Email corporate invoice${invoiceNumber}?`,
      description: `This sends the invoice PDF${recipient} and records the delivery result.`,
      confirmLabel: "Send invoice",
      alwaysConfirm: true,
    };
  }
  if (path === "/api/admin/quotes" && method === "PATCH" && action === "record_payment") {
    const amount = typeof body.amount === "number" ? `MWK ${body.amount.toLocaleString()}` : "this payment";
    return {
      title: `Approve and record ${amount}?`,
      description: "This marks the payment as verified, updates the corporate invoice balance, and adds a permanent payment and audit record. Confirm the funds have been received.",
      confirmLabel: "Approve payment",
      alwaysConfirm: true,
    };
  }
  if (path === "/api/admin/quotes" && method === "PATCH") {
    const status = typeof body.status === "string" ? body.status.replaceAll("_", " ") : "updated";
    return {
      title: `Change this quote to ${status}?`,
      description: "This updates the quote's workflow status and audit history. It does not create a booking, reserve rooms, or issue an invoice.",
      confirmLabel: "Save quote status",
    };
  }
  if (path === "/api/bookings" && body.source === "walk_in") {
    return {
      title: "Record this walk-in booking?",
      description: "This checks room availability, calculates the current rate and tax, creates a confirmed booking, and issues its pro-forma invoice. It does not assign a physical room or record a payment.",
      confirmLabel: "Save walk-in booking",
    };
  }
  if (path === "/api/admin/bookings/extend") {
    return {
      title: "Extend this guest's stay?",
      description: "This changes the booking's check-out date, recalculates the additional charge, and updates the invoice and booking history.",
      confirmLabel: "Extend stay",
    };
  }
  if (path === "/api/admin/bookings" && action === "email_invoice") {
    return {
      title: "Email this invoice?",
      description: "This sends the booking's invoice PDF to the selected email address and records the delivery result.",
      confirmLabel: "Send invoice",
    };
  }
  if (path === "/api/admin/bookings" && action === "cancel") {
    const reference = typeof body.reference === "string" ? ` ${body.reference}` : "";
    const guestName = typeof body.guestName === "string" ? ` for ${body.guestName}` : "";
    return {
      title: `Cancel booking${reference}${guestName}?`,
      description: "This marks the booking cancelled, releases its room, and emails the guest.",
      confirmLabel: "Cancel booking",
      alwaysConfirm: true,
    };
  }
  if (path === "/api/admin/bookings" && action === "follow_up") {
    const reference = typeof body.reference === "string" ? ` ${body.reference}` : "";
    return {
      title: `Send a follow-up for${reference}?`,
      description: "This records the follow-up and emails the guest asking them to confirm their booking.",
      confirmLabel: "Send follow-up",
    };
  }
  if (path === "/api/admin/bookings" && action === "add_note") {
    return {
      title: "Add this booking note?",
      description: "This adds the note to the booking timeline and audit history. It is visible to authorized managers.",
      confirmLabel: "Add note",
    };
  }
  if (path === "/api/admin/bookings" && (action === "approve" || action === "confirm")) {
    const reference = typeof body.reference === "string" ? ` ${body.reference}` : "";
    return {
      title: `Confirm booking${reference}?`,
      description: "This confirms the guest's booking and records the change in its timeline.",
      confirmLabel: "Confirm booking",
    };
  }
  if (path === "/api/admin/send-notification" || path === "/api/admin/push-test") {
    return {
      title: "Send this notification?",
      description: "This sends a notification to the selected guest-app audience. Check the message and audience before continuing.",
      confirmLabel: "Send notification",
    };
  }
  if (path === "/api/admin/email-test") {
    return {
      title: "Send a test email?",
      description: "This sends a real test message to the configured administrator email address.",
      confirmLabel: "Send test email",
    };
  }
  if (path === "/api/admin/reminders") {
    return {
      title: "Run booking reminders?",
      description: "This sends reminders to guests whose bookings are waiting for a response and updates their reminder history.",
      confirmLabel: "Send reminders",
    };
  }
  if (path === "/api/admin/invitations" && action === "deactivate") {
    const name = typeof body.name === "string" ? ` ${body.name}` : "";
    return {
      title: `Deactivate${name}?`,
      description: "This immediately blocks the selected account from signing in and keeps its existing audit history.",
      confirmLabel: "Deactivate user",
      alwaysConfirm: true,
    };
  }
  if (path === "/api/admin/invitations" && action === "delete") {
    const name = typeof body.name === "string" ? body.name : "";
    return {
      title: name ? `Remove the account for ${name}?` : "Remove this user account?",
      description: "This soft-deletes the selected account, blocks access immediately, and preserves its audit history.",
      confirmLabel: "Remove user",
      alwaysConfirm: true,
    };
  }
  if (path === "/api/admin/invitations" && action === "resend") {
    const sendsEmail = body.notify !== false;
    return {
      title: sendsEmail ? "Send a fresh invitation?" : "Create a fresh invitation link?",
      description: sendsEmail
        ? "This creates a new single-use invitation link, invalidates the previous link, and emails the invitee."
        : "This creates a new single-use invitation link and invalidates the previous link. It will not send an email.",
      confirmLabel: sendsEmail ? "Send invitation" : "Create fresh link",
    };
  }
  if (path === "/api/admin/invitations" && method === "POST") {
    return {
      title: "Invite this user?",
      description: "This creates a single-use invitation for the selected role and emails the person an account setup link.",
      confirmLabel: "Create invitation",
    };
  }
  if (path === "/api/admin/invite/bulk") {
    return {
      title: "Send the administrator invitations?",
      description: "This creates or refreshes invitations for the configured administrator accounts and emails their setup links.",
      confirmLabel: "Send invitations",
    };
  }
  if (path === "/api/cron/availability-digest") {
    return {
      title: "Send the availability digest?",
      description: "This sends the current availability summary to the configured recipients.",
      confirmLabel: "Send digest",
    };
  }

  const deskActions: Record<string, ActionGuide> = {
    "/api/desk/folios": {
      title: "Update this room bill?",
      description: "This adds or changes a charge on the guest's folio and records it in the room-bill history.",
      confirmLabel: "Update room bill",
    },
    "/api/desk/issues": {
      title: "Send this guest update?",
      description: "This records your reply or status change on the guest's message or reported issue.",
      confirmLabel: "Send update",
    },
    "/api/desk/menu": {
      title: "Change menu availability?",
      description: "This changes whether the selected item is available to guests ordering from the live menu.",
      confirmLabel: "Update menu",
    },
    "/api/desk/orders": {
      title: action === "reject" ? "Reject this order?" : "Update this food order?",
      description: action === "reject"
        ? "This rejects the order and sends the guest the reason you entered."
        : "This changes the order's preparation or delivery status and updates the guest.",
      confirmLabel: action === "reject" ? "Reject order" : "Update order",
      alwaysConfirm: action === "reject",
    },
    "/api/desk/payments": {
      title: action === "reject" ? "Reject this payment?" : "Record or verify this payment?",
      description: "This changes the payment record and the guest's outstanding balance. Check the amount and payment details before continuing.",
      confirmLabel: action === "reject" ? "Reject payment" : "Save payment",
      alwaysConfirm: action === "reject",
    },
    "/api/desk/rooms": {
      title: "Update this room?",
      description: "This changes a room assignment or room status used by the booking and availability system.",
      confirmLabel: "Update room",
    },
    "/api/desk/room-sessions": {
      title: "Change guest room access?",
      description: "This creates or changes the guest's stay-scoped access to the room services.",
      confirmLabel: "Update room access",
    },
    "/api/desk/stay": {
      title: "Update this guest's stay?",
      description: "This changes the guest's check-in or check-out status and updates the stay record.",
      confirmLabel: "Update stay",
    },
    "/api/desk/tasks": {
      title: "Update this housekeeping task?",
      description: "This creates or updates a room-cleaning or maintenance task and its assigned status.",
      confirmLabel: "Save task",
    },
    "/api/desk/guests": {
      title: "Update this guest account?",
      description: "This changes the guest's account or invitation and may send an invitation message.",
      confirmLabel: "Continue",
    },
    "/api/desk/reviews": {
      title: "Update this review or waitlist entry?",
      description: "This records your moderation or follow-up action for guest feedback or a waitlist request.",
      confirmLabel: "Save changes",
    },
  };
  const deskGuide = deskActions[path];
  if (deskGuide) return deskGuide;

  const resourceNames: Record<string, string> = {
    "/api/admin/calendar": "calendar settings",
    "/api/admin/expenses": "an expense record",
    "/api/admin/housekeeping": "a housekeeping task",
    "/api/admin/invitations": "an invitation",
    "/api/admin/invite/bulk": "staff invitations",
    "/api/admin/menu": "a menu item",
    "/api/admin/night-audit": "the night-audit report",
    "/api/admin/notifications-settings": "meal-alert settings",
    "/api/admin/posts": "a public post or offer",
    "/api/admin/room-blocks": "a room availability block",
    "/api/admin/rooms": "room details or rates",
    "/api/admin/staff": "a staff account",
    "/api/upload": "a picture for the motel",
  };
  const resource = resourceNames[path] ?? path.split("/").filter(Boolean).at(-1)?.replaceAll("-", " ") ?? "this change";
  const isDelete = method === "DELETE";
  const verb = isDelete ? "Remove" : method === "POST" ? "Save or create" : "Update";
  return {
    title: `${verb} ${resource}?`,
    description: isDelete
      ? `This removes ${resource} from the system. Related history may remain in the audit trail.`
      : `This saves ${resource} and records the change for authorized administrators.`,
    confirmLabel: isDelete ? "Remove" : "Continue",
    alwaysConfirm: isDelete,
  };
}

export async function adminFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const requestUrl = typeof input === "string"
    ? new URL(input, window.location.origin)
    : input instanceof URL
      ? input
      : new URL(input.url);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const body = requestBody(init?.body);
  const isForcedDigest = requestUrl.pathname === "/api/cron/availability-digest" && requestUrl.searchParams.get("force") === "1";
  const isWalkIn = requestUrl.pathname === "/api/bookings" && body.source === "walk_in";
  const isAdminAction =
    requestUrl.pathname.startsWith("/api/admin/") ||
    requestUrl.pathname.startsWith("/api/desk/") ||
    requestUrl.pathname === "/api/upload" ||
    isWalkIn ||
    isForcedDigest;

  if (
    !isAdminAction ||
    (["GET", "HEAD", "OPTIONS"].includes(method) && !isForcedDigest) ||
    // Delete buttons already use item-specific confirmation prompts.
    method === "DELETE" ||
    requestUrl.pathname === "/api/admin/login"
  ) {
    return fetch(input, init);
  }

  const guide = describeAction(requestUrl.pathname, method, body);
  const approved = await requestActionGuide({
    ...guide,
    alwaysConfirm: method === "DELETE" || guide.alwaysConfirm,
  });
  if (!approved) {
    return Response.json({ error: "Action cancelled. No changes were made.", cancelled: true }, { status: 409 });
  }
  return fetch(input, init);
}

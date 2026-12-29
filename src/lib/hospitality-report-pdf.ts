import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type BalancingPdfReport = {
  date: string;
  shiftLabel: string;
  status: string;
  openedBy: string;
  closedBy: string;
  dutyStaffLabel: string;
  foodSales: number;
  barSales: number;
  foodCash: number;
  barCash: number;
  cashlessTotal: number;
  cashlessEntries: { department: string; method: string; amount: number }[];
  accommodationReceived: number;
  grossSales: number;
  receipts: number;
  oldBalanceCollected: number;
  familyCharges: number;
  unpaidDue: number;
  expectedCash: number;
  openingCash: number;
  cashReceived: number;
  cashExpenses: number;
  countedCash: number | null;
  cashVariance: number | null;
  cashSalesReceiptTotal: number | null;
  mraReceiptTotal: number | null;
  cashBookReceiptTotal: number | null;
  salesDifference: number;
  expenses: { description: string; department: string; amount: number; status: string; paidTo: string }[];
  unpaid: { name: string; phone: string; items: string; amount: number }[];
  familyUse: { name: string; items: string; amount: number }[];
};

const money = (amount: number) => `MWK ${Math.round(amount).toLocaleString("en-US")}`;

async function embedSunriseLogo(document: PDFDocument) {
  const response = await fetch("/images/sunrise-logo.svg");
  if (!response.ok) throw new Error("Could not load the Sunrise Motel logo.");
  const svg = await response.text();
  const imageUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const image = globalThis.document.createElement("img");
    image.src = imageUrl;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = 400;
    canvas.height = 480;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Could not prepare the Sunrise Motel logo for the PDF.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not encode the Sunrise Motel logo.")), "image/png");
    });
    return await document.embedPng(await png.arrayBuffer());
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

export async function createBalancingReportPdf(report: BalancingPdfReport) {
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const logo = await embedSunriseLogo(document);
  const pageSize: [number, number] = [792, 612];
  const margin = 38;
  let page = document.addPage(pageSize);
  let y = pageSize[1] - margin;

  const addPage = () => {
    page = document.addPage(pageSize);
    y = pageSize[1] - margin;
    header(false);
  };
  const ensureSpace = (height = 17) => {
    if (y - height < margin) addPage();
  };
  const wrapText = (value: string, font: typeof regular, size: number, maxWidth: number) => {
    const lines: string[] = [];
    let line = "";
    for (const word of value.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && font.widthOfTextAtSize(candidate, size) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) lines.push(line);
    return lines.length ? lines : [""];
  };
  const write = (value: string, options: { size?: number; isBold?: boolean; color?: ReturnType<typeof rgb> } = {}) => {
    const size = options.size ?? 9;
    const font = options.isBold ? bold : regular;
    const lines = wrapText(value, font, size, pageSize[0] - margin * 2);
    for (const line of lines) {
      ensureSpace(size + 7);
      page.drawText(line, {
        x: margin,
        y,
        size,
        font,
        color: options.color ?? rgb(0.16, 0.18, 0.15),
      });
      y -= size + 7;
    }
  };
  const section = (title: string) => {
    y -= 3;
    write(title.toUpperCase(), { size: 10, isBold: true, color: rgb(0.47, 0.31, 0.11) });
    page.drawLine({ start: { x: margin, y: y + 3 }, end: { x: pageSize[0] - margin, y: y + 3 }, thickness: 0.7, color: rgb(0.85, 0.56, 0.2) });
    y -= 3;
  };
  const row = (label: string, value: string) => {
    const labelLines = wrapText(label, regular, 9, 400);
    const valueLines = wrapText(value, bold, 9, pageSize[0] - margin - 470);
    const lineCount = Math.max(labelLines.length, valueLines.length);
    ensureSpace(lineCount * 16);
    for (let index = 0; index < lineCount; index += 1) {
      if (labelLines[index]) page.drawText(labelLines[index], { x: margin, y, size: 9, font: regular, color: rgb(0.29, 0.31, 0.27) });
      if (valueLines[index]) page.drawText(valueLines[index], { x: 470, y, size: 9, font: bold, color: rgb(0.16, 0.18, 0.15) });
      y -= 16;
    }
  };
  function header(firstPage: boolean) {
    page.drawImage(logo, { x: margin, y: y - 15, width: 24, height: 29 });
    page.drawText("SUNRISE MOTEL  |  FOOD & BAR", { x: margin + 33, y, size: 10, font: bold, color: rgb(0.42, 0.29, 0.13) });
    y -= 23;
    if (firstPage) {
      page.drawText("Shift balancing sheet", { x: margin, y, size: 20, font: bold, color: rgb(0.14, 0.17, 0.14) });
      y -= 21;
      page.drawText(`${report.date}  ·  ${report.shiftLabel}  ·  ${report.status}`, { x: margin, y, size: 10, font: regular, color: rgb(0.36, 0.38, 0.34) });
      y -= 22;
    }
  }

  header(true);
  section("Shift record");
  row("Opened by", report.openedBy);
  row("Closed by", report.closedBy);
  row("Staff on duty", report.dutyStaffLabel || "Not recorded");

  section("Sales and receipts");
  row("Food sales", money(report.foodSales));
  row("Bar sales", money(report.barSales));
  row("Gross sales", money(report.grossSales));
  row("Food cash", money(report.foodCash));
  row("Bar cash", money(report.barCash));
  row("Cashless receipts", money(report.cashlessTotal));
  row("Accommodation receipts (excluded from Food/Bar sales)", money(report.accommodationReceived));
  row("All receipts in this shift", money(report.receipts));
  row("Previous customer balances collected", money(report.oldBalanceCollected));
  row("Family use (recorded, not collected)", money(report.familyCharges));
  row("Unpaid customer balance", money(report.unpaidDue));
  row("Sales reconciliation difference", money(report.salesDifference));

  section("Cashless by department and method");
  if (!report.cashlessEntries.length) write("No cashless entries recorded.");
  for (const entry of report.cashlessEntries) row(`${entry.department} · ${entry.method}`, money(entry.amount));

  section("Cash drawer check");
  row("Opening float", money(report.openingCash));
  row("Cash received", money(report.cashReceived));
  row("Approved / emergency cash expenses", money(report.cashExpenses));
  row("Expected cash in drawer", money(report.expectedCash));
  row("Cash counted", report.countedCash === null ? "Not counted" : money(report.countedCash));
  row("Variance (counted less expected)", report.cashVariance === null ? "Not available" : money(report.cashVariance));
  row("Cash sales receipt total entered", report.cashSalesReceiptTotal === null ? "Not entered" : money(report.cashSalesReceiptTotal));

  section("Expenses");
  if (!report.expenses.length) write("No expenses recorded.");
  for (const expense of report.expenses) {
    row(`${expense.description} · ${expense.department} · ${expense.status}`, money(expense.amount));
    if (expense.paidTo) write(`Paid to / responsible: ${expense.paidTo}`);
  }

  section("Unpaid customer accounts");
  if (!report.unpaid.length) write("No unpaid customer balances.");
  for (const item of report.unpaid) {
    row(`${item.name} · ${item.phone}`, money(item.amount));
    if (item.items) write(item.items);
  }

  section("Family use");
  if (!report.familyUse.length) write("No family-use items recorded.");
  for (const item of report.familyUse) {
    row(item.name, money(item.amount));
    if (item.items) write(item.items);
  }

  section("Receipt book check");
  row("MRA receipt total", report.mraReceiptTotal === null ? "Not entered" : money(report.mraReceiptTotal));
  row("Cashbook receipt total", report.cashBookReceiptTotal === null ? "Not entered" : money(report.cashBookReceiptTotal));
  row("MRA less cashbook", report.mraReceiptTotal === null || report.cashBookReceiptTotal === null ? "Not available" : money(report.mraReceiptTotal - report.cashBookReceiptTotal));
  ensureSpace(22);
  page.drawText("System-generated from the Sunrise Motel shift totals and exception records.", { x: margin, y: margin - 2, size: 8, font: regular, color: rgb(0.42, 0.44, 0.4) });
  return document.save();
}

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type ManagementPdfColumn = { key: string; label: string };
export type ManagementPdfRow = Record<string, string | number | null>;

export type ManagementPdfSection = {
  title: string;
  columns: ManagementPdfColumn[];
  rows: ManagementPdfRow[];
};

export type ManagementPdfReport = {
  title: string;
  period: string;
  staff: string;
  generatedAt: string;
  summary: { label: string; value: string | number }[];
  note: string;
  sections: ManagementPdfSection[];
};

const ink = rgb(0.13, 0.17, 0.14);
const muted = rgb(0.39, 0.42, 0.39);
const line = rgb(0.87, 0.88, 0.85);
const gold = rgb(0.75, 0.48, 0.12);
const pale = rgb(0.96, 0.96, 0.93);

function safeText(value: unknown) {
  return String(value ?? "—")
    .replace(/[–—]/g, "-")
    .replace(/·/g, "/")
    .replace(/…/g, "...")
    .replace(/[^\x20-\xFF]/g, "?");
}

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
    canvas.width = 350;
    canvas.height = 420;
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

export async function createManagementReportPdf(report: ManagementPdfReport) {
  const document = await PDFDocument.create();
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  const logo = await embedSunriseLogo(document);
  const pageSize: [number, number] = [842, 595];
  const margin = 36;
  const contentWidth = pageSize[0] - margin * 2;
  let page = document.addPage(pageSize);
  let y = pageSize[1] - margin;

  const drawHeader = (firstPage: boolean) => {
    const top = pageSize[1] - margin;
    page.drawImage(logo, { x: margin, y: top - 42, width: 35, height: 42 });
    page.drawText("SUNRISE MOTEL", {
      x: margin + 48,
      y: top - 14,
      size: 12,
      font: bold,
      color: ink,
    });
    page.drawText("MANAGEMENT REPORT", {
      x: margin + 48,
      y: top - 29,
      size: 8,
      font: bold,
      color: gold,
    });
    if (firstPage) {
      page.drawText(safeText(report.title), {
        x: margin,
        y: top - 65,
        size: 18,
        font: bold,
        color: ink,
      });
      page.drawText(`Period: ${safeText(report.period)}  |  Staff: ${safeText(report.staff)}`, {
        x: margin,
        y: top - 82,
        size: 9,
        font: regular,
        color: muted,
      });
      page.drawText(`Generated: ${safeText(report.generatedAt)} CAT`, {
        x: margin,
        y: top - 96,
        size: 8,
        font: regular,
        color: muted,
      });
      y = top - 116;
    } else {
      page.drawText(safeText(report.title), {
        x: margin + 48,
        y: top - 43,
        size: 10,
        font: bold,
        color: ink,
      });
      y = top - 59;
    }
    page.drawLine({
      start: { x: margin, y: y + 7 },
      end: { x: pageSize[0] - margin, y: y + 7 },
      thickness: 1.2,
      color: gold,
    });
  };

  const addPage = () => {
    page = document.addPage(pageSize);
    drawHeader(false);
  };

  const ensureSpace = (height: number) => {
    if (y - height < margin + 16) addPage();
  };

  const wrapText = (value: string, fontSize: number, maxWidth: number, font = regular) => {
    const words = safeText(value).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (current && font.widthOfTextAtSize(candidate, fontSize) > maxWidth) {
        lines.push(current);
        current = word;
        continue;
      }
      if (!current && font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let chunk = "";
        for (const character of word) {
          if (chunk && font.widthOfTextAtSize(chunk + character, fontSize) > maxWidth) {
            lines.push(chunk);
            chunk = character;
          } else {
            chunk += character;
          }
        }
        current = chunk;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
    return lines.length ? lines : ["—"];
  };

  const writeParagraph = (value: string, fontSize = 9, color = muted) => {
    const lines = wrapText(value, fontSize, contentWidth);
    for (const lineText of lines) {
      ensureSpace(fontSize + 5);
      page.drawText(lineText, { x: margin, y, size: fontSize, font: regular, color });
      y -= fontSize + 5;
    }
  };

  const writeSectionTitle = (title: string) => {
    ensureSpace(28);
    y -= 4;
    page.drawText(safeText(title).toUpperCase(), {
      x: margin,
      y,
      size: 10,
      font: bold,
      color: ink,
    });
    page.drawLine({
      start: { x: margin, y: y - 5 },
      end: { x: pageSize[0] - margin, y: y - 5 },
      thickness: 0.6,
      color: line,
    });
    y -= 18;
  };

  drawHeader(true);
  writeSectionTitle("Key figures");
  const metricGap = 9;
  const keyFigures = report.summary.slice(0, 4);
  const metricColumns = 2;
  const metricWidth = (contentWidth - metricGap * (metricColumns - 1)) / metricColumns;
  for (let index = 0; index < keyFigures.length; index += metricColumns) {
    ensureSpace(58);
    for (let column = 0; column < metricColumns; column += 1) {
      const metric = keyFigures[index + column];
      if (!metric) continue;
      const x = margin + column * (metricWidth + metricGap);
      const labelLines = wrapText(metric.label, 7, metricWidth - 18);
      page.drawRectangle({
        x,
        y: y - 52,
        width: metricWidth,
        height: 52,
        color: pale,
        borderColor: line,
        borderWidth: 0.7,
      });
      page.drawText(labelLines[0], { x: x + 9, y: y - 14, size: 7, font: regular, color: muted });
      if (labelLines[1]) page.drawText(labelLines[1], { x: x + 9, y: y - 23, size: 7, font: regular, color: muted });
      page.drawText(safeText(metric.value), { x: x + 9, y: y - 42, size: 11, font: bold, color: ink });
    }
    y -= 61;
  }

  const additionalIndicators = report.summary.slice(keyFigures.length);
  if (additionalIndicators.length) {
    writeSectionTitle("Additional indicators");
    additionalIndicators.forEach((metric, index) => {
      const labelWidth = contentWidth * 0.68;
      const labelLines = wrapText(metric.label, 8, labelWidth - 12, bold);
      const valueLines = wrapText(String(metric.value), 8, contentWidth - labelWidth - 16);
      const rowHeight = Math.max(19, Math.max(labelLines.length, valueLines.length) * 10 + 5);
      ensureSpace(rowHeight);
      page.drawRectangle({
        x: margin,
        y: y - rowHeight + 3,
        width: contentWidth,
        height: rowHeight,
        color: index % 2 === 0 ? pale : rgb(1, 1, 1),
      });
      labelLines.forEach((text, lineIndex) => {
        page.drawText(text, {
          x: margin + 8,
          y: y - lineIndex * 10,
          size: 8,
          font: bold,
          color: muted,
        });
      });
      valueLines.forEach((text, lineIndex) => {
        page.drawText(text, {
          x: margin + labelWidth,
          y: y - lineIndex * 10,
          size: 8,
          font: regular,
          color: ink,
        });
      });
      y -= rowHeight;
    });
    y -= 4;
  }

  if (report.note) {
    writeSectionTitle("How to read this report");
    for (const item of report.note.match(/[^.!?]+[.!?]*/g) ?? [report.note]) {
      writeParagraph(`- ${item.trim()}`, 8);
    }
    y -= 4;
  }

  for (const section of report.sections) {
    writeSectionTitle(`${section.title} (${section.rows.length} ${section.rows.length === 1 ? "record" : "records"})`);
    if (section.rows.length === 0) {
      writeParagraph("No records match the selected report filters.", 9);
      y -= 5;
      continue;
    }

    section.rows.forEach((row, rowIndex) => {
      const primaryKey = ["date", "reference", "invoice", "customer", "user", "guest", "category"].find((key) =>
        section.columns.some((column) => column.key === key && row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== ""),
      );
      const primaryColumn = primaryKey ? section.columns.find((column) => column.key === primaryKey) : undefined;
      const recordTitle = primaryColumn ? `${primaryColumn.label}: ${String(row[primaryColumn.key])}` : `Record ${rowIndex + 1}`;
      ensureSpace(23);
      page.drawText(safeText(recordTitle), { x: margin, y, size: 8, font: bold, color: gold });
      y -= 13;

      for (const column of section.columns.filter((item) => item.key !== primaryKey)) {
        const labelWidth = 160;
        const value = row[column.key] === null || row[column.key] === undefined || row[column.key] === ""
          ? "—"
          : String(row[column.key]);
        const labelLines = wrapText(column.label, 8, labelWidth - 10, bold);
        const valueLines = wrapText(value, 8, contentWidth - labelWidth - 10);
        const lineCount = Math.max(labelLines.length, valueLines.length);
        const rowHeight = Math.max(15, lineCount * 10 + 3);
        ensureSpace(rowHeight);
        page.drawRectangle({
          x: margin,
          y: y - rowHeight + 3,
          width: contentWidth,
          height: rowHeight,
          color: rowIndex % 2 === 0 ? pale : rgb(1, 1, 1),
        });
        labelLines.forEach((text, lineIndex) => {
          page.drawText(text, {
            x: margin + 8,
            y: y - lineIndex * 10,
            size: 8,
            font: bold,
            color: muted,
          });
        });
        valueLines.forEach((text, lineIndex) => {
          page.drawText(text, {
            x: margin + labelWidth,
            y: y - lineIndex * 10,
            size: 8,
            font: regular,
            color: ink,
          });
        });
        y -= rowHeight;
      }
      y -= 7;
    });
  }

  document.getPages().forEach((currentPage, index) => {
    currentPage.drawLine({
      start: { x: margin, y: margin + 9 },
      end: { x: pageSize[0] - margin, y: margin + 9 },
      thickness: 0.6,
      color: line,
    });
    currentPage.drawText(
      `Sunrise Motel  |  Confidential management information  |  Page ${index + 1} of ${document.getPageCount()}`,
      { x: margin, y: margin - 3, size: 7, font: regular, color: muted },
    );
  });

  return document.save();
}

// reportGenerator.js
//
// Turns the data from reportData.js into a PDF (PDFKit) or Excel (ExcelJS)
// file. Both return a Buffer so callers can either stream it as an HTTP
// response or write it to disk (used by the weekly cron job).
//
// The PDF uses the shared pdfTheme helpers so it looks consistent with the
// BESCOM component report (same header band, KPI cards, table styling,
// footer with page numbers) instead of being a plain list of text lines.

const PDFKit = require("pdfkit");
const ExcelJS = require("exceljs");
const fs = require("fs");
const path = require("path");
const theme = require("./pdfTheme");

const COMPANY_NAME = theme.COMPANY_NAME;
const { fmtDate, fmtDateOnly } = theme;

function buildFileName(reportData, format) {
  const dateStr = fmtDateOnly(reportData.periodEnd || new Date());
  const label = (reportData.periodType || "custom").replace(/[^a-zA-Z0-9]/g, "_");
  const ext = format === "excel" ? "xlsx" : "pdf";
  return `${label}_Report_${dateStr}.${ext}`;
}

/**
 * Generate the PDF report. Returns a Buffer.
 */
function generatePdfReport(reportData) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFKit({ margin: theme.PAGE_MARGIN, size: "A4", bufferPages: true });
      const chunks = [];
      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => resolve(Buffer.concat(chunks)));
      doc.on("error", reject);

      const periodLabel = (reportData.periodType || "custom").toUpperCase();
      const headerOpts = {
        title: "Inventory Report",
        subtitle: `${periodLabel}  \u2022  ${fmtDateOnly(reportData.periodStart)} to ${fmtDateOnly(reportData.periodEnd)}`,
        meta: `Generated: ${fmtDate(new Date())}`,
      };

      let y = theme.drawHeader(doc, headerOpts);

      // ---- Summary KPI cards ----
      const totalStock = reportData.currentInventory.reduce((s, p) => s + Number(p.stock || 0), 0);
      const componentsUsedQty = reportData.componentsUsed.reduce((s, r) => s + Number(r.quantity || 0), 0);
      const stockReceivedQty = reportData.stockReceived.reduce((s, r) => s + Number(r.quantity || 0), 0);

      y = theme.drawKpiCards(
        doc,
        [
          { label: "Total Components", value: reportData.currentInventory.length },
          { label: "Total Units In Stock", value: totalStock },
          { label: "Low Stock Items", value: reportData.lowStock.length },
          { label: "Used This Period", value: componentsUsedQty },
        ],
        y,
      );

      // ---- Current Inventory ----
      y = theme.sectionTitle(doc, "Current Inventory", y);
      y = theme.drawTable(doc, {
        columns: [
          { header: "Component", key: "name" },
          { header: "Model", key: "model", width: 100 },
          { header: "Stock", key: "stock", width: 60, align: "right" },
          { header: "Min Qty", key: "minQuantity", width: 60, align: "right" },
          { header: "Damaged", key: "damaged", width: 60, align: "right" },
        ],
        rows: reportData.currentInventory.map((p) => ({ ...p, damaged: p.damaged || 0 })),
        startY: y,
        pageHeaderOpts: headerOpts,
        emptyText: "No components on file.",
      });

      // ---- Low Stock ----
      if (y > doc.page.height - 160) {
        doc.addPage();
        y = theme.drawHeader(doc, headerOpts);
      }
      y = theme.sectionTitle(doc, "Low Stock", y);
      y = theme.drawTable(doc, {
        columns: [
          { header: "Component", key: "name" },
          { header: "Model", key: "model", width: 120 },
          { header: "Stock", key: "stock", width: 70, align: "right" },
          { header: "Min Qty", key: "minQuantity", width: 70, align: "right" },
        ],
        rows: reportData.lowStock,
        startY: y,
        pageHeaderOpts: headerOpts,
        emptyText: "No components below minimum quantity.",
      });

      // ---- Components Used ----
      doc.addPage();
      y = theme.drawHeader(doc, headerOpts);
      y = theme.sectionTitle(doc, "Components Used", y);
      y = theme.drawTable(doc, {
        columns: [
          { header: "Component", key: "productName" },
          { header: "Qty", key: "quantity", width: 45, align: "right" },
          { header: "Type", key: "issueTypeCombined", width: 110 },
          { header: "By", key: "employeeNames", width: 100 },
          { header: "Date", key: "issueDateFmt", width: 95 },
        ],
        rows: reportData.componentsUsed.map((u) => ({
          ...u,
          issueTypeCombined: `${u.issueType}${u.projectName ? " - " + u.projectName : ""}`,
          issueDateFmt: fmtDate(u.issueDate),
        })),
        startY: y,
        pageHeaderOpts: headerOpts,
        emptyText: "No usage recorded in this period.",
      });

      // ---- Stock Received ----
      doc.addPage();
      y = theme.drawHeader(doc, headerOpts);
      y = theme.sectionTitle(doc, "Stock Received", y);
      y = theme.drawTable(doc, {
        columns: [
          { header: "Component", key: "productName" },
          { header: "Qty", key: "quantity", width: 45, align: "right" },
          { header: "Supplier", key: "supplierName", width: 100 },
          { header: "Invoice #", key: "invoiceNumber", width: 90 },
          { header: "Date", key: "receivedDateFmt", width: 95 },
        ],
        rows: reportData.stockReceived.map((r) => ({ ...r, receivedDateFmt: fmtDate(r.receivedDate) })),
        startY: y,
        pageHeaderOpts: headerOpts,
        emptyText: "No stock received in this period.",
      });

      // ---- Returns ----
      if (y > doc.page.height - 160) {
        doc.addPage();
        y = theme.drawHeader(doc, headerOpts);
      }
      y = theme.sectionTitle(doc, "Returns", y);
      y = theme.drawTable(doc, {
        columns: [
          { header: "Issue #", key: "issueId", width: 60 },
          { header: "Type", key: "issueTypeCombined", width: 130 },
          { header: "By", key: "employeeNames", width: 130 },
          { header: "Returned", key: "returnedDateFmt" },
        ],
        rows: reportData.returns.map((r) => ({
          ...r,
          issueTypeCombined: `${r.issueType}${r.projectName ? " - " + r.projectName : ""}`,
          returnedDateFmt: fmtDate(r.returnedDate),
        })),
        startY: y,
        pageHeaderOpts: headerOpts,
        emptyText: "No returns in this period.",
      });

      // ---- Replacement History ----
      doc.addPage();
      y = theme.drawHeader(doc, headerOpts);
      y = theme.sectionTitle(doc, "Replacement History", y);
      y = theme.drawTable(doc, {
        columns: [
          { header: "Old \u2192 New Component", key: "swapCombined" },
          { header: "By", key: "byCombined", width: 110 },
          { header: "Reason", key: "reason", width: 110 },
          { header: "Date", key: "requestDateFmt", width: 90 },
        ],
        rows: reportData.replacements.map((r) => ({
          ...r,
          swapCombined: `${r.oldProductName}${r.oldSerialNumber ? " (SN " + r.oldSerialNumber + ")" : ""} \u2192 ${r.newProductName}${r.newSerialNumber ? " (SN " + r.newSerialNumber + ")" : ""}`,
          byCombined: r.employeeName || r.requesterEmail || "-",
          requestDateFmt: fmtDate(r.requestDate),
        })),
        startY: y,
        pageHeaderOpts: headerOpts,
        emptyText: "No replacements in this period.",
      });

      theme.finalizeWithFooters(doc);
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Generate the Excel report (multi-sheet workbook). Returns a Buffer.
 */
async function generateExcelReport(reportData) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = COMPANY_NAME;
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet("Summary");
  summarySheet.columns = [
    { header: "Metric", key: "metric", width: 35 },
    { header: "Value", key: "value", width: 20 },
  ];
  const totalStock = reportData.currentInventory.reduce((s, p) => s + Number(p.stock), 0);
  summarySheet.addRows([
    { metric: "Report Period", value: (reportData.periodType || "custom").toUpperCase() },
    { metric: "Period Start", value: fmtDateOnly(reportData.periodStart) },
    { metric: "Period End", value: fmtDateOnly(reportData.periodEnd) },
    { metric: "Date Generated", value: fmtDate(new Date()) },
    { metric: "Total Components", value: reportData.currentInventory.length },
    { metric: "Total Units In Stock", value: totalStock },
    { metric: "Low Stock Components", value: reportData.lowStock.length },
    {
      metric: "Components Used In Period",
      value: reportData.componentsUsed.reduce((s, r) => s + Number(r.quantity), 0),
    },
    {
      metric: "Stock Received In Period",
      value: reportData.stockReceived.reduce((s, r) => s + Number(r.quantity), 0),
    },
    { metric: "Returns In Period", value: reportData.returns.length },
    { metric: "Replacements In Period", value: reportData.replacements.length },
  ]);

  const inventorySheet = workbook.addWorksheet("Current Inventory");
  inventorySheet.columns = [
    { header: "Component", key: "name", width: 30 },
    { header: "Model", key: "model", width: 25 },
    { header: "Stock", key: "stock", width: 12 },
    { header: "Min Quantity", key: "minQuantity", width: 14 },
    { header: "Damaged", key: "damaged", width: 12 },
  ];
  inventorySheet.addRows(reportData.currentInventory);

  const lowStockSheet = workbook.addWorksheet("Low Stock");
  lowStockSheet.columns = [
    { header: "Component", key: "name", width: 30 },
    { header: "Model", key: "model", width: 25 },
    { header: "Stock", key: "stock", width: 12 },
    { header: "Min Quantity", key: "minQuantity", width: 14 },
  ];
  lowStockSheet.addRows(reportData.lowStock);

  const usageSheet = workbook.addWorksheet("Components Used");
  usageSheet.columns = [
    { header: "Component", key: "productName", width: 25 },
    { header: "Quantity", key: "quantity", width: 12 },
    { header: "Issue Type", key: "issueType", width: 15 },
    { header: "Project/Device", key: "projectName", width: 25 },
    { header: "Employee(s)", key: "employeeNames", width: 25 },
    { header: "Date", key: "issueDate", width: 22 },
  ];
  usageSheet.addRows(
    reportData.componentsUsed.map((u) => ({ ...u, issueDate: fmtDate(u.issueDate) })),
  );

  const receivedSheet = workbook.addWorksheet("Stock Received");
  receivedSheet.columns = [
    { header: "Component", key: "productName", width: 25 },
    { header: "Quantity", key: "quantity", width: 12 },
    { header: "Supplier", key: "supplierName", width: 20 },
    { header: "Invoice #", key: "invoiceNumber", width: 18 },
    { header: "Received By", key: "receivedBy", width: 20 },
    { header: "Date", key: "receivedDate", width: 22 },
    { header: "Remarks", key: "remarks", width: 25 },
  ];
  receivedSheet.addRows(
    reportData.stockReceived.map((r) => ({ ...r, receivedDate: fmtDate(r.receivedDate) })),
  );

  const returnsSheet = workbook.addWorksheet("Returns");
  returnsSheet.columns = [
    { header: "Issue ID", key: "issueId", width: 12 },
    { header: "Issue Type", key: "issueType", width: 15 },
    { header: "Project/Workshop", key: "projectName", width: 25 },
    { header: "Employee(s)", key: "employeeNames", width: 25 },
    { header: "Returned Date", key: "returnedDate", width: 22 },
  ];
  returnsSheet.addRows(
    reportData.returns.map((r) => ({ ...r, returnedDate: fmtDate(r.returnedDate) })),
  );

  const replacementSheet = workbook.addWorksheet("Replacement History");
  replacementSheet.columns = [
    { header: "Old Component", key: "oldProductName", width: 25 },
    { header: "Old Serial #", key: "oldSerialNumber", width: 18 },
    { header: "New Component", key: "newProductName", width: 25 },
    { header: "New Serial #", key: "newSerialNumber", width: 18 },
    { header: "Employee", key: "employeeName", width: 20 },
    { header: "Reason", key: "reason", width: 25 },
    { header: "Installed By", key: "installedBy", width: 20 },
    { header: "Date", key: "requestDate", width: 22 },
  ];
  replacementSheet.addRows(
    reportData.replacements.map((r) => ({ ...r, requestDate: fmtDate(r.requestDate) })),
  );

  // ---- Consistent professional styling across every sheet ----
  workbook.worksheets.forEach((sheet) => {
    const headerRow = sheet.getRow(1);
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
      cell.alignment = { vertical: "middle" };
    });
    headerRow.height = 20;
    sheet.views = [{ state: "frozen", ySplit: 1 }];
    sheet.eachRow((row, rowNumber) => {
      row.eachCell((cell) => {
        cell.border = {
          bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
        };
      });
      if (rowNumber > 1 && rowNumber % 2 === 0) {
        row.eachCell((cell) => {
          if (!cell.fill || cell.fill.fgColor === undefined) {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
          }
        });
      }
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

module.exports = {
  generatePdfReport,
  generateExcelReport,
  buildFileName,
};

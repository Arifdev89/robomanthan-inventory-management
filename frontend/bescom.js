if (!localStorage.getItem("role")) {
  window.location.href = "login.html";
}
let role = localStorage.getItem("role");
let isAdmin = ["admin", "bescom_admin"].includes(String(role).toLowerCase());

let bescomComponents = [];
let editingComponentId = null;

function authHeaders() {
  return {
    "Content-Type": "application/json",
    Authorization: "Bearer " + (localStorage.getItem("token") || ""),
  };
}

function showBescomError(message) {
  const el = document.getElementById("bescomError");
  if (!message) {
    el.style.display = "none";
    el.innerText = "";
    return;
  }
  el.innerText = message;
  el.style.display = "block";
}

function qtyClass(available) {
  if (available <= 0) return "bescom-qty-none";
  if (available <= 3) return "bescom-qty-low";
  return "bescom-qty-available";
}

/* ---------------- Summary ---------------- */
async function loadBescomSummary() {
  const container = document.getElementById("bescomSummary");

  if (!container) {
    console.error("BESCOM summary container not found");
    return;
  }

  try {
    // Get the actual component records
    const response = await fetch(`${API_URL}/bescom/components`, {
      method: "GET",
      headers: authHeaders(),
      cache: "no-store"
    });

    if (!response.ok) {
      throw new Error(`Failed to load components: HTTP ${response.status}`);
    }

    const data = await response.json();

    console.log("BESCOM components used for summary:", data);

    if (!data.success || !Array.isArray(data.components)) {
      throw new Error(data.message || "Invalid component data");
    }

    const components = data.components;

    // Calculate everything directly from the actual component data
    const totalComponents = components.length;

    const totalStock = components.reduce(
      (sum, component) =>
        sum + Number(component.totalQuantity || 0),
      0
    );

    const availableStock = components.reduce(
      (sum, component) =>
        sum + Number(component.availableQuantity || 0),
      0
    );

    const damagedQuantity = components.reduce(
      (sum, component) =>
        sum + Number(component.damagedQuantity || 0),
      0
    );

    console.log("BESCOM SUMMARY CALCULATED:", {
      totalComponents,
      totalStock,
      availableStock,
      damagedQuantity
    });

    container.innerHTML = `
      <div class="card">
        <h3>Total Components</h3>
        <p>${totalComponents.toLocaleString()}</p>
      </div>

      <div class="card">
        <h3>Total Stock</h3>
        <p>${totalStock.toLocaleString()}</p>
      </div>

      <div class="card">
        <h3>Available Stock</h3>
        <p>${availableStock.toLocaleString()}</p>
      </div>

      <div class="card">
        <h3>Damaged Quantity</h3>
        <p>${damagedQuantity.toLocaleString()}</p>
      </div>
    `;

  } catch (error) {
    console.error("ÃƒÂ¢Ã‚ÂÃ…â€™ Failed to calculate BESCOM summary:", error);

    container.innerHTML = `
      <div class="card">
        <h3>Total Components</h3>
        <p>ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â</p>
      </div>

      <div class="card">
        <h3>Total Stock</h3>
        <p>ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â</p>
      </div>

      <div class="card">
        <h3>Available Stock</h3>
        <p>ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â</p>
      </div>

      <div class="card">
        <h3>Damaged Quantity</h3>
        <p>ÃƒÂ¢Ã¢â€šÂ¬Ã¢â‚¬Â</p>
      </div>
    `;

    console.error(error);
  }
}
/* ---------------- Components ---------------- */
async function loadBescomComponents(search, category) {
  const container = document.getElementById("bescomComponentsContainer");
  container.innerHTML = "Loading...";
  try {
    const url = new URL(`${API_URL}/bescom/components`);
    if (search) url.searchParams.set("search", search);
    if (category) url.searchParams.set("category", category);
    const selectedDate = document.getElementById("bescomComponentDate")?.value;
    if (selectedDate) url.searchParams.set("date", selectedDate);
    const res = await fetch(url, { headers: authHeaders() });
    const data = await res.json();
    if (!data.success) {
      container.innerHTML = `<p>Could not load components: ${data.message || "unknown error"}</p>`;
      return;
    }
    bescomComponents = data.components;
    renderBescomComponents();
    populateCategoryFilter();
  } catch (err) {
    console.error("Failed to load BESCOM components", err);
    container.innerHTML = "<p>Could not load components.</p>";
  }
}

function populateCategoryFilter() {
  const select = document.getElementById("componentCategoryFilter");
  const current = select.value;
  const categories = [...new Set(bescomComponents.map((c) => c.category).filter(Boolean))].sort();
  select.innerHTML =
    `<option value="">All categories</option>` +
    categories.map((cat) => `<option value="${cat}">${cat}</option>`).join("");
  select.value = current;
}

function renderBescomComponents() {
  const container = document.getElementById("bescomComponentsContainer");

  if (bescomComponents.length === 0) {
    container.innerHTML = `<div class="bescom-empty">No components found for the selected date</div>`;
    return;
  }

  // Group components by their creation date
  const groups = {};

  bescomComponents.forEach((c) => {
    const rawDate = c.createdAt ? String(c.createdAt) : "";
    const dateKey = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
      ? rawDate.slice(0, 10)
      : "unknown";

    if (!groups[dateKey]) groups[dateKey] = [];
    groups[dateKey].push(c);
  });

  // Newest date first
  const sortedDates = Object.keys(groups).sort((a, b) => {
    if (a === "unknown") return 1;
    if (b === "unknown") return -1;
    return b.localeCompare(a);
  });

  const rows = sortedDates.map((dateKey) => {
    const dateHeading = dateKey === "unknown"
      ? "Date not available"
      : dateKey.split("-").reverse().join("/");

    const componentRows = groups[dateKey].map((c) => `
      <tr>
        <td>
          <strong>${c.name || "Unnamed component"}</strong>
          <div class="bescom-inline-edit"><button type="button" onclick="openEditComponentModal(${c.componentId})">Edit</button>${isAdmin ? `<button type="button" onclick="deleteBescomComponent(${c.componentId})">Delete</button>` : ""}</div>
        </td>
        <td>${c.totalQuantity ?? 0}</td>
        <td class="${qtyClass(c.availableQuantity)}">${c.availableQuantity ?? 0}</td>
        <td>${c.damagedQuantity ?? 0}</td>
        <td>${c.damageReason || "-"}</td>
      </tr>
    `).join("");

    return `
      <tr class="bescom-date-heading">
        <td colspan="5">${dateHeading}</td>
      </tr>
      ${componentRows}
    `;
  }).join("");

  container.innerHTML = `
    <table class="bescom-table">
      <thead>
        <tr>
          <th>Component Name</th>
          <th>Total Stock</th>
          <th>Available Stock</th>
          <th>Damaged Quantity</th>
          <th>Damage Reason</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}
function onBescomDateChange() {
  const value = document.getElementById("componentSearch")?.value.trim() || "";
  const category = document.getElementById("componentCategoryFilter")?.value || "";
  loadBescomComponents(value, category);
}

let componentSearchTimer = null;
function onComponentSearch() {
  clearTimeout(componentSearchTimer);
  const value = document.getElementById("componentSearch").value.trim();
  const category = document.getElementById("componentCategoryFilter").value;
  componentSearchTimer = setTimeout(() => loadBescomComponents(value, category), 250);
}

/* ---------- Add / Edit Component form ---------- */
function openAddComponentModal() {
  editingComponentId = null;
  document.getElementById("componentModalTitle").innerText = "Add Component";
  document.getElementById("componentFormCode").value = "";
  document.getElementById("componentFormCode").disabled = false;
  document.getElementById("componentFormName").value = "";
  document.getElementById("componentFormCategory").value = "";
  document.getElementById("componentFormQuantity").value = "";
  document.getElementById("componentFormDamaged").value = "";
  document.getElementById("componentFormDamageReason").value = "";
  document.getElementById("componentFormDamageDescription").value = "";
  document.getElementById("componentFormNotes").value = "";
  document.getElementById("componentFormDescription").value = "";
  document.getElementById("componentFormStatusLabel").style.display = "none";
  document.getElementById("componentFormStatus").style.display = "none";
  document.getElementById("componentFormError").style.display = "none";
  document.getElementById("componentModal").style.display = "flex";
}

function openEditComponentModal(componentId) {
  const component = bescomComponents.find((c) => c.componentId === componentId);
  if (!component) return;

  editingComponentId = componentId;
  document.getElementById("componentModalTitle").innerText = "Edit Component";
  document.getElementById("componentFormCode").value = component.componentCode;
  document.getElementById("componentFormCode").disabled = true;
  document.getElementById("componentFormName").value = component.name;
  document.getElementById("componentFormCategory").value = component.category || "";
  document.getElementById("componentFormQuantity").value = component.totalQuantity;
  document.getElementById("componentFormDamaged").value = component.damagedQuantity || "";
  document.getElementById("componentFormDamageReason").value = component.damageReason || "";
  document.getElementById("componentFormDamageDescription").value = component.damageDescription || "";
  document.getElementById("componentFormNotes").value = component.notes || "";
  document.getElementById("componentFormDescription").value = component.description || "";
  document.getElementById("componentFormStatusLabel").style.display = "block";
  document.getElementById("componentFormStatus").style.display = "block";
  document.getElementById("componentFormStatus").value = component.status;
  document.getElementById("componentFormError").style.display = "none";
  document.getElementById("componentModal").style.display = "flex";
}

function closeComponentModal() {
  document.getElementById("componentModal").style.display = "none";
}

async function submitComponentForm() {
  const componentCode = document.getElementById("componentFormCode").value.trim();
  const name = document.getElementById("componentFormName").value.trim();
  const category = document.getElementById("componentFormCategory").value.trim();
  const quantity = document.getElementById("componentFormQuantity").value;
  const damagedQuantity = document.getElementById("componentFormDamaged").value;
  const damageReason = document.getElementById("componentFormDamageReason").value.trim();
  const damageDescription = document.getElementById("componentFormDamageDescription").value.trim();
  const notes = document.getElementById("componentFormNotes").value.trim();
  const description = document.getElementById("componentFormDescription").value.trim();
  const status = document.getElementById("componentFormStatus").value;
  const errorEl = document.getElementById("componentFormError");
  errorEl.style.display = "none";

  // Every field is optional -- the user can save a record with just one
  // piece of information filled in. Only reject values that are actually
  // invalid (e.g. a negative number), never a blank field.
  if (quantity !== "" && (!Number.isFinite(Number(quantity)) || Number(quantity) < 0)) {
    errorEl.innerText = "Stock must be a non-negative number";
    errorEl.style.display = "block";
    return;
  }
  if (damagedQuantity !== "" && (!Number.isFinite(Number(damagedQuantity)) || Number(damagedQuantity) < 0)) {
    errorEl.innerText = "Damaged quantity must be a non-negative number";
    errorEl.style.display = "block";
    return;
  }
  if (
    quantity !== "" &&
    damagedQuantity !== "" &&
    Number(damagedQuantity) > Number(quantity)
  ) {
    errorEl.innerText = "Damaged quantity cannot exceed total stock";
    errorEl.style.display = "block";
    return;
  }
  if (
    !editingComponentId &&
    !componentCode &&
    !name &&
    quantity === "" &&
    damagedQuantity === "" &&
    !damageReason &&
    !damageDescription &&
    !notes &&
    !description
  ) {
    errorEl.innerText = "Enter at least one piece of information";
    errorEl.style.display = "block";
    return;
  }

  const payload = {
    componentCode,
    name,
    category,
    quantity: quantity === "" ? undefined : Number(quantity),
    damagedQuantity: damagedQuantity === "" ? undefined : Number(damagedQuantity),
    damageReason,
    damageDescription,
    notes,
    description,
    status,
  };

  try {
    let res;
    if (editingComponentId) {
      res = await fetch(`${API_URL}/bescom/components/${editingComponentId}`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
    } else {
      res = await fetch(`${API_URL}/bescom/components`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(payload),
      });
    }
    const data = await res.json();
    if (!data.success) {
      errorEl.innerText = data.message || "Failed to save component";
      errorEl.style.display = "block";
      return;
    }

    closeComponentModal();
    alert(editingComponentId ? "Component updated successfully" : "Component added successfully");
    loadBescomComponents();
    loadBescomSummary();
  } catch (err) {
    console.error("Failed to save component", err);
    errorEl.innerText = "Server error while saving component";
    errorEl.style.display = "block";
  }
}

async function deleteBescomComponent(componentId) {
  if (!isAdmin) {
    alert("Only admins can delete components.");
    return;
  }

  const component = bescomComponents.find(
    (c) => Number(c.componentId) === Number(componentId)
  );

  if (!component) {
    alert("Component not found. Please refresh the page.");
    return;
  }

  const name = component.name || component.componentCode || "this component";

  if (!confirm(`Are you sure you want to delete "${name}"? This cannot be undone.`)) {
    return;
  }

  try {
    const res = await fetch(`${API_URL}/bescom/components/${componentId}`, {
      method: "DELETE",
      headers: authHeaders(),
    });

    const data = await res.json();

    if (!res.ok || !data.success) {
      alert(data.message || "Could not delete component.");
      return;
    }

    alert("Component deleted successfully.");
    await loadBescomComponents();
    await loadBescomSummary();
  } catch (err) {
    console.error("Delete BESCOM component error:", err);
    alert("Server error while deleting component.");
  }
}
/* ---------------- Init ---------------- */
function initBescomPage() {
  const today = new Date();
  const todayValue = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const dateInput = document.getElementById("bescomComponentDate");
  if (dateInput) dateInput.value = todayValue;
  const addComponentButton = document.getElementById("addComponentBtn");
  if (addComponentButton) {
    addComponentButton.style.display = "inline-block";
  }
  loadBescomSummary();
  loadBescomComponents();
}

initBescomPage();

/* =========================================================
   BESCOM COMPONENT REPORT DOWNLOAD
   ========================================================= */

async function downloadBescomReport() {
  const statusEl = document.getElementById("bescomReportStatus");

  try {
    if (statusEl) {
      statusEl.style.display = "block";
      statusEl.innerText = "Generating report... Please wait.";
    }

    const endpoint = `${API_URL}/bescom/reports/pdf`;

    const response = await fetch(endpoint, {
      method: "GET",
      headers: authHeaders(),
    });

    if (!response.ok) {
      let errorMessage = "Failed to generate report.";

      try {
        const errorData = await response.json();
        if (errorData.message) {
          errorMessage = errorData.message;
        }
      } catch (_) {
        // Response was not JSON
      }

      throw new Error(errorMessage);
    }

    const blob = await response.blob();

    if (!blob || blob.size === 0) {
      throw new Error("The generated report is empty.");
    }

    const today = new Date().toISOString().slice(0, 10);
    const fileName = `BESCOM_Component_Inventory_Report_${today}.pdf`;

    const downloadUrl = window.URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = downloadUrl;
    link.download = fileName;

    document.body.appendChild(link);
    link.click();
    link.remove();

    window.URL.revokeObjectURL(downloadUrl);

    if (statusEl) {
      statusEl.innerText = "Report downloaded successfully.";
      setTimeout(() => {
        statusEl.style.display = "none";
      }, 3000);
    }
  } catch (error) {
    console.error("BESCOM report download failed:", error);
    if (statusEl) {
      statusEl.style.display = "block";
      statusEl.innerText = error.message || "Unable to download the report.";
    } else {
      alert(error.message || "Unable to download the report.");
    }
  }
}


// =========================================================
// BESCOM STOCK ADDITIONS, CALENDAR AND FOUR-FIELD EDIT
// =========================================================

let stockCalendarDate = new Date();
let stockAdditionHistory = [];
let selectedStockCalendarDate = "";

function bescomLocalDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function bescomEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

async function loadBescomSummary() {
  const summary = document.getElementById("bescomSummary");
  if (summary) summary.style.display = "none";
}

async function loadStockComponentOptions() {
  const container = document.getElementById("stockComponentOptions");
  if (!container) return;

  try {
    const response = await fetch(`${API_URL}/bescom/components`, {
      headers: authHeaders(),
      cache: "no-store"
    });
    const data = await response.json();

    if (!response.ok || !data.success || !Array.isArray(data.components)) {
      throw new Error(data.message || "Unable to load components");
    }

    const components = data.components;
    if (!components.length) {
      container.innerHTML = "No existing components found.";
      return;
    }

    container.innerHTML = components.map((component, index) => `
      <label class="stock-component-option">
        <input type="radio" name="stockComponentChoice"
          value="${Number(component.componentId)}" ${index === 0 ? "checked" : ""} />
        <span>
          <strong>${bescomEscape(component.name)}</strong>
          <small>Total: ${Number(component.totalQuantity || 0)} | Available: ${Number(component.availableQuantity || 0)}</small>
        </span>
      </label>
    `).join("");
  } catch (error) {
    console.error("Could not load stock component choices:", error);
    container.innerHTML = `<p>Could not load components. Please refresh the page.</p>`;
  }
}

async function submitBescomStockAddition() {
  const selected = document.querySelector('input[name="stockComponentChoice"]:checked');
  const quantityInput = document.getElementById("stockAdditionQuantity");
  const dateInput = document.getElementById("stockAdditionDate");
  const message = document.getElementById("stockAdditionMessage");
  const button = document.getElementById("addStockSubmit");

  message.style.display = "none";

  const quantity = Number(quantityInput.value);
  if (!selected) {
    message.innerText = "Please select a component.";
    message.style.display = "block";
    return;
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    message.innerText = "Enter a positive whole-number quantity.";
    message.style.display = "block";
    return;
  }
  if (!dateInput.value) {
    message.innerText = "Please select the date stock was received.";
    message.style.display = "block";
    return;
  }

  button.disabled = true;
  button.innerText = "Adding...";

  try {
    const response = await fetch(`${API_URL}/bescom/stock-additions`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        componentId: Number(selected.value),
        quantity,
        receivedDate: dateInput.value
      })
    });
    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(data.message || "Stock addition failed.");
    }

    quantityInput.value = "";
    message.innerText = "Stock added successfully.";
    message.style.display = "block";
    message.classList.remove("bescom-error");
    message.classList.add("stock-success");

    await loadBescomComponents();
    await loadStockComponentOptions();

    // Show the newly added component immediately on its calendar date.
    const receivedDate = new Date(dateInput.value + "T12:00:00");
    if (!Number.isNaN(receivedDate.getTime())) {
      stockCalendarDate.setFullYear(
        receivedDate.getFullYear(),
        receivedDate.getMonth(),
        1
      );
      selectedStockCalendarDate = dateInput.value;
    }

    await loadStockAdditionHistory();
  } catch (error) {
    message.classList.remove("stock-success");
    message.classList.add("bescom-error");
    message.innerText = error.message || "Could not add stock.";
    message.style.display = "block";
  } finally {
    button.disabled = false;
    button.innerText = "Add Stock";
  }
}

async function loadStockAdditionHistory() {
  const month = `${stockCalendarDate.getFullYear()}-${String(stockCalendarDate.getMonth() + 1).padStart(2, "0")}`;

  try {
    const response = await fetch(
      `${API_URL}/bescom/stock-additions?month=${encodeURIComponent(month)}`,
      { headers: authHeaders(), cache: "no-store" }
    );
    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(data.message || "Could not load stock history");
    }

    stockAdditionHistory = (data.additions || []).map((item) => ({
      ...item,
      receivedDate: String(item.receivedDate || item.received_date || "").slice(0, 10),
      componentName: item.componentName || item.name || "Component"
    })).filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.receivedDate));
    renderStockCalendar();
  } catch (error) {
    console.error("Stock calendar history error:", error);
    document.getElementById("stockCalendarDays").innerHTML =
      `<p class="stock-calendar-error">Could not load calendar history.</p>`;
  }
}

function renderStockCalendar() {
  const monthLabel = document.getElementById("stockCalendarMonth");
  const daysContainer = document.getElementById("stockCalendarDays");
  if (!monthLabel || !daysContainer) return;

  const year = stockCalendarDate.getFullYear();
  const month = stockCalendarDate.getMonth();
  monthLabel.innerText = stockCalendarDate.toLocaleDateString(undefined, {
    month: "long", year: "numeric"
  });

  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const grouped = {};

  stockAdditionHistory.forEach((item) => {
    if (!grouped[item.receivedDate]) grouped[item.receivedDate] = [];
    grouped[item.receivedDate].push(item);
  });

  let html = "";
  for (let i = 0; i < firstWeekday; i++) {
    html += `<span class="stock-calendar-empty"></span>`;
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const hasStock = Boolean(grouped[date]);
    const selected = selectedStockCalendarDate === date;

    html += `
      <button type="button"
        class="stock-calendar-day ${hasStock ? "has-stock" : ""} ${selected ? "selected" : ""}"
        ${hasStock ? `onclick="showStockCalendarDate('${date}')"` : "disabled"}
        aria-label="${date}${hasStock ? ", stock added" : ""}">
        ${day}
      </button>`;
  }

  daysContainer.innerHTML = html;
  if (selectedStockCalendarDate && grouped[selectedStockCalendarDate]) {
    renderStockCalendarDetails(selectedStockCalendarDate);
  } else {
    document.getElementById("stockCalendarDetails").innerText =
      "Select a highlighted date to view stock additions.";
  }
}

function showStockCalendarDate(date) {
  selectedStockCalendarDate = date;
  renderStockCalendar();
  renderStockCalendarDetails(date);
}

function renderStockCalendarDetails(date) {
  const details = document.getElementById("stockCalendarDetails");
  const additions = stockAdditionHistory.filter((item) => String(item.receivedDate || "").slice(0, 10) === date);

  if (!additions.length) {
    details.innerText = "No stock additions recorded on this date.";
    return;
  }

  details.innerHTML = `
    <h3>Stock received on ${date}</h3>
    ${additions.map((item) => `
      <div class="stock-calendar-entry">
        <strong>${bescomEscape(item.componentName)}</strong>
        <span>+${Number(item.quantity)} units</span>
      </div>
    `).join("")}
  `;
}

function changeStockCalendarMonth(offset) {
  stockCalendarDate = new Date(
    stockCalendarDate.getFullYear(),
    stockCalendarDate.getMonth() + offset,
    1
  );
  selectedStockCalendarDate = "";
  loadStockAdditionHistory();
}

/* Four-field component edit. The old Add Component workflow is disabled. */
function openAddComponentModal() {
  alert("The BESCOM component list is maintained separately. Use Add Stock to increase an existing component.");
}

function updateEditRemaining() {
  const total = Number(document.getElementById("componentFormQuantity").value || 0);
  const used = Number(document.getElementById("componentFormUsed").value || 0);
  const damaged = Number(document.getElementById("componentFormDamaged").value || 0);
  document.getElementById("componentFormRemaining").value = total - used - damaged;
}

function openEditComponentModal(componentId) {
  const component = bescomComponents.find((item) => Number(item.componentId) === Number(componentId));
  if (!component) return;

  editingComponentId = componentId;
  document.getElementById("componentModalTitle").innerText = "Edit Component Stock";
  document.getElementById("editComponentName").innerText = component.name || "";
  document.getElementById("componentFormQuantity").value = Number(component.totalQuantity || 0);
  document.getElementById("componentFormUsed").value = Number(component.issuedQuantity || 0);
  document.getElementById("componentFormDamaged").value = Number(component.damagedQuantity || 0);
  document.getElementById("componentFormDamageReason").value = component.damageReason || "";
  document.getElementById("componentFormError").style.display = "none";
  updateEditRemaining();
  document.getElementById("componentModal").style.display = "flex";
}

function closeComponentModal() {
  document.getElementById("componentModal").style.display = "none";
  editingComponentId = null;
}

async function submitComponentForm() {
  const errorEl = document.getElementById("componentFormError");
  const componentId = editingComponentId;
  const total = Number(document.getElementById("componentFormQuantity").value);
  const used = Number(document.getElementById("componentFormUsed").value);
  const damaged = Number(document.getElementById("componentFormDamaged").value);
  const damageReason = document.getElementById("componentFormDamageReason").value.trim();

  errorEl.style.display = "none";

  if (![total, used, damaged].every(Number.isInteger) ||
      total < 0 || used < 0 || damaged < 0) {
    errorEl.innerText = "All quantities must be valid non-negative whole numbers.";
    errorEl.style.display = "block";
    return;
  }

  if (used + damaged > total) {
    errorEl.innerText = "Stocks Used + Quantity Damaged cannot exceed Total Stocks.";
    errorEl.style.display = "block";
    return;
  }

  try {
    const response = await fetch(`${API_URL}/bescom/components/${componentId}/stock-edit`, {
      method: "PUT",
      headers: authHeaders(),
      body: JSON.stringify({
        totalQuantity: total,
        issuedQuantity: used,
        damagedQuantity: damaged,
        damageReason: damageReason
      })
    });

    const data = await response.json();
    if (!response.ok || !data.success) {
      throw new Error(data.message || "Could not update component stock.");
    }

    closeComponentModal();
    await loadBescomComponents();
    await loadStockComponentOptions();
    alert("Component stock updated successfully.");
  } catch (error) {
    errorEl.innerText = error.message || "Could not update component stock.";
    errorEl.style.display = "block";
  }
}

function initBescomStockUI() {
  const today = bescomLocalDate(new Date());
  const dateInput = document.getElementById("stockAdditionDate");
  if (dateInput) dateInput.value = today;

  const addComponentButton = document.getElementById("addComponentBtn");
  if (addComponentButton) addComponentButton.style.display = "none";

  ["componentFormQuantity", "componentFormUsed", "componentFormDamaged"].forEach((id) => {
    const input = document.getElementById(id);
    if (input) input.addEventListener("input", updateEditRemaining);
  });

  loadStockComponentOptions();
  loadStockAdditionHistory();
}

initBescomStockUI();


/* ============================================================
   BESCOM_CALENDAR_ADD_COMPONENT_FIX_V1
   Separate Add Component form, customer report visibility,
   and reliable calendar date selection.
   ============================================================ */

function openAddComponentModal() {
  const modal = document.getElementById("newBescomComponentModal");
  if (!modal) {
    alert("Add Component form could not be opened.");
    return;
  }

  const fields = {
    newBescomComponentName: "",
    newBescomComponentCode: "",
    newBescomComponentCategory: "",
    newBescomComponentQuantity: "0",
    newBescomComponentDamaged: "0",
    newBescomComponentDamageReason: ""
  };

  Object.entries(fields).forEach(([id, value]) => {
    const input = document.getElementById(id);
    if (input) input.value = value;
  });

  const error = document.getElementById("newBescomComponentError");
  if (error) {
    error.style.display = "none";
    error.textContent = "";
  }

  modal.style.display = "flex";
}

function closeNewBescomComponentModal() {
  const modal = document.getElementById("newBescomComponentModal");
  if (modal) modal.style.display = "none";
}

async function submitNewBescomComponent() {
  const name = (document.getElementById("newBescomComponentName")?.value || "").trim();
  const code = (document.getElementById("newBescomComponentCode")?.value || "").trim();
  const category = (document.getElementById("newBescomComponentCategory")?.value || "").trim();
  const quantity = Number(document.getElementById("newBescomComponentQuantity")?.value ?? 0);
  const damagedQuantity = Number(document.getElementById("newBescomComponentDamaged")?.value ?? 0);
  const damageReason = (document.getElementById("newBescomComponentDamageReason")?.value || "").trim();

  const errorEl = document.getElementById("newBescomComponentError");

  function showError(message) {
    if (!errorEl) return;
    errorEl.textContent = message;
    errorEl.style.display = "block";
  }

  if (!name) {
    showError("Please enter the component name.");
    return;
  }

  if (
    !Number.isInteger(quantity) ||
    quantity < 0 ||
    !Number.isInteger(damagedQuantity) ||
    damagedQuantity < 0
  ) {
    showError("Stock quantities must be whole numbers and cannot be negative.");
    return;
  }

  if (damagedQuantity > quantity) {
    showError("Quantity damaged cannot exceed total stocks.");
    return;
  }

  const submitButton = document.querySelector(
    "#newBescomComponentModal .bescom-new-component-actions button:last-child"
  );

  if (submitButton) {
    submitButton.disabled = true;
    submitButton.textContent = "Adding...";
  }

  try {
    const response = await fetch(`${API_URL}/bescom/components`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        componentCode: code,
        name,
        category,
        quantity,
        damagedQuantity,
        damageReason
      })
    });

    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(data.message || "Could not add the component.");
    }

    closeNewBescomComponentModal();

    if (typeof loadBescomComponents === "function") {
      await loadBescomComponents();
    }

    if (typeof loadStockComponentOptions === "function") {
      await loadStockComponentOptions();
    }

    alert("New component added successfully.");
  } catch (error) {
    showError(error.message || "Could not add the component.");
  } finally {
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = "Add Component";
    }
  }
}

/* Admins can download reports; customers cannot. */
function applyBescomRoleVisibility() {
  const reportButton = document.getElementById("bescomDownloadReportBtn");
  if (reportButton) {
    reportButton.style.display = isAdmin ? "" : "none";
  }

  const oldAddButton = document.getElementById("addComponentBtn");
  if (oldAddButton) oldAddButton.style.display = "none";

  const newAddButton = document.getElementById("addNewBescomComponentBtn");
  if (newAddButton) newAddButton.style.display = "inline-flex";
}

/* Use one consistent YYYY-MM-DD format for every calendar date. */
function renderStockCalendar() {
  const monthLabel = document.getElementById("stockCalendarMonth");
  const daysContainer = document.getElementById("stockCalendarDays");
  const details = document.getElementById("stockCalendarDetails");

  if (!monthLabel || !daysContainer) return;

  const year = stockCalendarDate.getFullYear();
  const month = stockCalendarDate.getMonth();

  monthLabel.textContent = stockCalendarDate.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric"
  });

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const grouped = {};

  (stockAdditionHistory || []).forEach((item) => {
    const rawDate = String(item.receivedDate || item.received_date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return;

    if (!grouped[rawDate]) grouped[rawDate] = [];
    grouped[rawDate].push(item);
  });

  let html = "";

  for (let i = 0; i < firstDay; i++) {
    html += '<span class="stock-calendar-empty"></span>';
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const date = [
      year,
      String(month + 1).padStart(2, "0"),
      String(day).padStart(2, "0")
    ].join("-");

    const hasStock = Boolean(grouped[date]);
    const selected = selectedStockCalendarDate === date;

    html += `
      <button
        type="button"
        class="stock-calendar-day${hasStock ? " has-stock" : ""}${selected ? " selected" : ""}"
        ${hasStock ? `data-stock-date="${date}"` : "disabled"}
        aria-label="${date}${hasStock ? ", stock added" : ""}"
        ${selected ? 'aria-pressed="true"' : 'aria-pressed="false"'}
      >${day}</button>
    `;
  }

  daysContainer.innerHTML = html;

  if (selectedStockCalendarDate && grouped[selectedStockCalendarDate]) {
    renderStockCalendarDetails(selectedStockCalendarDate);
  } else if (details) {
    details.textContent = "Select a highlighted date to view stock additions.";
  }
}

function showStockCalendarDate(date) {
  selectedStockCalendarDate = String(date).slice(0, 10);
  renderStockCalendar();
  renderStockCalendarDetails(selectedStockCalendarDate);
}

/* Display stock additions with individual delete buttons. */
function renderStockCalendarDetails(date) {
  const details = document.getElementById("stockCalendarDetails");
  if (!details) return;

  const selectedDate = String(date || "").slice(0, 10);

  const additions = (stockAdditionHistory || []).filter((item) => {
    const itemDate = String(
      item.receivedDate || item.received_date || ""
    ).slice(0, 10);

    return itemDate === selectedDate;
  });

  if (!additions.length) {
    details.textContent = "No stock additions recorded on this date.";
    return;
  }

  details.innerHTML = `
    <h3>Stock received on ${bescomEscape(selectedDate)}</h3>

    ${additions.map((item) => {
      const componentName = item.componentName || item.name || "Component";
      const quantity = Number(item.quantity || 0);
      const historyId = Number(item.id);

      return `
        <div class="stock-calendar-entry">
          <div class="stock-calendar-entry-info">
            <strong>${bescomEscape(String(componentName))}</strong>
            <span>+${quantity} units</span>
          </div>

          <button
            type="button"
            class="stock-calendar-delete-btn"
            data-stock-delete-id="${historyId}"
            ${!Number.isInteger(historyId) || historyId <= 0 ? "disabled" : ""}
          >
            Delete
          </button>
        </div>
      `;
    }).join("")}
  `;
}

/* Delete a stock addition and refresh the calendar. */
async function deleteStockAddition(historyId) {
  historyId = Number(historyId);

  if (!Number.isInteger(historyId) || historyId <= 0) return;

  if (!confirm(
    "Are you sure you want to delete this stock addition? The added quantity will also be deducted from total stock."
  )) {
    return;
  }

  try {
    const response = await fetch(
      `${API_URL}/bescom/stock-additions/${historyId}`,
      {
        method: "DELETE",
        headers: authHeaders()
      }
    );

    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(data.message || "Could not delete stock addition");
    }

    await loadStockAdditionHistory();

    if (typeof loadBescomComponents === "function") {
      await loadBescomComponents();
    }

    alert("Stock addition deleted successfully.");

  } catch (error) {
    console.error("Delete stock addition error:", error);
    alert(error.message || "Could not delete stock addition.");
  }
}
/* Calendar buttons use delegated clicks, so selection works after rerendering. */
if (!window.__bescomCalendarClickHandlerInstalled) {
  document.addEventListener("click", function (event) {
    const deleteButton = event.target.closest("[data-stock-delete-id]");

    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();

      const historyId = Number(
        deleteButton.getAttribute("data-stock-delete-id")
      );

      deleteStockAddition(historyId);
      return;
    }

    const button = event.target.closest("[data-stock-date]");
    if (!button) return;

    const date = button.getAttribute("data-stock-date");
    if (date) showStockCalendarDate(date);
  });

  window.__bescomCalendarClickHandlerInstalled = true;
}

/* Keep month navigation compatible with the corrected calendar. */
function changeStockCalendarMonth(offset) {
  stockCalendarDate.setMonth(stockCalendarDate.getMonth() + Number(offset || 0));
  selectedStockCalendarDate = null;
  loadStockAdditionHistory();
}

/* Apply role visibility after the page elements have loaded. */
applyBescomRoleVisibility();


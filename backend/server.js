const express = require("express");
require("dotenv").config();

const { Pool } = require("pg");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

const JWT_SECRET = process.env.JWT_SECRET;

const app = express();
const cors = require("cors");
const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");
const { logAudit } = require("./audit");
const reportData = require("./reportData");
const { generatePdfReport, generateExcelReport, buildFileName } = require("./reportGenerator");
const pdfTheme = require("./pdfTheme");
const { startWeeklyReportCron, REPORTS_DIR } = require("./weeklyReportCron");
const fsForReports = require("fs");
const pathForReports = require("path");

app.use(express.json());
app.use(cors());
app.use(express.static(pathForReports.join(__dirname, '..', 'frontend')));

// BESCOM-only company accounts may only reach /bescom, /me and /login.
// Enforced here, backend-side, for every request that carries a token --
// not just via hiding frontend buttons.
//
// Which @robomanthan.com addresses are BESCOM-only (vs full admin) is
// configurable via the BESCOM_ONLY_EMAILS env var (comma-separated), so no
// individual employee email is ever hard-coded into the source. Any address
// not in that list that ends in @robomanthan.com gets full admin access.
// Example .env value: BESCOM_ONLY_EMAILS=saurav@robomanthan.com,ops@robomanthan.com
function getBescomOnlyEmails() {
  return String(process.env.BESCOM_ONLY_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

const BESCOM_ONLY_ALLOWED_PATHS = ["/bescom", "/me", "/login"];
app.use((req, res, next) => {
  const auth = req.headers["authorization"];
  if (!auth) return next();
  const parts = auth.split(" ");
  if (parts.length !== 2) return next();
  try {
    const payload = jwt.verify(parts[1], JWT_SECRET);
    if (String(payload.role).toLowerCase() === "bescom_admin") {
      const allowed = BESCOM_ONLY_ALLOWED_PATHS.some(
        (p) => req.path === p || req.path.startsWith(p + "/"),
      );
      if (!allowed) {
        return res.status(403).json({
          success: false,
          message: "This account only has access to the BESCOM module.",
        });
      }
    }
  } catch (e) {
    // invalid/expired token -- let the route's own auth middleware handle it
  }
  next();
});

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
  ssl: {
    rejectUnauthorized: false,
  },
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 20000,
  max: 10,
});

// Without this, an idle client that gets reset by Neon (e.g. after its
// compute auto-suspends and wakes back up) throws an unhandled 'error'
// event at the process level and can crash the whole server. Logging it
// here lets the pool quietly create a fresh connection on the next query
// instead of taking the app down.
pool.on("error", (err) => {
  console.error("Unexpected error on idle Postgres client", err.message);
});
const products = [
  {
    productId: 1,
    name: "ESP32 Development Board",
    model: "ESP32-WROOM-32",
    price: 449,
    stock: 25,
    damaged: 0,
    originalStock: 25,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/a75a14dfac7b8c850e5ffc2818097d60/e/s/esp32-wroom-32_chipset_module_4_mbit_flash_wifi_bluetooth_2_.jpg",
  },
  {
    productId: 2,
    name: "Arduino Board",
    model: "Leonardo R3 ATmega32u4",
    price: 849,
    stock: 12,
    damaged: 0,
    originalStock: 12,
    image:
      "https://robu.in/_next/image/?url=https%3A%2F%2Frobu-prod-media.s3.ap-south-1.amazonaws.com%2Fuploads%2F2015%2F01%2F39.jpg&w=1920&q=90",
  },
  {
    productId: 3,
    name: "Development Board",
    model: "YD-RP2040 Core Board",
    price: 235,
    stock: 18,
    damaged: 0,
    originalStock: 18,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/a75a14dfac7b8c850e5ffc2818097d60/y/d/yd-rp2040_16mb_development_board_hero_shot_yd-rp2040_type-c_port_detail_yd-rp2040_pinout_diagram_yd-rp2040_vs_raspberry_pi_pico_size_comparison_yd-rp2040_in_circuit_application_5__1.jpg",
  },
  {
    productId: 4,
    name: "Raspberry Pi Board",
    model: "Raspberry Pi Compute Module 5",
    price: 26499,
    stock: 5,
    damaged: 0,
    originalStock: 5,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/1d08c563198387b6f5b81ee1539a4df6/c/m/cm5_development_kit_-5.jpg",
  },
  {
    productId: 5,
    name: "PIR Motion Sensor",
    model: "HC-SR501",
    price: 120,
    stock: 30,
    damaged: 0,
    originalStock: 30,
    image:
      "https://imgs.search.brave.com/5D67GX9gpPmya1sbDAVYf7qXttootgouT0ZMSi2gpcU/rs:fit:860:0:0:0/g:ce/aHR0cHM6Ly9zbWFy/dHhwcm9raXRzLmlu/L3dwLWNvbnRlbnQv/dXBsb2Fkcy8yMDIy/LzAzL1VudGl0bGVk/LWRlc2lnbi0zOS5w/bmc",
  },
  {
    productId: 6,
    name: "Temperature Sensor",
    model: "DHT11",
    price: 150,
    stock: 20,
    damaged: 0,
    originalStock: 20,
    image:
      "https://imgs.search.brave.com/x9phF6u7k__LJxpJuwkI5KbUrA2yNU8a0Hu1CXYuvhI/rs:fit:860:0:0:0/g:ce/aHR0cHM6Ly9tLm1l/ZGlhLWFtYXpvbi5j/b20vaW1hZ2VzL0kv/NDE5QzM4MmZJcEwu/anBn",
  },
  {
    productId: 7,
    name: "Ultrasonic Sensor",
    model: "HC-SR04",
    price: 95,
    stock: 28,
    damaged: 0,
    originalStock: 28,
    image:
      "https://imgs.search.brave.com/2iorioeXd3RDLA8qH_5Rz1ovwdWxc0d1WuCiBNN5FPM/rs:fit:860:0:0:0/g:ce/aHR0cHM6Ly93d3cu/dGlueXRyb25pY3Mu/bmwvaW1hZ2UvY2Fj/aGUvY2F0YWxvZy9w/cm9kdWN0c18yMDIz/L3VsdHJhc29uaWMt/c2Vuc29yLWhjLXNy/MDQtZnJvbnQtNjAw/eDYwMC5qcGc",
  },
  {
    productId: 8,
    name: "Voltage Regulator",
    model: "LM7805 IC",
    price: 11,
    stock: 50,
    damaged: 0,
    originalStock: 50,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/a75a14dfac7b8c850e5ffc2818097d60/l/m/lm78055vregulator_lrg.jpg",
  },
  {
    productId: 9,
    name: "Power Supply Adapter",
    model: "12V 1A SMPS",
    price: 165,
    stock: 15,
    damaged: 0,
    originalStock: 15,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/a75a14dfac7b8c850e5ffc2818097d60/p/o/poweradapter_lrg.jpg",
  },
  {
    productId: 10,
    name: "Hookup Wire Set",
    model: "Multi-Stranded Wire Kit",
    price: 70,
    stock: 40,
    damaged: 0,
    originalStock: 40,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/a75a14dfac7b8c850e5ffc2818097d60/p/r/pro086_1.jpg",
  },
  {
    productId: 11,
    name: "Piezo Buzzer",
    model: "B-27 Industrial",
    price: 49,
    stock: 35,
    damaged: 0,
    originalStock: 35,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/a75a14dfac7b8c850e5ffc2818097d60/p/i/piezo_electric_buzzer_alarm_3v-24v_continuous_sound_b-27_industrial_grade_2.jpg",
  },
  {
    productId: 12,
    name: "Digital Multimeter",
    model: "DT830D",
    price: 235,
    stock: 8,
    damaged: 0,
    originalStock: 8,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/a75a14dfac7b8c850e5ffc2818097d60/m/u/multimeterdt830d_lrg.jpg",
  },
  {
    productId: 13,
    name: "FPGA Board",
    model: "Tang Mega 138K Dock",
    price: 26499,
    stock: 4,
    damaged: 0,
    originalStock: 4,
    image:
      "https://probots.co.in/pub/media/catalog/product/cache/a75a14dfac7b8c850e5ffc2818097d60/t/a/tang_mega_138k_dock_5.jpg",
  },
  {
    productId: 14,
    name: "Bluetooth Module",
    model: "HC-05",
    price: 320,
    stock: 18,
    damaged: 0,
    originalStock: 18,
    image:
      "https://imgs.search.brave.com/wytrT9dThlYyKc7TvhH8LPWYLMhd13rzpAwnScM-IDU/rs:fit:860:0:0:0/g:ce/aHR0cHM6Ly93d3cu/a3Ryb24uaW4vd3At/Y29udGVudC91cGxv/YWRzLzIwMjAvMDIv/a3N0bTAwNjUtYmx1/ZXRvb3RoLW1vZHVs/ZS1oYy0wNS00LTYw/MHg2MDAuanBn",
  },
  {
    productId: 15,
    name: "PCB Board",
    model: "FR4 Double Layer",
    price: 80,
    stock: 50,
    damaged: 0,
    originalStock: 50,
    image:
      "https://imgs.search.brave.com/MNCjSRmIo0wr90gTMwOimnTPfVRBTmdANsDhcqPX3F0/rs:fit:860:0:0:0/g:ce/aHR0cHM6Ly9tLm1l/ZGlhLWFtYXpvbi5j/b20vaW1hZ2VzL0kv/NzE5TkIzbzZqQ0wu/anBn",
  },
];

// let issuedProjects = [];
// let issuedWorkshops = [];
app.get("/dbcheck", async (req, res) => {
  const result = await pool.query(`
    SELECT
      current_database(),
      current_user,
      current_schema(),
      current_setting('search_path');
  `);

  res.json(result.rows[0]);
});
app.get("/projects", async (req, res) => {
  try {
    // if an Authorization header is present and the user is not admin, filter by issued_by
    let auth = req.headers["authorization"];
    if (auth) {
      try {
        const token = auth.split(" ")[1];
        const payload = jwt.verify(token, JWT_SECRET);
        if (String(payload.role).toLowerCase() !== "admin") {
          const q = await pool.query(
            `SELECT issue_id AS "issueId", issue_type AS "issueType", project_name AS "projectName", venue, issue_date AS "date", employee_ids AS "employeeIds", employee_names AS "employeeNames", status FROM issues WHERE issue_type='Project' AND issued_by = $1`,
            [payload.email],
          );
          return res.json(q.rows);
        }
      } catch (e) {
        // ignore and fallthrough to admin view
      }
    }
    const result = await pool.query(
      `SELECT issue_id AS "issueId", issue_type AS "issueType", project_name AS "projectName", venue, issue_date AS "date", employee_ids AS "employeeIds", employee_names AS "employeeNames", status FROM issues WHERE issue_type='Project'`,
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Error in /projects", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.get("/workshops", async (req, res) => {
  try {
    let auth = req.headers["authorization"];
    if (auth) {
      try {
        const token = auth.split(" ")[1];
        const payload = jwt.verify(token, JWT_SECRET);
        if (String(payload.role).toLowerCase() !== "admin") {
          const q = await pool.query(
            `SELECT issue_id AS "issueId", issue_type AS "issueType", project_name AS "projectName", venue, issue_date AS "date", employee_ids AS "employeeIds", employee_names AS "employeeNames", status FROM issues WHERE issue_type='Workshop' AND issued_by = $1`,
            [payload.email],
          );
          return res.json(q.rows);
        }
      } catch (e) {}
    }
    const result = await pool.query(
      `SELECT issue_id AS "issueId", issue_type AS "issueType", project_name AS "projectName", venue, issue_date AS "date", employee_ids AS "employeeIds", employee_names AS "employeeNames", status FROM issues WHERE issue_type='Workshop'`,
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Error in /workshops", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.get("/testing", async (req, res) => {
  try {
    let auth = req.headers["authorization"];
    if (auth) {
      try {
        const token = auth.split(" ")[1];
        const payload = jwt.verify(token, JWT_SECRET);
        if (String(payload.role).toLowerCase() !== "admin") {
          const q = await pool.query(
            `SELECT issue_id AS "issueId", issue_type AS "issueType", project_name AS "projectName", venue, issue_date AS "date", employee_ids AS "employeeIds", employee_names AS "employeeNames", status,expected_return_date AS "expectedReturnDate" FROM issues WHERE issue_type='Testing' AND issued_by = $1`,
            [payload.email],
          );
          return res.json(q.rows);
        }
      } catch (e) {}
    }
    const result = await pool.query(
      `SELECT issue_id AS "issueId", issue_type AS "issueType", project_name AS "projectName", venue, issue_date AS "date", employee_ids AS "employeeIds", employee_names AS "employeeNames", status,expected_return_date AS "expectedReturnDate" FROM issues WHERE issue_type='Testing'`,
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Error in /testing", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.post("/issue", async (req, res) => {
  let issueData = req.body;
  console.log(issueData);
  let expectedReturnDate = null;

  if (issueData.issueType === "Testing") {
    expectedReturnDate = new Date(issueData.date);

    expectedReturnDate.setDate(
      expectedReturnDate.getDate() + Number(issueData.testingDuration),
    );
  }
  issueData.issueId = Date.now();

  for (let component of issueData.components) {
    let product = products.find((p) => p.productId === component.productId);

    if (!product) {
      return res.json({
        success: false,
        message: "Product not found",
      });
    }

    if (component.quantity > product.stock) {
      return res.json({
        success: false,
        message: `${product.name} has insufficient stock`,
      });
    }
  }

  for (let component of issueData.components) {
    await pool.query(
      `
      UPDATE products
      SET stock = stock - $1
      WHERE product_id = $2
      `,
      [component.quantity, component.productId],
    );
  }

  // ensure issued_by column exists
  try {
    await pool.query(
      `ALTER TABLE issues ADD COLUMN IF NOT EXISTS issued_by VARCHAR(255)`,
    );
  } catch (e) {
    /* ignore */
  }

  await pool.query(
    `
      INSERT INTO issues
      (
      issue_id,
      issue_type,
      project_name,
      venue,
      issue_date,
      employee_ids,
      employee_names,
      status,
      expected_return_date
      )

      VALUES
      (
      $1,$2,$3,$4,$5,$6,$7,$8,$9
      )
      `,
    [
      issueData.issueId,
      issueData.issueType,
      issueData.projectName,
      issueData.venue,
      issueData.date,
      JSON.stringify(issueData.employees),
      issueData.names.join(","),
      issueData.status,
      expectedReturnDate,
    ],
  );
  for (let component of issueData.components) {
    await pool.query(
      `
      INSERT INTO issue_components
      (
      issue_id,
      product_id,
      quantity
      )

      VALUES
      (
      $1,$2,$3
      )
      `,
      [issueData.issueId, component.productId, component.quantity],
    );
  }

  for (let component of issueData.components) {
    const product = products.find((p) => p.productId === component.productId);
    await logAudit(pool, {
      actorEmail: issueData.issuedBy || (issueData.names || [])[0] || null,
      actorRole: "employee",
      action: "COMPONENT_USED",
      description: `${(issueData.names || []).join(", ") || "Someone"} used ${component.quantity} ${product ? product.name : "component #" + component.productId} (${issueData.issueType}${issueData.projectName ? " - " + issueData.projectName : ""})`,
      metadata: { issueId: issueData.issueId, productId: component.productId, quantity: component.quantity },
    });
  }

  res.json({
    success: true,
    message: "Issued Successfully",
  });
});

app.post("/returnProject", async (req, res) => {
  let issueId = req.body.issueId;

  const issue = await pool.query(
    `
    SELECT *
    FROM issues
    WHERE issue_id = $1
    `,
    [issueId],
  );

  if (issue.rows.length === 0) {
    return res.json({
      success: false,
      message: "Project not found",
    });
  }

  if (issue.rows[0].status === "Returned") {
    return res.json({
      success: false,
      message: "Already Returned",
    });
  }

  const components = await pool.query(
    `
    SELECT *
    FROM issue_components
    WHERE issue_id = $1
    `,
    [issueId],
  );

  for (let component of components.rows) {
    await pool.query(
      `
      UPDATE products
      SET stock = stock + $1
      WHERE product_id = $2
      `,
      [component.quantity, component.product_id],
    );
  }

  await pool.query(
    `
    UPDATE issues
    SET status = 'Returned'
    WHERE issue_id = $1
    `,
    [issueId],
  );

  res.json({
    success: true,
    message: "Project Components Returned",
  });
});

app.post("/returnWorkshop", async (req, res) => {
  // Deprecated - use /returnIssue with damage details
  res.json({
    success: false,
    message: "Use /returnIssue with damaged details",
  });
});

// New unified return endpoint: handles Workshop and Testing returns with damaged quantities
app.post("/returnIssue", async (req, res) => {
  try {
    const { issueId, damaged } = req.body; // damaged: [{ productId, damagedQty }]
    console.log("POST /returnIssue called", { issueId, damaged });

    // fetch issue
    const issueRes = await pool.query(
      `SELECT * FROM issues WHERE issue_id = $1`,
      [issueId],
    );
    if (issueRes.rows.length === 0) {
      return res.json({ success: false, message: "Issue not found" });
    }
    const issue = issueRes.rows[0];
    if (!(issue.issue_type === "Workshop" || issue.issue_type === "Testing")) {
      return res.json({
        success: false,
        message: "Only Workshop and Testing issues can be returned",
      });
    }
    if (issue.status === "Returned") {
      return res.json({ success: false, message: "Already Returned" });
    }

    // fetch issued components
    const compsRes = await pool.query(
      `SELECT * FROM issue_components WHERE issue_id = $1`,
      [issueId],
    );
    const issuedComponents = compsRes.rows; // array of { issue_id, product_id, quantity }

    // validate damaged list
    const damagedMap = {};
    if (Array.isArray(damaged)) {
      for (let d of damaged) {
        console.log("damaged item received:", d);
        damagedMap[d.productId] = Number(d.damagedQty) || 0;
      }
    }

    console.log("damagedMap computed:", damagedMap);

    // validate damaged quantities first
    for (let comp of issuedComponents) {
      const issuedQty = Number(comp.quantity);
      const pid = comp.product_id;
      const damagedQty = Number(damagedMap[pid]) || 0;
      if (damagedQty < 0 || damagedQty > issuedQty) {
        return res.json({
          success: false,
          message: `Invalid damaged quantity for product ${pid}`,
        });
      }
    }

    // Begin transaction to ensure atomic updates
    const client = await pool.connect();
    try {
      // Ensure damaged column exists (in case migration wasn't run)
      const colRes = await client.query(`
        SELECT column_name FROM information_schema.columns
        WHERE table_name='products' AND column_name='damaged'
      `);
      if (colRes.rows.length === 0) {
        console.log("Adding missing column products.damaged");
        await client.query(
          `ALTER TABLE products ADD COLUMN damaged INTEGER DEFAULT 0`,
        );
      }

      // Ensure damaged_components table exists and has required columns
      await client.query(`
        CREATE TABLE IF NOT EXISTS damaged_components (
          id SERIAL PRIMARY KEY,
          issue_id BIGINT,
          product_id INTEGER NOT NULL,
          damaged_quantity INTEGER NOT NULL,
          quantity_issued INTEGER,
          issue_type VARCHAR(50),
          project_name VARCHAR(255),
          return_date TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
        )
      `);

      // Ensure quantity_issued column exists (in case older installation lacks it)
      const qc = await client.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name='damaged_components' AND column_name='quantity_issued'`,
      );
      if (qc.rows.length === 0) {
        await client.query(
          `ALTER TABLE damaged_components ADD COLUMN quantity_issued INTEGER`,
        );
      }

      await client.query("BEGIN");

      const updateResults = [];
      for (let comp of issuedComponents) {
        const issuedQty = Number(comp.quantity);
        const pid = comp.product_id;
        const damagedQty = Number(damagedMap[pid]) || 0;
        const returnedQty = issuedQty - damagedQty;

        console.log(
          `Returning for issue ${issueId} product ${pid}: issued=${issuedQty}, damaged=${damagedQty}, returned=${returnedQty}`,
        );

        // update products: stock += returnedQty, damaged += damagedQty
        await client.query(
          `UPDATE products SET stock = stock + $1, damaged = COALESCE(damaged,0) + $2 WHERE product_id = $3`,
          [returnedQty, damagedQty, pid],
        );

        // fetch updated product values for verification
        const newVals = await client.query(
          `SELECT product_id, stock, damaged FROM products WHERE product_id = $1`,
          [pid],
        );
        const current = newVals.rows[0] || {
          product_id: pid,
          stock: null,
          damaged: null,
        };

        // record damaged if any
        if (damagedQty > 0) {
          await client.query(
            `INSERT INTO damaged_components (issue_id, product_id, damaged_quantity, quantity_issued, issue_type, project_name, return_date) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [
              issueId,
              pid,
              damagedQty,
              issuedQty,
              issue.issue_type,
              issue.project_name,
              new Date(),
            ],
          );
        }

        updateResults.push({
          productId: pid,
          issuedQty,
          damagedQty,
          returnedQty,
          currentStock: current.stock,
          currentDamaged: current.damaged,
        });
      }

      // mark issue as returned
      await client.query(
        `UPDATE issues SET status = 'Returned', returned_date = NOW() WHERE issue_id = $1`,
        [issueId],
      );

      await client.query("COMMIT");

      for (const u of updateResults) {
        await logAudit(pool, {
          actorRole: "employee",
          action: "COMPONENT_RETURNED",
          description: `Issue #${issueId}: returned ${u.returnedQty} of product #${u.productId}${u.damagedQty > 0 ? ` (${u.damagedQty} marked damaged)` : ""}`,
          metadata: { issueId, ...u },
        });
      }

      res.json({
        success: true,
        message: "Return processed successfully",
        details: updateResults,
      });
    } catch (txErr) {
      await client.query("ROLLBACK");
      console.error("Transaction error in /returnIssue:", txErr);
      res.json({
        success: false,
        message: "Server error during return (transaction rolled back)",
      });
    } finally {
      client.release();
    }
  } catch (err) {
    console.error(err);
    res.json({ success: false, message: "Server error" });
  }
});

app.post("/markDamaged", async (req, res) => {
  let id = req.body.id;
  let qty = req.body.qty;
  let reason = req.body.reason || null;
  let description = req.body.description || null;

  const result = await pool.query(
    `
    SELECT stock
    FROM products
    WHERE product_id = $1
    `,
    [id],
  );

  if (result.rows.length === 0) {
    return res.json({
      success: false,
      message: "Product not found",
    });
  }

  let stock = result.rows[0].stock;

  if (qty <= 0 || qty > stock) {
    return res.json({
      success: false,
      message: "Invalid quantity",
    });
  }

  // Ensure products.damaged column exists
  const colRes = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name='products' AND column_name='damaged'
  `);
  if (colRes.rows.length === 0) {
    await pool.query(
      `ALTER TABLE products ADD COLUMN damaged INTEGER DEFAULT 0`,
    );
  }

  // Subtract stock and increment damaged (use COALESCE to handle NULL)
  await pool.query(
    `
    UPDATE products
    SET
      stock = stock - $1,
      damaged = COALESCE(damaged,0) + $1
    WHERE product_id = $2
    `,
    [qty, id],
  );

  // Ensure damaged_components table exists and insert a manual damage record
  await pool.query(`
    CREATE TABLE IF NOT EXISTS damaged_components (
      id SERIAL PRIMARY KEY,
      issue_id BIGINT,
      product_id INTEGER NOT NULL,
      damaged_quantity INTEGER NOT NULL,
      quantity_issued INTEGER,
      issue_type VARCHAR(50),
      project_name VARCHAR(255),
      return_date TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
    )
  `);

  // Get product name for clearer manual record (falls back to 'Manual')
  const prodRes = await pool.query(
    `SELECT name FROM products WHERE product_id=$1`,
    [id],
  );
  const prodName =
    prodRes.rows[0] && prodRes.rows[0].name ? prodRes.rows[0].name : "Manual";

  await pool.query(
    `INSERT INTO damaged_components (issue_id, product_id, damaged_quantity, quantity_issued, issue_type, project_name, return_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [null, id, qty, null, "Manual", prodName, new Date()],
  );

  // Also log to the shared damage_history table (reused by BESCOM) so this
  // product's reason/description survive even though damaged_components
  // has no columns for them.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS damage_history (
      id SERIAL PRIMARY KEY,
      module VARCHAR(50) NOT NULL,
      item_id INTEGER NOT NULL,
      item_name VARCHAR(255),
      damaged_quantity INTEGER NOT NULL DEFAULT 0,
      damage_reason VARCHAR(255),
      damage_description TEXT,
      recorded_by VARCHAR(255),
      created_at TIMESTAMP WITHOUT TIME ZONE DEFAULT NOW()
    )
  `);
  await pool.query(
    `INSERT INTO damage_history (module, item_id, item_name, damaged_quantity, damage_reason, damage_description, recorded_by)
     VALUES ('product',$1,$2,$3,$4,$5,$6)`,
    [id, prodName, qty, reason, description, req.body.actorEmail || null],
  );

  await logAudit(pool, {
    action: "COMPONENT_DAMAGED",
    description: `${qty} ${prodName} marked as damaged`,
    metadata: { productId: id, quantity: qty },
  });

  res.json({
    success: true,
    message: "Damage updated",
  });
});

app.get("/", (req, res) => {
  res.send("Backend Running");
});

app.get("/products", async (req, res) => {
  try {
    const result = await pool.query(
      `
SELECT
  product_id AS "productId",
  name,
  model,
  price,
  stock,
  damaged,
  original_stock AS "originalStock",
  image,
  rack_number AS "rackNumber",
  description
FROM products
`,
    );

    res.json(result.rows);
  } catch (err) {
    console.error("Error in GET /products:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Damaged products summary
app.get("/damagedProducts", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        p.product_id AS "productId",
        p.name,
        p.image,
        COALESCE(SUM(dc.damaged_quantity),0) AS total_damaged,
        COALESCE(SUM(CASE WHEN dc.issue_type='Workshop' THEN dc.damaged_quantity END),0) AS damaged_workshop,
        COALESCE(SUM(CASE WHEN dc.issue_type='Testing' THEN dc.damaged_quantity END),0) AS damaged_testing,
        COALESCE(SUM(CASE WHEN dc.issue_type='Project' THEN dc.damaged_quantity END),0) AS damaged_project,
        COALESCE(SUM(CASE WHEN dc.issue_type='Manual' THEN dc.damaged_quantity END),0) AS damaged_manual
      FROM products p
      LEFT JOIN damaged_components dc ON p.product_id = dc.product_id
      GROUP BY p.product_id, p.name, p.image
      HAVING COALESCE(SUM(dc.damaged_quantity),0) > 0
      ORDER BY total_damaged DESC
    `);

    res.json(result.rows);
  } catch (err) {
    console.error("Error fetching damagedProducts", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Reason/description/date history for a product's damage records (manual
// markDamaged entries -- reuses the shared damage_history table).
app.get("/damagedProducts/:productId/history", async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT damaged_quantity AS "damagedQuantity", damage_reason AS "damageReason",
              damage_description AS "damageDescription", created_at AS "createdAt"
       FROM damage_history
       WHERE module = 'product' AND item_id = $1
       ORDER BY created_at DESC`,
      [req.params.productId],
    );
    res.json({ success: true, history: result.rows });
  } catch (err) {
    console.error("Error in GET /damagedProducts/:productId/history", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.get("/damagedProducts/monthly", async (req, res) => {
  try {
    const month = req.query.month;

    const result = await pool.query(
      `
          SELECT
            p.name,
            SUM(dc.damaged_quantity)
              AS damaged_count
          FROM damaged_components dc
          JOIN products p
            ON p.product_id =
               dc.product_id
          WHERE
            TO_CHAR(
              dc.return_date,
              'YYYY-MM'
            ) = $1
          GROUP BY
            p.name
          ORDER BY
            damaged_count DESC
          `,
      [month],
    );

    res.json(result.rows);
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
});

app.get("/damagedProducts/export", async (req, res) => {
  try {
    const month = req.query.month;

    const result = await pool.query(
      `
  SELECT
    p.name,

    SUM(dc.damaged_quantity)
      AS total_damaged,

    SUM(
      CASE
        WHEN dc.issue_type='Workshop'
        THEN dc.damaged_quantity
        ELSE 0
      END
    ) AS damaged_workshop,

    SUM(
      CASE
        WHEN dc.issue_type='Testing'
        THEN dc.damaged_quantity
        ELSE 0
      END
    ) AS damaged_testing,

    SUM(
      CASE
        WHEN dc.issue_type='Project'
        THEN dc.damaged_quantity
        ELSE 0
      END
    ) AS damaged_project

  FROM damaged_components dc

  JOIN products p
    ON p.product_id =
       dc.product_id

  WHERE
    TO_CHAR(
      dc.return_date,
      'YYYY-MM'
    ) = $1

  GROUP BY
    p.name

  ORDER BY
    total_damaged DESC
  `,
      [month],
    );

    const workbook = new ExcelJS.Workbook();

    const sheet = workbook.addWorksheet("Damaged Report");

    sheet.columns = [
      {
        header: "Product Name",
        key: "name",
        width: 35,
      },

      {
        header: "Total Damaged",
        key: "total_damaged",
        width: 18,
      },

      {
        header: "Workshop Damage",
        key: "damaged_workshop",
        width: 18,
      },

      {
        header: "Testing Damage",
        key: "damaged_testing",
        width: 18,
      },

      {
        header: "Project Damage",
        key: "damaged_project",
        width: 18,
      },
    ];

    sheet.getRow(1).font = {
      bold: true,
    };

    sheet.getRow(1).alignment = {
      horizontal: "center",
    };

    result.rows.forEach((row) => {
      sheet.addRow(row);
    });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );

    res.setHeader(
      "Content-Disposition",
      `attachment; filename=Damaged_Report_${month}.xlsx`,
    );

    await workbook.xlsx.write(res);

    res.end();
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
});

// Damaged product details
app.get("/damagedProducts/:productId/details", async (req, res) => {
  const productId = Number(req.params.productId);
  try {
    const result = await pool.query(
      `SELECT
         issue_id AS issueId,
         issue_type AS issueType,
         COALESCE(project_name, issue_type, 'Unknown') AS issueName,
         COALESCE(quantity_issued, 0) AS quantityIssued,
         COALESCE(damaged_quantity, 0) AS damagedQty,
         return_date AS returnDate
       FROM damaged_components
       WHERE product_id = $1
       ORDER BY return_date DESC`,
      [productId],
    );

    console.log(
      `/damagedProducts/${productId}/details -> returned ${result.rows.length} rows`,
    );
    // Normalize damagedQty to number on the server side to avoid frontend type issues
    const normalized = result.rows.map((r) => ({
      issueId: r.issueid || r.issueId,
      issueType: r.issuetype || r.issueType,
      issueName: r.issuename || r.issueName,
      quantityIssued: Number(r.quantityissued || r.quantityIssued || 0),
      damagedQty: Number(r.damagedqty || r.damagedQty || 0),
      returnDate: r.returndate || r.returnDate,
    }));

    res.json(normalized);
  } catch (err) {
    console.error("Error fetching damaged product details", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Direct customer signup: no approval step, logs the customer in immediately.
app.post("/customerSignup", async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password) {
      return res.json({ success: false, message: "Missing fields" });
    }

    const existing = await pool.query(`SELECT id FROM users WHERE email = $1`, [
      email,
    ]);
    if (existing.rows.length > 0) {
      return res.json({ success: false, message: "Email already registered" });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const inserted = await pool.query(
      `INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,'customer') RETURNING id, name, email, role`,
      [name, email, passwordHash],
    );
    const user = inserted.rows[0];
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      JWT_SECRET,
      { expiresIn: "8h" },
    );
    res.json({ success: true, role: user.role, token });
  } catch (err) {
    console.error("Error in POST /customerSignup", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.post("/login", (req, res) => {
  (async () => {
    try {
      const { email, password, loginType } = req.body || {};

      // Company (RoboManthan) admin login accepts any @robomanthan.com
      // address -- no individual employee email is hard-coded here.
      if (loginType === "admin") {
        const rawEmail = String(email || "").trim().toLowerCase();
        if (!rawEmail) {
          return res.json({
            success: false,
            message: "Invalid email ID. Please use your RoboManthan company email.",
          });
        }
        const isCompanyUser = rawEmail.endsWith("@robomanthan.com");
        if (!isCompanyUser) {
          return res.json({
            success: false,
            message: "Invalid email ID. Please use your RoboManthan company email.",
          });
        }
        if (password !== process.env.ADMIN_PASSWORD) {
          return res.json({ success: false, message: "Wrong Password" });
        }
        const isBescomOnlyUser = getBescomOnlyEmails().includes(rawEmail);
        const role = isBescomOnlyUser ? "bescom_admin" : "admin";
        const token = jwt.sign(
          { id: null, email: rawEmail, role },
          JWT_SECRET,
          { expiresIn: "8h" },
        );
        return res.json({ success: true, role, token });
      }

      // If email provided, attempt to authenticate against users table
      if (email) {
        // ensure users table exists
        const usersExist = await pool.query(
          `SELECT to_regclass('public.users') as t`,
        );
        if (!usersExist.rows[0].t) {
          return res.json({
            success: false,
            message: "No users available",
            role: "customer",
          });
        }
        const u = await pool.query(`SELECT * FROM users WHERE email = $1`, [
          email,
        ]);
        if (u.rows.length === 0)
          return res.json({ success: false, message: "Invalid credentials" });
        const user = u.rows[0];
        const match = await bcrypt.compare(password || "", user.password_hash);
        if (!match)
          return res.json({ success: false, message: "Invalid credentials" });
        const role = user.role || "customer";
        const token = jwt.sign(
          { id: user.id, email: user.email, role },
          JWT_SECRET,
          { expiresIn: "8h" },
        );
        return res.json({ success: true, role, token });
      }

      // Fallback: admin password check (legacy)
      const passwordOnly = req.body.password;
      if (passwordOnly === process.env.ADMIN_PASSWORD) {
        // legacy admin login - issue a token with admin role
        const token = jwt.sign(
          { id: null, email: null, role: "admin" },
          JWT_SECRET,
          { expiresIn: "8h" },
        );
        return res.json({ success: true, role: "admin", token });
      } else {
        return res.json({
          success: false,
          message: "Wrong Password",
          role: "customer",
        });
      }
    } catch (err) {
      console.error("Error in /login", err);
      res.status(500).json({ success: false, message: "Server error" });
    }
  })();
});

// auth middleware
function authenticateToken(req, res, next) {
  const auth = req.headers["authorization"];
  if (!auth)
    return res.status(401).json({ success: false, message: "Missing token" });
  const parts = auth.split(" ");
  if (parts.length !== 2)
    return res
      .status(401)
      .json({ success: false, message: "Invalid token format" });
  const token = parts[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: "Invalid token" });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user)
    return res
      .status(401)
      .json({ success: false, message: "Not authenticated" });
  if (String(req.user.role).toLowerCase() !== "admin")
    return res.status(403).json({ success: false, message: "Admin required" });
  next();
}

// Like requireAdmin, but also allows the BESCOM-only account. Only ever use
// this on /bescom/* routes -- the global BESCOM_ONLY_ALLOWED_PATHS check
// above already keeps bescom_admin off every other route.
function requireBescomAccess(req, res, next) {
  if (!req.user)
    return res
      .status(401)
      .json({ success: false, message: "Not authenticated" });
  const r = String(req.user.role).toLowerCase();
  if (r !== "admin" && r !== "bescom_admin")
    return res.status(403).json({ success: false, message: "Admin required" });
  next();
}

// Customers can add and edit BESCOM components only.
function requireBescomComponentEditor(req, res, next) {
  if (!req.user)
    return res.status(401).json({ success: false, message: "Not authenticated" });
  const r = String(req.user.role).toLowerCase();
  if (!["admin", "bescom_admin", "customer"].includes(r))
    return res.status(403).json({ success: false, message: "Access denied" });
  next();
}

// Deletion remains restricted to administrative accounts.
function requireBescomAdmin(req, res, next) {
  if (!req.user)
    return res.status(401).json({ success: false, message: "Not authenticated" });
  const r = String(req.user.role).toLowerCase();
  if (r !== "admin" && r !== "bescom_admin")
    return res.status(403).json({ success: false, message: "Admin required" });
  next();
}

app.get("/me", authenticateToken, async (req, res) => {
  // return basic user info from token
  res.json({ success: true, user: req.user });
});

app.post("/addProduct", async (req, res) => {
  let { name, model, price, stock, image, rackNumber, description } = req.body;

  const maxId = await pool.query(
    `
    SELECT MAX(product_id) AS maxid
    FROM products
    `,
  );

  let newId = (maxId.rows[0].maxid || 0) + 1;

  await pool.query(
    `
    INSERT INTO products
    (
      product_id,
      name,
      model,
      price,
      stock,
      damaged,
      original_stock,
      image,
      rack_number,
      description
    )

    VALUES
    (
      $1,$2,$3,$4,$5,0,$5,$6,$7,$8
    )
    `,
    [newId, name, model, price, stock, image, rackNumber || null, description || null],
  );

  res.json({
    success: true,
    message: "Product Added Successfully",
  });
});

// Edit an existing product (Inventory Management "Edit")
app.put("/products/:id", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const { name, model, price, stock, image, rackNumber, description } = req.body || {};

    const existing = await pool.query(
      `SELECT product_id FROM products WHERE product_id = $1`,
      [productId],
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    await pool.query(
      `
      UPDATE products
      SET
        name = COALESCE($1, name),
        model = COALESCE($2, model),
        price = COALESCE($3, price),
        stock = COALESCE($4, stock),
        image = COALESCE($5, image),
        rack_number = COALESCE($6, rack_number),
        description = COALESCE($7, description)
      WHERE product_id = $8
      `,
      [
        name ?? null,
        model ?? null,
        price ?? null,
        stock ?? null,
        image ?? null,
        rackNumber ?? null,
        description ?? null,
        productId,
      ],
    );

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "PRODUCT_UPDATED",
      description: `Updated product #${productId}`,
      metadata: { productId, name, model, price, stock, rackNumber },
    });

    res.json({ success: true, message: "Product updated successfully" });
  } catch (err) {
    console.error("Error in PUT /products/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Delete a product (Inventory Management "Delete")
app.delete("/products/:id", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const productId = Number(req.params.id);
    const result = await pool.query(
      `DELETE FROM products WHERE product_id = $1 RETURNING product_id, name`,
      [productId],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Product not found" });
    }

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "PRODUCT_DELETED",
      description: `Deleted product ${result.rows[0].name} (#${productId})`,
      metadata: { productId },
    });

    res.json({ success: true, message: "Product deleted successfully" });
  } catch (err) {
    console.error("Error in DELETE /products/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- Direct issue/return workflow (customer-facing) ----------

// Customer-facing components list
app.get("/components", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `
      SELECT
        product_id AS "productId",
        name,
        description,
        image,
        stock,
        rack_number AS "rackNumber"
      FROM products
      ORDER BY name
      `,
    );
    res.json({ success: true, components: result.rows });
  } catch (err) {
    console.error("Error in GET /components", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Customer takes a component directly - no approval step
app.post("/components/:id/take", authenticateToken, async (req, res) => {
  const productId = Number(req.params.id);
  const { name, projectName, purpose, quantity, issueDate } = req.body || {};

  const qty = Number(quantity);
  const selectedIssueDate = String(issueDate || "").trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedIssueDate)) {
    return res.status(400).json({
      success: false,
      message: "Please select a valid issue date."
    });
  }

  const parsedIssueDate = new Date(`${selectedIssueDate}T00:00:00.000Z`);
  if (
    Number.isNaN(parsedIssueDate.getTime()) ||
    parsedIssueDate.toISOString().slice(0, 10) !== selectedIssueDate
  ) {
    return res.status(400).json({
      success: false,
      message: "Please select a valid issue date."
    });
  }
  if (!name || !String(name).trim()) {
    return res.status(400).json({ success: false, message: "Name is required." });
  }
  if (!projectName || !String(projectName).trim()) {
    return res.status(400).json({ success: false, message: "Project name is required." });
  }
  if (!purpose || !String(purpose).trim()) {
    return res.status(400).json({ success: false, message: "Purpose is required." });
  }
  if (!Number.isInteger(qty) || qty <= 0) {
    return res.status(400).json({ success: false, message: "Quantity must be a positive whole number." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const prodRes = await client.query(
      `SELECT product_id, name, stock, rack_number FROM products WHERE product_id = $1 FOR UPDATE`,
      [productId],
    );
    if (prodRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "Component not found." });
    }
    const product = prodRes.rows[0];
    if (Number(product.stock) < qty) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, message: "Not enough stock available." });
    }

    await client.query(
      `UPDATE products SET stock = stock - $1 WHERE product_id = $2`,
      [qty, productId],
    );

    const inserted = await client.query(
      `
      INSERT INTO customer_transactions
        (customer_id, customer_name, product_id, quantity, project_name, purpose, rack_number, issue_date, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,'Issued')
      RETURNING transaction_id AS "transactionId"
      `,
      [req.user.id, name, productId, qty, projectName, purpose, product.rack_number, selectedIssueDate],
    );

    await client.query("COMMIT");

    await logAudit(pool, {
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: "COMPONENT_TAKEN",
      description: `${name} took ${qty} ${product.name} for ${projectName}`,
      metadata: { productId, quantity: qty, projectName, purpose },
    });

    res.json({
      success: true,
      message: "Component taken successfully",
      transactionId: inserted.rows[0].transactionId,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in POST /components/:id/take", err);
    res.status(500).json({ success: false, message: "Server error" });
  } finally {
    client.release();
  }
});

// Customer's own transaction history
app.get("/myTransactions", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `
      SELECT
        ct.transaction_id AS "transactionId",
        p.name AS "componentName",
        ct.product_id AS "productId",
        ct.quantity,
        ct.project_name AS "projectName",
        ct.purpose,
        ct.rack_number AS "rackNumber",
        ct.issue_date AS "issueDate",
        ct.return_date AS "returnDate",
        ct.status
      FROM customer_transactions ct
      JOIN products p ON p.product_id = ct.product_id
      WHERE ct.customer_id = $1
      ORDER BY ct.issue_date DESC
      `,
      [req.user.id],
    );
    res.json({ success: true, transactions: result.rows });
  } catch (err) {
    console.error("Error in GET /myTransactions", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Customer returns a component they issued
app.post("/transactions/:id/return", authenticateToken, async (req, res) => {
  const transactionId = Number(req.params.id);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const txRes = await client.query(
      `SELECT * FROM customer_transactions WHERE transaction_id = $1 FOR UPDATE`,
      [transactionId],
    );
    if (txRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "Transaction not found." });
    }
    const tx = txRes.rows[0];

    if (tx.customer_id !== req.user.id) {
      await client.query("ROLLBACK");
      return res.status(403).json({ success: false, message: "This transaction doesn't belong to you." });
    }
    if (tx.status !== "Issued") {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, message: "This component has already been returned." });
    }

    await client.query(
      `UPDATE customer_transactions SET status = 'Returned', return_date = NOW() WHERE transaction_id = $1`,
      [transactionId],
    );
    await client.query(
      `UPDATE products SET stock = stock + $1 WHERE product_id = $2`,
      [tx.quantity, tx.product_id],
    );

    await client.query("COMMIT");

    await logAudit(pool, {
      actorEmail: req.user.email,
      actorRole: req.user.role,
      action: "COMPONENT_RETURNED",
      description: `${tx.customer_name} returned ${tx.quantity} of product #${tx.product_id} (${tx.project_name})`,
      metadata: { transactionId, productId: tx.product_id, quantity: tx.quantity },
    });

    res.json({ success: true, message: "Component returned successfully" });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in POST /transactions/:id/return", err);
    res.status(500).json({ success: false, message: "Server error" });
  } finally {
    client.release();
  }
});

// Admin: list all customer transactions with search filters
app.get("/admin/transactions", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { customerName, componentName, projectName, status } = req.query;
    const conditions = [];
    const params = [];

    if (customerName) {
      params.push(`%${customerName}%`);
      conditions.push(`ct.customer_name ILIKE $${params.length}`);
    }
    if (componentName) {
      params.push(`%${componentName}%`);
      conditions.push(`p.name ILIKE $${params.length}`);
    }
    if (projectName) {
      params.push(`%${projectName}%`);
      conditions.push(`ct.project_name ILIKE $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`ct.status = $${params.length}`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `
      SELECT
        ct.transaction_id AS "transactionId",
        ct.customer_id AS "customerId",
        ct.customer_name AS "customerName",
        p.name AS "componentName",
        ct.product_id AS "productId",
        ct.quantity,
        ct.project_name AS "projectName",
        ct.purpose,
        ct.rack_number AS "rackNumber",
        ct.issue_date AS "issueDate",
        ct.return_date AS "returnDate",
        ct.status
      FROM customer_transactions ct
      JOIN products p ON p.product_id = ct.product_id
      ${whereClause}
      ORDER BY ct.issue_date DESC
      `,
      params,
    );

    res.json({ success: true, transactions: result.rows });
  } catch (err) {
    console.error("Error in GET /admin/transactions", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Admin weekly report: component issues from both inventory workflows.
app.get("/admin/reports/weekly-component-usage", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const now = new Date();
    const endDefault = now.toISOString().slice(0, 10);
    const startDate = new Date(now);
    startDate.setDate(startDate.getDate() - 6);
    const startDefault = startDate.toISOString().slice(0, 10);

    const start = req.query.start || startDefault;
    const end = req.query.end || endDefault;

    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(start) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(end) ||
      start > end
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid date range."
      });
    }

    const result = await pool.query(
      `
      SELECT
        COALESCE(
          NULLIF(BTRIM(i.employee_names), ''),
          NULLIF(BTRIM(i.issued_by), ''),
          'Not specified'
        ) AS person,
        p.name AS "componentName",
        ic.quantity,
        i.issue_date AS "issueDate",
        i.issue_type AS purpose,
        i.project_name AS "projectName",
        i.status,
        'Inventory Issue' AS "source"
      FROM issues i
      JOIN issue_components ic ON ic.issue_id = i.issue_id
      JOIN products p ON p.product_id = ic.product_id
      WHERE i.issue_date >= $1::date
        AND i.issue_date < ($2::date + INTERVAL '1 day')

      UNION ALL

      SELECT
        COALESCE(NULLIF(BTRIM(ct.customer_name), ''), 'Not specified') AS person,
        p.name AS "componentName",
        ct.quantity,
        ct.issue_date AS "issueDate",
        ct.purpose,
        ct.project_name AS "projectName",
        ct.status,
        'Direct Customer Issue' AS "source"
      FROM customer_transactions ct
      JOIN products p ON p.product_id = ct.product_id
      WHERE ct.issue_date >= $1::date
        AND ct.issue_date < ($2::date + INTERVAL '1 day')

      ORDER BY "issueDate" DESC
      `,
      [start, end]
    );

    res.json({
      success: true,
      start,
      end,
      records: result.rows
    });
  } catch (err) {
    console.error("Error in GET /admin/reports/weekly-component-usage", err);
    res.status(500).json({
      success: false,
      message: "Could not load weekly component report."
    });
  }
});// Admin: summary cards for the direct issue/return workflow
app.get("/admin/summary", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM products) AS "totalComponents",
        (SELECT COALESCE(SUM(stock), 0) FROM products) AS "totalAvailableStock",
        (SELECT COUNT(*) FROM customer_transactions WHERE status = 'Issued') AS "componentsIssued",
        (SELECT COUNT(*) FROM customer_transactions WHERE status = 'Returned') AS "componentsReturned",
        (SELECT COUNT(*) FROM customer_transactions) AS "totalTransactions"
    `);
    res.json({ success: true, ...result.rows[0] });
  } catch (err) {
    console.error("Error in GET /admin/summary", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ============================================================
// BESCOM REPORT DOWNLOADS
// ============================================================

async function getBescomReportData() {
  const kits = await pool.query(`
    SELECT
      kit_id AS "kitId",
      kit_code AS "kitCode",
      name,
      kit_type AS "kitType",
      total_kits AS "totalKits",
      issued_kits AS "issuedKits",
      damaged_kits AS "damagedKits",
      status,
      description,
      damage_reason AS "damageReason",
      damage_description AS "damageDescription",
      iami_number AS "iamiNumber",
      notes
    FROM bescom_kits
    ORDER BY name
  `);

  const components = await pool.query(`
    SELECT
      component_id AS "componentId",
      component_code AS "componentCode",
      name,
      category,
      total_quantity AS "totalQuantity",
      issued_quantity AS "issuedQuantity",
      damaged_quantity AS "damagedQuantity",
      status,
      description,
      damage_reason AS "damageReason",
      damage_description AS "damageDescription",
      iami_number AS "iamiNumber",
      notes
    FROM bescom_components
    ORDER BY name
  `);

  const deployments = await pool.query(`
    SELECT
      deployment_id AS "deploymentId",
      place_name AS "placeName",
      location,
      kits_taken AS "kitsTaken",
      kits_returned AS "kitsReturned",
      date_taken AS "dateTaken",
      purpose,
      responsible_person AS "responsiblePerson",
      status,
      iami_number AS "iamiNumber",
      notes
    FROM bescom_deployments
    ORDER BY date_taken DESC
  `);

  const deploymentComponents = await pool.query(`
    SELECT
      dc.deployment_id AS "deploymentId",
      c.component_code AS "componentCode",
      c.name AS "componentName",
      dc.quantity_taken AS "quantityTaken",
      dc.quantity_returned AS "quantityReturned"
    FROM bescom_deployment_components dc
    JOIN bescom_components c
      ON c.component_id = dc.component_id
    ORDER BY dc.deployment_id DESC, c.name
  `);

  const deploymentKits = await pool.query(`
    SELECT
      dk.deployment_id AS "deploymentId",
      k.kit_code AS "kitCode",
      k.name AS "kitName",
      dk.quantity_taken AS "quantityTaken",
      dk.quantity_returned AS "quantityReturned"
    FROM bescom_deployment_kits dk
    JOIN bescom_kits k
      ON k.kit_id = dk.kit_id
    ORDER BY dk.deployment_id DESC, k.name
  `);

  return {
    kits: kits.rows,
    components: components.rows,
    deployments: deployments.rows,
    deploymentComponents: deploymentComponents.rows,
    deploymentKits: deploymentKits.rows,
  };
}


// ==================== PDF ====================

app.get(
  "/bescom/reports/pdf",
  authenticateToken,
  requireBescomAccess,
  async (req, res) => {
    try {
      console.log("Generating BESCOM component inventory PDF report...");

      // The BESCOM UI is now components-only, so this report reflects the
      // current bescom_components data only (kits/deployments are no
      // longer part of the BESCOM screen).
      const componentsRes = await pool.query(`
        SELECT
          component_id AS "componentId",
          component_code AS "componentCode",
          name,
          category,
          total_quantity AS "totalQuantity",
          issued_quantity AS "issuedQuantity",
          damaged_quantity AS "damagedQuantity",
          status,
          description,
          damage_reason AS "damageReason",
          damage_description AS "damageDescription",
          notes
        FROM bescom_components
        ORDER BY name
      `);
      const components = componentsRes.rows.map((c) => ({
        ...c,
        availableQuantity:
          Number(c.totalQuantity || 0) - Number(c.issuedQuantity || 0) - Number(c.damagedQuantity || 0),
      }));

      const doc = new PDFDocument({ size: "A4", margin: pdfTheme.PAGE_MARGIN, bufferPages: true });
      const chunks = [];

      doc.on("data", (chunk) => chunks.push(chunk));
      doc.on("end", () => {
        const pdf = Buffer.concat(chunks);
        const fileName = `BESCOM_Component_Inventory_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
        res.send(pdf);
      });

      const headerOpts = {
        title: "BESCOM Component Inventory Report",
        subtitle: "BESCOM Module",
        meta: `Generated: ${pdfTheme.fmtDate(new Date())}`,
      };
      let y = pdfTheme.drawHeader(doc, headerOpts);

      // SUMMARY
      const totalStock = components.reduce((sum, c) => sum + Number(c.totalQuantity || 0), 0);
      const availableStock = components.reduce((sum, c) => sum + Number(c.availableQuantity || 0), 0);
      const damagedStock = components.reduce((sum, c) => sum + Number(c.damagedQuantity || 0), 0);

      y = pdfTheme.drawKpiCards(
        doc,
        [
          { label: "Total Components", value: components.length },
          { label: "Total Stock", value: totalStock },
          { label: "Available Stock", value: availableStock },
          { label: "Damaged Quantity", value: damagedStock },
        ],
        y,
      );

      // COMPONENTS TABLE
      y = pdfTheme.sectionTitle(doc, "Components", y);
      pdfTheme.drawTable(doc, {
        columns: [
          { header: "Component Name", key: "name" },
          { header: "Component ID", key: "componentCode", width: 80 },
          { header: "Total Stock", key: "totalQuantity", width: 60, align: "right" },
          { header: "Available", key: "availableQuantity", width: 60, align: "right" },
          { header: "Damaged", key: "damagedQuantity", width: 55, align: "right" },
          { header: "Damage Reason", key: "damageReason", width: 90 },
          { header: "Status", key: "status", width: 55 },
        ],
        rows: components,
        startY: y,
        pageHeaderOpts: headerOpts,
        emptyText: "No BESCOM components on file.",
      });

      pdfTheme.finalizeWithFooters(doc);
      doc.end();

    } catch (err) {
      console.error("BESCOM PDF report error:", err);

      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: "Failed to generate BESCOM component inventory PDF report",
          error: err.message,
        });
      }
    }
  }
);


// ==================== EXCEL ====================

app.get(
  "/bescom/reports/excel",
  authenticateToken,
  requireBescomAccess,
  async (req, res) => {
    try {
      console.log("Generating BESCOM Excel report...");

      const data = await getBescomReportData();

      const workbook = new ExcelJS.Workbook();

      workbook.creator = "Robo Inventory";
      workbook.created = new Date();

      // SUMMARY
      const summary = workbook.addWorksheet("Summary");

      summary.columns = [
        { header: "Metric", key: "metric", width: 30 },
        { header: "Value", key: "value", width: 20 },
      ];

      const totalKits = data.kits.reduce(
        (sum, k) => sum + Number(k.totalKits || 0),
        0
      );

      const availableKits = data.kits.reduce(
        (sum, k) =>
          sum +
          Number(k.totalKits || 0) -
          Number(k.issuedKits || 0) -
          Number(k.damagedKits || 0),
        0
      );

      const totalComponents = data.components.reduce(
        (sum, c) => sum + Number(c.totalQuantity || 0),
        0
      );

      const availableComponents = data.components.reduce(
        (sum, c) =>
          sum +
          Number(c.totalQuantity || 0) -
          Number(c.issuedQuantity || 0) -
          Number(c.damagedQuantity || 0),
        0
      );

      summary.addRows([
        ["Generated", new Date()],
        ["Total Kits", totalKits],
        ["Available Kits", availableKits],
        ["Total Components", totalComponents],
        ["Available Components", availableComponents],
        ["Total Deployments", data.deployments.length],
      ]);

      summary.getRow(1).font = { bold: true };

      // KITS
      const kitsSheet = workbook.addWorksheet("Kits");

      kitsSheet.columns = [
        { header: "Kit Code", key: "kitCode", width: 20 },
        { header: "Name", key: "name", width: 30 },
        { header: "Type", key: "kitType", width: 20 },
        { header: "Total", key: "totalKits", width: 12 },
        { header: "Issued", key: "issuedKits", width: 12 },
        { header: "Damaged", key: "damagedKits", width: 12 },
        { header: "Available", key: "available", width: 12 },
        { header: "Status", key: "status", width: 18 },
      ];

      data.kits.forEach((kit) => {
        kitsSheet.addRow({
          kitCode: kit.kitCode,
          name: kit.name,
          kitType: kit.kitType,
          totalKits: Number(kit.totalKits || 0),
          issuedKits: Number(kit.issuedKits || 0),
          damagedKits: Number(kit.damagedKits || 0),
          available:
            Number(kit.totalKits || 0) -
            Number(kit.issuedKits || 0) -
            Number(kit.damagedKits || 0),
          status: kit.status,
        });
      });

      // COMPONENTS
      const componentsSheet =
        workbook.addWorksheet("Components");

      componentsSheet.columns = [
        { header: "Component Code", key: "componentCode", width: 22 },
        { header: "Name", key: "name", width: 30 },
        { header: "Category", key: "category", width: 20 },
        { header: "Total", key: "totalQuantity", width: 15 },
        { header: "Issued", key: "issuedQuantity", width: 15 },
        { header: "Damaged", key: "damagedQuantity", width: 15 },
        { header: "Available", key: "available", width: 15 },
        { header: "Status", key: "status", width: 18 },
      ];

      data.components.forEach((component) => {
        componentsSheet.addRow({
          componentCode: component.componentCode,
          name: component.name,
          category: component.category,
          totalQuantity: Number(component.totalQuantity || 0),
          issuedQuantity: Number(component.issuedQuantity || 0),
          damagedQuantity: Number(component.damagedQuantity || 0),
          available:
            Number(component.totalQuantity || 0) -
            Number(component.issuedQuantity || 0) -
            Number(component.damagedQuantity || 0),
          status: component.status,
        });
      });

      // DEPLOYMENTS
      const deploymentsSheet =
        workbook.addWorksheet("Deployments");

      deploymentsSheet.columns = [
        { header: "Place", key: "placeName", width: 30 },
        { header: "Location", key: "location", width: 30 },
        { header: "Date Taken", key: "dateTaken", width: 18 },
        { header: "Kits Taken", key: "kitsTaken", width: 15 },
        { header: "Kits Returned", key: "kitsReturned", width: 18 },
        { header: "Purpose", key: "purpose", width: 35 },
        { header: "Responsible Person", key: "responsiblePerson", width: 25 },
        { header: "Status", key: "status", width: 20 },
        { header: "IAMI Number", key: "iamiNumber", width: 20 },
        { header: "Notes", key: "notes", width: 40 },
      ];

      data.deployments.forEach((deployment) => {
        deploymentsSheet.addRow(deployment);
      });

      // DEPLOYMENT KITS
      const deploymentKitsSheet =
        workbook.addWorksheet("Deployment Kits");

      deploymentKitsSheet.columns = [
        { header: "Deployment ID", key: "deploymentId", width: 18 },
        { header: "Kit Code", key: "kitCode", width: 20 },
        { header: "Kit Name", key: "kitName", width: 30 },
        { header: "Taken", key: "quantityTaken", width: 15 },
        { header: "Returned", key: "quantityReturned", width: 15 },
      ];

      data.deploymentKits.forEach((row) => {
        deploymentKitsSheet.addRow(row);
      });

      // DEPLOYMENT COMPONENTS
      const deploymentComponentsSheet =
        workbook.addWorksheet("Deployment Components");

      deploymentComponentsSheet.columns = [
        { header: "Deployment ID", key: "deploymentId", width: 18 },
        { header: "Component Code", key: "componentCode", width: 22 },
        { header: "Component Name", key: "componentName", width: 30 },
        { header: "Taken", key: "quantityTaken", width: 15 },
        { header: "Returned", key: "quantityReturned", width: 15 },
      ];

      data.deploymentComponents.forEach((row) => {
        deploymentComponentsSheet.addRow(row);
      });

      // STYLE -- consistent with the rest of the app's exports
      workbook.worksheets.forEach((sheet) => {
        const headerRow = sheet.getRow(1);
        headerRow.eachCell((cell) => {
          cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
          cell.alignment = { vertical: "middle" };
        });
        headerRow.height = 20;

        sheet.views = [
          {
            state: "frozen",
            ySplit: 1,
          },
        ];

        sheet.eachRow((row, rowNumber) => {
          row.eachCell((cell) => {
            cell.border = { bottom: { style: "thin", color: { argb: "FFE2E8F0" } } };
          });
          if (rowNumber > 1 && rowNumber % 2 === 0) {
            row.eachCell((cell) => {
              cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
            });
          }
        });
      });

      const buffer = await workbook.xlsx.writeBuffer();

      const fileName =
        `BESCOM_Inventory_Report_${new Date()
          .toISOString()
          .slice(0, 10)}.xlsx`;

      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      );

      res.setHeader(
        "Content-Disposition",
        `attachment; filename="${fileName}"`
      );

      res.send(buffer);

      console.log("BESCOM Excel report generated successfully.");

    } catch (err) {
      console.error("BESCOM Excel report error:", err);

      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: "Failed to generate BESCOM Excel report",
          error: err.message,
        });
      }
    }
  }
);


const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Local URL: http://localhost:${PORT}`);
  console.log(`BESCOM Dashboard: http://localhost:${PORT}/bescom.html`);
  console.log(`Network URL: http://192.168.1.6:${PORT}`);
  console.log(`Configured DB host: ${process.env.DB_HOST}`);
  pool
    .query("SELECT 1")
    .then(() => console.log("Ã¢Å“â€¦ Database connection OK"))
    .catch((err) =>
      console.error(
        "Ã¢ÂÅ’ Could NOT connect to the database. Check backend/.env (DB_HOST/DB_USER/DB_PASSWORD) and that this Neon project is awake. Details:",
        err.message,
      ),
    );
});

// app.get("/seed", async (req, res) => {
//   for (let p of products) {
//     await pool.query(
//       `
//       INSERT INTO products
//       (
//         product_id,
//         name,
//         model,
//         price,
//         stock,
//         damaged,
//         original_stock,
//         image
//       )

//       VALUES
//       (
//         $1,$2,$3,$4,$5,$6,$7,$8
//       )
//       `,
//       [
//         p.productId,
//         p.name,
//         p.model,
//         p.price,
//         p.stock,
//         p.damaged,
//         p.originalStock,
//         p.image,
//       ],
//     );
//   }

//   res.send("Database Seeded");
// });
app.get("/issueComponents/:issueId", async (req, res) => {
  let issueId = req.params.issueId;

  const result = await pool.query(
    `
SELECT
  p.name,
  ic.quantity,
  ic.product_id AS productId
FROM issue_components ic
JOIN products p
ON ic.product_id = p.product_id
WHERE ic.issue_id = $1
`,
    [issueId],
  );

  res.json(result.rows);
});

app.get("/issueComponents", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        ic.issue_id AS "issueId",
        p.name,
        ic.quantity,
        ic.product_id AS "productId"
      FROM issue_components ic
      JOIN products p
      ON ic.product_id = p.product_id
    `);

    res.json(result.rows);
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: "Server Error",
    });
  }
});

app.get("/verify-token", (req, res) => {
  const authHeader = req.headers.authorization;

  if (!authHeader) {
    return res.status(401).json({
      success: false
    });
  }

  try {

    const token = authHeader.split(" ")[1];

    jwt.verify(token, JWT_SECRET);

    res.json({
      success: true
    });

  } catch(err) {

    res.status(401).json({
      success: false
    });

  }
});

/* =========================================================================
   GAP-FILL FEATURES (added on top of the existing app -- see
   backend/migrations/20260721_gap_fill_features.sql for the schema changes
   these routes depend on)
   ========================================================================= */

// ---------- Suppliers ----------
app.get("/suppliers", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT supplier_id AS "supplierId", name, contact_info AS "contactInfo" FROM suppliers ORDER BY name`,
    );
    res.json({ success: true, suppliers: result.rows });
  } catch (err) {
    console.error("Error in GET /suppliers", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.post("/suppliers", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name, contactInfo } = req.body;
    if (!name) {
      return res.json({ success: false, message: "Supplier name is required" });
    }
    const result = await pool.query(
      `INSERT INTO suppliers (name, contact_info) VALUES ($1,$2) RETURNING supplier_id AS "supplierId"`,
      [name, contactInfo || null],
    );
    res.json({ success: true, supplierId: result.rows[0].supplierId });
  } catch (err) {
    console.error("Error in POST /suppliers", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- Stock Receiving ----------
// Fields: Component, Quantity, Supplier, Invoice Number, Received By, Date, Remarks
// Automatically increases inventory. Uses a transaction so the stock update
// and the stock_received history row are always consistent.
app.post("/stock/receive", authenticateToken, requireAdmin, async (req, res) => {
  const {
    productId,
    quantity,
    supplierId,
    supplierName,
    invoiceNumber,
    receivedBy,
    remarks,
    date,
  } = req.body;

  const qty = Number(quantity);
  const selectedIssueDate = String(issueDate || "").trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedIssueDate)) {
    return res.status(400).json({
      success: false,
      message: "Please select a valid issue date."
    });
  }

  const parsedIssueDate = new Date(`${selectedIssueDate}T00:00:00.000Z`);
  if (
    Number.isNaN(parsedIssueDate.getTime()) ||
    parsedIssueDate.toISOString().slice(0, 10) !== selectedIssueDate
  ) {
    return res.status(400).json({
      success: false,
      message: "Please select a valid issue date."
    });
  }
  if (!productId || !qty || qty <= 0) {
    return res.json({ success: false, message: "Product and a positive quantity are required" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const prodRes = await client.query(
      `SELECT product_id, name, stock FROM products WHERE product_id = $1 FOR UPDATE`,
      [productId],
    );
    if (prodRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.json({ success: false, message: "Product not found" });
    }
    const product = prodRes.rows[0];

    await client.query(
      `UPDATE products SET stock = stock + $1 WHERE product_id = $2`,
      [qty, productId],
    );

    const insertRes = await client.query(
      `
      INSERT INTO stock_received
        (product_id, quantity, supplier_id, supplier_name, invoice_number, received_by, received_by_email, remarks, received_date)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9, NOW()))
      RETURNING receipt_id AS "receiptId"
      `,
      [
        productId,
        qty,
        supplierId || null,
        supplierName || null,
        invoiceNumber || null,
        receivedBy || null,
        req.user ? req.user.email : null,
        remarks || null,
        date || null,
      ],
    );

    await client.query("COMMIT");

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "STOCK_RECEIVED",
      description: `${receivedBy || (req.user ? req.user.email : "Someone")} received ${qty} ${product.name}${invoiceNumber ? " (Invoice " + invoiceNumber + ")" : ""}`,
      metadata: { productId, quantity: qty, supplierId, invoiceNumber },
    });

    res.json({ success: true, message: "Stock received successfully", receiptId: insertRes.rows[0].receiptId });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in POST /stock/receive", err);
    res.status(500).json({ success: false, message: "Server error" });
  } finally {
    client.release();
  }
});

app.get("/stock/received", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { start, end } = req.query;
    const rows = await reportData.getStockReceived(
      pool,
      start ? new Date(start) : new Date(0),
      end ? new Date(end) : new Date(),
    );
    res.json({ success: true, stockReceived: rows });
  } catch (err) {
    console.error("Error in GET /stock/received", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- Dashboard summary cards ----------
// Total Components, Available Inventory, Low Stock, Today's Usage,
// Today's Stock Received, Weekly Usage, Weekly Replacement.
app.get("/dashboard", authenticateToken, async (req, res) => {
  try {
    const summary = await reportData.getDashboardSummary(pool);
    res.json({ success: true, ...summary });
  } catch (err) {
    console.error("Error in GET /dashboard", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- Reports: Daily / Weekly / Monthly / Custom ----------
// periodType: 'daily' | 'weekly' | 'monthly' | 'custom'
// for 'custom', pass ?start=YYYY-MM-DD&end=YYYY-MM-DD
app.get("/reports/pdf", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { periodType = "weekly", start, end } = req.query;
    const data = await reportData.getFullReportData(pool, periodType, start, end);
    const pdfBuffer = await generatePdfReport(data);
    const fileName = buildFileName(data, "pdf");

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.send(pdfBuffer);
  } catch (err) {
    console.error("Error in GET /reports/pdf", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.get("/reports/excel", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { periodType = "weekly", start, end } = req.query;
    const data = await reportData.getFullReportData(pool, periodType, start, end);
    const excelBuffer = await generateExcelReport(data);
    const fileName = buildFileName(data, "excel");

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.send(excelBuffer);
  } catch (err) {
    console.error("Error in GET /reports/excel", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// List previously generated (e.g. automatic weekly) reports on disk
app.get("/reports/list", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT report_id AS "reportId", report_type AS "reportType", format, file_name AS "fileName",
              period_start AS "periodStart", period_end AS "periodEnd", generated_by AS "generatedBy",
              created_at AS "createdAt"
       FROM reports ORDER BY created_at DESC`,
    );
    res.json({ success: true, reports: result.rows });
  } catch (err) {
    console.error("Error in GET /reports/list", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Download a previously generated report file by name
app.get("/reports/download/:fileName", authenticateToken, requireAdmin, (req, res) => {
  const fileName = pathForReports.basename(req.params.fileName); // prevent path traversal
  const filePath = pathForReports.join(REPORTS_DIR, fileName);
  if (!fsForReports.existsSync(filePath)) {
    return res.status(404).json({ success: false, message: "Report not found" });
  }
  res.download(filePath, fileName);
});

// ---------- Audit Log ----------
app.get("/audit", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const offset = Number(req.query.offset) || 0;
    const result = await pool.query(
      `
      SELECT log_id AS "logId", actor_email AS "actorEmail", actor_role AS "actorRole",
             action, description, metadata, created_at AS "createdAt"
      FROM audit_logs
      ORDER BY created_at DESC
      LIMIT $1 OFFSET $2
      `,
      [limit, offset],
    );
    res.json({ success: true, logs: result.rows });
  } catch (err) {
    console.error("Error in GET /audit", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

/* =========================================================================
   BESCOM MODULE: kits + components inventory, separate from the existing
   SmartStock product catalog. Uses bescom_kits, bescom_components, and
   bescom_kit_components (see migrations/20260811_bescom_module.sql).
   Reuses the existing authenticateToken/requireAdmin middleware and
   logAudit helper. Does not touch any existing routes or tables.
   ========================================================================= */

function bescomKitRow(row) {
  return {
    kitId: row.kitId,
    kitCode: row.kitCode,
    name: row.name,
    kitType: row.kitType,
    totalKits: row.totalKits,
    issuedKits: row.issuedKits,
    damagedKits: row.damagedKits,
    availableKits: row.totalKits - row.issuedKits - row.damagedKits,
    status: row.status,
    description: row.description,
    damageReason: row.damageReason,
    damageDescription: row.damageDescription,
    iamiNumber: row.iamiNumber,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function bescomComponentRow(row) {
  return {
    componentId: row.componentId,
    componentCode: row.componentCode,
    name: row.name,
    category: row.category,
    totalQuantity: row.totalQuantity,
    issuedQuantity: row.issuedQuantity,
    damagedQuantity: row.damagedQuantity,
    availableQuantity: row.totalQuantity - row.issuedQuantity - row.damagedQuantity,
    status: row.status,
    description: row.description,
    damageReason: row.damageReason,
    damageDescription: row.damageDescription,
    notes: row.notes,
    iamiNumber: row.iamiNumber,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

// ---------- Summary cards ----------
// Note: the BESCOM UI is now components-only. totalComponentCount/totalStock/
// availableStock/damagedStock below back the current "Components" summary
// cards. totalKits/availableKits/totalComponents/availableComponents are
// kept in the response for backward compatibility with anything else that
// may still read this endpoint.
app.get("/bescom/summary", authenticateToken, async (req, res) => {
  try {
    const kitsRes = await pool.query(
      `SELECT COALESCE(SUM(total_kits),0) AS "totalKits",
              COALESCE(SUM(total_kits - issued_kits - damaged_kits),0) AS "availableKits"
       FROM bescom_kits`,
    );
    const compRes = await pool.query(
      `SELECT COUNT(*) AS "totalComponentCount",
              COALESCE(SUM(total_quantity),0) AS "totalComponents",
              COALESCE(SUM(total_quantity),0) AS "totalStock",
              COALESCE(SUM(total_quantity - issued_quantity - damaged_quantity),0) AS "availableComponents",
              COALESCE(SUM(total_quantity - issued_quantity - damaged_quantity),0) AS "availableStock",
              COALESCE(SUM(damaged_quantity),0) AS "damagedStock"
       FROM bescom_components`,
    );
    res.json({
      success: true,
      totalKits: Number(kitsRes.rows[0].totalKits),
      availableKits: Number(kitsRes.rows[0].availableKits),
      totalComponents: Number(compRes.rows[0].totalComponents),
      availableComponents: Number(compRes.rows[0].availableComponents),
      totalComponentCount: Number(compRes.rows[0].totalComponentCount),
      totalStock: Number(compRes.rows[0].totalStock),
      availableStock: Number(compRes.rows[0].availableStock),
      damagedStock: Number(compRes.rows[0].damagedStock),
    });
  } catch (err) {
    console.error("Error in GET /bescom/summary", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- Components ----------
app.get("/bescom/components", authenticateToken, async (req, res) => {
  try {
    const { search, category, date } = req.query;
    const conditions = [];
    const params = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(name ILIKE $${params.length} OR component_code ILIKE $${params.length})`);
    }
    if (category) {
      params.push(category);
      conditions.push(`category = $${params.length}`);
    }
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      params.push(date);
      conditions.push(`(
        created_at::date = $${params.length}::date
        OR EXISTS (
          SELECT 1
          FROM bescom_component_stock_history h
          WHERE h.component_id = bescom_components.component_id
            AND h.received_date = $${params.length}::date
        )
      )`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const result = await pool.query(
      `SELECT component_id AS "componentId", component_code AS "componentCode", name, category,
              total_quantity AS "totalQuantity", issued_quantity AS "issuedQuantity",
              damaged_quantity AS "damagedQuantity", status, description,
              damage_reason AS "damageReason", damage_description AS "damageDescription", notes,
              iami_number AS "iamiNumber",
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM bescom_components
       ${where}
       ORDER BY name`,
      params,
    );
    res.json({ success: true, components: result.rows.map(bescomComponentRow) });
  } catch (err) {
    console.error("Error in GET /bescom/components", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.get("/bescom/components/:id", authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT component_id AS "componentId", component_code AS "componentCode", name, category,
              total_quantity AS "totalQuantity", issued_quantity AS "issuedQuantity",
              damaged_quantity AS "damagedQuantity", status, description,
              damage_reason AS "damageReason", damage_description AS "damageDescription", notes,
              iami_number AS "iamiNumber",
              created_at AS "createdAt", updated_at AS "updatedAt"
       FROM bescom_components WHERE component_id = $1`,
      [req.params.id],
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Component not found" });
    }
    res.json({ success: true, component: bescomComponentRow(result.rows[0]) });
  } catch (err) {
    console.error("Error in GET /bescom/components/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.post("/bescom/components", authenticateToken, requireBescomComponentEditor, async (req, res) => {
  try {
    let {
      componentCode,
      name,
      category,
      quantity,
      damagedQuantity,
      damageReason,
      damageDescription,
      notes,
      iamiNumber,
      description,
      status,
    } = req.body;

    // No field is mandatory -- auto-generate a component code if the user
    // didn't type one, so a record can be saved with e.g. just a name, or
    // just a stock count.
    if (!componentCode) {
      componentCode = `BC-${Date.now().toString(36).toUpperCase()}`;
    }
    const qty = quantity !== undefined && quantity !== "" ? Number(quantity) : 0;
    if (!Number.isFinite(qty) || qty < 0) {
      return res.json({ success: false, message: "Quantity must be a non-negative number" });
    }
    const dmg = damagedQuantity !== undefined && damagedQuantity !== "" ? Number(damagedQuantity) : 0;
    if (!Number.isFinite(dmg) || dmg < 0) {
      return res.json({ success: false, message: "Damaged quantity must be a non-negative number" });
    }
    if (dmg > qty) {
      return res.json({ success: false, message: "Damaged quantity cannot exceed total stock" });
    }

    const result = await pool.query(
      `INSERT INTO bescom_components
         (component_code, name, category, total_quantity, damaged_quantity,
          damage_reason, damage_description, notes, iami_number, description, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,COALESCE($11,'Active'))
       RETURNING component_id AS "componentId"`,
      [
        componentCode,
        name || "",
        category || null,
        qty,
        dmg,
        damageReason || null,
        damageDescription || null,
        notes || null,
        iamiNumber || null,
        description || null,
        status || null,
      ],
    );
    const componentId = result.rows[0].componentId;

    if (dmg > 0) {
      await pool.query(
        `INSERT INTO damage_history (module, item_id, item_name, damaged_quantity, damage_reason, damage_description, recorded_by)
         VALUES ('bescom_component',$1,$2,$3,$4,$5,$6)`,
        [componentId, name || componentCode, dmg, damageReason || null, damageDescription || null, req.user ? req.user.email : null],
      );
    }

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_COMPONENT_CREATED",
      description: `${req.user ? req.user.email : "Someone"} added BESCOM component ${name || componentCode}`,
      metadata: { componentCode, name, quantity: qty },
    });

    res.json({ success: true, componentId });
  } catch (err) {
    if (err.code === "23505") {
      return res.json({ success: false, message: "A component with that Component ID already exists" });
    }
    console.error("Error in POST /bescom/components", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

/* ---------------- BESCOM Stock Additions ---------------- */

app.get("/bescom/stock-additions", authenticateToken, requireBescomComponentEditor, async (req, res) => {
  try {
    const month = String(req.query.month || "");
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return res.status(400).json({ success: false, message: "Invalid month" });
    }

    const result = await pool.query(
      `SELECT h.id,
              h.component_id AS "componentId",
              c.name AS "componentName",
              h.quantity,
              TO_CHAR(h.received_date, 'YYYY-MM-DD') AS "receivedDate",
              h.recorded_by AS "recordedBy"
       FROM bescom_component_stock_history h
       JOIN bescom_components c ON c.component_id = h.component_id
       WHERE ($1 = '' OR TO_CHAR(h.received_date, 'YYYY-MM') = $1)
       ORDER BY h.received_date DESC, h.id DESC`,
      [month]
    );

    res.json({ success: true, additions: result.rows });
  } catch (err) {
    console.error("BESCOM stock history error:", err);
    res.status(500).json({ success: false, message: "Could not load stock history" });
  }
});

app.post("/bescom/stock-additions", authenticateToken, requireBescomComponentEditor, async (req, res) => {
  const client = await pool.connect();

  try {
    const componentId = Number(req.body.componentId);
    const quantity = Number(req.body.quantity);
    const receivedDate = String(req.body.receivedDate || "");

    if (!Number.isInteger(componentId) || componentId <= 0) {
      return res.status(400).json({ success: false, message: "Select a valid component" });
    }

    if (!Number.isInteger(quantity) || quantity <= 0) {
      return res.status(400).json({ success: false, message: "Quantity must be a positive whole number" });
    }

    if (quantity > 2147483647) {
      return res.status(400).json({ success: false, message: "Quantity is too large" });
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate) ||
        Number.isNaN(Date.parse(receivedDate + "T00:00:00Z")) ||
        new Date(receivedDate + "T00:00:00Z").toISOString().slice(0, 10) !== receivedDate) {
      return res.status(400).json({ success: false, message: "Select a valid stock addition date" });
    }

    await client.query("BEGIN");

    const existing = await client.query(
      `SELECT component_id, name, total_quantity
       FROM bescom_components
       WHERE component_id = $1
       FOR UPDATE`,
      [componentId]
    );

    if (existing.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "Component not found" });
    }

    const currentTotal = Number(existing.rows[0].total_quantity);
    if (currentTotal + quantity > 2147483647) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, message: "Total stock would exceed the allowed limit" });
    }

    await client.query(
      `UPDATE bescom_components
       SET total_quantity = total_quantity + $1,
           updated_at = NOW()
       WHERE component_id = $2`,
      [quantity, componentId]
    );

    const history = await client.query(
      `INSERT INTO bescom_component_stock_history
         (component_id, quantity, received_date, recorded_by)
       VALUES ($1, $2, $3::date, $4)
       RETURNING id`,
      [componentId, quantity, receivedDate, req.user ? req.user.email : null]
    );

    await logAudit(client, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_STOCK_ADDED",
      description: `${quantity} stock added to ${existing.rows[0].name}`,
      metadata: { componentId, quantity, receivedDate }
    });

    await client.query("COMMIT");

    res.json({
      success: true,
      message: "Stock added successfully",
      historyId: history.rows[0].id
    });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("BESCOM stock addition error:", err);
    res.status(500).json({ success: false, message: "Could not add stock" });
  } finally {
    client.release();
  }
});

/* ---------------- BESCOM Stock Addition Delete ---------------- */

app.delete("/bescom/stock-additions/:id", authenticateToken, requireBescomComponentEditor, async (req, res) => {
  const client = await pool.connect();

  try {
    const historyId = Number(req.params.id);

    if (!Number.isInteger(historyId) || historyId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid stock addition record"
      });
    }

    await client.query("BEGIN");

    const history = await client.query(
      `SELECT id, component_id AS "componentId",
              quantity, received_date AS "receivedDate"
       FROM bescom_component_stock_history
       WHERE id = $1
       FOR UPDATE`,
      [historyId]
    );

    if (history.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Stock addition record not found"
      });
    }

    const addition = history.rows[0];

    const component = await client.query(
      `SELECT component_id, name, total_quantity,
              issued_quantity, damaged_quantity
       FROM bescom_components
       WHERE component_id = $1
       FOR UPDATE`,
      [addition.componentId]
    );

    if (component.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({
        success: false,
        message: "Component not found"
      });
    }

    const stock = component.rows[0];

    const remainingTotal =
      Number(stock.total_quantity) - Number(addition.quantity);

    const committedQuantity =
      Number(stock.issued_quantity) + Number(stock.damaged_quantity);

    if (remainingTotal < committedQuantity) {
      await client.query("ROLLBACK");

      return res.status(409).json({
        success: false,
        message: "This stock addition cannot be deleted because some of its quantity has already been issued or damaged."
      });
    }

    await client.query(
      `UPDATE bescom_components
       SET total_quantity = total_quantity - $1,
           updated_at = NOW()
       WHERE component_id = $2`,
      [addition.quantity, addition.componentId]
    );

    await client.query(
      `DELETE FROM bescom_component_stock_history
       WHERE id = $1`,
      [historyId]
    );

    await logAudit(client, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_STOCK_ADDITION_DELETED",
      description: `${addition.quantity} stock addition deleted from ${stock.name}`,
      metadata: {
        historyId,
        componentId: addition.componentId,
        quantity: Number(addition.quantity),
        receivedDate: String(addition.receivedDate).slice(0, 10)
      }
    });

    await client.query("COMMIT");

    res.json({
      success: true,
      message: "Stock addition deleted successfully"
    });

  } catch (err) {
    await client.query("ROLLBACK");

    console.error("BESCOM stock addition delete error:", err);

    res.status(500).json({
      success: false,
      message: "Could not delete stock addition"
    });

  } finally {
    client.release();
  }
});
/* ---------------- BESCOM Four-field Edit ---------------- */

app.put("/bescom/components/:id/stock-edit", authenticateToken, requireBescomComponentEditor, async (req, res) => {
  const client = await pool.connect();

  try {
    const componentId = Number(req.params.id);
    const total = Number(req.body.totalQuantity);
    const used = Number(req.body.issuedQuantity);
    const damaged = Number(req.body.damagedQuantity);
    const damageReason = String(req.body.damageReason || "").trim();

    if (!Number.isInteger(componentId) || componentId <= 0 ||
        !Number.isInteger(total) || total < 0 ||
        !Number.isInteger(used) || used < 0 ||
        !Number.isInteger(damaged) || damaged < 0) {
      return res.status(400).json({ success: false, message: "Enter valid whole-number quantities" });
    }

    if (total > 2147483647 || used > total || damaged > total || used + damaged > total) {
      return res.status(400).json({
        success: false,
        message: "Total Stock must be greater than or equal to Stocks Used + Quantity Damaged"
      });
    }

    await client.query("BEGIN");

    const existing = await client.query(
      `SELECT name, damaged_quantity AS "damagedQuantity"
       FROM bescom_components
       WHERE component_id = $1
       FOR UPDATE`,
      [componentId]
    );

    if (existing.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "Component not found" });
    }

    const previousDamaged = Number(existing.rows[0].damagedQuantity || 0);

    await client.query(
      `UPDATE bescom_components
       SET total_quantity = $1,
           issued_quantity = $2,
           damaged_quantity = $3,
           damage_reason = $4,
           updated_at = NOW()
       WHERE component_id = $5`,
      [total, used, damaged, damageReason || null, componentId]
    );

    if (damaged > previousDamaged) {
      await client.query(
        `INSERT INTO damage_history
          (module, item_id, item_name, damaged_quantity, damage_reason, damage_description, recorded_by)
         VALUES ('bescom_component', $1, $2, $3, $4, $5, $6)`,
        [
          componentId,
          existing.rows[0].name,
          damaged - previousDamaged,
          damageReason || null,
          null,
          req.user ? req.user.email : null
        ]
      );
    }

    await logAudit(client, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_COMPONENT_STOCK_EDITED",
      description: `${req.user ? req.user.email : "Someone"} edited stock quantities for ${existing.rows[0].name}`,
      metadata: { componentId, totalQuantity: total, issuedQuantity: used, damagedQuantity: damaged }
    });

    await client.query("COMMIT");
    res.json({ success: true, message: "Stock quantities updated" });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("BESCOM stock edit error:", err);
    res.status(500).json({ success: false, message: "Could not update stock quantities" });
  } finally {
    client.release();
  }
});
app.put("/bescom/components/:id", authenticateToken, requireBescomComponentEditor, async (req, res) => {
  try {
    const {
      name,
      category,
      quantity,
      damagedQuantity,
      damageReason,
      damageDescription,
      notes,
      iamiNumber,
      description,
      status,
    } = req.body;
    const existing = await pool.query(
      `SELECT issued_quantity AS "issuedQuantity", damaged_quantity AS "damagedQuantity",
              total_quantity AS "totalQuantity", name
       FROM bescom_components WHERE component_id = $1`,
      [req.params.id],
    );
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Component not found" });
    }
    const prevDamaged = existing.rows[0].damagedQuantity || 0;
    const itemName = name || existing.rows[0].name;
    const { issuedQuantity, damagedQuantity: existingDamaged, totalQuantity: existingTotal } = existing.rows[0];

    let qty;
    if (quantity !== undefined && quantity !== "") {
      qty = Number(quantity);
      if (!Number.isFinite(qty) || qty < 0) {
        return res.json({ success: false, message: "Quantity must be a non-negative number" });
      }
    }

    let dmg;
    if (damagedQuantity !== undefined && damagedQuantity !== "") {
      dmg = Number(damagedQuantity);
      if (!Number.isFinite(dmg) || dmg < 0) {
        return res.json({ success: false, message: "Damaged quantity must be a non-negative number" });
      }
    }

    // Validate the resulting totals together (whichever of qty/dmg wasn't
    // sent in this request keeps its existing value) so it's never possible
    // to end up with damaged > total or issued + damaged > total.
    const effectiveQty = qty !== undefined ? qty : existingTotal;
    const effectiveDmg = dmg !== undefined ? dmg : existingDamaged;
    if (effectiveDmg > effectiveQty) {
      return res.json({ success: false, message: "Damaged quantity cannot exceed total stock" });
    }
    if (effectiveQty < issuedQuantity + effectiveDmg) {
      return res.json({
        success: false,
        message: `Total quantity can't be less than issued + damaged (${issuedQuantity + effectiveDmg})`,
      });
    }

    const result = await pool.query(
      `UPDATE bescom_components
       SET name = COALESCE($1, name),
           category = COALESCE($2, category),
           total_quantity = COALESCE($3, total_quantity),
           damaged_quantity = COALESCE($4, damaged_quantity),
           damage_reason = COALESCE($5, damage_reason),
           damage_description = COALESCE($6, damage_description),
           notes = COALESCE($7, notes),
           iami_number = COALESCE($8, iami_number),
           description = COALESCE($9, description),
           status = COALESCE($10, status),
           updated_at = NOW()
       WHERE component_id = $11
       RETURNING component_id AS "componentId"`,
      [
        name || null,
        category || null,
        qty !== undefined ? qty : null,
        dmg !== undefined ? dmg : null,
        damageReason || null,
        damageDescription || null,
        notes || null,
        iamiNumber || null,
        description || null,
        status || null,
        req.params.id,
      ],
    );

    if (dmg !== undefined && dmg > prevDamaged) {
      await pool.query(
        `INSERT INTO damage_history (module, item_id, item_name, damaged_quantity, damage_reason, damage_description, recorded_by)
         VALUES ('bescom_component',$1,$2,$3,$4,$5,$6)`,
        [req.params.id, itemName, dmg - prevDamaged, damageReason || null, damageDescription || null, req.user ? req.user.email : null],
      );
    }

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_COMPONENT_UPDATED",
      description: `${req.user ? req.user.email : "Someone"} updated BESCOM component #${req.params.id}`,
      metadata: { componentId: req.params.id },
    });

    res.json({ success: true, componentId: result.rows[0].componentId });
  } catch (err) {
    console.error("Error in PUT /bescom/components/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.delete("/bescom/components/:id", authenticateToken, requireBescomAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `DELETE FROM bescom_components
       WHERE component_id = $1
       RETURNING component_id AS "componentId", name, component_code AS "componentCode"`,
      [req.params.id],
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Component not found" });
    }

    const deleted = result.rows[0];

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_COMPONENT_DELETED",
      description: `${req.user ? req.user.email : "Admin"} deleted BESCOM component ${deleted.name || deleted.componentCode}`,
      metadata: { componentId: deleted.componentId, componentCode: deleted.componentCode },
    });

    res.json({ success: true, message: "Component deleted successfully" });
  } catch (err) {
    if (err.code === "23503") {
      return res.status(409).json({
        success: false,
        message: "This component is linked to existing records and cannot be deleted.",
      });
    }
    console.error("Error in DELETE /bescom/components/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});
// ---------- Kits ----------
app.get("/bescom/kits", authenticateToken, async (req, res) => {
  try {
    const { search } = req.query;
    const params = [];
    let where = "";
    if (search) {
      params.push(`%${search}%`);
      where = `WHERE (name ILIKE $1 OR kit_code ILIKE $1)`;
    }
    const result = await pool.query(
      `SELECT kit_id AS "kitId", kit_code AS "kitCode", name, kit_type AS "kitType",
              total_kits AS "totalKits", issued_kits AS "issuedKits", damaged_kits AS "damagedKits",
              damage_reason AS "damageReason", damage_description AS "damageDescription",
              iami_number AS "iamiNumber", notes,
              status, description, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM bescom_kits
       ${where}
       ORDER BY name`,
      params,
    );
    res.json({ success: true, kits: result.rows.map(bescomKitRow) });
  } catch (err) {
    console.error("Error in GET /bescom/kits", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.get("/bescom/kits/:id", authenticateToken, async (req, res) => {
  try {
    const kitRes = await pool.query(
      `SELECT kit_id AS "kitId", kit_code AS "kitCode", name, kit_type AS "kitType",
              total_kits AS "totalKits", issued_kits AS "issuedKits", damaged_kits AS "damagedKits",
              damage_reason AS "damageReason", damage_description AS "damageDescription",
              iami_number AS "iamiNumber", notes,
              status, description, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM bescom_kits WHERE kit_id = $1`,
      [req.params.id],
    );
    if (kitRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Kit not found" });
    }

    const compRes = await pool.query(
      `SELECT kc.component_id AS "componentId", c.component_code AS "componentCode",
              c.name AS "componentName", kc.required_quantity AS "requiredQuantity"
       FROM bescom_kit_components kc
       JOIN bescom_components c ON c.component_id = kc.component_id
       WHERE kc.kit_id = $1
       ORDER BY c.name`,
      [req.params.id],
    );

    res.json({
      success: true,
      kit: { ...bescomKitRow(kitRes.rows[0]), components: compRes.rows },
    });
  } catch (err) {
    console.error("Error in GET /bescom/kits/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

app.post("/bescom/kits", authenticateToken, requireBescomAccess, async (req, res) => {
  let { kitCode, name, kitType, totalKits, description, iamiNumber, notes, components } = req.body;

  if (!kitCode) {
    kitCode = `BK-${Date.now().toString(36).toUpperCase()}`;
  }
  const qty = totalKits !== undefined && totalKits !== "" ? Number(totalKits) : 0;
  if (!Number.isFinite(qty) || qty < 0) {
    return res.json({ success: false, message: "Number of kits must be a non-negative number" });
  }
  if (components && !Array.isArray(components)) {
    return res.json({ success: false, message: "Components must be a list" });
  }
  for (const c of components || []) {
    if (!c.componentId || !Number.isFinite(Number(c.requiredQuantity)) || Number(c.requiredQuantity) <= 0) {
      return res.json({ success: false, message: "Each kit component needs a component and a positive quantity per kit" });
    }
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const kitRes = await client.query(
      `INSERT INTO bescom_kits (kit_code, name, kit_type, total_kits, description, iami_number, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING kit_id AS "kitId"`,
      [kitCode, name || "", kitType || null, qty, description || null, iamiNumber || null, notes || null],
    );
    const kitId = kitRes.rows[0].kitId;

    for (const c of components || []) {
      await client.query(
        `INSERT INTO bescom_kit_components (kit_id, component_id, required_quantity)
         VALUES ($1,$2,$3)`,
        [kitId, c.componentId, Number(c.requiredQuantity)],
      );
    }

    await client.query("COMMIT");

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_KIT_CREATED",
      description: `${req.user ? req.user.email : "Someone"} added BESCOM kit ${name || kitCode}`,
      metadata: { kitCode, name, totalKits: qty },
    });

    res.json({ success: true, kitId });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") {
      return res.json({ success: false, message: "A kit with that Kit ID already exists" });
    }
    console.error("Error in POST /bescom/kits", err);
    res.status(500).json({ success: false, message: "Server error" });
  } finally {
    client.release();
  }
});

app.put("/bescom/kits/:id", authenticateToken, requireBescomAccess, async (req, res) => {
  try {
    const { name, kitType, totalKits, damagedKits, damageReason, damageDescription, description, iamiNumber, notes, status } = req.body;
    const existingRes = await pool.query(
      `SELECT issued_kits AS "issuedKits", damaged_kits AS "damagedKits", name FROM bescom_kits WHERE kit_id = $1`,
      [req.params.id],
    );
    if (existingRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Kit not found" });
    }
    const prevDamaged = existingRes.rows[0].damagedKits || 0;
    const itemName = name || existingRes.rows[0].name;

    let qty;
    if (totalKits !== undefined && totalKits !== "") {
      qty = Number(totalKits);
      const { issuedKits, damagedKits: existingDamaged } = existingRes.rows[0];
      if (!Number.isFinite(qty) || qty < 0) {
        return res.json({ success: false, message: "Number of kits must be a non-negative number" });
      }
      if (qty < issuedKits + existingDamaged) {
        return res.json({
          success: false,
          message: `Number of kits can't be less than issued + damaged (${issuedKits + existingDamaged})`,
        });
      }
    }

    let dmg;
    if (damagedKits !== undefined && damagedKits !== "") {
      dmg = Number(damagedKits);
      if (!Number.isFinite(dmg) || dmg < 0) {
        return res.json({ success: false, message: "Damaged kits must be a non-negative number" });
      }
    }

    const result = await pool.query(
      `UPDATE bescom_kits
       SET name = COALESCE($1, name),
           kit_type = COALESCE($2, kit_type),
           total_kits = COALESCE($3, total_kits),
           damaged_kits = COALESCE($4, damaged_kits),
           damage_reason = COALESCE($5, damage_reason),
           damage_description = COALESCE($6, damage_description),
           description = COALESCE($7, description),
           iami_number = COALESCE($8, iami_number),
           notes = COALESCE($9, notes),
           status = COALESCE($10, status),
           updated_at = NOW()
       WHERE kit_id = $11
       RETURNING kit_id AS "kitId"`,
      [
        name || null,
        kitType || null,
        qty !== undefined ? qty : null,
        dmg !== undefined ? dmg : null,
        damageReason || null,
        damageDescription || null,
        description || null,
        iamiNumber || null,
        notes || null,
        status || null,
        req.params.id,
      ],
    );

    if (dmg !== undefined && dmg > prevDamaged) {
      await pool.query(
        `INSERT INTO damage_history (module, item_id, item_name, damaged_quantity, damage_reason, damage_description, recorded_by)
         VALUES ('bescom_kit',$1,$2,$3,$4,$5,$6)`,
        [req.params.id, itemName, dmg - prevDamaged, damageReason || null, damageDescription || null, req.user ? req.user.email : null],
      );
    }

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_KIT_UPDATED",
      description: `${req.user ? req.user.email : "Someone"} updated BESCOM kit #${req.params.id}`,
      metadata: { kitId: req.params.id },
    });

    res.json({ success: true, kitId: result.rows[0].kitId });
  } catch (err) {
    console.error("Error in PUT /bescom/kits/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// Replace the full set of components (and required quantities) for a kit
app.post("/bescom/kits/:id/components", authenticateToken, requireBescomAccess, async (req, res) => {
  const { components } = req.body;
  if (!Array.isArray(components)) {
    return res.json({ success: false, message: "Components must be a list" });
  }
  for (const c of components) {
    if (!c.componentId || !Number.isFinite(Number(c.requiredQuantity)) || Number(c.requiredQuantity) <= 0) {
      return res.json({ success: false, message: "Each kit component needs a component and a positive quantity per kit" });
    }
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const kitRes = await client.query(`SELECT kit_id FROM bescom_kits WHERE kit_id = $1 FOR UPDATE`, [req.params.id]);
    if (kitRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "Kit not found" });
    }

    await client.query(`DELETE FROM bescom_kit_components WHERE kit_id = $1`, [req.params.id]);
    for (const c of components) {
      await client.query(
        `INSERT INTO bescom_kit_components (kit_id, component_id, required_quantity) VALUES ($1,$2,$3)`,
        [req.params.id, c.componentId, Number(c.requiredQuantity)],
      );
    }

    await client.query("COMMIT");

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_KIT_COMPONENTS_UPDATED",
      description: `${req.user ? req.user.email : "Someone"} updated components for BESCOM kit #${req.params.id}`,
      metadata: { kitId: req.params.id, componentCount: components.length },
    });

    res.json({ success: true });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in POST /bescom/kits/:id/components", err);
    res.status(500).json({ success: false, message: "Server error" });
  } finally {
    client.release();
  }
});

/* =========================================================================
   BESCOM USAGE & DEPLOYMENT: tracks kits/components taken to colleges,
   sites, etc. Uses bescom_deployments, bescom_deployment_components, and
   bescom_deployment_kits (see migrations/20260811b_bescom_deployments.sql).
   Reuses bescom_kits/bescom_components for inventory counts -- taking a
   deployment increments issued_kits/issued_quantity on those tables;
   returning it decrements them back. Does not touch the BESCOM kit/
   component CRUD routes above, or any non-BESCOM route.
   ========================================================================= */

function deploymentRow(row) {
  return {
    placeName: row.placeName,
    location: row.location,
    kitsTaken: row.kitsTaken,
    kitsReturned: row.kitsReturned,
    dateTaken: row.dateTaken,
    purpose: row.purpose,
    responsiblePerson: row.responsiblePerson,
    status: row.status,
    iamiNumber: row.iamiNumber,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    // deploymentId is included so the frontend can call detail/edit/return
    // endpoints -- it is never rendered as a visible "ID" column/field.
    deploymentId: row.deploymentId,
  };
}

// ---------- Summary cards ----------
app.get("/bescom/deployments/summary", authenticateToken, async (req, res) => {
  try {
    const depRes = await pool.query(
      `SELECT COALESCE(SUM(kits_taken),0) AS "totalKitsTaken",
              COUNT(*) FILTER (WHERE status = 'In Use') AS "currentlyInUse",
              COUNT(*) FILTER (WHERE status = 'Returned') AS "returned",
              COUNT(DISTINCT place_name) AS "placesCount"
       FROM bescom_deployments`,
    );
    const compRes = await pool.query(
      `SELECT COALESCE(SUM(quantity_taken),0) AS "totalComponentsTaken" FROM bescom_deployment_components`,
    );
    res.json({
      success: true,
      totalKitsTaken: Number(depRes.rows[0].totalKitsTaken),
      totalComponentsTaken: Number(compRes.rows[0].totalComponentsTaken),
      currentlyInUse: Number(depRes.rows[0].currentlyInUse),
      returned: Number(depRes.rows[0].returned),
      placesCount: Number(depRes.rows[0].placesCount),
    });
  } catch (err) {
    console.error("Error in GET /bescom/deployments/summary", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- List ----------
app.get("/bescom/deployments", authenticateToken, async (req, res) => {
  try {
    const { search, status } = req.query;
    const conditions = [];
    const params = [];
    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(place_name ILIKE $${params.length} OR location ILIKE $${params.length})`);
    }
    if (status) {
      params.push(status);
      conditions.push(`status = $${params.length}`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

    const depRes = await pool.query(
      `SELECT deployment_id AS "deploymentId", place_name AS "placeName", location,
              kits_taken AS "kitsTaken", kits_returned AS "kitsReturned",
              date_taken AS "dateTaken", purpose, responsible_person AS "responsiblePerson",
              status, iami_number AS "iamiNumber", notes, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM bescom_deployments
       ${where}
       ORDER BY date_taken DESC, deployment_id DESC`,
      params,
    );

    const ids = depRes.rows.map((r) => r.deploymentId);
    let componentsByDeployment = {};
    if (ids.length > 0) {
      const compRes = await pool.query(
        `SELECT dc.deployment_id AS "deploymentId", SUM(dc.quantity_taken) AS "componentsTaken"
         FROM bescom_deployment_components dc
         WHERE dc.deployment_id = ANY($1)
         GROUP BY dc.deployment_id`,
        [ids],
      );
      compRes.rows.forEach((r) => {
        componentsByDeployment[r.deploymentId] = Number(r.componentsTaken);
      });
    }

    const deployments = depRes.rows.map((row) => ({
      ...deploymentRow(row),
      componentsTaken: componentsByDeployment[row.deploymentId] || 0,
    }));

    res.json({ success: true, deployments });
  } catch (err) {
    console.error("Error in GET /bescom/deployments", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- Details ----------
app.get("/bescom/deployments/:id", authenticateToken, async (req, res) => {
  try {
    const depRes = await pool.query(
      `SELECT deployment_id AS "deploymentId", place_name AS "placeName", location,
              kits_taken AS "kitsTaken", kits_returned AS "kitsReturned",
              date_taken AS "dateTaken", purpose, responsible_person AS "responsiblePerson",
              status, iami_number AS "iamiNumber", notes, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM bescom_deployments WHERE deployment_id = $1`,
      [req.params.id],
    );
    if (depRes.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Deployment not found" });
    }

    const compRes = await pool.query(
      `SELECT c.component_id AS "componentId", c.name AS "componentName", c.component_code AS "componentCode",
              dc.quantity_taken AS "quantityTaken", dc.quantity_returned AS "quantityReturned"
       FROM bescom_deployment_components dc
       JOIN bescom_components c ON c.component_id = dc.component_id
       WHERE dc.deployment_id = $1
       ORDER BY c.name`,
      [req.params.id],
    );

    res.json({
      success: true,
      deployment: { ...deploymentRow(depRes.rows[0]), components: compRes.rows },
    });
  } catch (err) {
    console.error("Error in GET /bescom/deployments/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- Create ----------
// body: { placeName, location, kitsTaken, dateTaken, purpose, responsiblePerson,
//         status, components: [{componentId, quantity}] }
app.post("/bescom/deployments", authenticateToken, requireBescomAccess, async (req, res) => {
  const { placeName, location, kitsTaken, dateTaken, purpose, responsiblePerson, iamiNumber, notes, status, components } = req.body;
  const kitsQty = kitsTaken !== undefined && kitsTaken !== "" ? Number(kitsTaken) : 0;

  if (!Number.isFinite(kitsQty) || kitsQty < 0) {
    return res.json({ success: false, message: "Number of Kits Taken must be a non-negative number" });
  }
  if (components && !Array.isArray(components)) {
    return res.json({ success: false, message: "Components must be a list" });
  }
  for (const c of components || []) {
    if (!c.componentId || !Number.isFinite(Number(c.quantity)) || Number(c.quantity) <= 0) {
      return res.json({ success: false, message: "Each component needs a valid component and a positive quantity" });
    }
  }
  if (
    !placeName &&
    kitsQty === 0 &&
    !(components && components.length) &&
    !purpose &&
    !responsiblePerson &&
    !notes &&
    !iamiNumber
  ) {
    return res.json({ success: false, message: "Enter at least one piece of information" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // ---- Validate & allocate kits across bescom_kits rows ----
    let kitAllocations = [];
    if (kitsQty > 0) {
      const kitsRes = await client.query(
        `SELECT kit_id AS "kitId", total_kits AS "totalKits", issued_kits AS "issuedKits", damaged_kits AS "damagedKits"
         FROM bescom_kits
         ORDER BY (total_kits - issued_kits - damaged_kits) DESC
         FOR UPDATE`,
      );
      const totalAvailable = kitsRes.rows.reduce(
        (sum, k) => sum + (k.totalKits - k.issuedKits - k.damagedKits),
        0,
      );
      if (kitsQty > totalAvailable) {
        await client.query("ROLLBACK");
        return res.json({ success: false, message: `Only ${totalAvailable} kits are currently available.` });
      }
      let remaining = kitsQty;
      for (const k of kitsRes.rows) {
        if (remaining <= 0) break;
        const available = k.totalKits - k.issuedKits - k.damagedKits;
        if (available <= 0) continue;
        const take = Math.min(available, remaining);
        kitAllocations.push({ kitId: k.kitId, quantity: take });
        remaining -= take;
      }
    }

    // ---- Validate components ----
    for (const c of components || []) {
      const compRes = await client.query(
        `SELECT component_id AS "componentId", name, total_quantity AS "totalQuantity",
                issued_quantity AS "issuedQuantity", damaged_quantity AS "damagedQuantity"
         FROM bescom_components WHERE component_id = $1 FOR UPDATE`,
        [c.componentId],
      );
      if (compRes.rows.length === 0) {
        await client.query("ROLLBACK");
        return res.json({ success: false, message: "One of the selected components does not exist in BESCOM inventory" });
      }
      const comp = compRes.rows[0];
      const available = comp.totalQuantity - comp.issuedQuantity - comp.damagedQuantity;
      if (Number(c.quantity) > available) {
        await client.query("ROLLBACK");
        return res.json({ success: false, message: `Only ${available} ${comp.name} are currently available.` });
      }
    }

    // ---- Create deployment ----
    const depRes = await client.query(
      `INSERT INTO bescom_deployments (place_name, location, kits_taken, date_taken, purpose, responsible_person, iami_number, notes, status)
       VALUES ($1,$2,$3,COALESCE($4, CURRENT_DATE),$5,$6,$7,$8,COALESCE($9,'In Use'))
       RETURNING deployment_id AS "deploymentId"`,
      [placeName || "", location || null, kitsQty, dateTaken || null, purpose || null, responsiblePerson || null, iamiNumber || null, notes || null, status || null],
    );
    const deploymentId = depRes.rows[0].deploymentId;

    for (const alloc of kitAllocations) {
      await client.query(
        `INSERT INTO bescom_deployment_kits (deployment_id, kit_id, quantity_taken) VALUES ($1,$2,$3)`,
        [deploymentId, alloc.kitId, alloc.quantity],
      );
      await client.query(`UPDATE bescom_kits SET issued_kits = issued_kits + $1, updated_at = NOW() WHERE kit_id = $2`, [
        alloc.quantity,
        alloc.kitId,
      ]);
    }

    let totalComponentsTaken = 0;
    for (const c of components || []) {
      const qty = Number(c.quantity);
      totalComponentsTaken += qty;
      await client.query(
        `INSERT INTO bescom_deployment_components (deployment_id, component_id, quantity_taken) VALUES ($1,$2,$3)`,
        [deploymentId, c.componentId, qty],
      );
      await client.query(
        `UPDATE bescom_components SET issued_quantity = issued_quantity + $1, updated_at = NOW() WHERE component_id = $2`,
        [qty, c.componentId],
      );
    }

    await client.query("COMMIT");

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_USAGE_CREATED",
      description: `${req.user ? req.user.email : "Someone"} recorded BESCOM usage at ${placeName}: ${kitsQty} kits, ${totalComponentsTaken} components`,
      metadata: { deploymentId, placeName, kitsTaken: kitsQty, componentsTaken: totalComponentsTaken },
    });

    res.json({ success: true, deploymentId });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in POST /bescom/deployments", err);
    res.status(500).json({ success: false, message: "Server error" });
  } finally {
    client.release();
  }
});

// ---------- Update (place/location/purpose/responsible person/status text fields) ----------
app.put("/bescom/deployments/:id", authenticateToken, requireBescomAccess, async (req, res) => {
  try {
    const { placeName, location, purpose, responsiblePerson, dateTaken, iamiNumber, notes, status } = req.body;
    const existing = await pool.query(`SELECT deployment_id FROM bescom_deployments WHERE deployment_id = $1`, [
      req.params.id,
    ]);
    if (existing.rows.length === 0) {
      return res.status(404).json({ success: false, message: "Deployment not found" });
    }
    if (status && !["In Use", "Returned", "Partially Returned", "Completed"].includes(status)) {
      return res.json({ success: false, message: "Invalid status" });
    }

    const result = await pool.query(
      `UPDATE bescom_deployments
       SET place_name = COALESCE($1, place_name),
           location = COALESCE($2, location),
           purpose = COALESCE($3, purpose),
           responsible_person = COALESCE($4, responsible_person),
           date_taken = COALESCE($5, date_taken),
           iami_number = COALESCE($6, iami_number),
           notes = COALESCE($7, notes),
           status = COALESCE($8, status),
           updated_at = NOW()
       WHERE deployment_id = $9
       RETURNING deployment_id AS "deploymentId"`,
      [placeName || null, location || null, purpose || null, responsiblePerson || null, dateTaken || null, iamiNumber || null, notes || null, status || null, req.params.id],
    );

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_USAGE_UPDATED",
      description: `${req.user ? req.user.email : "Someone"} updated BESCOM usage record #${req.params.id}`,
      metadata: { deploymentId: req.params.id },
    });

    res.json({ success: true, deploymentId: result.rows[0].deploymentId });
  } catch (err) {
    console.error("Error in PUT /bescom/deployments/:id", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ---------- Mark Returned (full or partial) ----------
// body: {} for a full return of everything still outstanding, or
// { kitsReturned, components: [{componentId, quantityReturned}] } for a
// partial return of specific amounts.
app.post("/bescom/deployments/:id/return", authenticateToken, requireBescomAccess, async (req, res) => {
  const { kitsReturned, components } = req.body;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const depRes = await client.query(
      `SELECT deployment_id AS "deploymentId", kits_taken AS "kitsTaken", kits_returned AS "kitsReturned", status
       FROM bescom_deployments WHERE deployment_id = $1 FOR UPDATE`,
      [req.params.id],
    );
    if (depRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, message: "Deployment not found" });
    }
    const deployment = depRes.rows[0];
    if (deployment.status === "Returned") {
      await client.query("ROLLBACK");
      return res.json({ success: false, message: "This deployment has already been fully returned" });
    }

    // ---- Kits: how many to return this time ----
    const kitsOutstanding = deployment.kitsTaken - deployment.kitsReturned;
    let kitsToReturn = kitsReturned !== undefined ? Number(kitsReturned) : kitsOutstanding;
    if (!Number.isFinite(kitsToReturn) || kitsToReturn < 0) {
      await client.query("ROLLBACK");
      return res.json({ success: false, message: "Kits returned must be a non-negative number" });
    }
    if (kitsToReturn > kitsOutstanding) {
      await client.query("ROLLBACK");
      return res.json({ success: false, message: `Only ${kitsOutstanding} kits from this deployment are still outstanding.` });
    }

    if (kitsToReturn > 0) {
      const allocRes = await client.query(
        `SELECT id, kit_id AS "kitId", quantity_taken AS "quantityTaken", quantity_returned AS "quantityReturned"
         FROM bescom_deployment_kits WHERE deployment_id = $1 FOR UPDATE`,
        [req.params.id],
      );
      let remaining = kitsToReturn;
      for (const alloc of allocRes.rows) {
        if (remaining <= 0) break;
        const outstanding = alloc.quantityTaken - alloc.quantityReturned;
        if (outstanding <= 0) continue;
        const give = Math.min(outstanding, remaining);
        await client.query(`UPDATE bescom_deployment_kits SET quantity_returned = quantity_returned + $1 WHERE id = $2`, [
          give,
          alloc.id,
        ]);
        await client.query(`UPDATE bescom_kits SET issued_kits = issued_kits - $1, updated_at = NOW() WHERE kit_id = $2`, [
          give,
          alloc.kitId,
        ]);
        remaining -= give;
      }
    }

    // ---- Components: explicit list, or everything outstanding ----
    let componentsToReturn = components;
    if (!componentsToReturn) {
      const outstandingCompsRes = await client.query(
        `SELECT component_id AS "componentId", quantity_taken AS "quantityTaken", quantity_returned AS "quantityReturned"
         FROM bescom_deployment_components WHERE deployment_id = $1`,
        [req.params.id],
      );
      componentsToReturn = outstandingCompsRes.rows
        .filter((r) => r.quantityTaken - r.quantityReturned > 0)
        .map((r) => ({ componentId: r.componentId, quantityReturned: r.quantityTaken - r.quantityReturned }));
    }

    for (const c of componentsToReturn) {
      const qty = Number(c.quantityReturned);
      if (!c.componentId || !Number.isFinite(qty) || qty <= 0) continue;

      const rowRes = await client.query(
        `SELECT quantity_taken AS "quantityTaken", quantity_returned AS "quantityReturned"
         FROM bescom_deployment_components WHERE deployment_id = $1 AND component_id = $2 FOR UPDATE`,
        [req.params.id, c.componentId],
      );
      if (rowRes.rows.length === 0) continue;
      const outstanding = rowRes.rows[0].quantityTaken - rowRes.rows[0].quantityReturned;
      if (qty > outstanding) {
        await client.query("ROLLBACK");
        return res.json({ success: false, message: `Only ${outstanding} of that component from this deployment are still outstanding.` });
      }

      await client.query(
        `UPDATE bescom_deployment_components SET quantity_returned = quantity_returned + $1 WHERE deployment_id = $2 AND component_id = $3`,
        [qty, req.params.id, c.componentId],
      );
      await client.query(
        `UPDATE bescom_components SET issued_quantity = issued_quantity - $1, updated_at = NOW() WHERE component_id = $2`,
        [qty, c.componentId],
      );
    }

    // ---- Recompute deployment status ----
    const newKitsReturned = deployment.kitsReturned + kitsToReturn;
    const totalsRes = await client.query(
      `SELECT COALESCE(SUM(quantity_taken),0) AS "taken", COALESCE(SUM(quantity_returned),0) AS "returned"
       FROM bescom_deployment_components WHERE deployment_id = $1`,
      [req.params.id],
    );
    const compsFullyReturned = Number(totalsRes.rows[0].taken) === Number(totalsRes.rows[0].returned);
    const kitsFullyReturned = newKitsReturned === deployment.kitsTaken;

    let newStatus;
    if (kitsFullyReturned && compsFullyReturned) newStatus = "Returned";
    else if (newKitsReturned > 0 || Number(totalsRes.rows[0].returned) > 0) newStatus = "Partially Returned";
    else newStatus = deployment.status;

    await client.query(
      `UPDATE bescom_deployments SET kits_returned = $1, status = $2, updated_at = NOW() WHERE deployment_id = $3`,
      [newKitsReturned, newStatus, req.params.id],
    );

    await client.query("COMMIT");

    await logAudit(pool, {
      actorEmail: req.user ? req.user.email : null,
      actorRole: req.user ? req.user.role : null,
      action: "BESCOM_USAGE_RETURNED",
      description: `${req.user ? req.user.email : "Someone"} recorded a return for BESCOM usage #${req.params.id} (${kitsToReturn} kits)`,
      metadata: { deploymentId: req.params.id, kitsReturned: kitsToReturn, newStatus },
    });

    res.json({ success: true, status: newStatus });
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("Error in POST /bescom/deployments/:id/return", err);
    res.status(500).json({ success: false, message: "Server error" });
  } finally {
    client.release();
  }
});

// Start the automatic Sunday 11:59 PM weekly report job
startWeeklyReportCron(pool);

// Keep-warm ping: Neon's free tier suspends its compute after a period of
// inactivity, and the first query after that can be slow enough to time out
// (this is what causes "the server feels slow" and occasional connection
// errors). Pinging every 4 minutes keeps the connection warm during active
// use without meaningfully affecting Neon's usage quota. This has no effect
// once you close the server -- it only helps while you're actively testing.
setInterval(() => {
  pool.query("SELECT 1").catch((err) => {
    console.error("Keep-warm ping failed (this is usually harmless):", err.message);
  });
}, 4 * 60 * 1000);



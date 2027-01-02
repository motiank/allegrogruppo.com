import express from "express";
import dotenv from "dotenv";
import passport from "passport";
import cookieParser from "cookie-parser";
import cron from "node-cron";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { fetchTabitShift, fetchTabitRota } from "./modules/files.js";
import { weekSunday } from "./uploads/tabitShift.js";
import { syncTabitShiftEmployees } from "./modules/payroll.js";
import * as beecommSync from "./modules/beecommSync.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load environment variables from .env, .env_qa, or .envtest depending on command line args and NODE_ENV
let envFileName = ".env";
if (process.argv.includes("qa")) {
  envFileName = ".env_qa";
} else if (process.env.NODE_ENV === "test") {
  envFileName = ".envtest";
}
console.log("[order_sys] envFileName:", envFileName);
dotenv.config({ path: join(__dirname, "../..", envFileName) });

// Import routers after env variables are loaded
const authModule = await import("./auth/index.js");
const authRouter = authModule.router;
const gateKeeper = authModule.gateKeeper;
const cookieSessionStorage = authModule.cookieSessionStorage;
const managementModule = await import("./auth/management.js");
const managementRouter = managementModule.default;
const { Router: orderSystemRouter } = await import("./modules/orderSystem.js");
const { Router: localApiRouter } = await import("./modules/localApi.js");
const { Router: financeApiRouter, driveCheckAll } = await import("./modules/financeApi.js");
const { Router: legalApiRouter } = await import("./modules/legalApi.js");

const app = express();
const PORT = process.env.ADMIN_PORT || 3021;

// Middleware
app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true, limit: "20mb" }));
app.use(cookieParser());

// Initialize Passport
app.use(passport.initialize());

// Cookie session storage middleware (must be before routes)
app.use(cookieSessionStorage);

// CORS configuration (if needed for admin panel)
app.use((req, res, next) => {
  res.header(
    "Access-Control-Allow-Origin",
    process.env.ADMIN_CORS_ORIGIN || "http://localhost:5173",
  );
  res.header("Access-Control-Allow-Credentials", "true");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.header(
    "Access-Control-Allow-Headers",
    "Origin, X-Requested-With, Content-Type, Accept, Authorization",
  );

  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

// Auth routes (login, logout, register, etc.)
app.use("/auth", authRouter(passport));

// Config endpoint (expose client config like DARKMODE) - public endpoint
app.get("/config", (req, res) => {
  const darkMode = process.env.DARKMODE === "true";
  res.json({ darkMode });
});

// Read-only data API (shifts, payroll, beecomm) - no login, loopback connections only.
// The Finance API (allegro_finance, finance_api_readme.md) comes first: the local API ends with a 404 catch-all.
app.use("/local-api/v1/finance", financeApiRouter());
// The Legal API (the court cases archive in Drive, legal_api_readme.md) — before the local API for the same reason.
app.use("/local-api/v1/legal", legalApiRouter());
app.use("/local-api/v1", localApiRouter());

// Protected admin routes - require authentication
app.use("/admin", gateKeeper, managementRouter);

// Order system control routes (also protected)
app.use("/admin/order-system", gateKeeper, orderSystemRouter());

// Health check endpoint
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "admin-server", port: PORT });
});

// Serve static files from dist (for admin client)
app.use(express.static(join(__dirname, "../../dist")));

// Fallback to admin.html for SPA routes (only for non-API routes)
app.get("*", (req, res, next) => {
  // Skip API routes
  if (
    req.path.startsWith("/auth") ||
    req.path.startsWith("/admin") ||
    req.path.startsWith("/health") ||
    req.path.startsWith("/local-api") ||
    req.path.startsWith("/config")
  ) {
    return next();
  }
  res.sendFile(join(__dirname, "../../dist/admin.html"));
});

app.listen(PORT, () => {
  console.log(`Admin server running on http://localhost:${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);

  // The Beecomm loader (analoader) every day at 06:00 Israel time — through modules/beecommSync.js, the same child
  // process Joya's System page starts on demand, so the two never run together. The loader needs BCOM_BO_API_KEY and
  // BCOM_BO_REFRESH_TOKEN in the .env (the back office login); without them it fails at once (the production server
  // lacked them until 2026-11-22 and the owner's machine did the nightly load). BEECOMM_SYNC=off = not scheduled at all
  // (owner 2026-11-28: Beecomm refuses the server's address, the owner's machine runs the nightly job).
  if (beecommSync.disabled()) console.log("[Cron] Analoader NOT scheduled: BEECOMM_SYNC=off (the nightly Beecomm load runs on the owner's machine)");
  else cron.schedule(
    "0 6 * * *",
    () => {
      console.log(`[Cron] Starting analoader job at ${new Date().toISOString()}`);
      try {
        beecommSync.start({
          by: "cron",
          onDone: (run) => {
            if (run.ok) console.log(`[Cron] Analoader done in ${run.seconds}s: ${run.nothingToDo ? "nothing to load" : `${run.dates?.from || "?"} → ${run.dates?.to || "?"}`}`);
            else console.error(`[Cron] Analoader failed after ${run.seconds}s: ${run.error}\n${run.lines.slice(-10).join("\n")}`);
          },
        });
      } catch (error) {
        console.error(`[Cron] Analoader error: ${error.message}`);
      }
    },
    {
      scheduled: true,
      timezone: "Asia/Jerusalem", // Adjust timezone as needed
    },
  );

  if (!beecommSync.disabled()) console.log("[Cron] Analoader scheduled to run daily at 6:00 AM");

  // The invoice agent's Drive invoices against the books (owner 2026-11-08): every morning the admin matches this
  // year's invoices of every company that has a Drive folder (shared/finance_map.json drive) and writes the flag
  // into index.json (financeApi.js driveCheckAll). Only where INVOICE_DRIVE_AUTO=1 (the production server).
  if (process.env.INVOICE_DRIVE_AUTO === "1") {
    cron.schedule(
      "45 6 * * *",
      async () => {
        try {
          for (const r of await driveCheckAll()) console.log(`[Cron] Drive invoices ${r.company}: ${r.status} ${r.error || `${JSON.stringify(r.counts)}, ${r.flagged} flags`}`);
        } catch (e) {
          console.error(`[Cron] Drive invoices error: ${e.message}`);
        }
      },
      { timezone: "Asia/Jerusalem" },
    );
    console.log("[Cron] Drive invoices check scheduled daily at 06:45");
  }

  // Tabit Shift attendance → tabit_shifts, the employee list → shift_employees and the work plan of this and
  // next week → tabit_rota, daily after the business day ends (06:00). Only where
  // TABIT_SHIFT_AUTO=1 (the production server), so a dev admin on the same DB does not run it too.
  if (process.env.TABIT_SHIFT_AUTO === "1") {
    cron.schedule(
      "30 6 * * *",
      async () => {
        try {
          const results = await fetchTabitShift({ by: "tabit-shift-auto" });
          for (const r of results) console.log(`[Cron] Tabit Shift ${r.month} ${r.branch}: ${r.status} ${r.error || JSON.stringify(r.result)}`);
        } catch (e) {
          console.error(`[Cron] Tabit Shift error: ${e.message}`);
        }
        // the employee list → shift_employees + phones (the Shift loader without the Excel file)
        try {
          for (const r of await syncTabitShiftEmployees()) {
            const x = r.result || {};
            console.log(
              `[Cron] Tabit Shift employees ${r.branch}: ${r.status} ${r.error || `inserted ${x.inserted}, updated ${x.updated}, unchanged ${x.unchanged}, conflicts ${x.conflicts?.length} (${(x.conflicts || []).map((c) => c.name).join(", ")}), phones ${JSON.stringify({ ...x.phones, unmatchedNames: undefined })}, employees added ${x.employeesAdded?.inserted?.length ?? 0} (${(x.employeesAdded?.inserted || []).map((a) => a.name).join(", ")}), reactivated ${x.employeesAdded?.reactivated?.length ?? 0}, add conflicts ${x.employeesAdded?.conflicts?.length ?? 0}${x.employeesAdded?.capped ? ", CAPPED" : ""}${x.employeesAdded?.mode === "off" ? ", adding OFF" : ""}`}`,
            );
          }
        } catch (e) {
          console.error(`[Cron] Tabit Shift employees error: ${e.message}`);
        }
        // the work plan (Rota) of this week and next week → tabit_rota (plans change during the week)
        const thisWeek = weekSunday();
        const nextWeek = new Date(`${thisWeek}T12:00:00Z`);
        nextWeek.setUTCDate(nextWeek.getUTCDate() + 7);
        for (const weekStart of [thisWeek, nextWeek.toISOString().slice(0, 10)]) {
          try {
            for (const r of await fetchTabitRota({ weekStart }))
              console.log(`[Cron] Tabit Shift rota ${r.weekStart} ${r.branch}: ${r.status} ${r.error || JSON.stringify(r.result)}`);
          } catch (e) {
            console.error(`[Cron] Tabit Shift rota ${weekStart} error: ${e.message}`);
          }
        }
      },
      { scheduled: true, timezone: "Asia/Jerusalem" },
    );
    console.log("[Cron] Tabit Shift scheduled to run daily at 6:30 AM");
  }
});

import { Application } from "express";
import companyRoutes from "./companyRoutes.js";
import clientRoutes from "./clientRoutes.js";
import bookingRoutes from "./bookingRoutes.js";
import truckRoutes from "./truckRoutes.js";
import driverRoutes from "./driverRoutes.js";
import assignmentRoutes from "./assignmentRoutes.js";
import settlementRoutes from "./settlementRoutes.js";
import truckInspectionRoutes from "./truckInspectionRoutes.js";
import liveTrackingRoutes from "./liveTrackingRoutes.js";
import travelSummaryRoutes from "./travelSummaryRoutes.js";
import tollRoutes from "./tollRoutes.js";
import goodsTypeRoutes from "./goodsTypeRoutes.js";
import locationRoutes from "./locationRoutes.js";
import uploadRoutes from "./uploadRoutes.js";
import chatRoutes from "./chatRoutes.js";
import routeRoutes from "./routeRoutes.js";
import notificationRoutes from "./notificationRoutes.js";
import mileageRoutes from "./mileageRoutes.js";
import warehouseRoutes from "./warehouseRoutes.js";
import tripGapRoutes from "./tripGapRoutes.js";
import ledgerRoutes from "./ledgerRoutes.js";
import invoiceRoutes from "./invoiceRoutes.js";
import cashRoutes from "./cashRoutes.js";
import driverAppRoutes from "./driverAppRoutes.js";
import { requireAuth, requireRole } from "../middleware/auth.js";

export function registerRoutes(app: Application): void {
  // Shorthand guards
  const admin = [requireAuth, requireRole("admin")]; // must be logged in AND an admin
  // The web panel's users: admins (and employees, who log in as admin) and clients.
  // A driver token is NOT one of them — the driver app has its own /api/driver-app
  // routes. Letting any token in here let a driver delete or create bookings and
  // rewrite rate routes, goods types and locations.
  const webUser = [requireAuth, requireRole("admin", "client")];
  // Uploading files is shared: the driver app sends its POD photos here.
  const anyUser = [requireAuth, requireRole("admin", "client", "driver")];

  // ── Public (no login needed) ──────────────────────────────────────────────
  // clientRoutes guards its own admin-only endpoints inside; login/password are public.
  app.use("/api/clients", clientRoutes);
  // GPS data is fetched by the Next.js server-side proxy (no user token), so keep open.
  app.use("/api/livetrack", liveTrackingRoutes);
  app.use("/api/travel-summary", travelSummaryRoutes);
  app.use("/api/driver-app", driverAppRoutes);

  // ── Web panel users (admin or client) ─────────────────────────────────────
  app.use("/api/bookings", webUser, bookingRoutes);
  app.use("/api/goods-types", webUser, goodsTypeRoutes);
  // Clients book too, and their form has the same cascade.
  app.use("/api/locations", webUser, locationRoutes);
  app.use("/api/routes", webUser, routeRoutes);
  app.use("/api/notifications", webUser, notificationRoutes);
  app.use("/api/chat", webUser, chatRoutes);

  // ── Web panel and driver app ──────────────────────────────────────────────
  app.use("/api/upload", anyUser, uploadRoutes);

  // ── Admin only ────────────────────────────────────────────────────────────
  app.use("/api/companies", admin, companyRoutes);
  app.use("/api/trucks", admin, truckRoutes);
  app.use("/api/drivers", admin, driverRoutes);
  app.use("/api/assignments", admin, assignmentRoutes);
  app.use("/api/settlements", admin, settlementRoutes);
  app.use("/api/truck-inspections", admin, truckInspectionRoutes);
  app.use("/api/toll", admin, tollRoutes);
  app.use("/api/mileage", admin, mileageRoutes);
  app.use("/api/warehouse", admin, warehouseRoutes);
  app.use("/api/trip-gaps", admin, tripGapRoutes);
  app.use("/api/ledger", admin, ledgerRoutes);
  app.use("/api/invoices", admin, invoiceRoutes);
  app.use("/api/cash", admin, cashRoutes);
}

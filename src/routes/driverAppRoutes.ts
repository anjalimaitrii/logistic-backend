import { Router } from "express";
import {
  loginDriver,
  requireActiveDriver,
  getDriverMe,
  changeDriverPassword,
  getDriverTrips,
  updateDriverTripStatus
} from "../controllers/driverAppController.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// Public route
router.post("/login", loginDriver);

// Authenticated routes — a driver token, for a driver who still exists and is not suspended.
const driver = [requireAuth, requireActiveDriver];
router.get("/me", ...driver, getDriverMe);
router.post("/password", ...driver, changeDriverPassword);
router.get("/trips", ...driver, getDriverTrips);
router.patch("/trips/:bookingId/status", ...driver, updateDriverTripStatus);

export default router;

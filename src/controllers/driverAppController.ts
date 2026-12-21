import { Response, NextFunction } from "express";
import { AuthedRequest } from "../middleware/auth.js";
import Driver from "../models/Driver.js";
import Assignment from "../models/Assignment.js";
import Booking from "../models/Booking.js";
import Settlement from "../models/Settlement.js";
import TripGap from "../models/TripGap.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { getFreshVehiclePosition } from "./liveTrackingController.js";
import { driverStatusFor, isCargoDone, isLastOffloading } from "../lib/tripStatus.js";
import { checkDriverStep, driverStepLabel, driverTripRank, isRunningCargo } from "../lib/driverStep.js";
import { parseDriverReceipt } from "../lib/driverReceipt.js";
import { driverEmptyLegs } from "../lib/driverEmptyLegs.js";
import { LoginThrottle } from "../lib/loginThrottle.js";
import { DEFAULT_DRIVER_PASSWORD } from "../lib/driverPassword.js";
import { jwtSecret } from "../lib/jwtSecret.js";

const LOGIN_FAILED = "Invalid email or password.";
const ACCOUNT_NOT_ACTIVE = "Your driver account is not active. Please contact your fleet team.";

// Driver.status: Active, On Leave, Suspended — and Inactive for a retired record.
const BLOCKED_STATUSES = ["suspended", "inactive"];
const isBlocked = (status?: string) => BLOCKED_STATUSES.includes((status || "").trim().toLowerCase());

// Five wrong passwords for one email lock that email for fifteen minutes, so
// guessing a driver's password is not free. Keyed by email only: behind the
// hosting proxy every phone shares one address, and a per-address lock would
// shut every driver out at once.
const FIFTEEN_MIN = 15 * 60_000;
const emailThrottle = new LoginThrottle({ maxFailures: 5, windowMs: FIFTEEN_MIN, lockMs: FIFTEEN_MIN });

// Compared against when the email is unknown, so both answers take as long.
let unknownDriverHash: string | undefined;
const hashForUnknownDriver = () => (unknownDriverHash ??= bcrypt.hashSync("no-such-driver", 10));

const count = (list: unknown) => (Array.isArray(list) ? list.length : 0);
const norm = (s?: string) => (s || "").trim().toLowerCase();

// POST /api/driver-app/login
export const loginDriver = async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email, password } = req.body ?? {};

    // Text only: an object such as {"$ne": null} would be read as a query.
    if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
      res.status(400).json({ message: "Email and password are required" });
      return;
    }

    const emailKey = email.trim().toLowerCase();
    const check = emailThrottle.check(emailKey);
    if (!check.allowed) {
      res.set("Retry-After", String(check.retryAfterSec));
      res.status(429).json({
        message: `Too many failed sign-in attempts. Try again in ${Math.ceil(check.retryAfterSec / 60)} minutes.`,
      });
      return;
    }

    // Case-insensitive: phone keyboards often capitalise the first letter.
    const driver = await Driver.findOne({ email: emailKey }).collation({ locale: "en", strength: 2 });
    const isMatch = await bcrypt.compare(password, driver?.password || hashForUnknownDriver());

    // One answer for "no such driver" and "wrong password": the login screen
    // must not tell a stranger which emails belong to drivers.
    if (!driver || !driver.password || !isMatch) {
      emailThrottle.fail(emailKey);
      res.status(401).json({ message: LOGIN_FAILED });
      return;
    }
    emailThrottle.succeed(emailKey);

    if (isBlocked(driver.status)) {
      res.status(403).json({ message: ACCOUNT_NOT_ACTIVE });
      return;
    }

    // Still on the shared starting password: the app asks for their own before
    // anything else. Remembered, so a reopened app asks again (via /me).
    const onStartingPassword = password === DEFAULT_DRIVER_PASSWORD;
    if (onStartingPassword && !driver.mustChangePassword) {
      await Driver.updateOne({ _id: driver._id }, { $set: { mustChangePassword: true } });
    }
    const mustChangePassword = Boolean(driver.mustChangePassword) || onStartingPassword;

    const token = jwt.sign(
      { id: driver._id, role: "driver", email: driver.email },
      jwtSecret(),
      { expiresIn: "30d" }
    );

    res.status(200).json({
      message: "Login successful",
      token,
      driver: {
        _id: driver._id,
        name: driver.name,
        phone: driver.phone,
        email: driver.email,
        driverStatus: driver.driverStatus,
        mustChangePassword
      }
    });
  } catch (error) {
    next(error);
  }
};

// Every driver-app route after login: the token must be a driver's, and that
// driver must still exist and be allowed to work. A token lives 30 days; a
// driver deleted or suspended in the meantime is turned away here (401, so
// the app signs out).
export const requireActiveDriver = async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (req.user?.role !== "driver") {
      res.status(403).json({ message: "This app is for drivers only." });
      return;
    }
    const driver = await Driver.findById(req.user.id).select("status").lean();
    if (!driver) {
      res.status(401).json({ message: "Your driver account no longer exists. Please contact your fleet team." });
      return;
    }
    if (isBlocked((driver as any).status)) {
      res.status(401).json({ message: ACCOUNT_NOT_ACTIVE });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
};

// POST /api/driver-app/password — the driver sets their own password, with
// the current one. Wrong current password is a 403, not a 401: the app reads
// 401 as "signed out".
export const changeDriverPassword = async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== "string" || typeof newPassword !== "string" || !currentPassword || !newPassword) {
      res.status(400).json({ message: "Enter your current password and a new one." });
      return;
    }
    if (newPassword.length < 8) {
      res.status(400).json({ message: "Use at least 8 characters." });
      return;
    }
    if (newPassword === DEFAULT_DRIVER_PASSWORD) {
      res.status(400).json({ message: "Choose a password of your own, not the starting one." });
      return;
    }
    if (newPassword === currentPassword) {
      res.status(400).json({ message: "The new password must be different from the current one." });
      return;
    }

    const driver = await Driver.findById(req.user?.id);
    if (!driver || !driver.password) {
      res.status(404).json({ message: "Driver not found" });
      return;
    }
    if (!(await bcrypt.compare(currentPassword, driver.password))) {
      res.status(403).json({ message: "Your current password is not right." });
      return;
    }

    driver.password = newPassword; // hashed by the model on save
    driver.mustChangePassword = false;
    await driver.save();
    res.status(200).json({ message: "Password changed." });
  } catch (error) {
    next(error);
  }
};

// GET /api/driver-app/me
export const getDriverMe = async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const driver = await Driver.findById(req.user?.id).select("-password");
    if (!driver) {
      res.status(404).json({ message: "Driver not found" });
      return;
    }
    res.status(200).json(driver);
  } catch (error) {
    next(error);
  }
};

// What the app shows of a booking — nothing more. No freight amount, advance,
// invoice numbers, timeline, or the client's account (id, email, flags).
// lastPoint.prevTripStatus: where the trip stood before a new job diverted it,
// so the app can keep showing that until the new job is approved.
const TRIP_FIELDS = "tripId tripStatus pickupLocations dropoffLocations cargoDetails lastPoint.label lastPoint.source lastPoint.prevTripStatus clientId";
const CLIENT_FIELDS = "name contact -_id";

// GET /api/driver-app/trips
export const getDriverTrips = async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const driverId = req.user?.id;

    // A driver with nothing active may hold a queued job that was approved after
    // their previous trip had already ended — nothing promoted it then. Start it
    // here so it appears now, and so jobs stranded before approval learned to
    // promote heal by themselves. No-op unless that job is approved and first.
    if (driverId && !(await Assignment.exists({ driverId, queueStatus: "active" }))) {
      const firstQueued = await Assignment.findOne({ driverId, queueStatus: "queued" })
        .sort({ sequence: 1, createdAt: 1 })
        .select("bookingId")
        .lean();
      if (firstQueued?.bookingId) {
        try {
          const { activateQueuedIfReady } = await import("../services/tripContinuity.js");
          await activateQueuedIfReady(String(firstQueued.bookingId));
        } catch (err) {
          console.error("[DriverApp] Could not activate a queued trip:", err);
        }
      }
    }

    const assignments = await Assignment.find({ driverId, queueStatus: "active" })
      .sort({ createdAt: 1 })
      .populate({
        path: "bookingId",
        select: TRIP_FIELDS,
        populate: { path: "clientId", select: CLIENT_FIELDS }
      })
      .lean();

    // A trip reaches the driver only after the accountant approves it —
    // approval = a Settlement doc with status "Approved" for that booking.
    const bookingIds = assignments
      .filter((a) => a.bookingId)
      .map((a) => (a.bookingId as any)._id);
    const approvedSettlements = await Settlement.find({
      bookingId: { $in: bookingIds },
      status: "Approved"
    }).select("bookingId").lean();
    const approvedIds = new Set(approvedSettlements.map((s) => s.bookingId.toString()));

    const rank = (b: any) => driverTripRank(b.tripStatus, count(b.pickupLocations), count(b.dropoffLocations));

    // The app shows the first entry: the trip being driven, then the next job,
    // then trips whose cargo is off. Ties keep assignment order.
    const trips = assignments
      .filter((a) => a.bookingId && approvedIds.has((a.bookingId as any)._id.toString()))
      .sort((x, y) => rank(x.bookingId) - rank(y.bookingId))
      .map((a) => ({
        assignment: {
          _id: a._id,
          queueStatus: a.queueStatus,
          truckNumber: a.truckNumber
        },
        booking: a.bookingId as any
      }));

    // The next job. A job handed to a busy driver waits in their queue; once
    // the cargo of everything they are on is off, the first queued job is sent
    // too — if the accountant has approved it — so the driver sees where to go
    // next and can start it. Before approval the driver sees no change.
    const cargoOff = (b: any) => isCargoDone(b.tripStatus, count(b.pickupLocations), count(b.dropoffLocations));
    let nextJob: { assignment: any; booking: any } | null = null;
    if (trips.every((t) => cargoOff(t.booking))) {
      const queued: any = await Assignment.findOne({ driverId, queueStatus: "queued" })
        .sort({ sequence: 1, createdAt: 1 })
        .populate({ path: "bookingId", select: TRIP_FIELDS, populate: { path: "clientId", select: CLIENT_FIELDS } })
        .lean();
      if (queued?.bookingId && (await Settlement.exists({ bookingId: queued.bookingId._id, status: "Approved" }))) {
        nextJob = {
          assignment: { _id: queued._id, queueStatus: queued.queueStatus, truckNumber: queued.truckNumber },
          booking: queued.bookingId,
        };
      }
    }

    // Until the accountant approves the next job, the driver sees no change.
    const hidden = new Set<any>();

    // When the next job starts where this trip ended, ops assigning it closes
    // this trip on the spot (lib/assignmentClose) and it would vanish from the
    // driver's screen before the job is even approved. Keep sending it, as it
    // stood, until that job is approved and becomes the driver's job.
    if (trips.length === 0 && !nextJob && driverId) {
      const firstQueued: any = await Assignment.findOne({ driverId, queueStatus: "queued" })
        .sort({ sequence: 1, createdAt: 1 })
        .select("bookingId truckNumber")
        .lean();
      const queuedBookingId = firstQueued?.bookingId?._id ?? firstQueued?.bookingId;
      if (queuedBookingId) {
        const closed: any = await Booking.findOne({
          "lastPoint.fromBookingId": queuedBookingId,
          "lastPoint.source": "reassignment",
          tripStatus: "completed",
        })
          .select(TRIP_FIELDS)
          .populate({ path: "clientId", select: CLIENT_FIELDS })
          .lean();
        const owned = closed ? await Assignment.exists({ bookingId: closed._id, driverId }) : null;
        if (closed && owned) {
          const drops = count(closed.dropoffLocations);
          const multi = count(closed.pickupLocations) > 1 || drops > 1;
          const prev = norm(closed.lastPoint?.prevTripStatus);
          closed.tripStatus = prev && prev !== "repositioning" ? prev : multi ? `offloading_${drops}` : "offloading";
          closed.lastPoint = undefined;
          hidden.add(closed);
          trips.push({
            assignment: { _id: owned._id, queueStatus: "completed", truckNumber: firstQueued.truckNumber },
            booking: closed,
          });
        }
      }
    }

    // A trip ops diverted to the next job's pickup (web: Repositioning) is sent
    // as it stood before — Offloaded or Returning — without the new empty run.
    if (!nextJob) {
      for (const t of trips) {
        const b: any = t.booking;
        if (b.lastPoint?.source !== "reassignment" || norm(b.tripStatus) !== "repositioning") continue;
        const drops = count(b.dropoffLocations);
        const multi = count(b.pickupLocations) > 1 || drops > 1;
        const prev = norm(b.lastPoint.prevTripStatus);
        b.tripStatus = prev && prev !== "repositioning" ? prev : multi ? `offloading_${drops}` : "offloading";
        b.lastPoint = undefined;
        hidden.add(b);
      }
    }

    // Empty runs in each route, placed as on the web job view (lib/driverEmptyLegs).
    const shown = [...trips.map((t) => t.booking), ...(nextJob ? [nextJob.booking] : [])];
    if (shown.length) {
      const ids = shown.map((b: any) => b._id);
      const [legSettlements, gaps] = await Promise.all([
        Settlement.find({ bookingId: { $in: ids } }).select("bookingId extraLegs").lean(),
        TripGap.find({ $or: [{ prevBookingId: { $in: ids } }, { nextBookingId: { $in: ids } }] })
          .select("prevBookingId nextBookingId fromLabel toLabel status claimedByBookingId")
          .lean(),
      ]);
      const savedLegs = new Map((legSettlements as any[]).map((st) => [String(st.bookingId), st.extraLegs || []]));
      for (const b of shown) {
        const legs = driverEmptyLegs({ bookingId: String(b._id), extraLegs: savedLegs.get(String(b._id)), gaps: gaps as any[] });
        b.emptyLegs = hidden.has(b) ? legs.filter((l) => l.kind !== "transit") : legs;
      }
    }

    res.status(200).json({ data: trips, nextJob });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/driver-app/trips/:bookingId/status
// A driver moves only their own approved job, only through the cargo steps, and
// only forward (rule: lib/driverStep.ts). Besides their active job, they may
// press Trip Start on their NEXT job — the first in their queue — once the
// cargo of the current one is off; starting it does what starting it from the
// web does (closes the trip diverted to this pickup, makes this one active).
// Return, repositioning and completion are recorded by the fleet team.
export const updateDriverTripStatus = async (req: AuthedRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { bookingId } = req.params;
    const { tripStatus, tripStartCoords } = req.body ?? {};

    if (req.user?.role !== "driver") {
      res.status(403).json({ message: "Only drivers can update trips here." });
      return;
    }

    const assignment = await Assignment.findOne({ bookingId, driverId: req.user.id, queueStatus: { $in: ["active", "queued"] } });
    if (!assignment) {
      res.status(403).json({ message: "This job is not assigned to you." });
      return;
    }
    const isNextJob = assignment.queueStatus === "queued";

    const booking = await Booking.findById(bookingId)
      .select("tripId tripStatus pickupLocations dropoffLocations")
      .lean();
    if (!booking) {
      res.status(404).json({ message: "Booking not found" });
      return;
    }

    // Same rule as the trip list: a job is hidden until the accountant approves
    // it, so it cannot be moved before that either.
    if (!(await Settlement.exists({ bookingId, status: "Approved" }))) {
      res.status(403).json({ message: "This job is waiting for approval from the office." });
      return;
    }

    const pickupCount = count(booking.pickupLocations);
    const dropoffCount = count(booking.dropoffLocations);
    const check = checkDriverStep(booking.tripStatus, tripStatus, pickupCount, dropoffCount);
    if (!check.ok) {
      res.status(check.status).json({ message: check.message });
      return;
    }
    const step = check.step;

    // Already there: the phone is retrying after a reply it never got.
    if (check.repeat) {
      res.status(200).json({ message: "Already up to date", booking });
      return;
    }

    // A queued job only ever takes Trip Start, and only the first one in line.
    if (isNextJob) {
      if (step !== "started") {
        res.status(409).json({ message: "Start this job first." });
        return;
      }
      const first = await Assignment.findOne({ driverId: req.user.id, queueStatus: "queued" })
        .sort({ sequence: 1, createdAt: 1 })
        .select("_id")
        .lean();
      if (!first || String((first as any)._id) !== String(assignment._id)) {
        res.status(409).json({ message: "This is not your next job yet." });
        return;
      }
    }

    // One truck, one driver, one running job: no second Trip Start while the
    // driver or the truck still carries another trip's cargo. A trip whose last
    // drop is done does not count — starting the next one closes it.
    if (step === "started") {
      const others = await Assignment.find({
        queueStatus: "active",
        bookingId: { $ne: assignment.bookingId },
        $or: [{ driverId: assignment.driverId }, ...(assignment.truckNumber ? [{ truckNumber: assignment.truckNumber }] : [])],
      })
        .populate({ path: "bookingId", select: "tripId tripStatus pickupLocations dropoffLocations" })
        .lean();
      // The next job waits until every other trip's cargo is off (a trip not
      // started yet counts as work left); an active job only for running cargo.
      const blocks = (b: any) =>
        isNextJob
          ? !isCargoDone(b.tripStatus, count(b.pickupLocations), count(b.dropoffLocations))
          : isRunningCargo(b.tripStatus, count(b.pickupLocations), count(b.dropoffLocations));
      const busy = others
        .map((a) => a.bookingId as any)
        .find((b) => b && blocks(b));
      if (busy) {
        const at = driverStepLabel(busy.tripStatus, count(busy.pickupLocations), count(busy.dropoffLocations));
        res.status(409).json({ message: `Finish ${busy.tripId || "your current trip"} first: it is at "${at}".` });
        return;
      }
    }

    const set: any = { tripStatus: step };
    const push: any = {
      timeline: {
        title: step.charAt(0).toUpperCase() + step.slice(1),
        description: `Trip status updated to ${step} by driver`,
        time: new Date(),
        status: "completed"
      }
    };
    const addToSet: any = {};

    // The offloading receipt belongs to the LAST drop only, and it adds to what
    // ops may already have entered on the web — a phone never wipes a POD.
    if (isLastOffloading(step, pickupCount, dropoffCount)) {
      const receipt = parseDriverReceipt(req.body ?? {});
      if (!receipt.ok) {
        res.status(400).json({ message: receipt.message });
        return;
      }
      if (receipt.deliveryOrders.length) addToSet.deliveryOrders = { $each: receipt.deliveryOrders };
      if (receipt.attachments.length) addToSet.attachments = { $each: receipt.attachments };
      if (receipt.damages.length) push.damages = { $each: receipt.damages };
    }

    if (step === "started") {
      set.tripStartedAt = new Date();
      let startCoords =
        tripStartCoords && Number.isFinite(tripStartCoords.lat) && Number.isFinite(tripStartCoords.lng)
          ? { lat: tripStartCoords.lat, lng: tripStartCoords.lng }
          : undefined;
      if (assignment.truckNumber) {
        const trakzeeCoords = await getFreshVehiclePosition(assignment.truckNumber);
        if (trakzeeCoords) startCoords = trakzeeCoords;
      }
      if (startCoords) set.tripStartCoords = startCoords;
    }

    const update: any = { $set: set, $push: push };
    if (Object.keys(addToSet).length) update.$addToSet = addToSet;

    // Written only if the trip is still where it was read: two taps, or a tap
    // racing the web panel, cannot both land.
    const readStatus = booking.tripStatus ?? { $in: [null] };
    const updatedBooking = await Booking.findOneAndUpdate({ _id: bookingId, tripStatus: readStatus }, update, { new: true });

    if (!updatedBooking) {
      const now = await Booking.findById(bookingId).select("tripStatus").lean();
      if (!now) {
        res.status(404).json({ message: "Booking not found" });
        return;
      }
      if (norm(now.tripStatus) === step) {
        res.status(200).json({ message: "Already up to date", booking: now });
        return;
      }
      res.status(409).json({
        message: `This trip is now at "${driverStepLabel(now.tripStatus, pickupCount, dropoffCount)}". Refresh and try again.`,
      });
      return;
    }

    // Starting closes the previous trip (the truck reached its last point — this
    // trip's pickup) and promotes this one if it was still queued.
    if (step === "started") {
      const { onTripStarted } = await import("../services/tripContinuity.js");
      await onTripStarted(String(bookingId));
    }

    // Same rule as the ops path (updateBookingStatus): only the LAST drop frees
    // the driver for a new job — a truck emptying the first of three still has
    // two loads aboard.
    const nextDriverStatus = driverStatusFor(step, pickupCount, dropoffCount);
    if (nextDriverStatus && assignment.driverId) {
      await Driver.findByIdAndUpdate(assignment.driverId, { driverStatus: nextDriverStatus });
    }

    res.status(200).json({
      message: `Status updated to ${step}`,
      booking: updatedBooking
    });
  } catch (error) {
    next(error);
  }
};

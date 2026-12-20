import { Request, Response, NextFunction } from "express";
import Client from "../models/Client.js";
import Company from "../models/Company.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { sendClientWelcomeEmail, sendOTPEmail } from "../services/emailService.js";
import { totalClientRecords, describeClientUsage } from "../lib/clientUsage.js";
import { FirstLoginWindow } from "../lib/firstLoginWindow.js";
import { LoginThrottle } from "../lib/loginThrottle.js";
import { jwtSecret } from "../lib/jwtSecret.js";

// After a login with the temporary password, the web's first-login screen may
// set the new password once, from the same address, within 15 minutes, without
// a token (see lib/firstLoginWindow.ts).
const firstLogin = new FirstLoginWindow(15 * 60_000);
const MIN_PASSWORD_LENGTH = 8; // the web's own rule on the first-login screen

// Five wrong passwords for one email/phone lock it for fifteen minutes, as for
// drivers. Keyed by what was typed, not by address: behind the hosting proxy
// every browser shares one address.
const FIFTEEN_MIN = 15 * 60_000;
const loginThrottle = new LoginThrottle({ maxFailures: 5, windowMs: FIFTEEN_MIN, lockMs: FIFTEEN_MIN });

// In-memory OTP store: email → { otp, expiresAt }
const otpStore = new Map<string, { otp: string; expiresAt: number }>();

const generateOTP = () => Math.floor(100000 + Math.random() * 900000).toString();

export const createClient = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { name, email, contact, designation, password, status, company } = req.body;

    // Check if client already exists
    const existingClient = await Client.findOne({ $or: [{ email }, { contact }] });
    if (existingClient) {
      res.status(400).json({ message: "Client with this email or contact already exists" });
      return;
    }

    // Capture plain-text password before the pre-save hook hashes it
    const plainPassword = password;

    const newClient = new Client({
      name,
      email,
      contact,
      designation,
      password,
      status,
      company: company || undefined,
    });

    const savedClient = await newClient.save();

    // Bi-directional Link: Update Company if companyId is provided
    if (company) {
      await Company.findByIdAndUpdate(company, {
        $addToSet: { clients: savedClient._id }
      });
    }

    // Send welcome email with credentials
    try {
      await sendClientWelcomeEmail({ toEmail: email, clientName: name, password: plainPassword });
      console.log(`✅ Welcome email sent to ${email}`);
    } catch (emailErr: any) {
      console.error(`❌ Welcome email FAILED for ${email}:`, emailErr?.message || emailErr);
    }

    // Remove password from response
    const clientResponse = savedClient.toObject();
    delete (clientResponse as any).password;

    res.status(201).json({
      message: "Client created successfully",
      client: clientResponse,
    });
  } catch (error: any) {
    next(error);
  }
};

export const loginClient = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { identifier, password } = req.body;

    // Text only: an object such as {"$ne": null} would be read as a query.
    if (typeof identifier !== "string" || typeof password !== "string" || !identifier.trim() || !password) {
      res.status(400).json({ message: "Identifier (email/phone) and password are required" });
      return;
    }

    const throttleKey = identifier.trim().toLowerCase();
    const check = loginThrottle.check(throttleKey);
    if (!check.allowed) {
      res.status(429).json({
        message: `Too many failed sign-in attempts. Try again in ${Math.ceil(check.retryAfterSec / 60)} minutes.`,
      });
      return;
    }

    // Find client by email or contact
    const client = await Client.findOne({
      $or: [{ email: identifier }, { contact: identifier }],
    });

    if (!client) {
      loginThrottle.fail(throttleKey);
      res.status(404).json({ message: "Client not found" });
      return;
    }

    // Check password
    const isMatch = await bcrypt.compare(password, client.password);
    if (!isMatch) {
      loginThrottle.fail(throttleKey);
      res.status(401).json({ message: "Invalid credentials" });
      return;
    }
    loginThrottle.succeed(throttleKey);

    // Generate Token — include role + company so the server can authorize & scope requests
    const token = jwt.sign(
      { id: client._id, email: client.email, role: "client", company: client.company },
      jwtSecret(),
      { expiresIn: "7d" }
    );

    if (client.mustChangePassword) firstLogin.open(String(client._id), req.ip || "unknown");

    // Remove password
    const clientData = client.toObject();
    delete (clientData as any).password;

    res.status(200).json({
      message: "Login successful",
      token,
      client: clientData,
    });
  } catch (error: any) {
    next(error);
  }
};

// Admin login — verified against ADMIN_EMAIL / ADMIN_PASSWORD env vars (not the DB)
export const loginAdmin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { identifier, password } = req.body;

    if (!identifier || !password) {
      res.status(400).json({ message: "Email and password are required" });
      return;
    }

    // Multiple admin accounts — add more ADMIN_EMAIL_n / ADMIN_PASSWORD_n / ADMIN_NAME_n in env.
    // Employee accounts use the same admin panel (accountType: "employee" hides
    // some tabs on the frontend) — add more EMPLOYEE_EMAIL_n / _PASSWORD_n / _NAME_n.
    const admins = [
      { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, name: process.env.ADMIN_NAME || "Admin", accountType: "admin" as const },
      { email: process.env.ADMIN_EMAIL_2, password: process.env.ADMIN_PASSWORD_2, name: process.env.ADMIN_NAME_2 || "Admin", accountType: "admin" as const },
      { email: process.env.EMPLOYEE_EMAIL, password: process.env.EMPLOYEE_PASSWORD, name: process.env.EMPLOYEE_NAME || "Employee", accountType: "employee" as const },
      { email: process.env.EMPLOYEE_EMAIL_2, password: process.env.EMPLOYEE_PASSWORD_2, name: process.env.EMPLOYEE_NAME_2 || "Employee", accountType: "employee" as const },
    ].filter((a) => a.email && a.password);

    if (admins.length === 0) {
      res.status(500).json({ message: "Admin credentials are not configured" });
      return;
    }

    const match = admins.find((a) => a.email === identifier && a.password === password);
    if (!match) {
      res.status(401).json({ message: "Invalid admin credentials" });
      return;
    }

    const token = jwt.sign(
      { role: "admin", email: match.email, name: match.name, accountType: match.accountType },
      jwtSecret(),
      { expiresIn: "7d" }
    );

    res.status(200).json({ message: "Admin login successful", token, role: "admin", name: match.name, email: match.email, accountType: match.accountType });
  } catch (error: any) {
    next(error);
  }
};

export const getClients = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const user = (req as any).user;
    const isAdmin = user?.role === "admin";

    // Admin may query any company (or all). A client is locked to their OWN company.
    const companyId = isAdmin ? (req.query.companyId as string) : user?.company;

    if (!isAdmin && !companyId) {
      // Client without a company → return only themselves, never the whole table
      const self = await Client.findById(user?.id).select("-password").populate("company");
      res.status(200).json(self ? [self] : []);
      return;
    }

    const filter = companyId ? { company: companyId } : {};

    const clients = await Client.find(filter)
      .select("-password")
      .populate("company")
      .sort({ createdAt: -1 });

    res.status(200).json(clients);
  } catch (error: any) {
    next(error);
  }
};

// Who is calling, from an optional login token. Null when there is none or it is not valid.
const callerOf = (req: Request): { id?: string; role?: string } | null => {
  const header = req.headers?.authorization || "";
  if (!header.startsWith("Bearer ")) return null;
  try {
    return jwt.verify(header.slice(7), jwtSecret()) as any;
  } catch {
    return null;
  }
};

// PATCH /api/clients/:id/password — the client themself (own login token), an
// admin, or the first-login screen right after the temporary password was used.
export const updateClientPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const { newPassword } = req.body ?? {};

    if (typeof newPassword !== "string" || !newPassword) {
      res.status(400).json({ message: "New password is required" });
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      res.status(400).json({ message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` });
      return;
    }

    const caller = callerOf(req);
    if (caller) {
      const isSelf = caller.role === "client" && String(caller.id) === String(id);
      if (!isSelf && caller.role !== "admin") {
        res.status(403).json({ message: "Forbidden — you can only change your own password." });
        return;
      }
    }

    // No token: only the first-login screen, which a login with the temporary
    // password opened. Checked before the lookup, so ids cannot be probed.
    if (!caller && !firstLogin.consume(String(id), req.ip || "unknown")) {
      res.status(401).json({ message: "Please log in again to change your password." });
      return;
    }

    const client = await Client.findById(id);
    if (!client) {
      res.status(404).json({ message: "Client not found" });
      return;
    }

    // Update password and flag
    client.password = newPassword;
    client.mustChangePassword = false;
    await client.save();

    res.status(200).json({ message: "Password updated successfully" });
  } catch (error: any) {
    next(error);
  }
};

export const forgotPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email } = req.body;
    if (!email) { res.status(400).json({ message: "Email is required" }); return; }

    const client = await Client.findOne({ email });
    if (!client) { res.status(404).json({ message: "No account found with this email" }); return; }

    const otp = generateOTP();
    otpStore.set(email, { otp, expiresAt: Date.now() + 10 * 60 * 1000 }); // 10 min

    await sendOTPEmail({ toEmail: email, clientName: client.name, otp });
    // Never the code itself: anyone who can read the server log could reset the password.
    console.log("[forgotPassword] reset code sent");

    res.status(200).json({ message: "OTP sent to your email" });
  } catch (error: any) {
    console.error("forgotPassword error:", error.message);
    next(error);
  }
};

export const verifyOTP = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email, otp } = req.body;
    const record = otpStore.get(email);

    if (!record)                      { res.status(400).json({ message: "OTP not found. Please request again." }); return; }
    if (Date.now() > record.expiresAt) { otpStore.delete(email); res.status(400).json({ message: "OTP expired. Please request again." }); return; }
    if (record.otp !== otp)           { res.status(400).json({ message: "Invalid OTP" }); return; }

    res.status(200).json({ message: "OTP verified" });
  } catch (error: any) {
    next(error);
  }
};

export const resetPassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { email, otp, newPassword } = req.body;
    if (!newPassword || newPassword.length < 8) { res.status(400).json({ message: "Password must be at least 8 characters" }); return; }

    const record = otpStore.get(email);
    if (!record)                       { res.status(400).json({ message: "OTP not found. Please request again." }); return; }
    if (Date.now() > record.expiresAt) { otpStore.delete(email); res.status(400).json({ message: "OTP expired. Please request again." }); return; }
    if (record.otp !== otp)            { res.status(400).json({ message: "Invalid OTP" }); return; }

    const client = await Client.findOne({ email });
    if (!client) { res.status(404).json({ message: "Client not found" }); return; }

    client.password = newPassword;
    client.mustChangePassword = false;
    await client.save();

    otpStore.delete(email); // OTP consumed
    res.status(200).json({ message: "Password reset successfully" });
  } catch (error: any) {
    next(error);
  }
};

/**
 * What deleting this client would detach.
 *
 * Read before the confirmation so the operator is told the actual numbers rather
 * than a generic warning — "4 bookings and 3 invoices" is a decision they can
 * make; "are you sure?" is not.
 */
export const getClientUsage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const client = await Client.findById(id).select("_id name").lean();
    if (!client) {
      res.status(404).json({ message: "Client not found" });
      return;
    }

    const [Booking, Invoice, Payment, Cash] = await Promise.all([
      import("../models/Booking.js").then(m => m.default),
      import("../models/Invoice.js").then(m => m.default),
      import("../models/Payment.js").then(m => m.default),
      import("../models/Cash.js").then(m => m.default),
    ]);

    const [bookings, invoices, payments, cash] = await Promise.all([
      Booking.countDocuments({ clientId: id }),
      Invoice.countDocuments({ clientId: id }),
      Payment.countDocuments({ clientId: id }),
      Cash.countDocuments({ clientId: id }),
    ]);

    const usage = { bookings, invoices, payments, cash };
    res.status(200).json({
      clientName: (client as any).name,
      ...usage,
      total: totalClientRecords(usage),
      summary: describeClientUsage(usage),
    });
  } catch (error: any) {
    next(error);
  }
};

/**
 * Remove the client account.
 *
 * Their trade is deliberately left alone. A booking or an invoice is a record of
 * something that happened, and deleting it to tidy up a directory would be
 * destroying history — so the documents stay and simply lose the name, reading
 * as "Direct Client" wherever they are shown. That is not reversible, which is
 * why getClientUsage exists.
 */
export const deleteClient = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const { id } = req.params;
    const client = await Client.findById(id).populate("company", "companyName");
    if (!client) {
      res.status(404).json({ message: "Client not found" });
      return;
    }

    await stampClientNameOnBookings(client);
    await Client.findByIdAndDelete(id);
    // The company keeps a list of its people; leaving the id behind would show
    // an empty row in the directory.
    await Company.updateMany({ clients: id }, { $pull: { clients: id } });

    res.status(200).json({ message: `${client.name} removed.` });
  } catch (error: any) {
    next(error);
  }
};

/**
 * Write the names onto this client's bookings before the account goes.
 *
 * A trip that was run for Utkarsh was run for Utkarsh — the account being closed
 * afterwards does not change that, and a past job reading "Direct Client" is
 * simply wrong. Only fills what is blank, so a name typed for this specific
 * booking is never overwritten by the account's.
 */
async function stampClientNameOnBookings(client: any): Promise<void> {
  const name = client?.name || "";
  const company = (client?.company as any)?.companyName || "";
  if (!name && !company) return;

  const Booking = (await import("../models/Booking.js")).default;
  const blank = (field: string) => ({
    $or: [{ [field]: { $in: ["", null] } }, { [field]: { $exists: false } }],
  });

  if (name) {
    await Booking.updateMany(
      { clientId: client._id, ...blank("metadata.client") },
      { $set: { "metadata.client": name } }
    );
  }
  if (company) {
    await Booking.updateMany(
      { clientId: client._id, ...blank("metadata.company") },
      { $set: { "metadata.company": company } }
    );
  }
}

export { stampClientNameOnBookings };

/**
 * The starting password a driver gets when ops registers their email. Every
 * new driver gets the same one, so it is only for the first login: the driver
 * app then asks the driver to set their own (Driver.mustChangePassword), and
 * it is never accepted as a new password. Set DRIVER_DEFAULT_PASSWORD in .env.
 */
export const DEFAULT_DRIVER_PASSWORD = process.env.DRIVER_DEFAULT_PASSWORD || "Fleet@123";

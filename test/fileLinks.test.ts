import { test } from "node:test";
import assert from "node:assert/strict";
import { s3KeyOf, repairFileName, fileTypeFor } from "../src/lib/fileLinks.js";

const BUCKET = "fleet-logistics";

test("the key is read from a link to our bucket", () => {
  assert.equal(
    s3KeyOf(`https://${BUCKET}.s3.ap-south-1.amazonaws.com/job-attachments/abc-123.jpeg`, BUCKET),
    "job-attachments/abc-123.jpeg"
  );
});

test("an encoded key is decoded", () => {
  assert.equal(
    s3KeyOf(`https://${BUCKET}.s3.ap-south-1.amazonaws.com/job-attachments/a%20b.pdf`, BUCKET),
    "job-attachments/a b.pdf"
  );
});

test("a link to any other host is not ours to sign", () => {
  assert.equal(s3KeyOf("https://other-bucket.s3.ap-south-1.amazonaws.com/x.jpeg", BUCKET), "");
  assert.equal(s3KeyOf("https://example.com/x.jpeg", BUCKET), "");
});

test("an unreadable link has no key", () => {
  assert.equal(s3KeyOf("not a url", BUCKET), "");
});

test("a UTF-8 name read as Latin-1 is put back", () => {
  // "–" (en dash) is three UTF-8 bytes; read as Latin-1 they become "â" and two controls.
  const garbled = Buffer.from("Invoice INV-001–INV-003.pdf", "utf8").toString("latin1");
  assert.equal(repairFileName(garbled), "Invoice INV-001–INV-003.pdf");
});

test("a plain ASCII name is left alone", () => {
  assert.equal(repairFileName("WhatsApp Image 2026-07-23 at 2.04.10 PM.jpeg"), "WhatsApp Image 2026-07-23 at 2.04.10 PM.jpeg");
});

test("a name that is really Latin-1 is left alone", () => {
  // "café" is valid on its own — re-reading it would break it, not fix it.
  assert.equal(repairFileName("café.pdf"), "café.pdf");
});

// Driver app builds up to 1.0.2 uploaded with no content type, so their files
// are stored as octet-stream and the POD viewer would not preview them.
test("a missing or generic type is read from the file name", () => {
  assert.equal(fileTypeFor("", "a.JPG", ""), "image/jpeg");
  assert.equal(fileTypeFor(undefined, "scan.jpeg", ""), "image/jpeg");
  assert.equal(fileTypeFor("application/octet-stream", "p.webp", ""), "image/webp");
  assert.equal(fileTypeFor("application/octet-stream", "doc.pdf", ""), "application/pdf");
});

test("without a usable name the type is read from the link, ignoring the query", () => {
  assert.equal(fileTypeFor("application/octet-stream", "", "https://b.s3/job-attachments/k.png?X-Amz=1"), "image/png");
});

test("a real stored type is kept", () => {
  assert.equal(fileTypeFor("image/png", "a.pdf", ""), "image/png");
});

test("an unknown extension leaves the stored type alone", () => {
  assert.equal(fileTypeFor("", "noext", ""), "");
  assert.equal(fileTypeFor("application/octet-stream", "a.heic", ""), "application/octet-stream");
});

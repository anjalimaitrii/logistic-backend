import { test } from "node:test";
import assert from "node:assert/strict";
import { uploadFolder } from "../src/lib/uploadFolder.js";
import { uploadFiles } from "../src/controllers/uploadController.js";

test("no folder means the job attachments folder", () => {
  assert.equal(uploadFolder(undefined), "job-attachments");
  assert.equal(uploadFolder(""), "job-attachments");
});

test("only the folders the apps use are allowed", () => {
  assert.equal(uploadFolder("job-attachments"), "job-attachments");
  for (const bad of ["../secrets", "invoices", "job-attachments/../x", "/", "JOB-ATTACHMENTS "]) {
    assert.equal(uploadFolder(bad), null, bad);
  }
});

test("an upload to another folder is refused before anything is stored", async () => {
  const res: any = { code: 200 };
  res.status = (c: number) => { res.code = c; return res; };
  res.json = (b: unknown) => { res.body = b; return res; };
  await uploadFiles({ files: [{ originalname: "a.jpg", buffer: Buffer.from("x"), mimetype: "image/jpeg", size: 1 }], body: { folder: "../secrets" } } as any, res);
  assert.equal(res.code, 400);
});

import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3KeyOf } from "../lib/fileLinks.js";

/**
 * Links that open files in the private bucket. Uploads store a plain S3 URL,
 * which the bucket refuses to anyone without credentials — so a file is handed
 * out as a signed link instead, good for a few minutes, to whoever the caller
 * has already checked may see it.
 */

const s3 = new S3Client({
  region: process.env.AWS_REGION || "ap-south-1",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
  },
});

const LINK_TTL_SECONDS = 10 * 60;

/** A signed link for a stored file URL; a link to anywhere else is returned as is. */
export async function signedLink(url: string): Promise<string> {
  const bucket = process.env.AWS_S3_BUCKET || "";
  const key = bucket ? s3KeyOf(url, bucket) : "";
  if (!key) return url;
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: LINK_TTL_SECONDS });
}
